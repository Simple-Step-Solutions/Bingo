import { test } from 'node:test';
import assert from 'node:assert/strict';
import { friendlyAuthError, shouldRetryWithRedirect, emailAuthError, resendVerificationError, newPasswordProblem } from './authErrors';

test('common Google failures get plain-English messages', () => {
  assert.match(friendlyAuthError('auth/popup-blocked'), /pop-up/i);
  assert.match(friendlyAuthError('auth/network-request-failed'), /connection/i);
  assert.match(friendlyAuthError('auth/unauthorized-domain'), /chamber/i);
});

test('the user closing the window is not scolded', () => {
  assert.equal(friendlyAuthError('auth/popup-closed-by-user'), null);
  assert.equal(friendlyAuthError('auth/cancelled-popup-request'), null);
});

test('anything unknown still says something useful', () => {
  assert.match(friendlyAuthError('auth/some-new-code') ?? '', /try again/i);
  assert.match(friendlyAuthError(undefined) ?? '', /try again/i);
});

test('only failures a full-page redirect can get past fall back to one', () => {
  assert.equal(shouldRetryWithRedirect('auth/popup-blocked'), true);
  assert.equal(shouldRetryWithRedirect('auth/operation-not-supported-in-this-environment'), true);
  assert.equal(shouldRetryWithRedirect('auth/web-storage-unsupported'), true);
  assert.equal(shouldRetryWithRedirect('auth/popup-closed-by-user'), false);
  assert.equal(shouldRetryWithRedirect('auth/network-request-failed'), false);
  assert.equal(shouldRetryWithRedirect(undefined), false);
});

test('a failed email sign-in points new players to Create Account', () => {
  const e = emailAuthError('auth/invalid-credential', 'signin');
  assert.match(e.text, /create an account/i);
  assert.equal(e.switchTo, 'email-signup');
  // Older SDKs report the two halves separately.
  assert.equal(emailAuthError('auth/user-not-found', 'signin').switchTo, 'email-signup');
  assert.equal(emailAuthError('auth/wrong-password', 'signin').switchTo, 'email-signup');
});

test('signing up with an email that already has an account points to Sign In', () => {
  const e = emailAuthError('auth/email-already-in-use', 'signup');
  assert.match(e.text, /already/i);
  assert.equal(e.switchTo, 'email-signin');
});

test('email failures never show the raw Firebase message', () => {
  for (const code of ['auth/weak-password', 'auth/invalid-email', 'auth/some-new-code', undefined]) {
    for (const mode of ['signin', 'signup'] as const) {
      const { text } = emailAuthError(code, mode);
      assert.ok(text.length > 0);
      assert.doesNotMatch(text, /firebase|auth\//i);
    }
  }
  assert.match(emailAuthError('auth/weak-password', 'signup').text, /8 characters/);
  assert.equal(emailAuthError('auth/too-many-requests', 'signin').switchTo, undefined);
});

test('a throttled verification resend says the last email is still good', () => {
  const text = resendVerificationError('auth/too-many-requests');
  assert.match(text, /already sent/i);
  assert.match(text, /junk/i);
});

test('any other failed verification resend still tells the player something', () => {
  assert.match(resendVerificationError('auth/network-request-failed'), /connect/i);
  assert.match(resendVerificationError(undefined), /try again/i);
});

test('new passwords need 8 characters', () => {
  assert.match(newPasswordProblem('abc123') ?? '', /8 characters/);
  assert.match(newPasswordProblem('1234567') ?? '', /8 characters/);
  assert.equal(newPasswordProblem('12345678'), null);
});
