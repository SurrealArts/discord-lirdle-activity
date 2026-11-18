import { clog } from '@lirdle/logger';

const DISCORD_API = 'https://discord.com/api/v10';
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_USER_CACHE_ENTRIES = 2000;
const MAX_GUILD_CACHE_ENTRIES = 5000;
const SEPARATOR = '\u0000';

/**
 * token -> verified identity. Tokens are short-lived OAuth access tokens;
 * caching avoids a Discord round-trip on every guess/save.
 * @type {Map<string, { id: string, username: string, expiresAt: number }>}
 */
const userCache = new Map();

/**
 * `${token}\0${guildId}` -> membership. Checking one guild at a time avoids
 * paging through /users/@me/guilds, which only returns 200 guilds and would
 * wrongly reject members of large servers.
 * @type {Map<string, { member: boolean, expiresAt: number }>}
 */
const guildCache = new Map();

/**
 * Evict expired entries, then the oldest entries if the cache is still over
 * its limit.
 * @param {Map<string, { expiresAt: number }>} cache
 * @param {number} maxEntries
 */
function pruneCache(cache, maxEntries) {
  const now = Date.now();
  for (const [key, entry] of cache) {
    if (now >= entry.expiresAt) cache.delete(key);
  }
  while (cache.size > maxEntries) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** @param {import('express').Request} req */
function readBearerToken(req) {
  const header = req.get('authorization') || '';
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1] : null;
}

/**
 * Call the Discord API with the user's OAuth token.
 * @param {string} token
 * @param {string} route
 */
async function discordRequest(token, route) {
  const response = await fetch(`${DISCORD_API}${route}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const error = new Error(`Discord API ${route} returned ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

/**
 * Resolve (and cache) the Discord account behind an access token.
 * @param {string} token
 */
async function getIdentity(token) {
  const now = Date.now();
  const cached = userCache.get(token);
  if (cached && now < cached.expiresAt) return cached;

  const user = await discordRequest(token, '/users/@me');
  const entry = {
    id: user.id,
    username: user.username,
    expiresAt: now + CACHE_TTL_MS,
  };
  userCache.set(token, entry);
  pruneCache(userCache, MAX_USER_CACHE_ENTRIES);
  return entry;
}

/**
 * Express middleware: require a valid Discord OAuth access token and expose
 * the verified account as `req.discordUser` (never trust a body/query userId).
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
export async function requireDiscordUser(req, res, next) {
  const token = readBearerToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Missing Discord access token' });
  }

  try {
    const identity = await getIdentity(token);
    req.discordToken = token;
    req.discordUser = identity;
    return next();
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      userCache.delete(token);
      return res.status(401).json({ error: 'Invalid or expired Discord access token' });
    }
    clog(console.error, '[apps/web/middleware/discordAuth.js] Token validation failed:', error);
    return res.status(502).json({ error: 'Could not verify Discord account' });
  }
}

/**
 * Reject a request that names a different account than the authenticated one.
 * The authoritative id always comes from the OAuth token.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {unknown} claimedUserId
 * @returns {boolean} true when the request was rejected (response already sent)
 */
export function rejectForeignUserId(req, res, claimedUserId) {
  if (claimedUserId === undefined || claimedUserId === req.discordUser.id) {
    return false;
  }
  res.status(403).json({ error: 'userId does not match the authenticated Discord account' });
  return true;
}

/**
 * Check whether the token's account is a member of a guild.
 * @param {string} token
 * @param {string} guildId
 * @returns {Promise<boolean|null>} null when membership cannot be verified
 */
export async function checkGuildMembership(token, guildId) {
  if (!token || !guildId) return null;

  const key = `${token}${SEPARATOR}${guildId}`;
  const now = Date.now();
  const cached = guildCache.get(key);
  if (cached && now < cached.expiresAt) return cached.member;

  try {
    const response = await fetch(`${DISCORD_API}/users/@me/guilds/${encodeURIComponent(guildId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    // 403/404 means the account is not a member (or the guild is gone).
    if (response.status === 403 || response.status === 404) {
      guildCache.set(key, { member: false, expiresAt: now + CACHE_TTL_MS });
      pruneCache(guildCache, MAX_GUILD_CACHE_ENTRIES);
      return false;
    }
    if (!response.ok) {
      const error = new Error(`Discord API guild lookup returned ${response.status}`);
      error.status = response.status;
      throw error;
    }

    await response.json();
    guildCache.set(key, { member: true, expiresAt: now + CACHE_TTL_MS });
    pruneCache(guildCache, MAX_GUILD_CACHE_ENTRIES);
    return true;
  } catch (error) {
    clog(
      console.error,
      '[apps/web/middleware/discordAuth.js] Could not verify guild membership:',
      error,
    );
    return null;
  }
}
