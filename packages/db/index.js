import pkg from '@prisma/client';
const { PrismaClient } = pkg;

import { PrismaPg } from '@prisma/adapter-pg';
import { resolveDatabaseUrl } from './connection.js';

const adapter = new PrismaPg({
  connectionString: resolveDatabaseUrl(process.env.DATABASE_URL),
});

/**
 * Prisma client instance connected to PostgreSQL through @prisma/adapter-pg.
 * DATABASE_URL must be a postgresql:// or postgres:// URL; there is no SQLite
 * fallback, so a missing value fails at import time.
 * @type {import('@prisma/client').PrismaClient}
 */
export const db = new PrismaClient({
  adapter,
});
