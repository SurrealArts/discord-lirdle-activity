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
import { resolvePlayerIdentities } from '../utils/leaderboardEmbed.js';
import { launchLirdleActivity } from '../utils/launchActivity.js';

// Process-local only: interval handles and the latest rendered attachment per
// dashboard message. The dashboard identity itself lives in the database, so it
// survives restarts and is shared between bot instances.
const activeDashboards = new Map();
const dashboardLatestAttachment = new Map();

const INSTANCE_ID = randomUUID();
const POLL_MS = 10_000;
const LEASE_MS = 60_000;
const DISCORD_EPOCH_MS = 1420070400000;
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
const SNOWFLAKE_PATTERN = /^\d{17,20}$/;
// A restart leaves the previous process's lease behind for up to LEASE_MS.
// Resume tries again once it lapses instead of waiting for the next launch.
const RESUME_RETRIES = 1;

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

/** Discord snowflake -> Unix creation time in ms (0 when malformed). */
function snowflakeTime(id) {
  try {
    return Number(BigInt(id) >> 22n) + DISCORD_EPOCH_MS;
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
  const newestAt = snowflakeTime(newest);
  if (!createdAt || !newestAt) return false;
  if (Date.now() - createdAt < MIN_DASHBOARD_AGE_MS) return false;
  return newestAt - createdAt > BURIED_AFTER_MS;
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
 * Take a dashboard out of service in place: turn the embed grey, update its
 * footer (`OUTDATED` when replaced mid-day, `DAY ENDED` at day rollover), and
 * keep its final board image visible instead of deleting the message.
 * @param {import('discord.js').Client} client
 * @param {string} channelId
 * @param {string} messageId
 * @param {'superseded'|'ended'} kind
 */
async function retireDashboard(client, channelId, messageId, kind) {
  try {
    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel?.isTextBased()) return;

    const message = await channel.messages.fetch(messageId, { force: true }).catch(() => null);
    const currentEmbed = message?.embeds[0];
    if (!currentEmbed) return;

    const footerText =
      kind === 'superseded'
        ? 'OUTDATED • Scroll down for updated dashboard'
        : "DAY ENDED • Check out today's leaderboard";

    const retiredEmbed = EmbedBuilder.from(currentEmbed)
      .setColor('#6b7280')
      .setFooter({ text: footerText });

    const currentTitle = currentEmbed.title ?? currentEmbed.data?.title;
    if (currentTitle?.startsWith('🔴')) {
      retiredEmbed.setTitle(currentTitle.replace(/^🔴\s*/, ''));
    }

    const editPayload = { embeds: [retiredEmbed] };
    const lastAttachment = dashboardLatestAttachment.get(messageId);

    if (lastAttachment) {
      retiredEmbed.setImage('attachment://lirdle-live.png');
      editPayload.files = [lastAttachment];
      editPayload.attachments = [];
    } else {
      const attachedImage = message.attachments.first();
      if (attachedImage) {
        retiredEmbed.setImage(`attachment://${attachedImage.name}`);
        editPayload.attachments = [{ id: attachedImage.id, filename: attachedImage.name }];
      }
    }

    await message.edit(editPayload);
  } catch {
    /* the message may already be gone */
  } finally {
    dashboardLatestAttachment.delete(messageId);
  }
}

/**
 * The live embed always shows the rendered board, so a dashboard never sits
 * on a text placeholder while it waits for players.
 * @param {string} date
 */
function buildLiveEmbed(date) {
  return new EmbedBuilder()
    .setColor('#ef4444')
    .setTitle(`🔴 ${formatDateTitle(date)}`)
    .setImage('attachment://lirdle-live.png')
    .setFooter({ text: '🔴 LIVE • Updates automatically' });
}

/**
 * Render the live dashboard image; with no players this is an empty board.
 * @param {Array} players
 * @param {string} date
 */
async function renderLiveBoard(players, date) {
  const imageBuffer = await generateGridDashboard(players, formatDateTitle(date));
  return new AttachmentBuilder(imageBuffer, { name: 'lirdle-live.png' });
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

  // Not '' — the first tick must render even when nobody has played yet, so an
  // empty board replaces whatever the message was showing before a restart.
  let lastHash = null;
  let dashboardMessage = message;
  let failures = 0;
  let ticking = false;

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

    // Match the leaderboard scope: only games played in this guild. An empty
    // list is normal (nobody has played yet) and still renders a board.
    const activeSessions =
      userIds.length === 0
        ? []
        : await db.session.findMany({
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
    const identities = await resolvePlayerIdentities(
      guild,
      activeSessions.map((session) => session.userId),
    );

    const activePlayers = activeSessions.map((session) => {
      const identity = identities.get(session.userId);
      const state = JSON.parse(session.guesses || '{}');
      return {
        username: identity?.username || 'Unknown',
        avatarUrl: identity?.avatarUrl ?? null,
        guessWords: Array.isArray(state.guessWords) ? state.guessWords : [],
        perceivedScores: Array.isArray(state.scores) ? state.scores : [],
        changes: Array.isArray(state.changes) ? state.changes : [],
        won: session.won,
        isFinished: session.won === true,
      };
    });

    const attachment = await renderLiveBoard(activePlayers, date);

    if (!dashboardMessage) {
      const channel = await client.channels.fetch(channelId);
      dashboardMessage = await channel.messages.fetch(messageId, { force: true });
    }

    await dashboardMessage.edit({
      embeds: [buildLiveEmbed(date)],
      files: [attachment],
      attachments: [],
    });
    dashboardLatestAttachment.set(messageId, attachment);
  };

  const interval = setInterval(async () => {
    // A tick that outlives POLL_MS (image render, slow member lookups) must not
    // race the next one; the newer tick would edit the same message out of
    // order and its result would depend on which finished last.
    if (ticking) return;
    ticking = true;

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
        dashboardLatestAttachment.delete(messageId);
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
    } finally {
      ticking = false;
    }
  }, POLL_MS);

  activeDashboards.set(channelId, interval);
}

/**
 * Find a channel the dashboard can live in. The launch channel is preferred,
 * but Activities can also start without one (app launcher) or from a voice
 * channel, in which case the guild's configured channels are used.
 * @param {import('discord.js').Guild} guild
 * @param {string|null} requestedChannelId
 * @param {{ activeChannelId?: string|null, leaderboardChannelId?: string|null } | null} config
 */
async function resolveDashboardChannel(guild, requestedChannelId, config) {
  const candidates = [requestedChannelId, config?.activeChannelId, config?.leaderboardChannelId];
  for (const channelId of candidates) {
    if (typeof channelId !== 'string' || !SNOWFLAKE_PATTERN.test(channelId)) continue;
    const channel = await guild.channels.fetch(channelId).catch(() => null);
    if (channel?.isTextBased()) return channel;
  }
  return null;
}

/**
 * Ensure the guild's live dashboard exists: edit the stored message when it is
 * still current, otherwise replace it. Concurrent launches across instances are
 * serialised by the dashboard lease.
 * @param {import('discord.js').Client} client
 * @param {string} guildId
 * @param {string|null} [requestedChannelId] - the launching Activity channel, if any
 */
async function createDashboard(client, guildId, requestedChannelId = null) {
  const { db } = await import('@lirdle/db');

  const guild = await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) {
    clog(console.warn, `[apps/bot/interactions/lirdle.js] Guild ${guildId} is not reachable`);
    return;
  }

  const config = await db.guildConfig.findUnique({ where: { guildId } });
  const channel = await resolveDashboardChannel(guild, requestedChannelId, config);
  if (!channel) {
    // Nothing to post in and nothing configured: a dashboard would be noise in
    // an arbitrary channel, so leave a log line instead.
    clog(
      console.warn,
      `[apps/bot/interactions/lirdle.js] No dashboard channel for guild ${guildId}: launch had ${requestedChannelId ?? 'none'}, configured ${config?.activeChannelId || config?.leaderboardChannelId || 'none'}`,
    );
    return;
  }
  const channelId = channel.id;

  const today = getTodayDate();

  // The row must exist before it can be leased.
  await db.guildConfig.upsert({
    where: { guildId },
    update: {},
    create: { guildId, activeChannelId: channelId },
  });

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

  // Post the board right away (empty when nobody has played yet) instead of a
  // "Loading live data..." placeholder that only clears once a session exists.
  const row = new ActionRowBuilder().addComponents(createPlayNowButton());
  const initialBoard = await renderLiveBoard([], today);
  const dashboardMessage = await channel.send({
    embeds: [buildLiveEmbed(today)],
    files: [initialBoard],
    components: [row],
  });
  dashboardLatestAttachment.set(dashboardMessage.id, initialBoard);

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

/**
/** Discord's "this no longer exists" errors: only then is a dashboard forgotten. */
const isGoneError = (err) => err?.code === UNKNOWN_MESSAGE || err?.code === UNKNOWN_CHANNEL;

/**
 * Try a resume attempt again shortly. A stale lease lapses within LEASE_MS and
 * a transient REST failure usually clears in seconds, so a restart still picks
 * the dashboard up. Bounded, so a genuinely broken dashboard cannot loop.
 */
function retryResume(client, config, today, attempt, delayMs) {
  if (attempt >= RESUME_RETRIES) return;
  setTimeout(() => {
    resumeDashboard(client, config, today, attempt + 1).catch(() => {});
  }, delayMs).unref?.();
}

/**
 * Re-attach the poller to a dashboard stored by an earlier process. Without
 * this a bot restart freezes today's dashboard until someone launches again.
 * The stored record is only dropped when Discord reports the channel or
 * message gone; a failed fetch says nothing about the dashboard.
 * @param {import('discord.js').Client} client
 * @param {{ guildId: string, activeChannelId: string, activeMessageId: string,
 *   dashboardDate: string, dashboardLeaseUntil: Date|null }} config
 * @param {string} today
 * @param {number} [attempt]
 */
async function resumeDashboard(client, config, today, attempt = 0) {
  const { db } = await import('@lirdle/db');
  const { guildId, activeChannelId, activeMessageId } = config;

  // An unreachable guild (outage, or the bot was removed) says nothing about
  // the dashboard, so leave its record alone.
  const guild = await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) return;

  let channel;
  try {
    channel = await guild.channels.fetch(activeChannelId);
  } catch (err) {
    if (isGoneError(err)) {
      // The channel was deleted; its dashboard went with it.
      clog(
        console.warn,
        `[apps/bot/interactions/lirdle.js] Channel ${activeChannelId} is gone; clearing dashboard ${activeMessageId}`,
      );
      await clearDashboardRecord(guildId, activeMessageId).catch(() => {});
    } else {
      clog(
        console.warn,
        `[apps/bot/interactions/lirdle.js] Could not fetch channel ${activeChannelId}; keeping dashboard ${activeMessageId}`,
        err,
      );
      retryResume(client, config, today, attempt, POLL_MS);
    }
    return;
  }

  if (!channel?.isTextBased()) {
    clog(
      console.warn,
      `[apps/bot/interactions/lirdle.js] Channel ${activeChannelId} cannot hold the dashboard (not text-based)`,
    );
    return;
  }

  // Already polling in this process (resume ran twice, or a launch beat us).
  if (activeDashboards.has(activeChannelId)) return;

  if (!(await claimDashboardLease(guildId))) {
    // The lease is probably this bot's previous process and lapses shortly.
    // A live second instance keeps renewing, so the retry loses and polling
    // stays with exactly one instance.
    const expiresAt = config.dashboardLeaseUntil?.getTime() ?? 0;
    retryResume(
      client,
      config,
      today,
      attempt,
      Math.min(LEASE_MS, Math.max(0, expiresAt - Date.now())) + 2_000,
    );
    return;
  }

  let message;
  try {
    message = await channel.messages.fetch(activeMessageId, { force: true });
  } catch (err) {
    if (isGoneError(err)) {
      // Deleted while the bot was down: forget it so the next launch reposts.
      clog(
        console.warn,
        `[apps/bot/interactions/lirdle.js] Stored dashboard ${activeMessageId} is gone; clearing it`,
      );
      await clearDashboardRecord(guildId, activeMessageId).catch(() => {});
    } else {
      clog(
        console.warn,
        `[apps/bot/interactions/lirdle.js] Could not fetch dashboard ${activeMessageId}; keeping it`,
        err,
      );
      retryResume(client, config, today, attempt, POLL_MS);
    }
    return;
  }

  // A launch may have replaced it while we were claiming the lease.
  const fresh = await db.guildConfig.findUnique({ where: { guildId } });
  if (fresh?.activeMessageId !== activeMessageId || fresh?.dashboardDate !== today) return;

  clog(
    console.log,
    `[apps/bot/interactions/lirdle.js] Resuming dashboard ${activeMessageId} in guild ${guildId}`,
  );
  startPolling(client, {
    guildId,
    channelId: activeChannelId,
    messageId: activeMessageId,
    date: today,
    message,
  });
}

/**
 * Re-attach pollers to every dashboard stored for today, one bot instance at a
 * time (the lease decides). Safe to call more than once.
 * @param {import('discord.js').Client} client
 */
async function resumeDashboards(client) {
  const { db } = await import('@lirdle/db');
  const today = getTodayDate();

  let configs;
  try {
    configs = await db.guildConfig.findMany({
      where: { dashboardDate: today, activeMessageId: { not: null } },
    });
  } catch (err) {
    clog(console.error, '[apps/bot/interactions/lirdle.js] Could not load dashboards:', err);
    return;
  }

  for (const config of configs) {
    try {
      await resumeDashboard(client, config, today);
    } catch (err) {
      clog(
        console.error,
        `[apps/bot/interactions/lirdle.js] Could not resume dashboard for guild ${config.guildId}:`,
        err,
      );
    }
  }
}

export {
  createDashboard,
  createPlayNowButton,
  resumeDashboards,
  retireDashboard,
  snowflakeTime,
  isBuried,
  dashboardLatestAttachment,
};

export const run = async (client, interaction) => {
  await launchLirdleActivity(interaction, 'apps/bot/interactions/lirdle.js');
};
