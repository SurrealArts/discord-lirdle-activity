import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSessionGuesses } from '../packages/db/stats.js';

test('malformed guesses become an empty object', () => {
  assert.deepEqual(parseSessionGuesses('not json'), {});
  assert.deepEqual(parseSessionGuesses(null), {});
  assert.deepEqual(parseSessionGuesses('[]'), {});
});

test('valid guesses are returned as an object', () => {
  assert.deepEqual(parseSessionGuesses('{"guessWords":["CRANE"],"scores":[[2,2,2,2,2]]}'), {
    guessWords: ['CRANE'],
    scores: [[2, 2, 2, 2, 2]],
  });
});
