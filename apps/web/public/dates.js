const EPOCH_DAY = 20230218;
const EPOCH_MS = Date.UTC(2023, 1, 18);
const MS_PER_DAY = 86_400_000;

/**
 * Returns the puzzle day number for a given UTC date. The day rolls over at
 * 00:00 UTC; local time is never used, so clients cannot disagree with the
 * server about which puzzle day a game belongs to.
 * @param {Date} [now] - Date to compute for (default: now)
 * @returns {number} YYYYMMDD + days since 2023-02-18
 */
export function getDateNumber(now = new Date()) {
  const utcMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const diff = utcMs - EPOCH_MS;
  return EPOCH_DAY + Math.floor(diff / MS_PER_DAY);
}

/**
 * Returns the UTC date string (YYYY-MM-DD) for a given date.
 * @param {Date} [date] - Date to format (default: now)
 * @returns {string} YYYY-MM-DD
 */
export function getUtcDateString(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

/**
 * Parses a UTC date string and returns the corresponding date number.
 * @param {string} dateStr - Date string in YYYY-MM-DD format
 * @returns {number} Date number
 * @throws {TypeError} If dateStr is not a valid UTC calendar date
 */
export function getDateNumberForUtcDateString(dateStr) {
  if (typeof dateStr !== 'string') {
    throw new TypeError(`Invalid UTC date: ${dateStr}`);
  }
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new TypeError(`Invalid UTC date: ${dateStr}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month, day));
  // Verify the parsed components round-trip to ensure it's a valid calendar date
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) {
    throw new TypeError(`Invalid UTC date: ${dateStr}`);
  }
  const utcMs = Date.UTC(year, month, day);
  const diff = utcMs - EPOCH_MS;
  return EPOCH_DAY + Math.floor(diff / MS_PER_DAY);
}

/**
 * Converts a date number back to a UTC date string.
 * @param {number} dateNumber - Date number (YYYYMMDD + days since epoch)
 * @returns {string} YYYY-MM-DD
 */
export function dateNumberToUtcDateString(dateNumber) {
  const days = dateNumber - EPOCH_DAY;
  const utcMs = EPOCH_MS + days * MS_PER_DAY;
  const date = new Date(utcMs);
  return date.toISOString().slice(0, 10);
}

/**
 * Returns yesterday's UTC date string.
 * @param {Date} [now] - Reference date (default: now)
 * @returns {string} YYYY-MM-DD
 */
export function getYesterdayUtcDateString(now = new Date()) {
  const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(todayMs - MS_PER_DAY).toISOString().slice(0, 10);
}

/**
 * Checks if a UTC date string is strictly before today (UTC).
 * @param {string} dateStr - Date string in YYYY-MM-DD format
 * @param {Date} [now] - Reference date (default: now)
 * @returns {boolean} true if dateStr < today (UTC), false otherwise (including invalid dates)
 */
export function isBeforeTodayUtc(dateStr, now = new Date()) {
  try {
    getDateNumberForUtcDateString(dateStr);
  } catch {
    return false;
  }
  return dateStr < getUtcDateString(now);
}
