#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -f .env ]; then
  cp .env.example .env
  node -e '
    const fs=require("fs"), c=require("crypto");
    let s=fs.readFileSync(".env","utf8");
    const r=()=>c.randomBytes(32).toString("hex");
    for(const k of ["POSTGRES_PASSWORD","OPENEDEN_MASTER_KEY","BETTER_AUTH_SECRET","SETUP_TOKEN"]) s=s.replace(k+"=CHANGE_ME", k+"="+r());
    s=s.replace("OPENEDEN_INSTANCE_ID=CHANGE_ME","OPENEDEN_INSTANCE_ID=oe-"+r().slice(0,16));
    const pass=s.match(/^POSTGRES_PASSWORD=(.*)$/m)[1];
    s=s.replace("DATABASE_URL=postgres://openeden:CHANGE_ME@localhost:5432/openeden","DATABASE_URL=postgres://openeden:"+pass+"@localhost:5432/openeden");
    fs.writeFileSync(".env",s);
  '
fi
set -a; source .env; set +a
docker compose up -d postgres
for i in $(seq 1 40); do
  if pg_isready -h localhost -p 5432 -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null 2>&1; then break; fi
  sleep 1
done
node scripts/migrate.mjs
SEED_DEMO=1 pnpm db:seed
pnpm build
echo "Local seeded instance ready at ${APP_URL:-http://localhost:3000} (run 'docker compose up -d web worker' or 'pnpm start')."
