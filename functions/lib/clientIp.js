/**
 * The caller's IP address, in a form the caller cannot choose.
 *
 * Do not use rawRequest.ip. The functions framework turns on Express's
 * 'trust proxy', so req.ip is the LEFTMOST X-Forwarded-For entry, and the
 * leftmost entry is whatever the client put in the header it sent. Anyone could
 * send `X-Forwarded-For: 1.2.3.4` and pick their own rate-limit bucket (a fresh
 * one per request, so no limit at all) and their own "IP" in the review panel.
 *
 * Google's front end APPENDS the address it actually received the connection
 * from, so the RIGHTMOST entry is the one nobody upstream can forge. Callables
 * are reached directly on their cloudfunctions.net / run.app URL, not through
 * Hosting or a load balancer, so there is exactly one trusted hop to read.
 *
 * Falls back to the socket address (emulator, local tests). Returns null rather
 * than a junk string when nothing usable is there, because the result becomes a
 * Firestore document id in ratelimit.js.
 */

// IPv4, IPv6 and IPv4-mapped IPv6 only ever contain these. Anything else in the
// header is not an address, and must not become part of a document id.
const ADDRESS = /^[0-9A-Fa-f:.]{2,45}$/;

const clean = (value) => {
  if (typeof value !== 'string') return null;
  let v = value.trim();
  // RFC 7239 style "[2001:db8::1]:443" or "1.2.3.4:5678" occasionally appears.
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(v);
  if (bracketed) v = bracketed[1];
  else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(v)) v = v.slice(0, v.lastIndexOf(':'));
  // Node reports IPv4 sockets as ::ffff:1.2.3.4 on a dual-stack listener.
  if (/^::ffff:\d{1,3}(\.\d{1,3}){3}$/i.test(v)) v = v.slice(7);
  return ADDRESS.test(v) ? v.toLowerCase() : null;
};

// Private, loopback and link-local ranges. These are infrastructure hops, never
// a player's public address. If Google ever appends one after the client
// address, taking it would put every player in one shared rate-limit bucket
// (and lock everyone out of invite links at once), so they are skipped.
const INTERNAL = [
  /^10\./, /^127\./, /^169\.254\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // carrier-grade NAT, used inside GCP
  /^::1$/, /^f[cd][0-9a-f]{2}:/i, /^fe[89ab][0-9a-f]:/i,
];
const isInternal = (ip) => INTERNAL.some(re => re.test(ip));

const rightmostForwarded = (header) => {
  // Node joins repeated headers with ", ", but be tolerant of an array too.
  const joined = Array.isArray(header) ? header.join(',') : header;
  if (typeof joined !== 'string' || !joined.trim()) return null;
  const parts = joined.split(',').map(s => s.trim()).filter(Boolean);
  // Walk back from the right past internal hops; the first public address is
  // the one Google's front end saw. Stop at the first unparseable entry rather
  // than reaching further left into client-controlled values.
  for (let i = parts.length - 1; i >= 0; i--) {
    const ip = clean(parts[i]);
    if (!ip) return null;
    if (!isInternal(ip)) return ip;
  }
  return null;
};

const clientIp = (request) => {
  const raw = request && request.rawRequest;
  if (!raw) return null;
  const headers = raw.headers || {};
  const forwarded = rightmostForwarded(headers['x-forwarded-for']);
  if (forwarded) return forwarded;
  const socket = raw.socket || raw.connection;
  return clean(socket && socket.remoteAddress);
};

module.exports = { clientIp };
