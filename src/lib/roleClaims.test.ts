import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimsMatchProfile } from './roleClaims';

test('a player needs no claim at all', () => {
  assert.equal(claimsMatchProfile({ role: 'player' }, {}), true);
  assert.equal(claimsMatchProfile({}, { email: 'x' }), true);
});

test('a promotion the token has not seen yet is a mismatch', () => {
  assert.equal(claimsMatchProfile({ role: 'chamber' }, {}), false);
  assert.equal(claimsMatchProfile({ role: 'business', businessId: 'bizA' }, { role: 'business' }), false);
});

test('a token that matches needs no refresh', () => {
  assert.equal(claimsMatchProfile({ role: 'chamber' }, { role: 'chamber' }), true);
  assert.equal(claimsMatchProfile({ role: 'business', businessId: 'bizA' }, { role: 'business', bid: 'bizA' }), true);
});

test('a demotion the token has not seen yet is a mismatch', () => {
  assert.equal(claimsMatchProfile({ role: 'player' }, { role: 'admin' }), false);
});

test('an unknown role on the profile counts as player, as on the server', () => {
  assert.equal(claimsMatchProfile({ role: 'superuser' }, {}), true);
});
