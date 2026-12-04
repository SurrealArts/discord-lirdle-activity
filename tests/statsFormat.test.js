import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDailyStats,
  formatYesterdayLine,
  splitYesterdayLine,
} from '../apps/web/public/statsFormat.js';

test('zero-started day formats as dashes', () => {
  assert.deepEqual(formatDailyStats({ started: 0, finished: 0, average: 0 }), {
    finishedPct: '–',
    avgTries: '–',
  });
});

test('percent and average are rounded for display', () => {
  assert.deepEqual(formatDailyStats({ started: 4, finished: 3, average: 4.333 }), {
    finishedPct: '75%',
    avgTries: '4.33',
  });
});

test('finished but zero average shows a dash', () => {
  assert.deepEqual(formatDailyStats({ started: 2, finished: 0, average: 0 }), {
    finishedPct: '0%',
    avgTries: '–',
  });
});

test('yesterday line handles a user with no word', () => {
  assert.equal(
    formatYesterdayLine(
      { date: '2026-12-02', word: null },
      { started: 0, finished: 0, average: 0 },
    ),
    'No Lirdle played on 2026-12-02.',
  );
});

test('yesterday line handles a recorded word with zero games', () => {
  assert.equal(
    formatYesterdayLine(
      { date: '2026-12-02', word: 'CRANE' },
      { started: 0, finished: 0, average: 0 },
    ),
    'Yesterday (2026-12-02): CRANE — no games recorded.',
  );
});

test('split line isolates an uppercase word between the sentence parts', () => {
  assert.deepEqual(
    splitYesterdayLine(
      { date: '2026-12-02', word: 'crane' },
      { started: 0, finished: 0, average: 0 },
    ),
    { before: 'Yesterday (2026-12-02): ', word: 'CRANE', after: ' — no games recorded.' },
  );
});

test('split line keeps a wordless line whole', () => {
  assert.deepEqual(
    splitYesterdayLine({ date: '2026-12-02', word: null }, { started: 0, finished: 0, average: 0 }),
    { before: 'No Lirdle played on 2026-12-02.', word: null, after: '' },
  );
});

test('yesterday line includes percent and average', () => {
  assert.equal(
    formatYesterdayLine(
      { date: '2026-12-02', word: 'CRANE' },
      { started: 4, finished: 3, average: 4.333 },
    ),
    'Yesterday (2026-12-02): CRANE — 75% finished, avg 4.33 tries',
  );
});
