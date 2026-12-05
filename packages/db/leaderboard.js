import { db } from './index.js';

/**
 * Fetch all userIds who have ever played in this guild (via UserGuild).
 * @param {string} guildId
 * @returns {Promise<string[]>}
 */
export async function getGuildUserIds(guildId) {
  const rows = await db.userGuild.findMany({
    where: { guildId },
    select: { userId: true },
  });
  return rows.map((r) => r.userId);
}

/**
 * Compute per-user aggregate stats from sessions. Uses denormalized `tries`.
 */
function aggregateUserStats(sessions) {
  const map = {};
  for (const s of sessions) {
    if (!map[s.userId]) {
      map[s.userId] = {
        gamesPlayed: 0,
        wins: 0,
        totalFinishedTries: 0,
        finishedGames: 0,
        totalUnfinishedTries: 0,
        unfinishedGames: 0,
        bestTries: Infinity,
        worstTries: -1,
      };
    }
    const agg = map[s.userId];
    agg.gamesPlayed++;
    if (s.won) {
      agg.wins++;
      agg.finishedGames++;
      agg.totalFinishedTries += s.tries;
      if (s.tries < agg.bestTries) agg.bestTries = s.tries;
      if (s.tries > agg.worstTries) agg.worstTries = s.tries;
    } else {
      agg.unfinishedGames++;
      agg.totalUnfinishedTries += s.tries;
    }
  }
  for (const uid of Object.keys(map)) {
    const a = map[uid];
    if (a.bestTries === Infinity) a.bestTries = 0;
    if (a.worstTries === -1) a.worstTries = 0;
    a.avgTries = a.finishedGames > 0 ? a.totalFinishedTries / a.finishedGames : 0;
    a.avgTriesBeforeStop = a.unfinishedGames > 0 ? a.totalUnfinishedTries / a.unfinishedGames : 0;
  }
  return map;
}

const pad2 = (value) => String(value).padStart(2, '0');

/**
 * Resolve a `YYYY-MM` / `YYYY-MM-DD` month key to an inclusive date range.
 * The key is parsed as text on purpose: `new Date('2026-11-01')` is UTC
 * midnight, so `getMonth()` reads the previous month on servers west of UTC.
 * @param {string} [dateStr]
 * @returns {{ first: string, last: string }}
 */
function getMonthRange(dateStr) {
  const match = /^(\d{4})-(\d{2})/.exec(typeof dateStr === 'string' ? dateStr : '');
  const now = new Date();
  let year = match ? Number(match[1]) : now.getUTCFullYear();
  let month = match ? Number(match[2]) : now.getUTCMonth() + 1;
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    year = now.getUTCFullYear();
    month = now.getUTCMonth() + 1;
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    first: `${year}-${pad2(month)}-01`,
    last: `${year}-${pad2(month)}-${pad2(lastDay)}`,
  };
}

/** Today's calendar date in UTC, matching how sessions are dated. */
export function getTodayDateString() {
  return new Date().toISOString().split('T')[0];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** True when `newer` is exactly the calendar day after `older`. */
function isConsecutiveDay(newer, older) {
  const a = Date.parse(`${newer}T00:00:00Z`);
  const b = Date.parse(`${older}T00:00:00Z`);
  return Number.isFinite(a) && Number.isFinite(b) && a - b === DAY_MS;
}

/** True when a date is today or yesterday (UTC), i.e. a streak can still be live. */
function isRecentDate(dateStr) {
  const today = getTodayDateString();
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - DAY_MS).toISOString().split('T')[0];
  return dateStr === today || dateStr === yesterday;
}

/**
 * Compute current/max streaks from a map of date -> won. A streak only
 * continues across consecutive calendar days, so a skipped day ends it.
 * @param {Map<string, boolean>} resultsByDate
 * @returns {{ currentStreak: number, maxStreak: number }}
 */
export function computeStreaks(resultsByDate) {
  const dates = [...resultsByDate.keys()].sort().reverse();

  let maxStreak = 0;
  let run = 0;
  for (let i = 0; i < dates.length; i++) {
    if (!resultsByDate.get(dates[i])) {
      run = 0;
      continue;
    }
    run = i > 0 && isConsecutiveDay(dates[i - 1], dates[i]) ? run + 1 : 1;
    if (run > maxStreak) maxStreak = run;
  }

  let currentStreak = 0;
  for (let i = 0; i < dates.length; i++) {
    if (!resultsByDate.get(dates[i])) break;
    if (i > 0 && !isConsecutiveDay(dates[i - 1], dates[i])) break;
    currentStreak++;
  }

  return { currentStreak, maxStreak };
}

/**
 * Rank entries: most wins first, then fewest average tries (winners) or
 * fewest tries before giving up (players without a win).
 */
function compareLeaderboardEntries(a, b) {
  if (a.wins !== b.wins) return b.wins - a.wins;
  if (a.wins > 0 && a.avgTries !== b.avgTries) return a.avgTries - b.avgTries;
  if (a.wins === 0 && a.avgTriesBeforeStop !== b.avgTriesBeforeStop) {
    return a.avgTriesBeforeStop - b.avgTriesBeforeStop;
  }
  if (a.gamesPlayed !== b.gamesPlayed) return b.gamesPlayed - a.gamesPlayed;
  return a.userId.localeCompare(b.userId);
}

