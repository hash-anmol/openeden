#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${DATABASE_URL:?set DATABASE_URL in .env}"
OUT="${1:-./backups/openeden-$(date -u +%Y%m%dT%H%M%SZ).dump}"
mkdir -p "$(dirname "$OUT")"
pg_dump --format=custom --no-owner --no-acl "$DATABASE_URL" -f "$OUT"
echo "Backup written to $OUT"
echo "IMPORTANT: also back up OPENEDEN_MASTER_KEY from .env; without it saved Apify tokens cannot be decrypted."
