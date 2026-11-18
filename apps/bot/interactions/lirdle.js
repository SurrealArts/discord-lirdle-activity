import { randomUUID } from 'node:crypto';
import {
  EmbedBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ActionRowBuilder,
} from 'discord.js';
import { clog } from '@lirdle/logger';
import { generateGridDashboard } from '../utils/imageGenerator.js';
import { launchLirdleActivity } from '../utils/launchActivity.js';

// Process-local only: interval handles. The dashboard identity itself lives in
// the database, so it survives restarts and is shared between bot instances.
const activeDashboards = new Map();

const INSTANCE_ID = randomUUID();
const POLL_MS = 10_000;
const LEASE_MS = 60_000;
// Replace a dashboard only when the channel has moved on (its newest message is
// well past the dashboard) and the dashboard has already been live for a while.
// Without the age gate a busy channel would repost every few minutes.
const BURIED_AFTER_MS = 30 * 60 * 1000;
const MIN_DASHBOARD_AGE_MS = 6 * 60 * 60 * 1000;
// Discord REST hiccups get retried, but a poller that keeps failing must stop
// instead of logging forever.
const MAX_POLL_FAILURES = 5;
const UNKNOWN_MESSAGE = 10008;
const UNKNOWN_CHANNEL = 10003;

const getTodayDate = () => new Date().toISOString().split('T')[0];

function formatDateTitle(dateStr) {
  const [year, month, day] = dateStr.split('-');
  const date = new Date(year, month - 1, day);
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

function createPlayNowButton() {
  return new ButtonBuilder()
    .setCustomId('play_now')
    .setLabel('Play Now!')
    .setStyle(ButtonStyle.Primary);
}

/** Discord snowflake -> creation time in ms (0 when malformed). */
function snowflakeTime(id) {
  try {
    return Number(BigInt(id) >> 22n);
  } catch {
    return 0;
  }
}

/**
 * Has the channel moved on far enough that the dashboard is buried? Uses the
 * channel's newest message id, which needs no message intents.
 * @param {import('discord.js').GuildBasedChannel} channel
 * @param {string} messageId
 */
function isBuried(channel, messageId) {
  const newest = channel?.lastMessageId;
  if (!newest || newest === messageId) return false;
  const createdAt = snowflakeTime(messageId);
  if (Date.now() - createdAt < MIN_DASHBOARD_AGE_MS) return false;
  return snowflakeTime(newest) - createdAt > BURIED_AFTER_MS;
}

/**
 * Take (or renew) the dashboard lease so only one instance posts or polls it.
 * A stale lease from a crashed instance is taken over.
 * @param {string} guildId
 * @returns {Promise<boolean>} whether this instance holds the lease
 */
async function claimDashboardLease(guildId) {
  const { db } = await import('@lirdle/db');
  const now = Date.now();
  const claimed = await db.guildConfig.updateMany({
    where: {
      guildId,
      OR: [
        { dashboardLeaseUntil: null },
        { dashboardLeaseUntil: { lt: new Date(now) } },
        { dashboardLeaseOwner: INSTANCE_ID },
      ],
    },
    data: {
      dashboardLeaseOwner: INSTANCE_ID,
      dashboardLeaseUntil: new Date(now + LEASE_MS),
    },
  });
  return claimed.count === 1;
}

/**
 * Forget the stored dashboard so the next launch posts a fresh one.
 * @param {string} guildId
 * @param {string} messageId
 */
async function clearDashboardRecord(guildId, messageId) {
  const { db } = await import('@lirdle/db');
  await db.guildConfig.updateMany({
    where: { guildId, activeMessageId: messageId },
    data: {
      activeMessageId: null,
      dashboardDate: null,
      dashboardLeaseOwner: null,
      dashboardLeaseUntil: null,
    },
  });
}

/**
 * Take a dashboard out of service. A replaced message is deleted so a busy
 * channel does not collect one "outdated" copy per repost; the day's last
 * dashboard is instead kept with a closing note and its final image.
 * @param {import('discord.js').Client} client
 * @param {string} channelId
 * @param {string} messageId
 * @param {'superseded'|'ended'} kind
 */
async function retireDashboard(client, channelId, messageId, kind) {
  try {
    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel?.isTextBased()) return;

    if (kind === 'superseded') {
      await channel.messages.delete(messageId).catch(() => {});
      return;
    }

    const message = await channel.messages.fetch(messageId, { force: true }).catch(() => null);
    const currentEmbed = message?.embeds[0];
    if (!currentEmbed) return;

    const retiredEmbed = EmbedBuilder.from(currentEmbed)
      .setColor('#6b7280')
      .setFooter({ text: "DAY ENDED • Check out today's leaderboard" });

    const image = message.attachments.first();
    if (image) retiredEmbed.setImage(`attachment://${image.name}`);

    await message.edit({
      embeds: [retiredEmbed],
      attachments: image ? [{ id: image.id, filename: image.name }] : [],
    });
  } catch {
    /* the message may already be gone */
  }
}

