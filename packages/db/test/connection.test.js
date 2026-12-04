import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveDatabaseUrl } from '../connection.js';

test('accepts postgresql and postgres URLs unchanged', () => {
  const postgresql = 'postgresql://u:p@localhost:5432/lirdle?schema=public';
  const postgres = 'postgres://u:p@localhost:5432/lirdle?schema=public';

  assert.equal(resolveDatabaseUrl(postgresql), postgresql);
  assert.equal(resolveDatabaseUrl(postgres), postgres);
});

test('rejects missing, unparsable, and non-postgres URLs', () => {
  assert.throws(() => resolveDatabaseUrl(''), /DATABASE_URL/);
  assert.throws(() => resolveDatabaseUrl(undefined), /DATABASE_URL/);
  assert.throws(() => resolveDatabaseUrl('not a url'), /DATABASE_URL/);
  assert.throws(() => resolveDatabaseUrl('file:dev.db'), /postgres/i);
  assert.throws(() => resolveDatabaseUrl('https://example.com/db'), /postgres/i);
});
