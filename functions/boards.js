const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');

const { db, callableOpts } = require('./lib/db');
const { requireVerifiedEmail, requireRole, writeAudit } = require('./lib/guards');
const { consume } = require('./lib/ratelimit');
const { generateBingoBoard, businessesNeededFor, migratableLegacyBoard } = require('./lib/board');
const { getActiveEvent, boardIdFor } = require('./lib/events');

/**
 * Boards move off users/{uid} and into boards/{uid}, written only here.
 *
 * Rules-immutable-after-create on the user document would technically work, but
 * users/{uid} has eight merge:true writers and is one forgotten field away from
 * being wrong. A separate collection nobody else writes is the version that
 * stays correct.
 *
 * The attack this closes is cheaper than GPS spoofing: a player who can rewrite
 * bingoBoard picks nine businesses in one strip mall and finishes in ten
 * minutes without leaving the parking lot.
 */

const buildBoard = async (uid, profile, event) => {
  // Board size and difficulty belong to the event, so two seasons can run
  // different formats without rewriting settings/global.
  const settings = { boardSize: event.boardSize || 3, difficulty: event.difficulty ?? 50 };

  const bizSnap = await db().collection('businesses').get();
  const businesses = bizSnap.docs.map(d => ({ id: d.id, ...d.data() }));

  const size = settings.boardSize || 3;
  const needed = businessesNeededFor(size);

  const cells = generateBingoBoard(businesses, settings, profile.town);

  return {
    cells,
    size,
    userId: uid,
    eventId: event.id,
    town: profile.town || null,
    generatedAt: FieldValue.serverTimestamp(),
    version: 1,
    // Surfaced so the client can explain a partial board instead of rendering
    // bare "TBD" tiles the player cannot ever complete.
    incomplete: cells.includes('EMPTY'),
    businessesAvailable: businesses.length,
    businessesNeeded: needed,
  };
};

/** Idempotent: creates the caller's board if they do not have one yet. */
exports.ensureBoard = onCall(callableOpts({ maxInstances: 20 }), async (request) => {
  const auth = requireVerifiedEmail(request);
  const uid = auth.uid;

  const event = await getActiveEvent();
  const boardId = boardIdFor(event.id, uid);

  const existing = await db().collection('boards').doc(boardId).get();
  if (existing.exists) {
    const d = existing.data();
    return { created: false, cells: d.cells, size: d.size, incomplete: !!d.incomplete };
  }

  const userSnap = await db().collection('users').doc(uid).get();
  if (!userSnap.exists) throw new HttpsError('failed-precondition', 'Finish signing up first.');
  const profile = userSnap.data();
  if (!profile.town) throw new HttpsError('failed-precondition', 'Choose your town first.');

  // Carry a genuine legacy board over rather than reshuffling it, so a player
  // midway through keeps the squares they have been walking to. Only accounts
  // older than server-side boards qualify: the profile field was
  // player-writable, and copying it blindly let a new account write itself a
  // one-square board. Anything else gets a fresh server-built board.
  const accountCreatedMs = profile.bingoBoard && profile.bingoBoard.length
    ? Date.parse((await getAuth().getUser(uid)).metadata.creationTime)
    : NaN;
  const legacy = migratableLegacyBoard(profile, accountCreatedMs);
  if (legacy) {
    const migrated = {
      cells: legacy.cells,
      size: legacy.size,
      userId: uid,
      eventId: event.id,
      town: profile.town,
      generatedAt: FieldValue.serverTimestamp(),
      version: 1,
      incomplete: legacy.cells.includes('EMPTY'),
      migratedFromUserDoc: true,
    };
    await db().collection('boards').doc(boardId).set(migrated);
    return { created: true, cells: migrated.cells, size: migrated.size, incomplete: migrated.incomplete };
  }

  const board = await buildBoard(uid, profile, event);
  await db().collection('boards').doc(boardId).set(board);
  return { created: true, cells: board.cells, size: board.size, incomplete: board.incomplete };
});

/**
 * Regenerate (reroll) a board. Chamber and admin only.
 *
 * Players do not get rerolls: the owner's rule is that only the Chamber changes
 * a board. A self-reroll let a player discard a board with awkward squares
 * until one landed in a single strip mall. A player's first board comes from
 * ensureBoard, which is unaffected, and a player who needs a new one (moved
 * town, wrong town at signup) asks the Chamber, who use this or Reset Board.
 *
 * Chamber may reroll anyone's board. Its own board still refuses once it has
 * completions, so a staff account playing the game cannot abandon a board while
 * keeping credit for visits already made.
 *
 * Previously this was a client-side setDoc with no guard at all, so a player
 * could reroll away from a board they had not finished and keep their
 * completions, which double-counted businesses toward the raffle threshold.
 */
exports.regenerateBoard = onCall(callableOpts({ maxInstances: 20 }), async (request) => {
  const { uid: actorUid, role: actorRole, profile: actorProfile } = await requireRole(request, 'chamber');

  // Modest: a support session rerolls a handful of boards, not hundreds.
  await consume(`reroll_${actorUid}`, { limit: 20, windowSeconds: 600 });

  const requested = request.data && request.data.uid;
  const targetUid = typeof requested === 'string' && requested ? requested : actorUid;

  const userSnap = await db().collection('users').doc(targetUid).get();
  if (!userSnap.exists) throw new HttpsError('not-found', 'No such player.');
  const profile = userSnap.data();
  if (!profile.town) throw new HttpsError('failed-precondition', 'That player has no town set.');

  const event = await getActiveEvent();
  const boardId = boardIdFor(event.id, targetUid);

  const completionsSnap = await db().collection('completions').where('userId', '==', targetUid).get();
  const completionsThisEvent = completionsSnap.docs
    .filter(d => (d.data().eventId || 'legacy') === event.id).length;
  if (completionsThisEvent > 0 && targetUid === actorUid) {
    throw new HttpsError('failed-precondition',
      'You have already verified visits on this board, so it cannot be rerolled. Reset your progress from the admin panel first.');
  }

  const board = await buildBoard(targetUid, profile, event);
  await db().collection('boards').doc(boardId).set(board);

  // Every reroll is a staff action now, so every one is attributed.
  await writeAudit({
    actorUid,
    actorEmail: (actorProfile && actorProfile.email) || '',
    actorRole,
    action: 'regenerate_board',
    targetUid,
    targetEmail: profile.email || '',
    details: { size: board.size, completionsAtReroll: completionsThisEvent, eventId: event.id },
  });

  return { cells: board.cells, size: board.size, incomplete: board.incomplete };
});
