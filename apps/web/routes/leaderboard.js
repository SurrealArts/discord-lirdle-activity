import express from 'express';
import { clog } from '@lirdle/logger';
import { getLeaderboard } from '@lirdle/db/leaderboard.js';
import { requireDiscordUser, checkGuildMembership } from '../middleware/discordAuth.js';

const router = express.Router();

/**
 * GET /api/leaderboard?guildId=<id>&period=daily|monthly|all&date=YYYY-MM-DD
 * Returns ranked leaderboard entries for a guild within a time period.
 * Requires a Discord access token whose account is in that guild.
 */
router.get('/api/leaderboard', requireDiscordUser, async (req, res) => {
  try {
    const { guildId, period = 'daily', date } = req.query;
    if (typeof guildId !== 'string' || !guildId) {
      return res.status(400).json({ error: 'Missing guildId' });
    }
    if (typeof period !== 'string' || !['daily', 'monthly', 'all'].includes(period)) {
      return res.status(400).json({ error: 'Invalid period. Use daily, monthly, or all.' });
    }
    if (date !== undefined) {
      const pattern = period === 'daily' ? /^\d{4}-\d{2}-\d{2}$/ : /^\d{4}-\d{2}(-\d{2})?$/;
      if (typeof date !== 'string' || !pattern.test(date)) {
        return res.status(400).json({ error: 'Invalid date. Use YYYY-MM-DD.' });
      }
    }

    const membership = await checkGuildMembership(req.discordToken, guildId);
    if (membership === false) {
      return res.status(403).json({ error: 'You are not a member of that server.' });
    }
    if (membership !== true) {
      return res.status(502).json({ error: 'Could not verify server membership' });
    }

    const entries = await getLeaderboard(guildId, period, date);
    res.json({ success: true, period, entries });
  } catch (error) {
    clog(console.error, '[apps/web/routes/leaderboard.js] Error fetching leaderboard:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
