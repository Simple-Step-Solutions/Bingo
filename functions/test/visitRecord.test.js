const test = require('node:test');
const assert = require('node:assert');

const {
  normalizeMethod, CLIENT_METHODS, locationRule, NO_LOCATION_MESSAGE,
  EVIDENCE_FIELDS, splitEvidence, withEvidence,
} = require('../lib/visitRecord');

// ---- verifyVisit method ----------------------------------------------------

test('every method the app sends is kept as is', () => {
  assert.deepEqual(CLIENT_METHODS.map(normalizeMethod), ['qr', 'nfc', 'manual']);
});

test('THE EXPLOIT: a player cannot label their own visit as a chamber override', () => {
  assert.equal(normalizeMethod('chamber_override'), 'unknown');
});

test('anything else becomes unknown rather than failing the visit', () => {
  for (const v of [undefined, null, '', 'QR', ' qr', 'gps', 42, {}, ['qr']]) {
    assert.equal(normalizeMethod(v), 'unknown', JSON.stringify(v));
  }
});

// ---- Location rule ---------------------------------------------------------

test('a shop with a real pin is geofenced', () => {
  assert.equal(locationRule({ lat: 41.29, lng: -73.92 }), 'geofence');
});

test('online-only members need no geofence, pin or not', () => {
  assert.equal(locationRule({ online: true, lat: 0, lng: 0 }), 'online');
  assert.equal(locationRule({ online: true, lat: null, lng: null }), 'online');
  assert.equal(locationRule({ online: true }), 'online');
  assert.equal(locationRule({ online: true, lat: 41.29, lng: -73.92 }), 'online');
});

test('THE EXPLOIT: a physical shop with no pin no longer skips the geofence', () => {
  // CSVImport stored 0,0 for an address that failed to geocode, and the old
  // check simply skipped the range test, so the code worked from anywhere.
  assert.equal(locationRule({ lat: 0, lng: 0 }), 'no_location');
  assert.equal(locationRule({ lat: null, lng: null }), 'no_location');
  assert.equal(locationRule({}), 'no_location');
  assert.equal(locationRule({ online: false, lat: 0, lng: 0 }), 'no_location');
  assert.equal(locationRule({ online: 'true', lat: 0, lng: 0 }), 'no_location');
  assert.equal(locationRule({ lat: '41.29', lng: '-73.92' }), 'no_location');
});

test('the refusal reads as the chamber\'s problem, not the player\'s', () => {
  assert.match(NO_LOCATION_MESSAGE, /Chamber/);
  assert.doesNotMatch(NO_LOCATION_MESSAGE, /—/);
});

// ---- Completion evidence ---------------------------------------------------

const fullRecord = {
  userId: 'u1', businessId: 'bizA', eventId: 'evt1', town: 'Yorktown', userName: 'Pat',
  timestampIso: '2026-11-30T15:00:00.000Z', method: 'qr', distanceM: 40,
  reportedLat: 41.29, reportedLng: -73.92, ip: '203.0.113.7', userAgent: 'Mozilla/5.0', appCheck: 'verified',
};

test('THE LEAK: nothing that locates or identifies the visitor stays on the completion', () => {
  const { completion, evidence } = splitEvidence(fullRecord);
  for (const k of EVIDENCE_FIELDS) assert.equal(k in completion, false, k);
  assert.deepEqual(evidence, {
    reportedLat: 41.29, reportedLng: -73.92, ip: '203.0.113.7', userAgent: 'Mozilla/5.0', appCheck: 'verified',
  });
});

test('owners still see who, when, how and how far', () => {
  const { completion } = splitEvidence(fullRecord);
  assert.deepEqual(Object.keys(completion).sort(),
    ['businessId', 'distanceM', 'eventId', 'method', 'timestampIso', 'town', 'userId', 'userName']);
});

test('a staff grant keeps its attribution on the completion, the note goes to evidence', () => {
  const { completion, evidence } = splitEvidence({
    userId: 'u1', method: 'chamber_override', grantedBy: 'staff1', grantReason: 'dead phone',
    ip: '198.51.100.4', userAgent: 'x', appCheck: 'absent',
  });
  assert.equal(completion.method, 'chamber_override');
  assert.equal(completion.grantedBy, 'staff1');
  // Owners read completions; the staff note about the player is chamber-only.
  assert.equal('grantReason' in completion, false);
  assert.equal(evidence.grantReason, 'dead phone');
  assert.equal(evidence.ip, '198.51.100.4');
});

test('review reads the evidence document when there is one', () => {
  const { completion, evidence } = splitEvidence(fullRecord);
  assert.deepEqual(withEvidence(completion, evidence), fullRecord);
});

test('review falls back to fields on a completion from before the split', () => {
  assert.deepEqual(withEvidence(fullRecord, undefined), fullRecord);
  // A partial evidence document does not blank out what the old completion had.
  const merged = withEvidence(fullRecord, { ip: '192.0.2.1', reportedLat: null });
  assert.equal(merged.ip, '192.0.2.1');
  assert.equal(merged.reportedLat, 41.29);
});

test('splitting tolerates nothing at all', () => {
  assert.deepEqual(splitEvidence(undefined), { completion: {}, evidence: {} });
  assert.deepEqual(withEvidence(undefined, undefined), {});
});
