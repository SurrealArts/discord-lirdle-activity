import express from 'express';
import { clog } from '@lirdle/logger';
import { db } from '@lirdle/db';
import { getUserStats } from '@lirdle/db/leaderboard.js';
import { parseSessionGuesses } from '@lirdle/db/stats.js';
import { requireDiscordUser, rejectForeignUserId } from '../middleware/discordAuth.js';
import { buildYesterdayResponse } from '../utils/yesterday.js';
import { getWordForUserOnUtcDate } from '../utils/prng.js';
import { isBeforeTodayUtc } from '../public/dates.js';

const router = express.Router();
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * GET /api/user/history?sortBy=<field>&order=asc|desc&limit=n
 * Returns the authenticated user's game history with computed stats.
 */
router.get('/api/user/history', requireDiscordUser, async (req, res) => {
  try {
    const { userId: claimedUserId, sortBy, order, limit } = req.query;

    if (rejectForeignUserId(req, res, claimedUserId)) return;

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

/**
 * GET /api/user/yesterday
 * Returns the authenticated user's own word for the previous UTC day. Only the
 * seed is read from the database; it never appears in the response.
 */
router.get('/api/user/yesterday', requireDiscordUser, async (req, res) => {
  try {
    const user = await db.user.findUnique({
      where: { id: req.discordUser.id },
      select: { seed: true },
    });
    res.json(buildYesterdayResponse(user));
  } catch (error) {
    clog(console.error, '[apps/web/routes/user.js] Error fetching yesterday word:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/user/session?date=YYYY-MM-DD
 * Returns one of the authenticated user's past games, read-only. Today and
 * future dates are refused so the current target cannot be discovered.
 */
router.get('/api/user/session', requireDiscordUser, async (req, res) => {
  try {
    const { userId: claimedUserId, date } = req.query;
    if (rejectForeignUserId(req, res, claimedUserId)) return;

    if (typeof date !== 'string' || !DATE_PATTERN.test(date)) {
      return res.status(400).json({ error: 'Invalid date. Use YYYY-MM-DD.' });
    }
    if (!isBeforeTodayUtc(date)) {
      return res.status(400).json({ error: 'Only past games can be viewed.' });
    }

    const userId = req.discordUser.id;
    const session = await db.session.findUnique({
      where: { userId_date: { userId, date } },
      select: { date: true, won: true, tries: true, guesses: true },
    });
    if (!session) return res.status(404).json({ error: 'Session not found.' });

    const user = await db.user.findUnique({ where: { id: userId }, select: { seed: true } });
    res.json({
      success: true,
      session: {
        date: session.date,
        won: session.won,
        tries: session.tries,
        targetWord: user ? getWordForUserOnUtcDate(user.seed, date) : null,
        guesses: parseSessionGuesses(session.guesses),
      },
    });
  } catch (error) {
    clog(console.error, '[apps/web/routes/user.js] Error fetching past session:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
