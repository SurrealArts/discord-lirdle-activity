/**
 * Formats daily aggregates for display. A day with no started games has no
 * meaningful percentage, so it renders as an en dash instead of NaN.
 * @param {{ started?: number, finished?: number, average?: number }} [stats] - Daily aggregates
 * @returns {{ finishedPct: string, avgTries: string }} Display strings
 */
export function formatDailyStats({ started = 0, finished = 0, average = 0 } = {}) {
  if (!started) return { finishedPct: '–', avgTries: '–' };
  const finishedPct = `${Math.round((finished / started) * 100)}%`;
  const avgTries = finished > 0 ? average.toFixed(2) : '–';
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
  if (!dailyStats?.started) return `Yesterday (${date}): ${wordData.word}\nno games recorded.`;
  const { finishedPct, avgTries } = formatDailyStats(dailyStats);
  return [
    `Yesterday (${date}): ${wordData.word}`,
    `${finishedPct} finished`,
    `global average ${avgTries} tries`,
  ].join('\n');
}

/**
 * Splits the yesterday line around the player's word so the caller can style
 * the word in place (the hint box shows it green and uppercase) while keeping
 * it inside the sentence.
 * @param {{ date: string, word: string | null } | null} wordData - Yesterday word payload
 * @param {{ started: number, finished: number, average: number }} dailyStats - That day's aggregates
 * @returns {{ before: string, word: string | null, after: string }} Text before the word, the uppercase word, and the text after it
 */
export function splitYesterdayLine(wordData, dailyStats) {
  const line = formatYesterdayLine(wordData, dailyStats);
  if (!wordData?.word) return { before: line, word: null, after: '' };
  const index = line.indexOf(wordData.word);
  const word = wordData.word.toUpperCase();
  if (index === -1) return { before: line, word: null, after: '' };
  return {
    before: line.slice(0, index),
    word,
    after: line.slice(index + wordData.word.length),
  };
}
