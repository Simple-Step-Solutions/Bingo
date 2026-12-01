/**
 * Pure helpers for what verifyVisit records. No Firebase imports, so they test
 * without an emulator.
 */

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

module.exports = { CLIENT_METHODS, normalizeMethod };
