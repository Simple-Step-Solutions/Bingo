const test = require('node:test');
const assert = require('node:assert');

const { normalizeMethod, CLIENT_METHODS } = require('../lib/visitRecord');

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