/**
 * Poll a single dashboard message and edit it in place. The lease is renewed
 * every tick; losing it (another instance took over, or the dashboard was
 * replaced) stops this poller.
 * @param {import('discord.js').Client} client
 * @param {{ guildId: string, channelId: string, messageId: string, date: string,
 *   message?: import('discord.js').Message | null }} dashboard
 */
function startPolling(client, { guildId, channelId, messageId, date, message = null }) {
  const existing = activeDashboards.get(channelId);
  if (existing) clearInterval(existing);

  let lastHash = '';
  let dashboardMessage = message;
  let failures = 0;

  const stop = () => {
    clearInterval(interval);
    if (activeDashboards.get(channelId) === interval) {
      activeDashboards.delete(channelId);
    }
  };

  const tick = async () => {
    const { db } = await import('@lirdle/db');

    const stillOwner = await db.guildConfig.updateMany({
      where: { guildId, dashboardLeaseOwner: INSTANCE_ID, activeMessageId: messageId },
      data: { dashboardLeaseUntil: new Date(Date.now() + LEASE_MS) },
    });
    if (stillOwner.count === 0) {
      stop();
      return;
    }

    const pollToday = getTodayDate();

    if (pollToday !== date) {
      await retireDashboard(client, channelId, messageId, 'ended');
      await clearDashboardRecord(guildId, messageId);
      stop();
      return;
    }

    const userIds = (
      await db.userGuild.findMany({
        where: { guildId },
        select: { userId: true },
      })
    ).map((r) => r.userId);

    if (userIds.length === 0) return;

    // Match the leaderboard scope: only games played in this guild.
    const activeSessions = await db.session.findMany({
      where: {
        date: pollToday,
        guildId,
        userId: { in: userIds },
      },
    });

    const currentHash = activeSessions.map((s) => s.updatedAt.getTime()).join('-');

    if (currentHash === lastHash) {
      return;
    }
    lastHash = currentHash;

    const guild = await client.guilds.fetch(guildId);
    const activeIds = activeSessions.map((s) => s.userId);
    const memberLookup = new Map();
    try {
      const fetched = await guild.members.fetch({ user: activeIds });
      for (const [id, member] of fetched) {
        memberLookup.set(id, member);
      }
    } catch {
      /* fallback: no member data */
    }

    const activePlayers = activeSessions.map((session) => {
      const member = memberLookup.get(session.userId);
      const state = JSON.parse(session.guesses || '{}');
      return {
        username: member ? member.user.username : 'Unknown',
        avatarUrl: member ? member.user.displayAvatarURL({ extension: 'png', size: 128 }) : null,
        guessWords: Array.isArray(state.guessWords) ? state.guessWords : [],
        perceivedScores: Array.isArray(state.scores) ? state.scores : [],
        changes: Array.isArray(state.changes) ? state.changes : [],
        won: session.won,
        isFinished: session.won === true,
      };
    });

    const imageBuffer = await generateGridDashboard(activePlayers, formatDateTitle(date));
    const attachment = new AttachmentBuilder(imageBuffer, { name: 'lirdle-live.png' });

    if (!dashboardMessage) {
      const channel = await client.channels.fetch(channelId);
      dashboardMessage = await channel.messages.fetch(messageId, { force: true });
    }

    const liveEmbed = new EmbedBuilder()
      .setColor('#ef4444')
      .setImage('attachment://lirdle-live.png')
      .setFooter({ text: '🔴 LIVE • Updates automatically' });

    await dashboardMessage.edit({
      embeds: [liveEmbed],
      files: [attachment],
      attachments: [],
    });
  };

  const interval = setInterval(async () => {
    try {
      await tick();
      failures = 0;
    } catch (err) {
      // The handle is stale after any failure; refetch on the next tick.
      dashboardMessage = null;

      if (err?.code === UNKNOWN_MESSAGE || err?.code === UNKNOWN_CHANNEL) {
        // Someone deleted the dashboard. Stop, and forget it so the next
        // launch posts a new one instead of retrying a dead message forever.
        clog(
          console.warn,
          `[apps/bot/interactions/lirdle.js] Live dashboard ${messageId} is gone; stopping its poller`,
        );
        await clearDashboardRecord(guildId, messageId).catch(() => {});
        stop();
        return;
      }

      failures += 1;
      clog(
        console.error,
        `[apps/bot/interactions/lirdle.js][Poll Loop Error] (${failures}/${MAX_POLL_FAILURES})`,
        err,
      );
      if (failures >= MAX_POLL_FAILURES) {
        clog(
          console.warn,
          `[apps/bot/interactions/lirdle.js] Giving up on live dashboard ${messageId} after ${failures} consecutive failures`,
        );
        stop();
      }
    }
  }, POLL_MS);

  activeDashboards.set(channelId, interval);
}

