import express from 'express';
import rateLimit from 'express-rate-limit';
import { clog } from '@lirdle/logger';
import { summarizeDailySessions } from '@lirdle/db/stats.js';
import { dateNumberToUtcDateString } from '../public/dates.js';

const router = express.Router();

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  message: 'Too many requests, please try again later.',
});

// These will be set by the main app
let db;

/**
 * Set dependencies for this route
 * @param {Object} deps - Dependencies object
 */
router.setDependencies = function (deps) {
  db = deps.db;
};

/**
 * GET /stats/:fileName
 * Compute one day's aggregate stats from the Session table.
 */
router.get('/stats/:fileName', limiter, async (req, res) => {
  const fileName = req.params.fileName;
  if (!/^day\d{4}\.json$/.test(fileName)) {
    return res.status(400).json({ error: 'Invalid request' });
  }
  try {
    const days = Number(fileName.slice(3, 7));
    const date = dateNumberToUtcDateString(20230218 + days);
    const sessions = await db.session.findMany({
      where: { date },
      select: { won: true, tries: true },
    });
    const { started, finished, average } = summarizeDailySessions(sessions);
    return res.json({ started, finished, finishedDetails: { average } });
  } catch (error) {
    clog(console.error, '[apps/web/routes/stats.js] Error computing daily stats:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
