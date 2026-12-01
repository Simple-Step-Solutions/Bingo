const test = require('node:test');
const assert = require('node:assert');

const { legacyEventFromSettings, eventBlockReason } = require('../lib/events');

/**
 * The live game runs on the synthetic legacy event (no activeEventId), whose
 * window used to be hard-coded open-ended. These pin that it now takes its
 * window from settings/global, so the season can actually close.
 */

const HOUR = 3600 * 1000;
const NOW = Date.parse('2027-01-03T12:00:00.000Z');

test('a legacy event with no window set stays open', () => {
  const event = legacyEventFromSettings({});
  assert.equal(event.id, 'legacy');
  assert.equal(event.startsAt, null);
  assert.equal(event.endsAt, null);
  assert.equal(eventBlockReason(event, NOW), null);
});

test('a legacy event whose gameEndsAt has passed is closed', () => {
  const event = legacyEventFromSettings({ gameEndsAt: new Date(NOW - HOUR).toISOString() });
  assert.match(eventBlockReason(event, NOW), /closed/i);
});

test('a legacy event whose gameEndsAt is still ahead is open', () => {
  const event = legacyEventFromSettings({ gameEndsAt: new Date(NOW + HOUR).toISOString() });
  assert.equal(eventBlockReason(event, NOW), null);
});

test('a legacy event whose gameStartsAt is ahead has not opened yet', () => {
  const event = legacyEventFromSettings({ gameStartsAt: new Date(NOW + 48 * HOUR).toISOString() });
  assert.match(eventBlockReason(event, NOW), /opens on/i);
});

test('pausing still wins over an open window', () => {
  const event = legacyEventFromSettings({
    gamePaused: true,
    gameEndsAt: new Date(NOW + HOUR).toISOString(),
  });
  assert.match(eventBlockReason(event, NOW), /paused/i);
});

test('an empty string from a cleared date input means no limit, not a crash', () => {
  const event = legacyEventFromSettings({ gameStartsAt: '', gameEndsAt: '' });
  assert.equal(event.startsAt, null);
  assert.equal(event.endsAt, null);
  assert.equal(eventBlockReason(event, NOW), null);
});
