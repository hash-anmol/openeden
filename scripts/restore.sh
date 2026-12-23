#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${DATABASE_URL:?set DATABASE_URL in .env}"
: "${1:?usage: scripts/restore.sh <backup.dump>}"
pg_restore --clean --if-exists --no-owner --no-acl --dbname="$DATABASE_URL" "$1"
echo "Restored $1 into DATABASE_URL"
echo "Ensure OPENEDEN_MASTER_KEY matches the instance that created the backup."
