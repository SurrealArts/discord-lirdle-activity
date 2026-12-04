import { getYesterdayUtcDateString } from '../public/dates.js';
import { getYesterdayWordForUser } from './prng.js';

/**
 * Builds the authenticated user's yesterday-word payload. A user with no row has
 * no seed, so the word is null and the client hides the line.
 * @param {{ seed: string } | null} user - The user row, or null when none exists
 * @param {Date} [now] - Reference date (default: now)
 * @returns {{ success: true, date: string, word: string | null }} The payload
 */
export function buildYesterdayResponse(user, now = new Date()) {
  if (!user) {
    return { success: true, date: getYesterdayUtcDateString(now), word: null };
  }
  return { success: true, ...getYesterdayWordForUser(user.seed, now) };
}
