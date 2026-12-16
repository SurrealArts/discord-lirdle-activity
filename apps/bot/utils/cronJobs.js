import cron from 'node-cron';
import { AttachmentBuilder, ButtonBuilder, ButtonStyle, ActionRowBuilder } from 'discord.js';
import { clog } from '@lirdle/logger';
import { generateGridDashboard } from './imageGenerator.js';
import {
  buildLeaderboardEmbed,
  fetchUsernameMap,
  resolvePlayerIdentities,
  formatDateLabel,
  formatMonthLabel,
} from './leaderboardEmbed.js';

const DAY_MS = 24 * 60 * 60 * 1000;

async function resolveLeaderboardChannel(guild, config) {
  const channelId = config.leaderboardChannelId || config.activeChannelId;
  if (!channelId) return null;
  try {
    return await guild.channels.fetch(channelId);
  } catch {
    return null;
  }
}

function createPlayNowRow() {
  const button = new ButtonBuilder()
    .setCustomId('play_now')
    .setLabel('Play Now!')
    .setStyle(ButtonStyle.Primary);
  return new ActionRowBuilder().addComponents(button);
}

/**
 * Build a player entry for the daily leaderboard dashboard. Only finished games
 * (`won === true`) receive `changes` and `isFinished: true` so truth boxes are
 * revealed for solved games and hidden for unfinished ones even after day-end.
 * @param {{ userId: string, guesses?: string|null, tries: number, won: boolean }} session
 * @param {{ username?: string, avatarUrl?: string|null }|undefined} identity
 */
export function buildDailyLeaderboardPlayer(session, identity) {
  let state = {};
  try {
    state = JSON.parse(session.guesses || '{}');
  } catch {
    // Malformed blob: fall back to denormalized tries.
  }
  const guessArray = Array.isArray(state.guessWords) ? state.guessWords : [];
  const won = session.won === true;
  return {
    userId: session.userId,
    username: identity?.username || session.userId.slice(0, 8),
    avatarUrl: identity?.avatarUrl ?? null,
    guessWords: guessArray,
    perceivedScores: Array.isArray(state.scores) ? state.scores : [],
    changes: won && Array.isArray(state.changes) ? state.changes : [],
    won,
    isFinished: won,
    tries: session.tries > 0 ? session.tries : guessArray.length,
  };
}

export async function runDailyLeaderboard(client, targetDateOverride = null) {
  clog(console.log, '[apps/bot/utils/cronJobs.js] Running Daily Leaderboard...');

  const { db } = await import('@lirdle/db');

  // A full day back always lands on yesterday's UTC date. The old one-hour
  // offset returned *today* when the script was run manually, posting an
  // incomplete leaderboard.
  const targetDate =
    targetDateOverride || new Date(Date.now() - DAY_MS).toISOString().split('T')[0];

  const configs = await db.guildConfig.findMany();

  for (const config of configs) {
    try {
      const guild = await client.guilds.fetch(config.guildId).catch(() => null);
      if (!guild) continue;

      const channel = await resolveLeaderboardChannel(guild, config);
      if (!channel) continue;

      const userIds = (
        await db.userGuild.findMany({
          where: { guildId: config.guildId },
          select: { userId: true },
        })
      ).map((r) => r.userId);

      if (userIds.length === 0) continue;

      const sessions = await db.session.findMany({
        where: { date: targetDate, guildId: config.guildId, userId: { in: userIds } },
        select: { userId: true, guesses: true, tries: true, won: true },
      });

      if (sessions.length === 0) continue;

      const identities = await resolvePlayerIdentities(
        guild,
        sessions.map((session) => session.userId),
      );

      const players = sessions.map((session) =>
        buildDailyLeaderboardPlayer(session, identities.get(session.userId)),
      );

      // Same ordering as getLeaderboard: winners first by fewest tries, then
      // unfinished players by fewest tries. Unfinished players used to be
      // sorted by *most* tries, which put the medal on the least successful
      // player when nobody solved the puzzle.
      players.sort((a, b) => {
        if (a.won !== b.won) return a.won ? -1 : 1;
        if (a.tries !== b.tries) return a.tries - b.tries;
        return a.username.localeCompare(b.username);
      });

      const usernameMap = new Map(players.map((player) => [player.userId, player.username]));
      const entries = players.map((player) => ({
        userId: player.userId,
        wins: player.won ? 1 : 0,
        gamesPlayed: 1,
        avgTries: player.tries,
        avgTriesBeforeStop: player.tries,
      }));

      const dateLabel = formatDateLabel(targetDate);
      const embed = buildLeaderboardEmbed({
        period: 'daily',
        entries,
        usernameMap,
        dateLabel,
        ping: config.leaderboardPing === true,
      }).setImage('attachment://daily-leaderboard.png');

      const imageBuffer = await generateGridDashboard(players, dateLabel);
      const attachment = new AttachmentBuilder(imageBuffer, { name: 'daily-leaderboard.png' });

      await channel.send({
        embeds: [embed],
        files: [attachment],
        components: [createPlayNowRow()],
      });
    } catch (err) {
      clog(
        console.error,
        `[apps/bot/utils/cronJobs.js] Error processing guild ${config.guildId}:`,
        err,
      );
    }
  }
}

export async function runMonthlyLeaderboard(client, yearMonthOverride = null) {
  clog(console.log, '[apps/bot/utils/cronJobs.js] Running Monthly Leaderboard...');

  const { db } = await import('@lirdle/db');
  const { getLeaderboard } = await import('@lirdle/db/leaderboard.js');

  let yearMonth;
  if (yearMonthOverride) {
    yearMonth = yearMonthOverride;
  } else {
    const now = new Date();
    const prevMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const year = prevMonth.getUTCFullYear();
    const month = String(prevMonth.getUTCMonth() + 1).padStart(2, '0');
    yearMonth = `${year}-${month}`;
  }

  const configs = await db.guildConfig.findMany({
    where: { monthlyStatsEnabled: true },
  });

  for (const config of configs) {
    try {
      const guild = await client.guilds.fetch(config.guildId).catch(() => null);
      if (!guild) continue;

      const channel = await resolveLeaderboardChannel(guild, config);
      if (!channel) continue;

      const entries = await getLeaderboard(config.guildId, 'monthly', `${yearMonth}-01`);
      if (entries.length === 0) continue;

      const usernameMap = await fetchUsernameMap(
        guild,
        entries.map((entry) => entry.userId),
      );

      const embed = buildLeaderboardEmbed({
        period: 'monthly',
        entries,
        usernameMap,
        dateLabel: formatMonthLabel(`${yearMonth}-01`),
        ping: config.leaderboardPing === true,
      });

      await channel.send({ embeds: [embed], components: [createPlayNowRow()] });
    } catch (err) {
      clog(
        console.error,
        `[apps/bot/utils/cronJobs.js] Error posting monthly for guild ${config.guildId}:`,
        err,
      );
    }
  }
}

export const startCronJobs = (client) => {
  cron.schedule(
    '0 0 * * *',
    async () => {
      await runDailyLeaderboard(client);
    },
    { timezone: 'UTC' },
  );

  cron.schedule(
    '5 0 1 * *',
    async () => {
      await runMonthlyLeaderboard(client);
    },
    { timezone: 'UTC' },
  );
};
