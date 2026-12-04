import test from 'node:test';
import assert from 'node:assert/strict';
import { WORDS } from '../apps/web/public/words.js';
import {
  getDateNumberForUtcDateString,
  dateNumberToUtcDateString,
} from '../apps/web/public/dates.js';
import { getWordForUserOnUtcDate, getYesterdayWordForUser } from '../apps/web/utils/prng.js';

test('same user and date always produce the same word', () => {
  assert.equal(
    getWordForUserOnUtcDate('seed-a', '2026-12-02'),
    getWordForUserOnUtcDate('seed-a', '2026-12-02'),
  );
});

test('different users get different words for the same date', () => {
  assert.notEqual(
    getWordForUserOnUtcDate('seed-a', '2026-12-02'),
    getWordForUserOnUtcDate('seed-b', '2026-12-02'),
  );
});

test('yesterday word uses the previous UTC calendar day', () => {
  const now = new Date('2026-12-03T05:00:00Z');
  assert.deepEqual(getYesterdayWordForUser('seed-a', now), {
    date: '2026-12-02',
    word: getWordForUserOnUtcDate('seed-a', '2026-12-02'),
  });
});

test('one full cycle uses every word exactly once', () => {
  const base = getDateNumberForUtcDateString('2023-02-18');
  const seen = new Set();
  for (let i = 0; i < WORDS.length; i++) {
    seen.add(getWordForUserOnUtcDate('seed-a', dateNumberToUtcDateString(base + i)));
  }
  assert.equal(seen.size, WORDS.length);
});
