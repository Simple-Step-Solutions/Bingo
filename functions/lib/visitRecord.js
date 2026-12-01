/**
 * Pure helpers for what verifyVisit records. No Firebase imports, so they test
 * without an emulator.
 */

const { validCoords } = require('./geo');

/**
 * The only methods the app sends (Dashboard.tsx handleVerify). The value is
 * client-supplied, so anything else is stored as 'unknown' rather than
 * believed: a player could otherwise label a visit 'chamber_override', which is
 * what adminGrantCompletion writes and what a reviewer reads as staff-approved.
 *
 * Deliberately normalised, never rejected. An odd value from an old cached
 * build must not stop a real visit from counting.
 */
const CLIENT_METHODS = ['qr', 'nfc', 'manual'];

const normalizeMethod = (method) =>
  (typeof method === 'string' && CLIENT_METHODS.includes(method) ? method : 'unknown');

/**
 * Which location check a business gets.
 *
 *   'online'      online-only member, no storefront: no geofence at all.
 *   'geofence'    a physical shop with a real pin: the 500 m check applies.
 *   'no_location' a physical shop whose address never geocoded (stored as
 *                 0,0 or null). This used to skip the geofence silently, so
 *                 its code worked from anywhere. It is now refused until the
 *                 chamber fixes the pin, and every refusal is recorded.
 *
 * online is checked first: the owner's rule is that online-only members need
 * no geofence, even if an old document still carries coordinates.
 */
const locationRule = (biz) => {
  if (biz && biz.online === true) return 'online';
  if (biz && validCoords(biz.lat, biz.lng)) return 'geofence';
  return 'no_location';
};

const NO_LOCATION_MESSAGE =
  "This business's location isn't set up yet. Please let the Chamber know.";

/**
 * Fields that identify the visitor's network, device and exact position.
 *
 * Business owners can read completions for their own business, which is right
 * for "who visited and when", but these let an owner see each visitor's IP,
 * browser and GPS fix. They live in completion_evidence/{completionId}
 * instead, readable by the chamber only. Completions written before the split
 * still carry them until scripts/move-completion-evidence.js has run.
 *
 * grantReason is the staff note on a manual check-in ("dead phone", "said
 * they forgot their ID"). It is about the player, written for the chamber, and
 * an owner has no need to read it. method 'chamber_override' and grantedBy
 * stay on the completion, so the owner still sees that staff approved it. The
 * reason is also in the audit log.
 */
const EVIDENCE_FIELDS = ['ip', 'userAgent', 'appCheck', 'reportedLat', 'reportedLng', 'grantReason'];

/** Split a full visit record into what owners may see and what they may not. */
const splitEvidence = (record) => {
  const completion = {};
  const evidence = {};
  for (const [k, v] of Object.entries(record || {})) {
    if (EVIDENCE_FIELDS.includes(k)) evidence[k] = v;
    else completion[k] = v;
  }
  return { completion, evidence };
};

/**
 * A completion with its evidence put back, for the chamber's review.
 *
 * The evidence document wins where it has a value. Where it is missing, or a
 * field is absent from it, the field on the completion itself is used, which is
 * what an older completion written before the split looks like.
 */
const withEvidence = (completion, evidence) => {
  const merged = { ...(completion || {}) };
  if (evidence) {
    for (const k of EVIDENCE_FIELDS) {
      if (evidence[k] !== undefined && evidence[k] !== null) merged[k] = evidence[k];
    }
  }
  return merged;
};

module.exports = {
  CLIENT_METHODS, normalizeMethod, locationRule, NO_LOCATION_MESSAGE,
  EVIDENCE_FIELDS, splitEvidence, withEvidence,
};
