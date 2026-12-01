const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { FieldValue } = require('firebase-admin/firestore');

const { db, callableOpts } = require('./lib/db');
const { requireVerifiedEmail } = require('./lib/guards');
const { getActiveEvent } = require('./lib/events');
const { raffleEntryId, raffleRequirementOf } = require('./lib/raffle');

/**
 * Enter the raffle.
 *
 * This used to be an addDoc from Raffle.tsx, and the rules only checked that
 * userId matched the caller. The "raffle open", "enough completions" and "one
 * entry each" checks lived in the browser, so anyone signed in could add as
 * many entries as they liked with no visits at all, and the draw picks per
 * entry.
 *
 * The checks are the same ones the Raffle page shows, read from the same
 * place (settings/global), so a player who could enter before still can.
 */
exports.enterRaffle = onCall(callableOpts(), async (request) => {
  const auth = requireVerifiedEmail(request);
  const uid = auth.uid;

  const settingsSnap = await db().collection('settings').doc('global').get();
  const settings = settingsSnap.exists ? settingsSnap.data() : {};
  if (settings.raffleEnabled !== true) {
    throw new HttpsError('failed-precondition', 'The raffle is not open right now.');
  }

  const event = await getActiveEvent();
  const requirement = raffleRequirementOf(settings);

  const completionsSnap = await db().collection('completions').where('userId', '==', uid).get();
  const completions = completionsSnap.docs
    .filter(d => (d.data().eventId || 'legacy') === event.id).length;
  if (completions < requirement) {
    throw new HttpsError('failed-precondition',
      `You need at least ${requirement} completions to enter. You have ${completions}.`);
  }

  const userSnap = await db().collection('users').doc(uid).get();
  const profile = userSnap.exists ? userSnap.data() : {};

  // One entry per player per event. The fixed id makes a double tap or a
  // replayed call fail atomically; the query catches entries made through the
  // old client path, which used random ids.
  const entryRef = db().collection('raffle_entries').doc(raffleEntryId(event.id, uid));
  try {
    await db().runTransaction(async (tx) => {
      const mine = await tx.get(db().collection('raffle_entries').where('userId', '==', uid));
      const already = mine.docs.some(d => (d.data().eventId || 'legacy') === event.id);
      if (already) throw new HttpsError('already-exists', "You've already entered this raffle.");
  
      tx.create(entryRef, {
        userId: uid,
        eventId: event.id,
        // From the profile, never from the request: these are what the chamber
        // sees when it reads out a winner.
        userName: profile.displayName || profile.email || '',
        userEmail: profile.email || '',
        completionsCount: completions,
        timestamp: new Date().toISOString(),
        createdAt: FieldValue.serverTimestamp(),
      });
    });
  } catch (err) {
    // Two taps racing: the loser's create fails at commit with ALREADY_EXISTS,
    // which would otherwise surface as a generic "internal" error even though
    // the entry exists.
    if (err.code === 6 || /already exists/i.test(err.message || '')) {
      throw new HttpsError('already-exists', "You've already entered this raffle.");
    }
    throw err;
  }

  return { ok: true, id: entryRef.id };
});
