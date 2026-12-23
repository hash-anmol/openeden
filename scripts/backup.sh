#!/usr/bin/env bash
set -euo pipefail
umask 077
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ "$#" -ge 1 ] && [ -n "$1" ]; then
  case "$1" in
    /*) OUT="$1" ;;
    *) OUT="$(pwd)/$1" ;;
  esac
else
  OUT="$REPO_ROOT/backups/openeden-$(date -u +%Y%m%dT%H%M%SZ).dump"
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

mkdir -p "$(dirname "$OUT")"

if command -v docker >/dev/null 2>&1 \
  && docker compose ps --status running --services 2>/dev/null | grep -qx postgres; then
  docker compose exec -T postgres pg_dump --format=custom --no-owner --no-acl -U "$PG_USER" -d "$PG_DB" > "$OUT"
else
  : "${DATABASE_URL:?set DATABASE_URL in .env or start the compose postgres service}"
  command -v pg_dump >/dev/null 2>&1 || {
    echo "backup.sh: no running compose postgres service and pg_dump is not installed" >&2
    exit 1
  }
  pg_dump --format=custom --no-owner --no-acl "$DATABASE_URL" -f "$OUT"
fi

echo "Backup written to $OUT"
echo "IMPORTANT: also back up OPENEDEN_MASTER_KEY from .env; without it saved Apify keys cannot be decrypted."
