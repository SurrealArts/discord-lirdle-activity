/**
 * Summarizes one day's sessions into the public stats shape. Only finished
 * games (won) contribute tries, so a day of losses cannot skew the average.
 * @param {Array<{ won: boolean, tries: number }>} sessions - Sessions for one UTC date
 * @returns {{ started: number, finished: number, average: number }} Daily totals
 */
export function summarizeDailySessions(sessions) {
  const started = sessions.length;
  const finishedSessions = sessions.filter((s) => s.won === true);
  const finished = finishedSessions.length;
  const totalTries = finishedSessions.reduce((sum, s) => sum + (s.tries || 0), 0);
  return { started, finished, average: finished > 0 ? totalTries / finished : 0 };
}

/**
 * Parses a stored guesses blob. Legacy rows may hold anything, so a bad blob
 * renders an empty board instead of throwing.
 * @param {unknown} raw - The stored Session.guesses value
 * @returns {object} The parsed guesses object, or an empty object
 */
export function parseSessionGuesses(raw) {
  if (typeof raw !== 'string' || raw.length === 0) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}
