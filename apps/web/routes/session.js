import express from 'express';
import { clog } from '@lirdle/logger';
import { computeStreaks } from '@lirdle/db/leaderboard.js';
import { requireDiscordUser, checkGuildMembership } from '../middleware/discordAuth.js';

const router = express.Router();

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SNOWFLAKE_PATTERN = /^\d{17,20}$/;

// These will be set by the main app
let db;
let crypto;

/**
 * Set dependencies for this route
 * @param {Object} deps - Dependencies object
 */
router.setDependencies = function (deps) {
  db = deps.db;
  crypto = deps.crypto;
};

/**
 * Reject requests that name a different user than the authenticated account.
 * The authoritative id always comes from the OAuth token.
 * @param {import('express').Request} req
 * @param {unknown} claimedUserId
 */
function claimedUserMismatch(req, claimedUserId) {
  return claimedUserId !== undefined && claimedUserId !== req.discordUser.id;
}

/**
 * POST /api/save-session
 * Save user's game session
 */
router.post('/api/save-session', requireDiscordUser, async (req, res) => {
  try {
    const { userId: claimedUserId, date, guesses, won, guildId, channelId } = req.body || {};

    if (claimedUserMismatch(req, claimedUserId)) {
      return res.status(403).json({
        error: 'userId does not match the authenticated Discord account',
      });
    }
    const userId = req.discordUser.id;

    if (typeof date !== 'string' || !date || !guesses) {
      return res.status(400).json({
        error: 'Missing required fields',
      });
    }
    if (!DATE_PATTERN.test(date)) {
      return res.status(400).json({ error: 'Invalid date. Use YYYY-MM-DD.' });
    }

    // `won` must be a real boolean: the string "false" is truthy and would
    // otherwise be persisted as a win.
    const wonGame = won === true;

    // The client sends the state as an object; older callers may send a JSON
    // string. Never JSON.stringify a string twice — that stores a quoted blob
    // which later parses back to a string instead of a state object.
    let parsedGuesses = guesses;
    if (typeof guesses === 'string') {
      try {
        parsedGuesses = JSON.parse(guesses);
      } catch {
        parsedGuesses = null;
      }
    }
    const tries = Array.isArray(parsedGuesses?.guessWords) ? parsedGuesses.guessWords.length : 0;
    const guessesString = typeof guesses === 'string' ? guesses : JSON.stringify(guesses);

    // Only attribute the session to a guild the token's account belongs to,
    // otherwise anyone could pad another server's leaderboard.
    let verifiedGuildId = null;
    if (typeof guildId === 'string' && guildId) {
      const membership = await checkGuildMembership(req.discordToken, guildId);
      if (membership === false) {
        return res.status(403).json({ error: 'You are not a member of that server.' });
      }
      if (membership === true) {
        verifiedGuildId = guildId;
      } else {
        clog(
          console.warn,
          '[apps/web/routes/session.js] Could not verify guild membership; saving without leaderboard attribution',
        );
      }
    }
    const verifiedChannelId =
      typeof channelId === 'string' && SNOWFLAKE_PATTERN.test(channelId) ? channelId : null;

    await db.dailyWord.upsert({
      where: { date: date },
      update: {},
      create: {
        date: date,
        word: 'SECRET_PRNG',
      },
    });

    const existingSession = await db.session.findUnique({
      where: { userId_date: { userId, date } },
    });
    const isFirstSession = !existingSession;
    const isFirstWin = wonGame && !existingSession?.won;

    // Build the full result history for streak calculation. Today's result is
    // set once — previously it was unshifted on top of the stored row for the
    // same date, duplicating the day and inflating the streak.
    const priorSessions = await db.session.findMany({
      where: { userId, date: { not: date } },
      select: { date: true, won: true },
    });
    const resultsByDate = new Map();
    for (const session of priorSessions) {
      resultsByDate.set(session.date, session.won === true);
    }
    resultsByDate.set(date, wonGame);

    const { currentStreak, maxStreak } = computeStreaks(resultsByDate);

    await db.user.upsert({
      where: { id: userId },
      update: {
        // gamesPlayed counts every game started, not just wins.
        gamesPlayed: isFirstSession ? { increment: 1 } : undefined,
        wins: isFirstWin ? { increment: 1 } : undefined,
        currentStreak,
        maxStreak,
      },
      create: {
        id: userId,
        gamesPlayed: 1,
        wins: wonGame ? 1 : 0,
        currentStreak,
        maxStreak,
        seed: crypto.randomUUID(),
      },
    });

    const session = await db.session.upsert({
      where: {
        userId_date: { userId, date },
      },
      update: {
        guesses: guessesString,
        won: wonGame,
        tries,
        guildId: verifiedGuildId,
        completedAt: new Date(),
      },
      create: {
        userId,
        date,
        tries,
        guildId: verifiedGuildId,
        guesses: guessesString,
        won: wonGame,
      },
    });

    if (verifiedGuildId) {
      await db.userGuild.upsert({
        where: { userId_guildId: { userId, guildId: verifiedGuildId } },
        create: { userId, guildId: verifiedGuildId },
        update: {},
      });
    }

    if (verifiedGuildId && verifiedChannelId) {
      await db.guildConfig.upsert({
        where: { guildId: verifiedGuildId },
        create: { guildId: verifiedGuildId, activeChannelId: verifiedChannelId },
        update: {},
      });
    }

    clog(console.log, `[apps/web/routes/session.js] Saved session for User ${userId} on ${date}`);
    res.json({ success: true, session });
  } catch (error) {
    clog(console.error, '[apps/web/routes/session.js] Error saving session:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/load-session
 * Load user's game session
 */
router.get('/api/load-session', requireDiscordUser, async (req, res) => {
  try {
    const { userId: claimedUserId, date } = req.query;

    if (claimedUserMismatch(req, claimedUserId)) {
      return res.status(403).json({
        error: 'userId does not match the authenticated Discord account',
      });
    }
    const userId = req.discordUser.id;

    if (typeof date !== 'string' || !date) {
      return res.status(400).json({ error: 'Missing date' });
    }
    if (!DATE_PATTERN.test(date)) {
      return res.status(400).json({ error: 'Invalid date. Use YYYY-MM-DD.' });
    }

    // Never send `seed`: it determines every past and future target word.
    let user = await db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        currentStreak: true,
        maxStreak: true,
        gamesPlayed: true,
        wins: true,
      },
    });

    if (!user) {
      user = { id: userId, currentStreak: 0, maxStreak: 0, gamesPlayed: 0, wins: 0 };
    }

    const session = await db.session.findUnique({
      where: {
        userId_date: { userId, date },
      },
    });

    res.json({
      success: true,
      user: user,
      session: session || null,
    });
  } catch (error) {
    clog(console.error, '[apps/web/routes/session.js] Error loading session:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
