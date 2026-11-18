import express from 'express';
import { clog } from '@lirdle/logger';
import { getUserStats } from '@lirdle/db/leaderboard.js';
import { requireDiscordUser } from '../middleware/discordAuth.js';

const router = express.Router();

/**
 * GET /api/user/history?sortBy=<field>&order=asc|desc&limit=n
 * Returns the authenticated user's game history with computed stats.
 */
router.get('/api/user/history', requireDiscordUser, async (req, res) => {
  try {
    const { userId: claimedUserId, sortBy, order, limit } = req.query;

    if (claimedUserId !== undefined && claimedUserId !== req.discordUser.id) {
      return res.status(403).json({
        error: 'userId does not match the authenticated Discord account',
      });
    }

    const parsedLimit = Number(limit);
    const result = await getUserStats(
      req.discordUser.id,
      typeof sortBy === 'string' ? sortBy : undefined,
      order === 'asc' ? 'asc' : 'desc',
      Number.isFinite(parsedLimit) ? parsedLimit : undefined,
    );
    res.json({ success: true, ...result });
  } catch (error) {
    clog(console.error, '[apps/web/routes/user.js] Error fetching user history:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
