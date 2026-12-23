#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example"
fi

gen_secret() { node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))"; }
set_var() {
  local key="$1" val="$2"
  if grep -q "^${key}=" .env; then
    node -e '
      const fs=require("fs"); const [k,v]=process.argv.slice(1);
      const s=fs.readFileSync(".env","utf8").replace(new RegExp("^"+k+"=.*$","m"), k+"="+v);
      fs.writeFileSync(".env",s);
    ' "$key" "$val"
  else
    printf '%s=%s\n' "$key" "$val" >> .env
  fi
}

set_var POSTGRES_PASSWORD "$(gen_secret)"
DB_PASS="$(grep '^POSTGRES_PASSWORD=' .env | cut -d= -f2-)"
set_var DATABASE_URL "postgres://openeden:${DB_PASS}@localhost:5432/openeden"
set_var OPENEDEN_MASTER_KEY "$(gen_secret)"
set_var BETTER_AUTH_SECRET "$(gen_secret)"
set_var SETUP_TOKEN "$(gen_secret)"
set_var OPENEDEN_INSTANCE_ID "oe-$(gen_secret | cut -c1-16)"
set_var APP_URL "http://localhost:${WEB_PORT:-3000}"

echo "Secrets generated in .env — back up OPENEDEN_MASTER_KEY (needed to decrypt Apify keys)."
docker compose up -d --build postgres web worker
echo "Waiting for /api/health ..."
for i in $(seq 1 60); do
  if curl -fsS "http://localhost:${WEB_PORT:-3000}/api/health" >/dev/null 2>&1; then
    echo "OpenEden is healthy."
    break
  fi
  sleep 2
done
docker compose exec -T web node scripts/migrate.mjs
echo "Setup token: $(grep '^SETUP_TOKEN=' .env | cut -d= -f2-)"
echo "Open http://localhost:${WEB_PORT:-3000}/setup?token=\$SETUP_TOKEN"
