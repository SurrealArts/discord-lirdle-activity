#!/bin/sh
set -eu
: "${SQLITE_DB:?SQLITE_DB must be an absolute path}"
: "${PG_URL:?PG_URL must be a postgresql:// URL}"
case "$SQLITE_DB" in /*) ;; *) echo "SQLITE_DB must be absolute" >&2; exit 1 ;; esac

# Prisma URLs carry ?schema=public, which pgloader rejects in the INTO target.
PG_URL_LOAD=${PG_URL%%\?*}

load_file=$(mktemp)
trap 'rm -f "$load_file"' EXIT

cat >"$load_file" <<EOF
LOAD DATABASE
     FROM sqlite://$SQLITE_DB
     INTO $PG_URL_LOAD
WITH create no tables, create indexes, disable triggers, quote identifiers,
     batch rows = 10000, prefetch rows = 10000
CAST type integer to integer using integer-to-string,
     type boolean to boolean using integer-to-string,
     type datetime to timestamptz using sqlite-timestamp-to-timestamp
BEFORE LOAD DO
  \$\$ TRUNCATE TABLE "UserGuild", "Session", "DailyWord", "GuildConfig", "User" CASCADE; \$\$
SET TimeZone to 'UTC', work_mem to '16MB', maintenance_work_mem to '256MB';
EOF

if [ "${DRY_RUN:-0}" = "1" ]; then
  cat "$load_file"
  exit 0
fi

pgloader --on-error-stop "$load_file"
