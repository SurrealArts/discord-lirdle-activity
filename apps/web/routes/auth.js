import express from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { clog } from '@lirdle/logger';

const router = express.Router();

// Exchanging a code is the one place the client secret is spent, so a code may
// only be traded by the browser session that asked for it: the page fetches a
// challenge first and must return the same nonce in the body and in a
// host-scoped, SameSite=Strict cookie. Another origin can neither read the nonce
// nor have that cookie attached, so a leaked code is not enough on its own.
const CHALLENGE_COOKIE = 'lirdle_oauth_nonce';
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const CHALLENGE_PATH = '/api/token';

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

/** @param {import('express').Request} req */
function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return decodeURIComponent(value.join('='));
  }
  return null;
}

/**
 * Does the request carry the challenge this browser was issued? The cookie is
 * cleared after each exchange, so a nonce is good for one token request.
 * @param {import('express').Request} req
 */
function hasChallenge(req) {
  const { nonce } = req.body ?? {};
  const cookie = readCookie(req, CHALLENGE_COOKIE);
  if (typeof nonce !== 'string' || !cookie || nonce.length !== cookie.length) return false;
  return timingSafeEqual(Buffer.from(nonce), Buffer.from(cookie));
}

/**
 * GET /api/token/challenge
 * Start a token exchange: returns a nonce and stores it in this host's cookie.
 */
router.get('/api/token/challenge', (req, res) => {
  const nonce = randomBytes(32).toString('hex');
  res.cookie(CHALLENGE_COOKIE, nonce, {
    httpOnly: true,
    sameSite: 'strict',
    secure: req.secure,
    path: CHALLENGE_PATH,
    maxAge: CHALLENGE_TTL_MS,
  });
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
  if (!hasChallenge(req)) {
    return res.status(403).json({ error: 'Missing or expired token challenge' });
  }
  res.clearCookie(CHALLENGE_COOKIE, { path: CHALLENGE_PATH });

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
