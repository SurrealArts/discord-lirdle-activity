#!/bin/sh
set -eu
: "${DATABASE_URL:?DATABASE_URL must be set to a postgresql:// URL}"

echo "Applying database migrations..."
cd /app/packages/db
pnpm exec prisma migrate deploy

echo "Starting application..."
exec "$@"
