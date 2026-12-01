/**
 * Raffle helpers, kept pure so they can be tested without an emulator.
 */

/** Same default the Raffle page shows when no requirement is set. */
const raffleRequirementOf = (settings) => {
  const n = settings && settings.raffleRequirement;
  return Number.isFinite(n) && n > 0 ? n : 5;
};

const raffleEntryId = (eventId, uid) => `${eventId}_${uid}`;

/**
 * One ticket per player, however many entry documents they hold.
 *
 * The draw used to pick uniformly over entry documents, so a player who had
 * written 500 entries was 500 times as likely to win. Keeps the first entry
 * seen per user, skipping anyone who has already won.
 */
const uniqueEntrants = (entries, alreadyWon = new Set()) => {
  const seen = new Set();
  const out = [];
  for (const e of entries) {
    const uid = e && e.userId;
    if (typeof uid !== 'string' || !uid || seen.has(uid) || alreadyWon.has(uid)) continue;
    seen.add(uid);
    out.push(e);
  }
  return out;
};

module.exports = { raffleRequirementOf, raffleEntryId, uniqueEntrants };
