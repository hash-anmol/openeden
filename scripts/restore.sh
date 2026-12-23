#!/usr/bin/env bash
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"

if [ "$#" -lt 1 ] || [ -z "$1" ]; then
  echo "usage: scripts/restore.sh <backup.dump>" >&2
  exit 1
fi
case "$1" in
  /*) FILE="$1" ;;
  *) FILE="$(pwd)/$1" ;;
esac
if [ ! -f "$FILE" ]; then
  echo "restore.sh: backup file not found: $FILE" >&2
  exit 1
fi

cd "$REPO_ROOT"
if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

PG_USER="${POSTGRES_USER:-openeden}"
PG_DB="${POSTGRES_DB:-openeden}"

echo "Restoring $FILE ..."
echo "Stop web and worker first if they are running (docker compose stop web worker)."
if command -v docker >/dev/null 2>&1 \
  && docker compose ps --status running --services 2>/dev/null | grep -qx postgres; then
  # Clean schemas first so pg_restore --clean does not trip over inherited constraints
  # on pg-boss partitioned tables, then restore with --no-owner/--no-acl.
  docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -q -U "$PG_USER" -d "$PG_DB" \
      -c 'SET client_min_messages TO WARNING; DROP SCHEMA IF EXISTS pgboss CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;'
  docker compose exec -T postgres pg_restore --clean --if-exists --no-owner --no-acl -U "$PG_USER" -d "$PG_DB" < "$FILE"
else
  : "${DATABASE_URL:?set DATABASE_URL in .env or start the compose postgres service}"
  command -v pg_restore >/dev/null 2>&1 || {
    echo "restore.sh: no running compose postgres service and pg_restore is not installed" >&2
    exit 1
  }
  if command -v psql >/dev/null 2>&1; then
    psql -v ON_ERROR_STOP=1 -q "$DATABASE_URL" \
    -c 'SET client_min_messages TO WARNING; DROP SCHEMA IF EXISTS pgboss CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;'
  fi
  pg_restore --clean --if-exists --no-owner --no-acl --dbname="$DATABASE_URL" "$FILE"
fi

echo "Restored $FILE into database ${PG_DB}"
echo "IMPORTANT: ensure OPENEDEN_MASTER_KEY in .env matches the instance that created this backup; without it saved Apify keys cannot be decrypted."
