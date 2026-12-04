import test from 'node:test';
import assert from 'node:assert/strict';
import { toBoolean, toIsoTimestamp, normalizeSessionRow } from '../scripts/migration-checks.js';

test('toBoolean accepts SQLite integers, PostgreSQL text, and booleans', () => {
  assert.equal(toBoolean(1), true);
  assert.equal(toBoolean('0'), false);
  assert.equal(toBoolean('t'), true);
  assert.equal(toBoolean(false), false);
  assert.throws(() => toBoolean('yes'), TypeError);
});

test('toIsoTimestamp normalizes to UTC and keeps nulls', () => {
  assert.equal(toIsoTimestamp(null), null);
  assert.equal(toIsoTimestamp('2026-12-03T10:00:00Z'), '2026-12-03T10:00:00.000Z');
  assert.equal(toIsoTimestamp(new Date('2026-12-03T10:00:00Z')), '2026-12-03T10:00:00.000Z');
  assert.throws(() => toIsoTimestamp('not-a-date'), TypeError);
});

test('normalizeSessionRow keeps ids and dates and converts tries, won, timestamps', () => {
  const normalized = normalizeSessionRow({
    id: 'session-1',
    userId: 'user-1',
    guildId: undefined,
    date: '2026-12-02',
    tries: '4',
    won: 1,
    completedAt: '2026-12-02T09:30:00.000Z',
    updatedAt: '2026-12-02T09:31:00.000Z',
  });

  assert.deepEqual(normalized, {
    id: 'session-1',
    userId: 'user-1',
    guildId: null,
    date: '2026-12-02',
    tries: 4,
    won: true,
    completedAt: '2026-12-02T09:30:00.000Z',
    updatedAt: '2026-12-02T09:31:00.000Z',
  });
});
