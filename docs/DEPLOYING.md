# Self-hosting and deploying OpenEden

OpenEden ships as one Docker image used by both the web app and the background worker, plus a Postgres 18 (`pgvector/pgvector:pg18`) container. `docker-compose.yml` runs `postgres`, a one-shot `migrate` service, `web`, `worker`, and an optional `caddy` profile for automatic HTTPS.

## Requirements

- A host with Docker Engine and Compose v2 (`docker compose`), or Node 22 + pnpm 10 for local development.
- ~2 GB RAM for the full stack; disk for Postgres data and backups.
- Outbound HTTPS to `api.apify.com` only when `OPENEDEN_DEMO_MODE=0` and real scraping is configured.
- Ports: `WEB_PORT` (default 3000) and `POSTGRES_PORT` (default 5432) on localhost; ports 80/443 if you enable the Caddy profile.

## Environment reference

Copy `.env.example` to `.env` and fill the values. `./install.sh` and `scripts/setup-local.sh` generate the random secrets for you.

| Variable | Required | Description |
| --- | --- | --- |
| `POSTGRES_PASSWORD` | yes | Postgres password used by the `postgres` container and interpolated into `DATABASE_URL`. |
| `OPENEDEN_MASTER_KEY` | yes | 32-byte secret (64 hex chars) used with HKDF to derive per-connection AES-256-GCM keys for Apify tokens. **Back this up separately from the database.** |
| `BETTER_AUTH_SECRET` | yes | Session signing secret for Better Auth. |
| `SETUP_TOKEN` | yes | One-time bootstrap token checked at `/setup?token=…`. Setup locks after the first admin is created. |
| `POSTGRES_DB` | no | Database name (default `openeden`). |
| `POSTGRES_USER` | no | Database user (default `openeden`). |
| `POSTGRES_PORT` | no | Host port published for Postgres (default `5432`); change if another Postgres uses 5432. |
| `WEB_PORT` | no | Host port published for the web app (default `3000`). |
| `DATABASE_URL` | host tools | Host-side connection string used by local scripts (`migrate.mjs`, seed, backup/restore fallback). Compose services override it with the internal `postgres` hostname. Keep the password in sync with `POSTGRES_PASSWORD`. |
| `APP_URL` | yes | Public base URL (`http://localhost:3000` locally, `https://your.domain` behind TLS). Used for Better Auth callbacks/cookies and links. |
| `AUTH_TRUSTED_ORIGINS` | no | Comma-separated extra origins allowed to sign in (LAN/tailnet previews, alternate domains). |
| `OPENEDEN_INSTANCE_ID` | yes | Random instance identifier (`oe-…`), returned by `/api/health` and attached to Library contributions. |
| `LIBRARY_BASE_URL` | no | Base URL of a hosted OpenEden Library API. Leave empty in local/demo mode. |
| `LIBRARY_REGISTER_TOKEN` | no | Bearer token for `POST /api/v1/instances` when registering a contributing instance. |
| `LIBRARY_OPEN_REGISTRATION` | no | `true` = allow unauthenticated `POST /api/v1/instances` (local dev/demo only; default closed). |
| `ALLOW_OPEN_SIGNUP` | no | `true` = allow public email signup (default closed; first-run uses `/setup` and invite tokens also work). |
| `AUTH_EMAIL_FROM` | email auth | From address used for magic links, email OTP codes and password resets (required for Resend or SMTP). |
| `RESEND_API_KEY` | no | Resend API key. When set together with `AUTH_EMAIL_FROM`, Resend is used before SMTP. |
| `SMTP_HOST` / `SMTP_PORT` | no | Generic SMTP fallback (`SMTP_PORT` defaults to `587`; port `465` uses implicit TLS, or set `SMTP_SECURE=true`). |
| `SMTP_USER` / `SMTP_PASS` | no | Optional SMTP credentials (used when both are set; leave blank for open local relays). |
| `OPENEDEN_DEV_MAIL_LOG` | no | `1` prints one-time sign-in links/codes and reset links to server logs. Localhost non-production instances do this automatically when no provider is configured; never enable on a shared/public server. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | no | Optional Google OAuth. Enabled only when both are set; restricted to existing/invited accounts under the signup lock. |
| `OPENEDEN_DEMO_MODE` | no | `1` = mocked Apify client and fixture runs (no network/spend); `0` = real Apify API calls with the workspace's encrypted token. |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | demo only | Credentials created by `pnpm db:seed` / `pnpm setup:local`. Change them for anything reachable by others; never use demo credentials in production. |
| `SEED_DEMO` | demo only | Set to `1` when running seed scripts for the demo snapshot. |
| `SITE_ADDRESS` | caddy only | Hostname Caddy serves and provisions TLS for (e.g. `openeden.example.com`). |
| `COMPOSE_PROJECT_NAME` | no | Optional Compose project name; defaults to the checkout directory name. |

