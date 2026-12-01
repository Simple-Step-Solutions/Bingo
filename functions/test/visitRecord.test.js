const test = require('node:test');
const assert = require('node:assert');

const {
  normalizeMethod, CLIENT_METHODS, locationRule, NO_LOCATION_MESSAGE,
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
