![version](https://img.shields.io/badge/version-1.0.3-blue)

# Lirdle: Discord Activity & Bot

A full-stack Discord application bringing the "One Lie Per Line" word game natively to Discord voice channels. This project is structured as a **pnpm v11 monorepo** and includes the interactive Activity frontend, an Express backend, a Discord.js utility bot, and a PostgreSQL database. I dedicate this to Eric Promislow for the original [lirdle game](https://lirdle.com)! (His [github repo](https://github.com/ericpromislow/lirdle))

## Features

- **Discord Activity:** Play Lirdle natively inside Discord voice channels.
- **Bot Commands:** Features `/status` and `/share`.
- **Cross-Device Sync:** Play on desktop, pick up on mobile. All synced.

---

## Deployment

This application is designed to be deployed using Docker. The database runs in a PostgreSQL container backed by the persistent Docker volume `lirdle_pg_data`, so game streaks are never lost.

### 1. Environment Setup

Create a `.env` file from `.env.example` in the root directory:

```env
# Key configuration for discord bot.
CLIENT_ID=your_client_id
CLIENT_SECRET=your_client_secret
TOKEN=your_bot_token
VERSION=1.1.0

# Shared secret for internal web -> bot calls (e.g. /api/activity-launch).
# Generate with: openssl rand -hex 32
INTERNAL_API_SECRET=your_internal_api_secret

IS_DOCKER=true
WEB_PORT=3000
BOT_PORT=3001

# Configure timezones for console output.
LOG_WITH_TIME=true
LOG_TIMEZONE=UTC

# Get your token from cloudflare's cloudflared.
TUNNEL_TOKEN=your_cloudflare_tunnel_token

# PostgreSQL. POSTGRES_PASSWORD is required by docker-compose.
POSTGRES_USER=lirdle
POSTGRES_PASSWORD=change-me
POSTGRES_DB=lirdle
POSTGRES_PORT=5432
DATABASE_URL=postgresql://lirdle:change-me@localhost:5432/lirdle?schema=public

# Integration tests only. Never point this at a production database.
TEST_DATABASE_URL=
```

### 2. Launch the Stack

Start the Web server, Bot, and Cloudflare Tunnel:

```bash
docker-compose up -d --build
```

### 3. Apply Migrations

The entrypoint applies committed migrations on every start. To run them by hand:

```bash
docker compose exec web pnpm db:migrate
```

`pnpm run force-reset-db` drops and rebuilds the database.

To move an existing SQLite database to PostgreSQL, run
`packages/db/scripts/migrate-sqlite.sh` (generates a pgloader command from the
SQLite file), load it, then check the result with
`packages/db/scripts/verify-migration.js --sqlite <path to dev.db>`.

---

## Local Development

If you are developing locally without Docker, follow these steps:

1. **Install Dependencies:**

   ```bash
   pnpm install
   pnpm approve-builds --all
   ```

2. **Start PostgreSQL and set `DATABASE_URL`.** Either bring up the compose `db`
   service or point `DATABASE_URL` at your own PostgreSQL 17 instance.

3. **Generate the Prisma Client and apply migrations:**

   ```bash
   pnpm --filter @lirdle/db exec prisma generate
   pnpm db:migrate
   ```

4. **Set `IS_DOCKER` in `.env` to `false`:**

   ```env
   # [...]
   VERSION=1.1.0
   INTERNAL_API_SECRET=your_internal_api_secret

   IS_DOCKER=false
   WEB_PORT=3000
   BOT_PORT=3001
   # [...]
   ```

5. **Start Development Servers:**

   ```bash
   # Terminal 1: Run the Tunnel (./apps/web)
   npx cloudflared tunnel run --token <token>

   # Or this, just to make sure to use the provided free URL to
   # Discord Dev Portal -> Activity -> URL Mappings
   # Every run of this command changes the URL, so take note.
   npx cloudflared tunnel --url http://localhost:3000

   # Terminal 2: Run the Web and Bot App (./apps/web)
   pnpm run dev
   ```

### Docker

In case of running it with docker, do step 1 and 2 from [`Local
Development`](#local-development), and then run:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d
```

# LICENSE

Copyright (C) 2023 Bovination Productions, MIT License.\
Revamped for Lirdle Discord Activity 2026.
