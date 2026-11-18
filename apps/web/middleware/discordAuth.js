import { clog } from '@lirdle/logger';

const DISCORD_API = 'https://discord.com/api/v10';
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_USER_CACHE_ENTRIES = 2000;
const MAX_GUILDS_PER_PAGE = 200;
// Discord caps a user at 2000 guilds; this bounds the paging loop.
const MAX_GUILD_PAGES = 10;

/**
 * token -> verified identity. Tokens are short-lived OAuth access tokens;
 * caching avoids a Discord round-trip on every guess/save.
 * @type {Map<string, { id: string, username: string, expiresAt: number }>}
 */
const userCache = new Map();

/**
 * token -> the account's guild ids. Discord has no single-guild lookup for OAuth
 * tokens (`/users/@me/guilds/{id}` answers 405), so membership comes from the
 * paginated guild list, cached as one set per token.
 * @type {Map<string, { guilds: Set<string>, expiresAt: number }>}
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
 * Read every guild the token's account belongs to, following pagination.
 * @param {string} token
 * @returns {Promise<Set<string>>}
 */
async function fetchGuildIds(token) {
  const guildIds = new Set();
  let after = null;

  for (let page = 0; page < MAX_GUILD_PAGES; page += 1) {
    const query = new URLSearchParams({ limit: String(MAX_GUILDS_PER_PAGE) });
    if (after) query.set('after', after);

    const guilds = await discordRequest(token, `/users/@me/guilds?${query.toString()}`);
    if (!Array.isArray(guilds) || guilds.length === 0) break;

    for (const guild of guilds) guildIds.add(guild.id);
    if (guilds.length < MAX_GUILDS_PER_PAGE) break;

    after = guilds[guilds.length - 1].id;
  }

  return guildIds;
}

/**
 * Check whether the token's account is a member of a guild.
 * @param {string} token
 * @param {string} guildId
 * @returns {Promise<boolean|null>} null when membership cannot be verified
 */
export async function checkGuildMembership(token, guildId) {
  if (!token || !guildId) return null;

  const now = Date.now();
  const cached = guildCache.get(token);
  if (cached && now < cached.expiresAt) return cached.guilds.has(guildId);

  try {
    const guilds = await fetchGuildIds(token);
    guildCache.set(token, { guilds, expiresAt: now + CACHE_TTL_MS });
    pruneCache(guildCache, MAX_USER_CACHE_ENTRIES);
    return guilds.has(guildId);
  } catch (error) {
    clog(
      console.error,
      '[apps/web/middleware/discordAuth.js] Could not verify guild membership:',
      error,
    );
    return null;
  }
}
