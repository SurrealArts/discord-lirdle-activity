import { EmbedBuilder } from 'discord.js';

const MEDALS = ['🥇', '🥈', '🥉'];
const MAX_ROWS = 20;
const MEMBER_FETCH_CHUNK = 100;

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
 * Resolve guild members in batches. Discord caps a user-id member fetch at
 * 100 ids, so a large guild used to fail the whole lookup.
 * @param {import('discord.js').Guild} guild
 * @param {string[]} userIds
 * @returns {Promise<Map<string, import('discord.js').GuildMember>>}
 */
export async function fetchMemberMap(guild, userIds) {
  const map = new Map();
  const ids = [...new Set(userIds.filter(Boolean))];
  for (let i = 0; i < ids.length; i += MEMBER_FETCH_CHUNK) {
    try {
      const members = await guild.members.fetch({ user: ids.slice(i, i + MEMBER_FETCH_CHUNK) });
      for (const [id, member] of members) map.set(id, member);
    } catch {
      // Fall back to user ids for this batch.
    }
  }
  return map;
}

/**
 * @param {import('discord.js').Guild} guild
 * @param {string[]} userIds
 * @returns {Promise<Map<string, string>>} userId -> username
 */
export async function fetchUsernameMap(guild, userIds) {
  const users = new Map();
  const members = await fetchMemberMap(guild, userIds);
  for (const [id, member] of members) users.set(id, member.user.username);
  return users;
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
