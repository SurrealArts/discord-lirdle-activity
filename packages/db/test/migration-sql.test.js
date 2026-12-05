import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../prisma/migrations/20261203000000_init/migration.sql', import.meta.url),
  'utf8',
);

test('baseline migration creates the postgres schema prisma expects', () => {
  assert.match(migration, /CREATE TABLE "User"/);
  assert.match(migration, /CREATE TABLE "Session"/);
  assert.match(migration, /"won" BOOLEAN NOT NULL DEFAULT false/);
  assert.match(migration, /TIMESTAMPTZ\(3\)/);
  assert.match(migration, /CREATE UNIQUE INDEX "Session_userId_date_key"/);
});
