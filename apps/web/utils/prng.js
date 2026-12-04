import { WORDS } from '../public/words.js';
import { getDateNumberForUtcDateString, getYesterdayUtcDateString } from '../public/dates.js';

export function xmur3(str) {
  for (var i = 0, h = 1779033703 ^ str.length; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return function () {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
}

export function mulberry32(a) {
  return function () {
    var t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates a unique, non-repeating target word for a specific user on a specific date.
 * @param {string} userSeed - The UUID seed from the database User model
 * @param {number} dateNumber - The date number (YYYYMMDD format relative to Lirdle epoch)
 * @returns {string} The target word
 */
export function getUniqueWordForUser(userSeed, dateNumber) {
  const seedGen = xmur3(userSeed);
  const rand = mulberry32(seedGen());
  const indices = Array.from({ length: WORDS.length }, (_, i) => i);

  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }

  const safeIndex = dateNumber % WORDS.length;
  return WORDS[indices[safeIndex]];
}

/**
 * Returns the user's target word for a UTC calendar date.
 * @param {string} userSeed - The UUID seed from the database User model
 * @param {string} dateStr - UTC calendar date in YYYY-MM-DD format
 * @returns {string} The target word
 * @throws {TypeError} If dateStr is not a valid UTC calendar date
 */
export function getWordForUserOnUtcDate(userSeed, dateStr) {
  return getUniqueWordForUser(userSeed, getDateNumberForUtcDateString(dateStr));
}

/**
 * Returns the user's target word for the previous UTC calendar day.
 * @param {string} userSeed - The UUID seed from the database User model
 * @param {Date} [now] - Reference date (default: now)
 * @returns {{ date: string, word: string }} The yesterday date and its word
 */
export function getYesterdayWordForUser(userSeed, now = new Date()) {
  const date = getYesterdayUtcDateString(now);
  return { date, word: getWordForUserOnUtcDate(userSeed, date) };
}

export function evaluateTrueScore(targetWord, guess) {
  const target = Array.from(targetWord);
  const myGuess = Array.from(guess);
  const scores = [0, 0, 0, 0, 0];

  for (let i = 0; i < 5; i++) {
    if (myGuess[i] === target[i]) {
      scores[i] = 2;
      myGuess[i] = target[i] = '#';
    }
  }
  for (let i = 0; i < 5; i++) {
    if (myGuess[i] === '#') continue;
    let letterPosition = target.indexOf(myGuess[i]);
    if (letterPosition !== -1) {
      scores[i] = 1;
      target[letterPosition] = '#';
    }
  }
  return scores;
}
