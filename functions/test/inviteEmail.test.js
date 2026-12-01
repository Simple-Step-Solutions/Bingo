const test = require('node:test');
const assert = require('node:assert');

const { checkInviteEmail, CHAMBER_EMAIL_REQUIRED } = require('../lib/inviteEmail');

test('a chamber invite without an email is refused', () => {
  for (const missing of [undefined, null, '', '   ', ' ']) {
    assert.deepEqual(checkInviteEmail('chamber', missing), { error: CHAMBER_EMAIL_REQUIRED });
  }
});

test('a chamber invite with a malformed email is refused', () => {
  for (const bad of ['not an email', 'two@at@signs.com', 42, `${'a'.repeat(250)}@b.com`]) {
    const { error } = checkInviteEmail('chamber', bad);
    assert.ok(error);
    assert.notEqual(error, CHAMBER_EMAIL_REQUIRED);
  }
});

test('a chamber invite email is normalized to match redemption', () => {
  assert.deepEqual(checkInviteEmail('chamber', ' Staff@HVGateway.org​ '), { emailHint: 'staff@hvgateway.org' });
});

test('business and player invites still allow no email', () => {
  assert.deepEqual(checkInviteEmail('business', null), { emailHint: null });
  assert.deepEqual(checkInviteEmail('business', undefined), { emailHint: undefined });
  assert.deepEqual(checkInviteEmail('player', undefined), { emailHint: undefined });
});

test('business invites keep their existing email check, unchanged', () => {
  assert.deepEqual(checkInviteEmail('business', 'Owner@Cafe.com'), { emailHint: 'Owner@Cafe.com' });
  assert.ok(checkInviteEmail('business', 42).error);
  assert.ok(checkInviteEmail('business', `${'a'.repeat(250)}@b.com`).error);
});