/**
 * Get leaderboard for a guild. Queries UserGuild for all userIds, then
 * aggregates only the sessions that were actually played in this guild.
 * @param {string} guildId
 * @param {'daily'|'monthly'|'all'} period
 * @param {string} [dateStr] - YYYY-MM-DD for daily, YYYY-MM(-DD) for monthly
 * @returns {Promise<Array>} Ranked entries
 */
export async function getLeaderboard(guildId, period, dateStr) {
  const userIds = await getGuildUserIds(guildId);
  if (userIds.length === 0) return [];

  // Sessions are unique per user/date, so guildId records where that day's
  // game was played. Without it, a member's game in another server would be
  // counted on this server's leaderboard too.
  const where = { guildId, userId: { in: userIds } };

  if (period === 'daily') {
    where.date =
      typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
        ? dateStr
        : getTodayDateString();
  } else if (period === 'monthly') {
    const { first, last } = getMonthRange(dateStr);
    where.date = { gte: first, lte: last };
  }

  const sessions = await db.session.findMany({
    where,
    select: { userId: true, won: true, tries: true, date: true },
  });

  // Today's game is still open, so an unsolved session for today is not a loss
  // (or a played game) on the board until the day is over. Solved sessions
  // still count right away.
  const today = getTodayDateString();
  const counted = sessions.filter((s) => s.won || s.date !== today);

  const aggMap = aggregateUserStats(counted);

  return Object.entries(aggMap)
    .map(([userId, stats]) => ({ userId, ...stats }))
    .sort(compareLeaderboardEntries)
    .map((entry, i) => ({ ...entry, rank: i + 1 }));
}

/**
 * Compute per-user stats history with sorting.
 * @param {string} userId - Discord user ID
 * @param {string} [sortBy] - Sort field
 * @param {'asc'|'desc'} [order] - Sort order
 * @param {number} [limit] - Max results
 * @returns {Promise<Object>} Stats summary and session list
 */
export async function getUserStats(userId, sortBy = 'date', order = 'desc', limit = 50) {
  const sessions = await db.session.findMany({
    where: { userId },
    orderBy: { date: 'desc' },
    select: { date: true, won: true, tries: true },
  });

  // Compute aggregate — uses denormalized tries, no JSON parsing.
  // Today's unsolved session stays "Ongoing" in the history, so it is left out
  // of the totals instead of counting as a forgotten game.
  const today = getTodayDateString();
  const counted = sessions.filter((s) => s.won || s.date !== today);
  const finished = counted.filter((s) => s.won);
  const unfinished = counted.filter((s) => !s.won);
  const totalFinished = finished.length;
  const totalFinishedTries = finished.reduce((sum, s) => sum + s.tries, 0);
  const totalUnfinished = unfinished.length;
  const totalUnfinishedTries = unfinished.reduce((sum, s) => sum + s.tries, 0);

  const stats = {
    gamesPlayed: counted.length,
    wins: totalFinished,
    gamesForgot: totalUnfinished,
    avgTries: totalFinished > 0 ? totalFinishedTries / totalFinished : 0,
    fewestTries: finished.length > 0 ? Math.min(...finished.map((s) => s.tries)) : 0,
    mostTries: finished.length > 0 ? Math.max(...finished.map((s) => s.tries)) : 0,
    avgTriesBeforeStop: totalUnfinished > 0 ? totalUnfinishedTries / totalUnfinished : 0,
    currentStreak: 0,
    maxStreak: 0,
  };

  // Derive streaks from the session history. Reading the stored User counters
  // instead could show a stale "current streak" after a skipped day (the row
  // is only refreshed on the next save) or an inflated historical maximum.
  const resultsByDate = new Map();
  for (const session of sessions) {
    resultsByDate.set(session.date, session.won === true);
  }
  const { currentStreak, maxStreak } = computeStreaks(resultsByDate);
  const latestDate = [...resultsByDate.keys()].sort().pop();
  stats.maxStreak = maxStreak;
  stats.currentStreak = latestDate && isRecentDate(latestDate) ? currentStreak : 0;

  // Sort sessions
  const sortFieldMap = { date: 'date', tries: 'tries', won: 'won' };
  const field = sortFieldMap[sortBy] || 'date';
  const dir = order === 'asc' ? 1 : -1;
  sessions.sort((a, b) => {
    const va = a[field] ?? 0;
    const vb = b[field] ?? 0;
    if (va < vb) return -1 * dir;
    if (va > vb) return 1 * dir;
    return a.date < b.date ? 1 : -1;
  });

  // `slice(0, NaN)` silently returns an empty list, so guard the limit.
  const parsedLimit = Number(limit);
  const max =
    Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(Math.trunc(parsedLimit), 500) : 50;

  const limited = sessions.slice(0, max);

  return { stats, sessions: limited };
}
