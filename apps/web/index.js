import '../../config.js';
import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import path from 'path';
import { readFile } from 'fs/promises';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import { clog } from '@lirdle/logger';

import authRoutes from './routes/auth.js';
import guessRoutes from './routes/guess.js';
import sessionRoutes from './routes/session.js';
import configRoutes from './routes/config.js';
import leaderboardRoutes from './routes/leaderboard.js';
import teaseRoutes from './routes/tease.js';
import statsRoutes from './routes/stats.js';
import usageRoutes from './routes/usage.js';
import userRoutes from './routes/user.js';
import activityLaunchRoutes from './routes/activity-launch.js';
import { logRejectedRequest } from './middleware/requestLog.js';

const { db } = await import('@lirdle/db');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.WEB_PORT || 3000;
const CLIENT_ID = process.env.CLIENT_ID;
const CLIENT_SECRET = process.env.CLIENT_SECRET;

const app = express();

app.use(cors());
app.use(express.json());
app.set('trust proxy', 1);

const PUBLIC_DIR = path.join(__dirname, 'public');
const { version: APP_VERSION } = JSON.parse(
  await readFile(new URL('../../package.json', import.meta.url), 'utf8'),
);

/**
 * Every page and asset request reads a file, so a per-IP cap keeps a flood from
 * turning into unbounded disk I/O. The window is wide enough for one page load
 * (index.html plus its scripts and styles) many times over, while still
 * limiting how fast a client can ask for files.
 */
const assetLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many requests, please try again later.',
});

/**
 * Serve the page and its local JS/CSS with the running version stamped in.
 * Asset URLs carry `?v=<version>`, so a release always fetches fresh files: a
 * stylesheet cached for hours used to leave players on the old UI after a
 * deploy. HTML/CSS/JS are also marked no-cache so they revalidate every load.
 */
app.use(assetLimiter);
app.use((req, res, next) => {
  const isPage = req.path === '/' || req.path === '/index.html';
  if (!isPage && !/\.(?:js|css)$/.test(req.path)) return next();

  const file = isPage
    ? path.join(PUBLIC_DIR, 'index.html')
    : path.join(PUBLIC_DIR, path.normalize(req.path));
  if (!file.startsWith(PUBLIC_DIR)) return next();

  readFile(file, 'utf8').then(
    (contents) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.type(path.extname(file)).send(contents.replaceAll('__VERSION__', APP_VERSION));
    },
    () => next(),
  );
});

app.use(express.static(PUBLIC_DIR, { index: false }));

authRoutes.setDependencies({ CLIENT_ID, CLIENT_SECRET });
guessRoutes.setDependencies({ db, crypto, CLIENT_SECRET });
sessionRoutes.setDependencies({ db, crypto });
configRoutes.setDependencies({ CLIENT_ID, db });
teaseRoutes.setDependencies({ __dirname });
statsRoutes.setDependencies({ db });

// Sign-in and guess failures are the two that players report, so their
// rejections are logged rather than left to the browser console.
app.use('/api/token', logRejectedRequest);
app.use('/api/guess', logRejectedRequest);

app.use('/', authRoutes);
app.use('/', guessRoutes);
app.use('/', sessionRoutes);
app.use('/', configRoutes);
app.use('/', leaderboardRoutes);
app.use('/', usageRoutes);
app.use('/', teaseRoutes);
app.use('/', statsRoutes);
app.use('/', userRoutes);
app.use('/', activityLaunchRoutes);

app.listen(PORT, () => {
  clog(
    console.log,
    `[apps/web/index.js] Lirdle frontend & API running at http://localhost:${PORT}`,
  );
});
