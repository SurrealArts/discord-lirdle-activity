import express from 'express';
import { randomBytes } from 'node:crypto';
import { clog } from '@lirdle/logger';

const router = express.Router();

// Exchanging a code is the one place the client secret is spent, so a code may
// only be traded by a client that asked for a challenge first: the page fetches
// a nonce and must return it with the code. The nonce cannot travel in a cookie
// because the Activity runs in Discord's iframe, where browsers drop third-party
// cookies — that left desktop and browser players failing the exchange with
// "Missing or expired token challenge" while the mobile client still worked.
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_CHALLENGES = 5000;

/**
 * Outstanding challenges: nonce -> expiry. A nonce is spent by the exchange, so
 * an issued challenge is good for exactly one token request.
 * @type {Map<string, number>}
 */
const challenges = new Map();

// These will be set by the main app
let CLIENT_ID;
let CLIENT_SECRET;

/**
 * Set dependencies for this route
 * @param {Object} deps - Dependencies object
 */
router.setDependencies = function (deps) {
  CLIENT_ID = deps.CLIENT_ID;
  CLIENT_SECRET = deps.CLIENT_SECRET;
};

/** Drop expired challenges, then the oldest if the table is still full. */
function pruneChallenges() {
  const now = Date.now();
  for (const [nonce, expiresAt] of challenges) {
    if (now >= expiresAt) challenges.delete(nonce);
  }
  while (challenges.size > MAX_CHALLENGES) {
    const oldest = challenges.keys().next().value;
    if (oldest === undefined) break;
    challenges.delete(oldest);
  }
}

/**
 * Spend a challenge. Returns false for an unknown, expired, or reused nonce.
 * @param {unknown} nonce
 */
function consumeChallenge(nonce) {
  if (typeof nonce !== 'string' || nonce.length === 0) return false;
  pruneChallenges();
  const expiresAt = challenges.get(nonce);
  if (expiresAt === undefined) return false;
  challenges.delete(nonce);
  return Date.now() < expiresAt;
}

/**
 * GET /api/token/challenge
 * Start a token exchange: issue a single-use nonce for the caller.
 */
router.get('/api/token/challenge', (req, res) => {
  pruneChallenges();
  const nonce = randomBytes(32).toString('hex');
  challenges.set(nonce, Date.now() + CHALLENGE_TTL_MS);
  res.set('Cache-Control', 'no-store');
  res.json({ nonce });
});

/**
 * POST /api/token
 * Exchange authorization code for access token
 */
router.post('/api/token', async (req, res) => {
  const { code } = req.body ?? {};
  if (typeof code !== 'string' || code.length === 0) {
    return res.status(400).json({ error: 'Missing authorization code' });
  }
  if (!consumeChallenge(req.body?.nonce)) {
    return res.status(403).json({ error: 'Missing or expired token challenge' });
  }

  try {
    const response = await fetch(`https://discord.com/api/oauth2/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        grant_type: 'authorization_code',
        code,
      }),
    });

    const data = await response.json();
    // The body holds an access token; never let a proxy or browser cache it.
    res.set('Cache-Control', 'no-store');
    res.send(data);
  } catch (error) {
    clog(console.error, '[apps/web/routes/auth.js] Error fetching token:', error);
    res.status(500).send('Error fetching token');
  }
});

export default router;
