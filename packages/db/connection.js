/**
 * Validate the connection string the app, Prisma, and the migration scripts use.
 * A missing or SQLite URL must fail here instead of silently opening a local file.
 * @param {string} [rawUrl] - Connection string; defaults to process.env.DATABASE_URL
 * @returns {string} The original, unmodified connection string
 * @throws {Error} When the URL is missing, unparsable, or not a postgres URL
 */
export function resolveDatabaseUrl(rawUrl = process.env.DATABASE_URL) {
  if (!rawUrl) {
    throw new Error('DATABASE_URL is required (postgresql://...)');
  }

  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('DATABASE_URL is not a valid URL');
  }

  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new Error('DATABASE_URL must be a postgresql:// or postgres:// URL');
  }

  return rawUrl;
}