## Install paths

### 1. `./install.sh` (recommended for self-hosting)

```bash
./install.sh
```

What it does:

1. Checks Docker and `docker compose`.
2. Copies `.env.example` → `.env` if missing. Existing values are preserved; only blank/`CHANGE_ME` secrets are generated (`POSTGRES_PASSWORD`, `OPENEDEN_MASTER_KEY`, `BETTER_AUTH_SECRET`, `SETUP_TOKEN`, `OPENEDEN_INSTANCE_ID`). `DATABASE_URL` is rewritten to match the current Postgres user/password/port.
3. Restricts `.env` permissions (`chmod 600`).
4. Runs `docker compose up -d --build postgres migrate web worker`. The `migrate` service applies `drizzle/*.sql` before `web`/`worker` start.
5. Polls `http://localhost:${WEB_PORT}/api/health` for up to 3 minutes and prints `docker compose logs` for `migrate`, `web`, `worker` if health fails.
6. Prints the setup URL and the command to read `SETUP_TOKEN` from `.env` without echoing the secret.

Then open `http://localhost:3000/setup?token=<SETUP_TOKEN>`, create the admin/workspace, and complete onboarding. To enable TLS afterwards, set `SITE_ADDRESS` and `APP_URL` in `.env` and run `docker compose --profile caddy up -d`.

`install.sh` is safe to re-run: secrets and database password are not regenerated once set, and migrations are idempotent.

> Changing `POSTGRES_PASSWORD` after the Postgres volume is initialized does **not** change the password inside the database. To rotate it, alter the role in Postgres and update `.env` (and `DATABASE_URL`) together.

### 2. Manual Docker Compose

```bash
cp .env.example .env
# Edit .env: set POSTGRES_PASSWORD, OPENEDEN_MASTER_KEY, BETTER_AUTH_SECRET, SETUP_TOKEN,
# OPENEDEN_INSTANCE_ID, APP_URL. Generate values with: openssl rand -hex 32

docker compose config -q        # validate interpolation
docker compose up -d --build    # starts postgres, migrate, web, worker
docker compose ps
docker compose logs -f web worker
```

`web` and `worker` depend on `postgres` being healthy and `migrate` exiting successfully. `migrate` exits `0` after applying migrations and does not stay running.

### 3. Optional Caddy TLS profile

With Caddy in front, set `SITE_ADDRESS=openeden.example.com` and `APP_URL=https://openeden.example.com`, point DNS at the host, and allow ports 80/443:

```bash
docker compose --profile caddy up -d
```

Caddy stores certificates in `caddy-data`/`caddy-config` volumes and reverse proxies to `web:3000`. If you use nginx, Traefik or a cloud load balancer instead, terminate TLS there, forward to `http://localhost:${WEB_PORT}`, and set `APP_URL` to the public HTTPS URL (plus `AUTH_TRUSTED_ORIGINS` if you also use another origin).

## Passwordless sign-in, passkeys and auth email

OpenEden keeps self-hosted Better Auth and supports email magic links, 6-digit email codes, passkeys (WebAuthn), optional Google OAuth and password reset. No external auth SaaS is required.

### Email delivery (magic link + 6-digit code + reset)

The mail adapter (`src/server/auth/email.ts`) picks the first configured option in this order:

1. **Resend** — set both `RESEND_API_KEY` and `AUTH_EMAIL_FROM`.
2. **Generic SMTP** — set `SMTP_HOST` and `AUTH_EMAIL_FROM` (plus `SMTP_USER`/`SMTP_PASS` when your server needs auth; `SMTP_PORT` defaults to `587`, port `465` uses TLS).
3. **Local console fallback** — prints one-time links/codes in the web server logs only when `OPENEDEN_DEV_MAIL_LOG=1`, or automatically on a localhost non-production instance when no provider is configured. A production server with no provider refuses to send and shows a clear configuration message in the UI; codes are never returned in API responses.

