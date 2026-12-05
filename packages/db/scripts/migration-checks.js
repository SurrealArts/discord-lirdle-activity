/**
 * Normalize a boolean as SQLite, pgloader, and PostgreSQL may each spell it.
 * @param {unknown} value - Candidate value
 * @returns {boolean} The boolean value
 * @throws {TypeError} When the value is not a recognizable boolean
 */
export function toBoolean(value) {
  if (value === true || value === 1 || value === '1' || value === 'true' || value === 't') {
    return true;
  }
  if (value === false || value === 0 || value === '0' || value === 'false' || value === 'f') {
    return false;
  }
  throw new TypeError(`Cannot convert ${String(value)} to boolean`);
}

/**
 * Normalize a timestamp so SQLite text, epoch numbers, and PostgreSQL Date
 * values can be compared as one UTC instant.
 * @param {unknown} value - Candidate timestamp
 * @returns {string | null} UTC ISO string, or null for a missing value
 * @throws {TypeError} When the value is not a valid date
 */
export function toIsoTimestamp(value) {
  if (value === null || value === undefined) return null;

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError(`Cannot convert ${String(value)} to a timestamp`);
  }
  return date.toISOString();
}

/**
 * Reduce a session row from either database to the fields the migration
 * promises to preserve.
 * @param {Record<string, unknown>} row - Raw session row
 * @returns {{ id: string, userId: string, guildId: string | null, date: string, tries: number, won: boolean, completedAt: string | null, updatedAt: string | null }} Normalized row
 */
export function normalizeSessionRow(row) {
  return {
    id: String(row.id),
    userId: String(row.userId),
    guildId: row.guildId ?? null,
    date: String(row.date),
    tries: Number(row.tries),
    won: toBoolean(row.won),
    completedAt: toIsoTimestamp(row.completedAt),
    updatedAt: toIsoTimestamp(row.updatedAt),
  };
}
