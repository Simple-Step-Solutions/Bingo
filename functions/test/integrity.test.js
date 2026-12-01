const test = require('node:test');
const assert = require('node:assert');

const { migratableLegacyBoard, LEGACY_BOARD_CUTOFF_MS, checkBingo } = require('../lib/board');
const { uniqueEntrants, raffleRequirementOf, raffleEntryId } = require('../lib/raffle');

const OLD = Date.parse('2026-07-01T00:00:00.000Z');
const NEW = Date.parse('2026-11-26T00:00:00.000Z');
const real3 = ['a', 'b', 'c', 'd', 'FREE', 'e', 'f', 'g', 'h'];

// ---- Board migration -------------------------------------------------------

test('THE EXPLOIT: a 1x1 profile board really would win on one scan', () => {
  // Guards the premise: if checkBingo ever stops accepting this, the test
  // below is still the thing keeping it out of boards/.
  assert.equal(checkBingo(['x'], ['x'], 1), true);
});

test('a new account never gets its profile board carried over', () => {
  assert.equal(migratableLegacyBoard({ bingoBoard: ['x'], boardSize: 1 }, NEW), null);
  assert.equal(migratableLegacyBoard({ bingoBoard: real3, boardSize: 3 }, NEW), null);
  assert.equal(migratableLegacyBoard({ bingoBoard: real3 }, LEGACY_BOARD_CUTOFF_MS), null);
});

test('an unknown account age is treated as new', () => {
  assert.equal(migratableLegacyBoard({ bingoBoard: real3 }, NaN), null);
});

test('a genuine pre-cutoff board is kept, so an old player keeps their squares', () => {
  assert.deepEqual(migratableLegacyBoard({ bingoBoard: real3, boardSize: 3 }, OLD), { cells: real3, size: 3 });
  assert.deepEqual(migratableLegacyBoard({ bingoBoard: real3 }, OLD), { cells: real3, size: 3 });
  const partial = ['a', 'EMPTY', 'c', 'd', 'FREE', 'EMPTY', 'f', 'g', 'h'];
  assert.deepEqual(migratableLegacyBoard({ bingoBoard: partial }, OLD), { cells: partial, size: 3 });
  const four = Array.from({ length: 16 }, (_, i) => (i === 5 ? 'FREE' : `b${i}`));
  assert.deepEqual(migratableLegacyBoard({ bingoBoard: four, boardSize: 4 }, OLD), { cells: four, size: 4 });
});

test('even an old account cannot carry over a malformed board', () => {
  assert.equal(migratableLegacyBoard({ bingoBoard: ['x'] }, OLD), null, '1x1');
  assert.equal(migratableLegacyBoard({ bingoBoard: ['a', 'b', 'c', 'd'] }, OLD), null, '2x2');
  assert.equal(migratableLegacyBoard({ bingoBoard: real3.slice(0, 8) }, OLD), null, 'not square');
  assert.equal(migratableLegacyBoard({ bingoBoard: real3, boardSize: 1 }, OLD), null, 'size mismatch');
  assert.equal(migratableLegacyBoard({ bingoBoard: ['a', 'a', 'a', 'd', 'FREE', 'e', 'f', 'g', 'h'] }, OLD), null, 'duplicates');
  assert.equal(migratableLegacyBoard({ bingoBoard: ['FREE', 'b', 'c', 'd', 'FREE', 'e', 'f', 'g', 'FREE'] }, OLD), null, 'many FREE');
  assert.equal(migratableLegacyBoard({ bingoBoard: ['a', 'b', 'c', 'd', 'FREE', 'e', 'f', 'g', 7] }, OLD), null, 'non-string');
  assert.equal(migratableLegacyBoard({ bingoBoard: [] }, OLD), null, 'empty');
  assert.equal(migratableLegacyBoard({}, OLD), null, 'absent');
});

// ---- Raffle ------------------------------------------------------------------

test('THE EXPLOIT: 500 entries for one player count as one ticket', () => {
  const stuffed = Array.from({ length: 500 }, () => ({ userId: 'cheat' }));
  const out = uniqueEntrants([...stuffed, { userId: 'honest1' }, { userId: 'honest2' }]);
  assert.deepEqual(out.map(e => e.userId), ['cheat', 'honest1', 'honest2']);
});

test('previous winners and malformed entries are skipped', () => {
  const out = uniqueEntrants(
    [{ userId: 'won' }, { userId: 'a' }, { userId: '' }, {}, null, { userId: 'b' }],
    new Set(['won']),
  );
  assert.deepEqual(out.map(e => e.userId), ['a', 'b']);
});

test('the requirement matches what the Raffle page shows', () => {
  // Raffle.tsx uses `settings.raffleRequirement || 5`.
  assert.equal(raffleRequirementOf({}), 5);
  assert.equal(raffleRequirementOf({ raffleRequirement: null }), 5);
  assert.equal(raffleRequirementOf({ raffleRequirement: 0 }), 5);
  assert.equal(raffleRequirementOf({ raffleRequirement: 3 }), 3);
  assert.equal(raffleRequirementOf(undefined), 5);
});

test('one entry id per player per event', () => {
  assert.equal(raffleEntryId('legacy', 'u1'), 'legacy_u1');
  assert.notEqual(raffleEntryId('legacy', 'u1'), raffleEntryId('spring27', 'u1'));
});