```dotenv
# Resend example
RESEND_API_KEY=re_xxxxxxxxx
AUTH_EMAIL_FROM=OpenEden <login@yourdomain.com>

# SMTP example (instead of Resend)
SMTP_HOST=smtp.your-provider.com
SMTP_PORT=587
SMTP_USER=login@yourdomain.com
SMTP_PASS=your-app-password
AUTH_EMAIL_FROM=OpenEden <login@yourdomain.com>
```

`/login` sends one email containing both a single-use magic link and a 6-digit code. Existing users and valid invitations can sign in; unknown emails are rejected without creating accounts or joining any workspace (the `LUK-64` signup lock still applies). `/forgot-password` sends a 1-hour reset link via the same adapter; `/reset-password` reports expired, invalid and updated states.

### Passkeys (Touch ID, Face ID, Windows Hello, 1Password)

Passkeys are enabled by default via the `@better-auth/passkey` plugin and the `passkeys` Drizzle table (migration `drizzle/0002_*.sql`). Users can click **Sign in with Passkey** on `/login`; after signing in, a dismissible prompt offers to add a passkey, and **Settings → Account** lists passkeys with add, rename and delete controls.

Passkeys require a secure context (HTTPS or localhost), and the WebAuthn RP ID is derived from the `APP_URL` hostname. If you change domains, users must register passkeys again for the new hostname.

### Optional Google OAuth

Set both vars to show **Continue with Google** on `/login`; leave either unset and the button stays hidden:

```dotenv
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-client-secret
```

In Google Cloud Console, add `${APP_URL}/api/auth/callback/google` as an authorized redirect URI. Google sign-in only admits existing/invited emails when signup is locked and never silently joins the admin's default workspace.

### Sessions, trusted origins and Tailscale HTTPS

Sessions are 30-day rolling sessions stored in the Postgres `sessions` table (refreshed daily, `cookieCache` disabled), so they survive web/worker restarts. Session cookies are `HttpOnly`, `SameSite=Lax`, and automatically `Secure` when `APP_URL` starts with `https://`.

For Tailscale or a custom domain:

- Set `APP_URL` to the canonical browser URL, e.g. `https://homeserver.tail07d4a6.ts.net` or `https://openeden.example.com`, and ensure TLS terminates at Caddy, Tailscale Serve, or your reverse proxy with forwarding to the web container.
- Add any additional origins to `AUTH_TRUSTED_ORIGINS` as a comma-separated list (for example `https://homeserver.tail07d4a6.ts.net,https://openeden.example.com`). Trailing slashes are normalized; for Tailscale test URLs that also come from a sibling domain, keep the exact `https://…ts.net` origin listed. Passkeys work on any origin listed here.
- `AUTH_TRUSTED_ORIGINS` also controls passkey verification origins and OAuth/magic-link redirects. Never add untrusted domains.

## Local development with seeded demo data

For a seeded instance that opens straight into Discover:

```bash
pnpm install
pnpm setup:local
PORT=3000 pnpm start     # terminal 1 (web)
pnpm worker              # terminal 2 (background jobs, demo mode)
```

Or for iterating on code: `pnpm dev` + `pnpm worker:dev`.

`scripts/setup-local.sh` starts the Compose `postgres` service on `POSTGRES_PORT` (default 5432), runs `node scripts/migrate.mjs`, runs `SEED_DEMO=1 pnpm db:seed`, and builds the production bundles. If you already have Postgres 18 available, skip the Compose Postgres step and use your own `DATABASE_URL`:

```bash
cp .env.example .env
# edit DATABASE_URL + secrets, then:
node scripts/migrate.mjs
SEED_DEMO=1 pnpm db:seed
pnpm build
```

Seeded demo admin (demo-only): `admin@openeden.local` / `openeden-demo`, workspace `Anmol's GTM Lab`, 19 creators, 2,031 posts, 5 lists, 6 Library sample creators, fixture runs `RUN-1004`…`RUN-1008`.

The seeded demo data comes from `prototype-reference/` and `docs/seed/x-snapshot/`. Those folders are excluded from the Docker build context because the Docker path starts empty and uses `/setup` + onboarding instead.

## Backups and restores

`scripts/backup.sh` writes a `pg_dump --format=custom` file into `backups/` (timestamped) or to the path you pass. If the Compose `postgres` container for this project is running, `pg_dump` runs inside the container; otherwise the script uses local `pg_dump` with `DATABASE_URL`.

```bash
./scripts/backup.sh
./scripts/backup.sh /mnt/backups/openeden-$(date -u +%F).dump
```

