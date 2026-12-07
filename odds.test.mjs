// Run: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { odds, gridLines, keyStats } from './odds.mjs';

test('odds: lines per grid, diagonals only when square', () => {
  assert.equal(gridLines(5, 5).length, 12);
  assert.equal(gridLines(2, 3).length, 5);
  assert.deepEqual(gridLines(2, 2), [[0, 1], [2, 3], [0, 2], [1, 3], [0, 3], [1, 2]]);
});

test('odds: two identical 2x2 cards always tie; any 2 songs make a line, all 4 a full card', () => {
  const card = [['a', 'b'], ['c', 'd']];
  const o = odds([card, card], { runs: 500, seed: 't' });
  assert.equal(o.songs, 4);
  assert.deepEqual([o.line.first, o.line.p50, o.line.tie], [2, 2, 1]);
  assert.deepEqual([o.full.first, o.full.p90, o.full.tie], [4, 4, 1]);
  assert.deepEqual(o.line.share, [0.5, 0.5]);
});

test('odds: shares add up to one game per run, and the same seed gives the same numbers', () => {
  const cards = [[['a', 'b'], ['c', 'd']], [['c', 'e'], ['f', 'a']], [['b', 'f'], ['e', 'd']]];
  const o = odds(cards, { runs: 2000, seed: 's' });
  assert.ok(Math.abs(o.line.share.reduce((x, y) => x + y) - 1) < 1e-9);
  assert.ok(Math.abs(o.full.share.reduce((x, y) => x + y) - 1) < 1e-9);
  assert.equal(o.line.byK.at(-1), 1);
  assert.deepEqual(odds(cards, { runs: 2000, seed: 's' }), o);
});

test('keyStats: songs on a card, uses per song and the most two cards share', () => {
  assert.deepEqual(keyStats([[1, 2, 3, 4], [3, 4, 5, 6], [1, 5, 7, 9]]),
    { onCard: 8, maxId: 9, uses: [1, 2], shared: 2 }); // from a 9-song playlist, song 8 is the blank
});
