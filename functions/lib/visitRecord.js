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

module.exports = { CLIENT_METHODS, normalizeMethod, locationRule, NO_LOCATION_MESSAGE };
