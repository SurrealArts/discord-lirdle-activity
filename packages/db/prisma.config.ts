import { defineConfig } from 'prisma/config';
import dotenvFlow from 'dotenv-flow';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

dotenvFlow.config({ path: repoRoot });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // Placeholder only so `prisma generate` can run without a database.
    url: process.env.DATABASE_URL || 'postgresql://build:build@localhost:5432/lirdle',
  },
});
