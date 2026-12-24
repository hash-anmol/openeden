#!/usr/bin/env bash
set -euo pipefail
umask 077
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

fail() {
  echo "setup-local.sh: $*" >&2
  exit 1
}

command -v node >/dev/null 2>&1 || fail "Node.js 22+ is required"
command -v pnpm >/dev/null 2>&1 || fail "pnpm 10 is required"
command -v docker >/dev/null 2>&1 || fail "Docker is required for the bundled Postgres container"
docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 is required (the 'docker compose' command)"

if [ ! -f .env ]; then
  cp .env.example .env
  chmod 600 .env 2>/dev/null || true
  echo "Created .env from .env.example"
fi

node <<'NODE'
const fs = require("fs");
const crypto = require("crypto");
let s = fs.readFileSync(".env", "utf8");
if (!s.endsWith("\n")) s += "\n";
const gen = () => crypto.randomBytes(32).toString("hex");
function get(key) {
  const m = s.match(new RegExp("^" + key + "=(.*)$", "m"));
  if (!m) return "";
  let v = m[1].trim();
  if (v.startsWith("'") && v.endsWith("'")) {
    v = v.slice(1, -1).replace(/'\\''/g, "'");
  } else if (v.startsWith('"') && v.endsWith('"')) {
    v = v.slice(1, -1);
  }
  return v;
}
function set(key, val) {
  const re = new RegExp("^" + key + "=.*$", "m");
  if (re.test(s)) s = s.replace(re, () => key + "=" + val);
  else s += key + "=" + val + "\n";
}
for (const [key, fallback] of [
  ["POSTGRES_DB", "openeden"],
  ["POSTGRES_USER", "openeden"],
  ["POSTGRES_PORT", "5432"],
  ["WEB_PORT", "3000"],
]) {
  const cur = get(key);
  if (!cur || cur === "CHANGE_ME") set(key, fallback);
}
for (const key of ["POSTGRES_PASSWORD", "OPENEDEN_MASTER_KEY", "BETTER_AUTH_SECRET", "SETUP_TOKEN"]) {
  const cur = get(key);
  if (!cur || cur === "CHANGE_ME") set(key, gen());
}
const instanceId = get("OPENEDEN_INSTANCE_ID");
if (!instanceId || instanceId === "CHANGE_ME") set("OPENEDEN_INSTANCE_ID", "oe-" + gen().slice(0, 16));
const user = get("POSTGRES_USER");
const pass = get("POSTGRES_PASSWORD");
const db = get("POSTGRES_DB");
const port = get("POSTGRES_PORT");
set("DATABASE_URL", `postgres://${user}:${pass}@localhost:${port}/${db}`);
const appUrl = get("APP_URL");
if (!appUrl || appUrl === "CHANGE_ME" || appUrl === "http://localhost:3000") {
  set("APP_URL", `http://localhost:${get("WEB_PORT")}`);
}
fs.writeFileSync(".env", s);
NODE
chmod 600 .env 2>/dev/null || true

set -a
# shellcheck disable=SC1091
. ./.env
set +a

POSTGRES_PORT="${POSTGRES_PORT:-5432}"
WEB_PORT="${WEB_PORT:-3000}"
POSTGRES_USER="${POSTGRES_USER:-openeden}"
POSTGRES_DB="${POSTGRES_DB:-openeden}"

echo "Starting Postgres container on localhost:${POSTGRES_PORT} ..."
if ! docker compose up -d postgres; then
  fail "could not start Postgres. If port ${POSTGRES_PORT} is already in use, set POSTGRES_PORT in .env (also keep DATABASE_URL in sync) and re-run, or point DATABASE_URL at an existing Postgres 18 instance and run 'node scripts/migrate.mjs && pnpm db:seed'."
fi

ready=0
for _ in $(seq 1 40); do
  if docker compose exec -T postgres pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
done
[ "$ready" = "1" ] || fail "Postgres did not become ready in time"

echo "Applying migrations..."
node scripts/migrate.mjs

echo "Seeding demo workspace (19 creators, 2,031 posts, lists, Library creators, fixture runs)..."
SEED_DEMO=1 pnpm db:seed

echo "Building web and worker..."
pnpm build

ADMIN_EMAIL="$(grep -E '^SEED_ADMIN_EMAIL=' .env | head -n 1 | cut -d= -f2-)"
ADMIN_PASSWORD="$(grep -E '^SEED_ADMIN_PASSWORD=' .env | head -n 1 | cut -d= -f2-)"
APP_URL_VALUE="${APP_URL:-http://localhost:${WEB_PORT}}"

cat <<EOF

Local seeded instance is ready.

Run the app (two terminals):
  PORT=${WEB_PORT} pnpm start        # web: ${APP_URL_VALUE}
  pnpm worker                        # background worker (demo mode, no network spend)

Or run in dev mode:
  pnpm dev                           # web on http://localhost:3000 (hot reload)
  pnpm worker:dev

Seeded demo login (demo-only credentials — change them for anything public):
  Email:    ${ADMIN_EMAIL}
  Password: ${ADMIN_PASSWORD}

Workspace: Anmol's GTM Lab — onboarding complete, demo mode, 2,031 posts, 5 lists, 6 Library creators.
EOF
