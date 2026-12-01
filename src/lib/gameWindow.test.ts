import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameWindowState, fromLocalInput, toLocalInput } from './gameWindow';

const HOUR = 3600 * 1000;
const NOW = Date.parse('2027-01-03T12:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

test('no dates set means the game is open', () => {
  assert.equal(gameWindowState({}, NOW).state, 'open');
  assert.equal(gameWindowState(null, NOW).state, 'open');
  assert.equal(gameWindowState({ gameStartsAt: null, gameEndsAt: null }, NOW).state, 'open');
});

test('a past end date closes the game, a future one does not', () => {
  assert.equal(gameWindowState({ gameEndsAt: iso(NOW - HOUR) }, NOW).state, 'closed');
  assert.equal(gameWindowState({ gameEndsAt: iso(NOW + HOUR) }, NOW).state, 'open');
});

test('a future start date means not started yet', () => {
  assert.equal(gameWindowState({ gameStartsAt: iso(NOW + HOUR) }, NOW).state, 'notStarted');
});

test('the boundary instants are open, matching the server', () => {
  assert.equal(gameWindowState({ gameStartsAt: iso(NOW), gameEndsAt: iso(NOW) }, NOW).state, 'open');
});

test('an active event owns its own window, so the settings dates are ignored', () => {
  assert.equal(gameWindowState({ activeEventId: 'evt1', gameEndsAt: iso(NOW - HOUR) }, NOW).state, 'open');
});

test('junk dates are treated as unset rather than closing the game', () => {
  assert.equal(gameWindowState({ gameEndsAt: 'not a date' }, NOW).state, 'open');
});

test('datetime-local round trip', () => {
  assert.equal(fromLocalInput(''), null);
  assert.equal(fromLocalInput('garbage'), null);
  const local = '2027-01-02T23:59';
  assert.equal(toLocalInput(fromLocalInput(local)), local);
  assert.equal(toLocalInput(null), '');
});
