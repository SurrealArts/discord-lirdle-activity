import test from 'node:test';
import assert from 'node:assert/strict';
import { buildYesterdayResponse } from '../apps/web/utils/yesterday.js';
import { getYesterdayWordForUser } from '../apps/web/utils/prng.js';

const now = new Date('2026-12-03T05:00:00Z');

test('a user without a row gets a null word', () => {
  assert.deepEqual(buildYesterdayResponse(null, now), {
    success: true,
    date: '2026-12-02',
    word: null,
  });
});

test('an existing user gets their own yesterday word', () => {
  const response = buildYesterdayResponse({ seed: 'seed-a' }, now);
  assert.equal(response.date, '2026-12-02');
  assert.equal(response.word, getYesterdayWordForUser('seed-a', now).word);
});
