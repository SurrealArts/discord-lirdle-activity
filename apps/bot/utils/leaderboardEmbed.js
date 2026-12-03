import { EmbedBuilder } from 'discord.js';

const MEDALS = ['🥇', '🥈', '🥉'];
const MAX_ROWS = 20;
// Each member lookup is a REST round trip; a small parallel window keeps a
// large guild quick without hammering the route.
const MEMBER_FETCH_CONCURRENCY = 10;
// Names and avatars change rarely, so remember them for a while; a dashboard or
// a leaderboard re-render then only looks up players it has not seen.
const IDENTITY_CACHE_TTL_MS = 10 * 60 * 1000;
const IDENTITY_CACHE_MAX = 5_000;
/** @type {Map<string, {identity: {username: string, avatarUrl: string|null}, expiresAt: number}>} */
const identityCache = new Map();

const TITLES = {
  daily: '📊 Daily Leaderboard',
  monthly: '📊 Monthly Leaderboard',
  all: '📊 All-Time Leaderboard',
};

/** Format a tries value without trailing `.0` noise. */
export function formatTries(value) {
  if (!Number.isFinite(value) || value <= 0) return '-';
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/** "November 17, 2026" from "2026-11-17". */
export function formatDateLabel(dateStr) {
  const date = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return dateStr;
  return date.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** "November 2026" from "2026-11-01". */
export function formatMonthLabel(dateStr) {
  const date = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return dateStr;
  return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** Embed title for a period, optionally with a date label. */
export function leaderboardTitle(period, dateLabel) {
  const base = TITLES[period] || '📊 Leaderboard';
  return dateLabel ? `${base} — ${dateLabel}` : base;
}

/**
 * Run a task for every item with at most `limit` in flight.
 * @param {Array} items
 * @param {number} limit
 * @param {(item: any) => Promise<void>} task
 */
async function forEachLimited(items, limit, task) {
  for (let i = 0; i < items.length; i += limit) {
    await Promise.all(items.slice(i, i + limit).map(task));
  }
}

/**
 * Resolve guild members one id at a time. The bulk user-id fetch is a single
 * gateway request that fails as a whole for one departed member (or without the
 * Guild Members intent), which used to wipe out every name and avatar at once;
 * per id, a missing member only costs its own lookup.
 * @param {import('discord.js').Guild} guild
 * @param {string[]} userIds
 * @returns {Promise<Map<string, import('discord.js').GuildMember>>}
 */
async function fetchMemberMap(guild, userIds) {
  const map = new Map();
  const ids = [...new Set(userIds.filter(Boolean))];
  await forEachLimited(ids, MEMBER_FETCH_CONCURRENCY, async (id) => {
    const member = await guild.members.fetch(id).catch(() => null);
    if (member) map.set(id, member);
  });
  return map;
}

/** @param {import('discord.js').User} user */
const toIdentity = (user) => ({
  username: user.username,
  avatarUrl: user.displayAvatarURL({ extension: 'png', size: 128 }),
});

/**
 * @param {string} userId
 * @returns {{username: string, avatarUrl: string|null}|null}
 */
function cachedIdentity(userId) {
  const entry = identityCache.get(userId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    identityCache.delete(userId);
    return null;
  }
  return entry.identity;
}

/**
 * Only real Discord accounts are cached: the id-prefix fallback must stay a
 * per-call guess, so an id Discord failed to return gets retried next time.
 * @param {string} userId
 * @param {{username: string, avatarUrl: string|null}} identity
 */
function rememberIdentity(userId, identity) {
  identityCache.delete(userId);
  identityCache.set(userId, { identity, expiresAt: Date.now() + IDENTITY_CACHE_TTL_MS });
  if (identityCache.size > IDENTITY_CACHE_MAX) {
    identityCache.delete(identityCache.keys().next().value);
  }
}

/**
 * Name and avatar for every id, ready to draw. Guild member data is preferred;
 * a departed member still has a Discord account, so the account itself is used
 * instead of a default avatar or an id prefix. The id prefix only remains for
 * an id Discord knows nothing about. Recently resolved players come from the
 * in-process cache instead of another round trip.
 * @param {import('discord.js').Guild} guild
 * @param {string[]} userIds
 * @returns {Promise<Map<string, {username: string, avatarUrl: string|null}>>}
 */
export async function resolvePlayerIdentities(guild, userIds) {
  const identities = new Map();
  const pending = [];

  for (const id of new Set(userIds.filter(Boolean))) {
    const cached = cachedIdentity(id);
    if (cached) identities.set(id, cached);
    else pending.push(id);
  }

  if (pending.length === 0) return identities;

  const members = await fetchMemberMap(guild, pending);
  const missing = [];

  for (const id of pending) {
    const member = members.get(id);
    if (!member) {
      missing.push(id);
      continue;
    }
    const identity = toIdentity(member.user);
    identities.set(id, identity);
    rememberIdentity(id, identity);
  }

  // A departed member still has a Discord account: prefer its name and avatar
  // over the id prefix.
  await forEachLimited(missing, MEMBER_FETCH_CONCURRENCY, async (id) => {
    const user = await guild.client.users.fetch(id).catch(() => null);
    const identity = user ? toIdentity(user) : { username: id.slice(0, 8), avatarUrl: null };
    identities.set(id, identity);
    if (user) rememberIdentity(id, identity);
  });

  return identities;
}

/**
 * @param {import('discord.js').Guild} guild
 * @param {string[]} userIds
 * @returns {Promise<Map<string, string>>} userId -> username
 */
export async function fetchUsernameMap(guild, userIds) {
  const identities = await resolvePlayerIdentities(guild, userIds);
  return new Map([...identities].map(([id, identity]) => [id, identity.username]));
}

function formatRow(entry, index, period, usernameMap, ping) {
  const username = usernameMap.get(entry.userId) || entry.userId.slice(0, 8);
  const name = ping ? `<@${entry.userId}>` : `**${username}**`;
  // Only players who actually won can take a medal, so an unfinished player
  // never sits on the podium just because nobody solved the puzzle.
  const medal = index < 3 && entry.wins > 0 ? MEDALS[index] : `${index + 1}.`;

  if (period === 'daily') {
    if (entry.wins > 0) {
      const tries = formatTries(entry.avgTries);
      return `${medal} ${name} — ${tries} ${tries === '1' ? 'try' : 'tries'} ✅`;
    }
    const tries = formatTries(entry.avgTriesBeforeStop);
    return `${medal} ${name} — ${tries} ${tries === '1' ? 'try' : 'tries'} (unfinished)`;
  }

  if (entry.wins > 0) {
    const winRate = Math.round((entry.wins / entry.gamesPlayed) * 100);
    return (
      `${medal} ${name} — ${entry.wins} win${entry.wins === 1 ? '' : 's'}` +
      ` · avg ${formatTries(entry.avgTries)} tries · ${winRate}% win rate`
    );
  }

  return `${medal} ${name} — ${entry.gamesPlayed} game${entry.gamesPlayed === 1 ? '' : 's'} · no wins yet`;
}

/**
 * Build the leaderboard embed shared by the slash command and the cron posts.
 * Using an embed keeps long leaderboards under Discord's 2000-character
 * message limit (a 20-row plain-content post could exceed it and fail).
 * @param {Object} options
 * @param {'daily'|'monthly'|'all'} options.period
 * @param {Array} options.entries - Ranked entries from getLeaderboard
 * @param {Map<string, string>} options.usernameMap
 * @param {string} [options.dateLabel]
 * @param {boolean} [options.ping]
 * @returns {EmbedBuilder}
 */
export function buildLeaderboardEmbed({ period, entries, usernameMap, dateLabel, ping = false }) {
  const shown = Math.min(entries.length, MAX_ROWS);
  const rows = [];
  for (let i = 0; i < shown; i++) {
    rows.push(formatRow(entries[i], i, period, usernameMap, ping));
  }
  if (entries.length > MAX_ROWS) {
    rows.push(`\n*...and ${entries.length - MAX_ROWS} more players*`);
  }

  const solvers = entries.filter((entry) => entry.wins > 0).length;
  const summary =
    period === 'daily'
      ? `**${solvers} of ${entries.length} ${entries.length === 1 ? 'player' : 'players'} solved it.**`
      : `**${solvers} ${solvers === 1 ? 'player has' : 'players have'} won at least one game.**`;

  return new EmbedBuilder()
    .setColor(period === 'all' ? '#f59e0b' : '#32b827')
    .setTitle(leaderboardTitle(period, dateLabel))
    .setDescription(`${summary}\n\n${rows.join('\n')}`)
    .setFooter({ text: `Lirdle • ${entries.length} player${entries.length === 1 ? '' : 's'}` });
}
