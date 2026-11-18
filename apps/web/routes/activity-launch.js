import express from 'express';
import { clog } from '@lirdle/logger';
import { isDocker, botPort } from '../../../config.js';
import { requireDiscordUser, checkGuildMembership } from '../middleware/discordAuth.js';

const router = express.Router();

const BOT_URL = `http://${isDocker ? 'bot' : 'localhost'}:${botPort}`;
const SNOWFLAKE_PATTERN = /^\d{17,20}$/;
const INTERNAL_API_SECRET = process.env.INTERNAL_API_SECRET;

/**
 * POST /api/activity-launch
 * Ask the bot to post the dashboard for the launching Activity session.
 * Requires the caller's Discord token, and only forwards a guild the caller
 * actually belongs to so nobody can make the bot post into another server.
 */
router.post('/api/activity-launch', requireDiscordUser, async (req, res) => {
  // Check configuration before any Discord round-trips.
  if (!INTERNAL_API_SECRET) {
    clog(console.error, '[apps/web/routes/activity-launch.js] INTERNAL_API_SECRET is not set');
    return res.status(500).json({ error: 'Activity launch is not configured' });
  }

  const { guildId, channelId } = req.body || {};
  if (typeof guildId !== 'string' || !SNOWFLAKE_PATTERN.test(guildId)) {
    return res.status(400).json({ error: 'Missing or invalid guildId' });
  }
  // Activities can launch outside a channel (app launcher), where the SDK
  // reports no channelId; the bot then falls back to the guild's configured
  // channel. A channelId that is present must still be a real snowflake.
  if (
    channelId !== undefined &&
    channelId !== null &&
    (typeof channelId !== 'string' || !SNOWFLAKE_PATTERN.test(channelId))
  ) {
    return res.status(400).json({ error: 'Invalid channelId' });
  }
  const requestedChannelId = typeof channelId === 'string' ? channelId : null;

  const membership = await checkGuildMembership(req.discordToken, guildId);
  if (membership === false) {
    return res.status(403).json({ error: 'You are not a member of that server.' });
  }
  if (membership !== true) {
    // Posting a dashboard is a visible write; refuse when membership is unknown.
    return res.status(502).json({ error: 'Could not verify guild membership' });
  }

  try {
    const response = await fetch(`${BOT_URL}/api/activity-launch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-token': INTERNAL_API_SECRET,
      },
      // Forward only what the bot needs, never the caller's body verbatim.
      body: JSON.stringify({ guildId, channelId: requestedChannelId }),
    });
    const data = await response.json();
    res.status(response.status).json(data);
  } catch (err) {
    clog(console.error, '[apps/web/routes/activity-launch.js] Error:', err);
    res.status(500).json({ error: 'Failed to reach bot server' });
  }
});

export default router;
