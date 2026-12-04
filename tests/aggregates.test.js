import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeDailySessions } from '../packages/db/stats.js';

test('zero sessions never divide by zero', () => {
  assert.deepEqual(summarizeDailySessions([]), { started: 0, finished: 0, average: 0 });
});

test('average tries counts only finished games', () => {
  const result = summarizeDailySessions([
    { won: true, tries: 3 },
    { won: true, tries: 5 },
    { won: false, tries: 2 },
  ]);
  assert.deepEqual(result, { started: 3, finished: 2, average: 4 });
});