`scripts/restore.sh <file>` restores with `pg_restore --clean --if-exists --no-owner --no-acl`, again inside the Compose postgres container when available or via local `pg_restore` + `DATABASE_URL` otherwise.

Recommended restore procedure:

```bash
docker compose stop web worker
./scripts/restore.sh /mnt/backups/openeden-2026-12-24.dump
docker compose start web worker
curl -fsS http://localhost:3000/api/health
```

**Critical:** back up `OPENEDEN_MASTER_KEY` (and the rest of `.env`) together with the database, in a separate safe location. Stored Apify tokens are encrypted under a key derived from it; a restored database without the matching master key cannot decrypt saved tokens and users will need to re-enter their keys. The backup/restore scripts print this reminder on every run.

Cron example:

```cron
0 3 * * * cd /opt/openeden && ./scripts/backup.sh >> /var/log/openeden-backup.log 2>&1
```

## Upgrades

```bash
./scripts/backup.sh
git pull
docker compose build
docker compose up -d
curl -fsS http://localhost:3000/api/health
```

`migrate` runs before `web`/`worker` are recreated. `pnpm setup:local` users should run `pnpm install`, `node scripts/migrate.mjs`, `pnpm build`, then restart their web/worker processes.

## Scaling and operations

- **Workers:** `docker compose up -d --scale worker=3`. Workers share the Postgres-backed pg-boss queue, budget reservation locks and one-active-run-per-connection constraint, so multiple replicas are safe.
- **Scheduled jobs:** the worker registers the scheduler cron (`*/15 * * * *`) and weekly raw-payload retention; daily scrape times come from each workspace's schedule/timezone.
- **Health:** `GET /api/health` runs `select 1` against Postgres and reports `{ status, db }` (`503` if the database is unavailable). The Docker healthchecks use this endpoint.
- **Logs:** `docker compose logs -f web worker migrate`. Apify tokens are never logged by the app.
- **Retention:** raw JSON payloads on posts older than 30 days are cleared by a cleanup job while normalized posts/metrics remain.

## Demo mode vs production

- `OPENEDEN_DEMO_MODE=1` (default in `.env.example`): mocked Apify client and fixture runs, no external network calls, no spend. Good for evaluation and local seeded demos.
- For production: set `OPENEDEN_DEMO_MODE=0`, use a fresh `.env` with strong generated secrets, create the admin via `/setup?token=…`, and enter a real Apify token in onboarding/Settings (encrypted at rest). Change or remove `SEED_ADMIN_*` demo credentials.
- `SEED_DEMO=1` + `pnpm db:seed` only applies to the local seeded workflow; Docker Compose does not run the seed automatically.

## Troubleshooting

- **Port 5432 already in use:** set `POSTGRES_PORT=5433` in `.env`; `install.sh`/`setup-local.sh` keep `DATABASE_URL` in sync. Or stop the other Postgres.
- **`/api/health` never becomes healthy:** check `docker compose ps` and `docker compose logs migrate web`. A migration failure or missing required env (`POSTGRES_PASSWORD`, `OPENEDEN_MASTER_KEY`, `BETTER_AUTH_SECRET`, `SETUP_TOKEN`) prevents startup.
- **Database password mismatch after editing `.env`:** the password inside an existing Postgres volume is only set on first initialization. Restore the previous value or `ALTER USER` inside Postgres, then update `.env`/`DATABASE_URL`.
- **Can't sign in / cookies rejected behind a proxy:** ensure `APP_URL` matches the browser URL exactly (including `https://`), and add any extra origins (Tailscale `https://…ts.net`, custom domains) to `AUTH_TRUSTED_ORIGINS`. Passkeys also require HTTPS (or `localhost`) and will not match a different hostname than the one they were registered on.
- **Sign-in links or codes are not arriving:** check `docker compose logs web` if `OPENEDEN_DEV_MAIL_LOG=1`, or verify `RESEND_API_KEY` + `AUTH_EMAIL_FROM` / `SMTP_HOST` + `AUTH_EMAIL_FROM`. In production without a provider the UI shows an email-configuration warning instead of leaking codes.
- **Google button missing on `/login`:** set both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and add `${APP_URL}/api/auth/callback/google` in Google Cloud Console. Only existing or invited emails are allowed while public signup is locked.
- **Restore fails with active connections:** stop `web` and `worker` first, then restore.
- **Worker doesn't run scrapes:** confirm the worker container is running and `OPENEDEN_DEMO_MODE` matches your intent. In demo mode runs use mocked data and never call Apify.
