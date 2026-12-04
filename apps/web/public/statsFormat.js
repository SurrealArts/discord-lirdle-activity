/**
 * Formats daily aggregates for display. A day with no started games has no
 * meaningful percentage, so it renders as an en dash instead of NaN.
 * @param {{ started?: number, finished?: number, average?: number }} [stats] - Daily aggregates
 * @returns {{ finishedPct: string, avgTries: string }} Display strings
 */
export function formatDailyStats({ started = 0, finished = 0, average = 0 } = {}) {
  if (!started) return { finishedPct: '–', avgTries: '–' };
  const finishedPct = `${Math.round((finished / started) * 100)}%`;
  const avgTries = finished > 0 ? String(Math.round(average * 100) / 100) : '–';
  return { finishedPct, avgTries };
}

/**
 * Formats the yesterday row of the My Stats modal: the player's word plus that
 * day's global outcome, degrading to a plain sentence when either is missing.
 * @param {{ date: string, word: string | null } | null} wordData - Yesterday word payload
 * @param {{ started: number, finished: number, average: number }} dailyStats - That day's aggregates
 * @returns {string} The line to display
 */
export function formatYesterdayLine(wordData, dailyStats) {
  const date = wordData?.date ?? '';
  if (!wordData?.word) return `No Lirdle played on ${date}.`;
  if (!dailyStats?.started) return `Yesterday (${date}): ${wordData.word} — no games recorded.`;
  const { finishedPct, avgTries } = formatDailyStats(dailyStats);
  return `Yesterday (${date}): ${wordData.word} — ${finishedPct} finished, avg ${avgTries} tries`;
}
