#!/usr/bin/env node
import process from 'node:process';
import { resolveDatabaseUrl } from '../connection.js';
import { normalizeSessionRow } from './migration-checks.js';

const TABLES = ['User', 'UserGuild', 'DailyWord', 'GuildConfig', 'Session'];
const SESSION_COLUMNS =
  '"id", "userId", "guildId", "date", "tries", "won", "completedAt", "updatedAt"';
const BOOLEAN_COLUMNS = ['monthlyStatsEnabled', 'leaderboardPing'];

/** Print the CLI usage. */
function usage() {
  console.log(
    'Usage: DATABASE_URL=postgresql://... node packages/db/scripts/verify-migration.js --sqlite <path>',
  );
}

/**
 * Read `--sqlite <path>` and `--help` from the command line.
 * @param {string[]} argv - Arguments after the script name
 * @returns {{ help: boolean, sqlite: string | null }} Parsed arguments
 */
function parseArgs(argv) {
  const parsed = { help: false, sqlite: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--help' || argv[i] === '-h') parsed.help = true;
    if (argv[i] === '--sqlite') {
      parsed.sqlite = argv[i + 1] ?? null;
      i += 1;
    }
  }
  return parsed;
}

/** @param {string} name @param {boolean} ok @param {string} detail */
function check(name, ok, detail) {
  if (ok) {
    console.log(`PASS ${name}`);
    return true;
  }
  console.log(`FAIL ${name}: ${detail}`);
  return false;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    usage();
    return;
  }
  if (!args.sqlite) {
    usage();
    throw new Error('--sqlite <path> is required');
  }

  const { DatabaseSync } = await import('node:sqlite');
  const { Pool } = await import('pg');
  const pool = new Pool({ connectionString: resolveDatabaseUrl(process.env.DATABASE_URL) });
  const sqlite = new DatabaseSync(args.sqlite, { readOnly: true });
  let ok = true;

  try {
    for (const table of TABLES) {
      const local = sqlite.prepare(`SELECT COUNT(*) AS count FROM "${table}"`).get().count;
      const { rows } = await pool.query(`SELECT COUNT(*)::int AS count FROM "${table}"`);
      ok =
        check(
          `count ${table}`,
          local === rows[0].count,
          `sqlite ${local} != postgres ${rows[0].count}`,
        ) && ok;
    }

    const localUsers = sqlite
      .prepare(
        'SELECT COALESCE(SUM("gamesPlayed"), 0) AS gamesPlayed, COALESCE(SUM("wins"), 0) AS wins FROM "User"',
      )
      .get();
    const { rows: remoteUsers } = await pool.query(
      'SELECT COALESCE(SUM("gamesPlayed"), 0)::int AS "gamesPlayed", COALESCE(SUM("wins"), 0)::int AS wins FROM "User"',
    );
    ok =
      check(
        'user aggregates',
        Number(localUsers.gamesPlayed) === remoteUsers[0].gamesPlayed &&
          Number(localUsers.wins) === remoteUsers[0].wins,
        `sqlite ${JSON.stringify(localUsers)} != postgres ${JSON.stringify(remoteUsers[0])}`,
      ) && ok;

    const sessionAggregate = `SELECT COALESCE(SUM(tries), 0) AS tries,
              COALESCE(SUM(CASE WHEN won THEN 1 ELSE 0 END), 0) AS wins,
              MIN(date) AS "minDate", MAX(date) AS "maxDate"
         FROM "Session"`;
    const localSessions = sqlite.prepare(sessionAggregate).get();
    const { rows: remoteSessions } = await pool.query(
      sessionAggregate
        .replaceAll('COALESCE(SUM(tries), 0)', 'COALESCE(SUM(tries), 0)::int')
        .replaceAll(
          'COALESCE(SUM(CASE WHEN won THEN 1 ELSE 0 END), 0)',
          'COALESCE(SUM(CASE WHEN won THEN 1 ELSE 0 END), 0)::int',
        ),
    );
    ok =
      check(
        'session aggregates',
        Number(localSessions.tries) === remoteSessions[0].tries &&
          Number(localSessions.wins) === remoteSessions[0].wins &&
          (localSessions.minDate ?? null) === (remoteSessions[0].minDate ?? null) &&
          (localSessions.maxDate ?? null) === (remoteSessions[0].maxDate ?? null),
        `sqlite ${JSON.stringify(localSessions)} != postgres ${JSON.stringify(remoteSessions[0])}`,
      ) && ok;

    for (const column of BOOLEAN_COLUMNS) {
      const local = sqlite
        .prepare(
          `SELECT COALESCE(SUM(CASE WHEN "${column}" THEN 1 ELSE 0 END), 0) AS count FROM "GuildConfig"`,
        )
        .get().count;
      const { rows } = await pool.query(
        `SELECT COALESCE(SUM(CASE WHEN "${column}" THEN 1 ELSE 0 END), 0)::int AS count FROM "GuildConfig"`,
      );
      ok =
        check(
          `GuildConfig.${column}`,
          Number(local) === rows[0].count,
          `sqlite ${local} != postgres ${rows[0].count}`,
        ) && ok;
    }

    const localRows = sqlite
      .prepare(`SELECT ${SESSION_COLUMNS} FROM "Session" ORDER BY "id" LIMIT 100`)
      .all()
      .map(normalizeSessionRow);
    const { rows } = await pool.query(
      `SELECT ${SESSION_COLUMNS} FROM "Session" ORDER BY "id" LIMIT 100`,
    );
    ok =
      check(
        'sampled sessions',
        JSON.stringify(localRows) === JSON.stringify(rows.map(normalizeSessionRow)),
        `${localRows.length} sqlite rows differ from ${rows.length} postgres rows`,
      ) && ok;

    for (const [label, query] of [
      [
        'orphan sessions (user)',
        `SELECT COUNT(*) AS count FROM "Session" s LEFT JOIN "User" u ON u."id" = s."userId" WHERE u."id" IS NULL`,
      ],
      [
        'orphan sessions (day)',
        `SELECT COUNT(*) AS count FROM "Session" s LEFT JOIN "DailyWord" d ON d."date" = s."date" WHERE d."date" IS NULL`,
      ],
    ]) {
      const local = sqlite.prepare(query).get().count;
      const { rows } = await pool.query(query);
      ok =
        check(
          label,
          Number(local) === Number(rows[0].count),
          `sqlite ${local} != postgres ${rows[0].count}`,
        ) && ok;
    }

    const { rows: missingTimestamps } = await pool.query(
      `SELECT COUNT(*)::int AS count FROM "Session" WHERE "completedAt" IS NULL OR "updatedAt" IS NULL`,
    );
    ok =
      check(
        'no null timestamps',
        missingTimestamps[0].count === 0,
        `${missingTimestamps[0].count} rows`,
      ) && ok;
  } finally {
    sqlite.close();
    await pool.end();
  }

  console.log(ok ? 'PASS migration verified' : 'FAIL migration mismatch');
  process.exitCode = ok ? 0 : 1;
}

main().catch((error) => {
  console.error(`FAIL ${error.message}`);
  process.exitCode = 1;
});
