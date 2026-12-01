const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { FieldValue } = require('firebase-admin/firestore');
const logger = require('firebase-functions/logger');

const { db, callableOpts } = require('./lib/db');
const { codeKey } = require('./lib/codes');
const { distanceMeters, validCoords } = require('./lib/geo');
const { requireVerifiedEmail, requireRole, writeAudit, fingerprint } = require('./lib/guards');
const { consume } = require('./lib/ratelimit');
const {
  normalizeMethod, locationRule, NO_LOCATION_MESSAGE, splitEvidence,
} = require('./lib/visitRecord');
const { checkBingo } = require('./lib/board');
const { getActiveEvent, eventBlockReason, boardIdFor, completionIdFor } = require('./lib/events');

const GEOFENCE_M = 500;

/**
 * Read the caller's board. Only boards/, which no client can write.
 *
 * This used to fall back to users/{uid}.bingoBoard, which the player could
 * write, so a hand-written 1x1 board won on a single scan. Every client since
 * Aug 2026 calls ensureBoard before it can verify a visit, and ensureBoard
 * carries a genuine legacy board over into boards/, so nothing real relied on
 * the fallback.
 */
const loadBoard = async (uid, eventId) => {
  const boardSnap = await db().collection('boards').doc(boardIdFor(eventId, uid)).get();
  if (boardSnap.exists) {
    const d = boardSnap.data();
    if (Array.isArray(d.cells) && d.cells.length) {
      return { cells: d.cells, size: d.size || Math.sqrt(d.cells.length) };
    }
  }
  // Pre-event board, from before ids were scoped.
  if (eventId !== 'legacy') {
    const legacySnap = await db().collection('boards').doc(uid).get();
    if (legacySnap.exists) {
      const d = legacySnap.data();
      if (Array.isArray(d.cells) && d.cells.length) {
        return { cells: d.cells, size: d.size || Math.sqrt(d.cells.length) };
      }
    }
  }
  return null;
};

/**
 * Create a completion and its evidence together.
 *
 * Business owners can read completions for their business, so the visitor's
 * IP, device and GPS fix go to completion_evidence/{same id}, which only the
 * chamber can read. One batch: the create() precondition still makes a second
 * visit fail atomically with ALREADY_EXISTS, and evidence is never written for
 * a completion that did not land.
 */
const createCompletion = async (completionRef, record) => {
  const { completion, evidence } = splitEvidence(record);
  const batch = db().batch();
  batch.create(completionRef, completion);
  batch.set(db().collection('completion_evidence').doc(completionRef.id), {
    ...evidence,
    completionId: completionRef.id,
    userId: completion.userId,
    businessId: completion.businessId,
    eventId: completion.eventId,
    timestamp: FieldValue.serverTimestamp(),
    timestampIso: completion.timestampIso,
  });
  await batch.commit();
};