/**
 * Ensure the guild's live dashboard exists: edit the stored message when it is
 * still current, otherwise replace it. Concurrent launches across instances are
 * serialised by the dashboard lease.
 * @param {import('discord.js').Client} client
 * @param {string} guildId
 * @param {string} channelId
 */
async function createDashboard(client, guildId, channelId) {
  const { db } = await import('@lirdle/db');

  const guild = await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) {
    clog(console.warn, `[apps/bot/interactions/lirdle.js] Guild ${guildId} is not reachable`);
    return;
  }

  const channel = await guild.channels.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased()) {
    // Activities can be launched from a voice channel; there is nothing to post
    // in, and saying so beats a silent no-op.
    clog(
      console.warn,
      `[apps/bot/interactions/lirdle.js] Channel ${channelId} cannot hold the dashboard (not text-based)`,
    );
    return;
  }

  const today = getTodayDate();

  // The row must exist before it can be leased.
  await db.guildConfig.upsert({
    where: { guildId },
    update: {},
    create: { guildId, activeChannelId: channelId },
  });

  const config = await db.guildConfig.findUnique({ where: { guildId } });
  const storedMessageId = config?.activeMessageId ?? null;

  // Reuse today's dashboard only when it is in this channel, still exists and
  // has not been buried. A deleted dashboard must not be reused: that is how a
  // poller ends up editing a message that is gone.
  let reusable = null;
  if (
    storedMessageId &&
    config.activeChannelId === channelId &&
    config.dashboardDate === today &&
    !isBuried(channel, storedMessageId)
  ) {
    reusable = await channel.messages.fetch(storedMessageId, { force: true }).catch(() => null);
  }

  if (reusable) {
    // Already polling this message (a second page load, or another tab): no
    // need to restart the loop and re-render for nothing.
    if (activeDashboards.has(channelId)) return;

    if (await claimDashboardLease(guildId)) {
      startPolling(client, {
        guildId,
        channelId,
        messageId: reusable.id,
        date: today,
        message: reusable,
      });
    }
    return;
  }

  // Replacing the message is a one-instance job; the others stand back and
  // avoid posting a competing dashboard.
  if (!(await claimDashboardLease(guildId))) return;

  if (storedMessageId && config.activeChannelId) {
    await retireDashboard(
      client,
      config.activeChannelId,
      storedMessageId,
      config.dashboardDate === today ? 'superseded' : 'ended',
    );
  }

  const embed = new EmbedBuilder()
    .setColor('#ef4444')
    .setTitle(`🔴 ${formatDateTitle(today)}`)
    .setDescription('Loading live data...')
    .setFooter({ text: 'LIVE • Updates automatically' });

  const row = new ActionRowBuilder().addComponents(createPlayNowButton());
  const dashboardMessage = await channel.send({ embeds: [embed], components: [row] });

  await db.guildConfig.update({
    where: { guildId },
    data: {
      activeChannelId: channelId,
      activeMessageId: dashboardMessage.id,
      dashboardDate: today,
      dashboardLeaseOwner: INSTANCE_ID,
      dashboardLeaseUntil: new Date(Date.now() + LEASE_MS),
    },
  });

  startPolling(client, {
    guildId,
    channelId,
    messageId: dashboardMessage.id,
    date: today,
    message: dashboardMessage,
  });
}

export { createDashboard, createPlayNowButton };

export const run = async (client, interaction) => {
  await launchLirdleActivity(interaction, 'apps/bot/interactions/lirdle.js');
};
