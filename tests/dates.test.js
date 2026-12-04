import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getDateNumber,
  getDateNumberForUtcDateString,
  getUtcDateString,
  getYesterdayUtcDateString,
  dateNumberToUtcDateString,
  isBeforeTodayUtc,
} from '../apps/web/public/dates.js';

test('epoch day is 20230218', () => {
  assert.equal(getDateNumber(new Date('2023-02-18T12:00:00Z')), 20230218);
});

test('day counter advances across month, year, and leap-day boundaries', () => {
  assert.equal(getDateNumber(new Date('2023-03-01T00:00:00Z')), 20230229);
  assert.equal(
    getDateNumber(new Date('2024-02-29T00:00:00Z')),
    getDateNumber(new Date('2024-02-28T00:00:00Z')) + 1,
  );
  assert.equal(
    getDateNumber(new Date('2027-01-01T00:00:00Z')),
    getDateNumber(new Date('2026-12-31T00:00:00Z')) + 1,
  );
});

test('yesterday is the previous UTC calendar day across New Year', () => {
  assert.equal(getYesterdayUtcDateString(new Date('2027-01-01T00:30:00Z')), '2026-12-31');
  assert.equal(getYesterdayUtcDateString(new Date('2024-03-01T23:59:59Z')), '2024-02-29');
});

test('date string and date number round-trip', () => {
  const n = getDateNumberForUtcDateString('2024-02-29');
  assert.equal(dateNumberToUtcDateString(n), '2024-02-29');
});

test('invalid calendar dates are rejected', () => {
  assert.throws(() => getDateNumberForUtcDateString('2026-02-30'), /Invalid UTC date/);
  assert.throws(() => getDateNumberForUtcDateString('2026-13-01'), /Invalid UTC date/);
});

test('isBeforeTodayUtc compares UTC calendar dates as strings', () => {
  const now = new Date('2026-12-03T05:00:00Z');
  assert.equal(isBeforeTodayUtc('2026-12-02', now), true);
  assert.equal(isBeforeTodayUtc('2026-12-03', now), false);
  assert.equal(isBeforeTodayUtc('2026-12-04', now), false);
  assert.equal(isBeforeTodayUtc('2026-02-30', now), false);
  assert.equal(isBeforeTodayUtc('not-a-date', now), false);
  assert.equal(getUtcDateString(now), '2026-12-03');
});

test('only strictly past dates are viewable', () => {
  const now = new Date('2026-12-03T05:00:00Z');
  assert.equal(isBeforeTodayUtc('2026-12-02', now), true);
  assert.equal(isBeforeTodayUtc('2026-12-03', now), false);
  assert.equal(isBeforeTodayUtc('2027-01-01', now), false);
});