/** Failed attempts are cheap and are the raw material for the review panel. */
const recordAttempt = async (payload) => {
  try {
    await db().collection('verification_attempts').add({
      ...payload,
      timestamp: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    // Never let audit bookkeeping fail the user's actual request.
    logger.warn('recordAttempt failed', { error: err.message });
  }
};

/**
 * Server-authoritative visit verification.
 *
 * Everything that used to be a client-side `if` in Dashboard.tsx happens here:
 * code resolution, the duplicate check, the geofence, and the game-paused
 * switch. Previously a player could skip all four by calling addDoc directly,
 * because the rules only checked that userId matched the caller.
 *
 * Be honest about what the geofence proves: passing coordinates in a call is no
 * more cryptographically sound than checking them in the browser. Both trust a
 * number the client chose. What genuinely changed is that the check can no
 * longer be SKIPPED, and every attempt is now recorded with enough context for
 * a human to adjudicate a disputed prize.
 */
exports.verifyVisit = onCall(callableOpts({ maxInstances: 40 }), async (request) => {
  const auth = requireVerifiedEmail(request);
  const uid = auth.uid;

  await consume(`verify_${uid}`, { limit: 30, windowSeconds: 300 });

  const { code, lat, lng } = request.data || {};
  // Client-supplied, so allow-listed. Never rejected: see visitRecord.js.
  const method = normalizeMethod(request.data && request.data.method);
  const fp = fingerprint(request);

  const key = codeKey(code);
  if (!key) throw new HttpsError('invalid-argument', 'Enter or scan a code.');

  const idxSnap = await db().collection('code_index').doc(key).get();
  if (!idxSnap.exists || idxSnap.data().active === false) {
    await recordAttempt({ uid, outcome: 'invalid_code', method, ...fp });
    throw new HttpsError('not-found', 'That code is not valid.');
  }

  const businessId = idxSnap.data().businessId;
  const bizSnap = await db().collection('businesses').doc(businessId).get();
  if (!bizSnap.exists) {
    throw new HttpsError('not-found', 'That business is no longer in the game.');
  }
  const biz = bizSnap.data();

  const settingsSnap = await db().collection('settings').doc('global').get();
  const settings = settingsSnap.exists ? settingsSnap.data() : {};

  // The event window replaces the gamePaused boolean, and is enforced here
  // rather than in the client so an event genuinely stops accepting visits
  // when it closes instead of relying on every phone having reloaded.
  const event = await getActiveEvent();
  const blocked = eventBlockReason(event);
  if (blocked) throw new HttpsError('failed-precondition', blocked);

  const board = await loadBoard(uid, event.id);
  if (!board) {
    throw new HttpsError('failed-precondition', 'Generate your board before verifying a visit.');
  }
  if (!board.cells.includes(businessId)) {
    await recordAttempt({ uid, businessId, outcome: 'not_on_board', method, ...fp });
    throw new HttpsError('failed-precondition', `${biz.name} is not on your board.`);
  }

  let distanceM = null;
  const rule = locationRule(biz);
  if (rule === 'no_location') {
    // A storefront with no pin. Skipping the geofence here made its code work
    // from anywhere, so refuse it, and record it so the chamber can see which
    // business needs its address fixed. Not the player's fault, so say so.
    await recordAttempt({
      uid, businessId, outcome: 'business_no_location', method, ...fp,
    });
    logger.warn('business_no_location', { businessId, businessName: biz.name || null });
    throw new HttpsError('failed-precondition', NO_LOCATION_MESSAGE);
  }
  if (rule === 'geofence') {
    if (!validCoords(lat, lng)) {
      throw new HttpsError('failed-precondition',
        'Location required. Turn on GPS, wait a moment, then try again.');
    }
    distanceM = Math.round(distanceMeters(lat, lng, biz.lat, biz.lng));
    if (distanceM > GEOFENCE_M) {
      await recordAttempt({
        uid, businessId, outcome: 'out_of_range', distanceM,
        reportedLat: lat, reportedLng: lng, method, ...fp,
      });
      throw new HttpsError('failed-precondition',
        `You need to be at ${biz.name} to verify. You are ${distanceM}m away.`);
    }
  }

  const userSnap = await db().collection('users').doc(uid).get();
  const profile = userSnap.exists ? userSnap.data() : {};

  // Deterministic ID, scoped to the event. Within an event this makes
  // double-completion structurally impossible: there is no read-then-write
  // window to race, and create() on an existing document fails atomically.
  // Across events it must differ, or a business visited last season could never
  // be visited again.
  const completionRef = db().collection('completions')
    .doc(completionIdFor(event.id, uid, businessId));
  try {
    await createCompletion(completionRef, {
      userId: uid,
      businessId,
      eventId: event.id,
      town: biz.town || null,
      userName: profile.displayName || '',
      timestamp: FieldValue.serverTimestamp(),
      timestampIso: new Date().toISOString(),
      method,
      distanceM,
      reportedLat: validCoords(lat, lng) ? lat : null,
      reportedLng: validCoords(lat, lng) ? lng : null,
      ...fp,
    });
  } catch (err) {
    if (err.code === 6 || /already exists/i.test(err.message || '')) {
      throw new HttpsError('already-exists', `You already completed ${biz.name}.`);
    }
    throw err;
  }

  // Win detection, server-side, recorded. The old flow told the player to show
  // their screen to a chamber official, which is forgeable and left no record.
  // Scoped to this event: a completion from last spring must not count towards
  // this season's board.
  const completionsSnap = await db().collection('completions').where('userId', '==', uid).get();
  const completedIds = completionsSnap.docs
    .filter(d => (d.data().eventId || 'legacy') === event.id)
    .map(d => d.data().businessId);
  const hasBingo = checkBingo(board.cells, completedIds, board.size);

  if (hasBingo) {
    const winRef = db().collection('wins').doc(
      event.id === 'legacy' ? uid : `${event.id}_${uid}`);
    try {
      await winRef.create({
        userId: uid,
        eventId: event.id,
        userName: profile.displayName || '',
        userEmail: profile.email || '',
        completionsCount: completedIds.length,
        prize: event.bingoPrize || settings.bingoPrize || null,
        redeemed: false,
        timestamp: FieldValue.serverTimestamp(),
        timestampIso: new Date().toISOString(),
      });
      logger.info('bingo', { uid, completions: completedIds.length });
    } catch (err) {
      // Already recorded on an earlier completion. Not an error.
      if (!(err.code === 6 || /already exists/i.test(err.message || ''))) throw err;
    }
  }

  return {
    ok: true,
    businessId,
    businessName: biz.name,
    distanceM,
    bingo: hasBingo,
    completionsCount: completedIds.length,
  };
});

/**
 * Chamber override for a visit that genuinely happened but would not verify:
 * a dead phone, no signal in a basement shop, a code that would not scan.
 *
 * This exists as a callable rather than a direct write so the override is
 * validated and, more importantly, attributed. The situation where that matters
 * is precisely the one where a prize gets disputed.
 */
exports.adminGrantCompletion = onCall(callableOpts(), async (request) => {
  const { uid: actorUid, role, profile } = await requireRole(request, 'chamber');
  const { userId, businessId, reason } = request.data || {};

  if (typeof userId !== 'string' || !userId || typeof businessId !== 'string' || !businessId) {
    throw new HttpsError('invalid-argument', 'userId and businessId are required.');
  }
  if (typeof reason !== 'string' || reason.trim().length < 3) {
    throw new HttpsError('invalid-argument', 'Give a reason for the override.');
  }

  const bizSnap = await db().collection('businesses').doc(businessId).get();
  if (!bizSnap.exists) throw new HttpsError('not-found', 'No such business.');

  const targetSnap = await db().collection('users').doc(userId).get();
  if (!targetSnap.exists) throw new HttpsError('not-found', 'No such player.');

  const grantEvent = await getActiveEvent();
  const ref = db().collection('completions')
    .doc(completionIdFor(grantEvent.id, userId, businessId));
  try {
    // The fingerprint here is the staff member's, and goes to evidence too.
    await createCompletion(ref, {
      userId,
      businessId,
      eventId: grantEvent.id,
      town: bizSnap.data().town || null,
      userName: targetSnap.data().displayName || '',
      timestamp: FieldValue.serverTimestamp(),
      timestampIso: new Date().toISOString(),
      method: 'chamber_override',
      grantedBy: actorUid,
      grantReason: reason.trim(),
      distanceM: null,
      ...fingerprint(request),
    });
  } catch (err) {
    if (err.code === 6 || /already exists/i.test(err.message || '')) {
      throw new HttpsError('already-exists', 'That visit is already recorded.');
    }
    throw err;
  }

  await writeAudit({
    actorUid,
    actorEmail: (profile && profile.email) || '',
    actorRole: role,
    action: 'grant_completion',
    targetUid: userId,
    targetEmail: targetSnap.data().email || '',
    details: { businessId, businessName: bizSnap.data().name, reason: reason.trim() },
  });

  return { ok: true };
});
