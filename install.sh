#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"

fail() {
  echo "install.sh: $*" >&2
  exit 1
}

command -v docker >/dev/null 2>&1 || fail "Docker is required (see https://docs.docker.com/get-docker/)"
docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 is required (the 'docker compose' command)"

gen_secret() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 32
  elif command -v od >/dev/null 2>&1; then
    od -An -N32 -tx1 /dev/urandom | tr -d ' \n'
  elif command -v node >/dev/null 2>&1; then
    node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))"
  else
    fail "cannot generate random secrets: install openssl, node, or od"
  fi
}

get_var() {
  grep -E "^${1}=" .env 2>/dev/null | head -n 1 | cut -d= -f2- || true
}

set_var() {
  local key="$1" val="$2"
  if grep -qE "^${key}=" .env; then
    awk -v k="$key" -v v="$val" 'BEGIN { FS="="; OFS="=" } $1 == k { print k "=" v; next } { print }' .env > .env.tmp
    mv .env.tmp .env
  else
    printf '%s=%s\n' "$key" "$val" >> .env
  fi
}

ensure_secret() {
  local key="$1" cur
  cur="$(get_var "$key")"
  if [ -z "$cur" ] || [ "$cur" = "CHANGE_ME" ]; then
    set_var "$key" "$(gen_secret)"
  fi
}

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example"
fi
chmod 600 .env 2>/dev/null || true

# Fill defaults for keys missing from older .env files without touching existing values.
for default_pair in "POSTGRES_DB=openeden" "POSTGRES_USER=openeden" "POSTGRES_PORT=5432" "WEB_PORT=3000"; do
  key="${default_pair%%=*}"
  fallback="${default_pair#*=}"
  cur="$(get_var "$key")"
  if [ -z "$cur" ] || [ "$cur" = "CHANGE_ME" ]; then
    set_var "$key" "$fallback"
  fi
done

ensure_secret POSTGRES_PASSWORD
ensure_secret OPENEDEN_MASTER_KEY
ensure_secret BETTER_AUTH_SECRET
ensure_secret SETUP_TOKEN

instance_id="$(get_var OPENEDEN_INSTANCE_ID)"
if [ -z "$instance_id" ] || [ "$instance_id" = "CHANGE_ME" ]; then
  set_var OPENEDEN_INSTANCE_ID "oe-$(gen_secret | cut -c1-16)"
fi

pg_user="$(get_var POSTGRES_USER)"
pg_pass="$(get_var POSTGRES_PASSWORD)"
pg_db="$(get_var POSTGRES_DB)"
pg_port="$(get_var POSTGRES_PORT)"
web_port="$(get_var WEB_PORT)"
set_var DATABASE_URL "postgres://${pg_user}:${pg_pass}@localhost:${pg_port}/${pg_db}"

app_url="$(get_var APP_URL)"
if [ -z "$app_url" ] || [ "$app_url" = "CHANGE_ME" ] || [ "$app_url" = "http://localhost:3000" ]; then
  set_var APP_URL "http://localhost:${web_port}"
  app_url="http://localhost:${web_port}"
fi
chmod 600 .env 2>/dev/null || true

docker compose config -q

echo "Building images and starting OpenEden (postgres, migrate, web, worker)..."
echo "First build can take a few minutes."
docker compose up -d --build postgres migrate web worker

health_url="http://localhost:${web_port}/api/health"
http_ok() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsS --max-time 5 "$1" >/dev/null 2>&1
  elif command -v wget >/dev/null 2>&1; then
    wget -q -T 5 -O /dev/null "$1" >/dev/null 2>&1
  else
    docker compose exec -T web node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1
  fi
}

echo "Waiting for ${health_url} ..."
deadline=$((SECONDS + 180))
until http_ok "$health_url"; do
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "install.sh: timed out waiting for ${health_url}" >&2
    docker compose ps >&2 || true
    docker compose logs --tail=80 migrate web worker >&2 || true
    exit 1
  fi
  sleep 2
done

echo
echo "OpenEden is up."
echo "  App URL:       ${app_url}"
echo "  First-run setup: open ${app_url}/setup?token=<SETUP_TOKEN>"
echo "  Read SETUP_TOKEN from .env with: grep '^SETUP_TOKEN=' .env"
echo "  Existing admin? Sign in at ${app_url}/login"
echo "  Optional TLS proxy: set SITE_ADDRESS (and APP_URL) in .env, then run: docker compose --profile caddy up -d"
echo
echo "CRITICAL: back up OPENEDEN_MASTER_KEY from .env; without it saved Apify keys cannot be decrypted."
