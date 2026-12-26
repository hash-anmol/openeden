<div align="center">

# OpenEden

**Open-source, self-hostable creator discovery workspace.**

Find outlier posts across X, LinkedIn, Instagram, and YouTube. Track creators, organize lists, and run scheduled scraping with your own Apify key — or start free in demo mode.

[![CI](https://github.com/hash-anmol/openeden/actions/workflows/ci.yml/badge.svg)](https://github.com/hash-anmol/openeden/actions/workflows/ci.yml)
[![App License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg)](LICENSE)
[![SDK & Schema: Apache-2.0](https://img.shields.io/badge/schema%20%26%20SDK-Apache--2.0-green.svg)](LICENSE-SDK)
[![Docker Compose](https://img.shields.io/badge/deploy-Docker%20Compose-2496ED.svg)](docker-compose.yml)
[![Node 22](https://img.shields.io/badge/node-%E2%89%A522-339933.svg)](package.json)

[**Quick Start**](#quick-start) · [**Setup Wizard**](#option-2--guided-setup-wizard-interactive) · [**Screenshots**](#screenshots) · [**Architecture**](#architecture) · [**Security**](#security-and-before-going-public) · [**Deploying Guide**](docs/DEPLOYING.md)

</div>

[![OpenEden Discover feed](docs/ui-samples/01-discover.png)](docs/ui-samples/01-discover.png)

---

## Quick start

One command gets Postgres 18 (`pgvector`), automatic database migrations, the Next.js web app, and the background worker running. No Redis, no external queue, and no paid API key required to try it.

### Choose your setup path

| Path | Best for | Command | Starts with |
| --- | --- | --- | --- |
| **One-command install** | Fastest Docker setup on Linux/macOS/WSL | `curl -fsSL https://raw.githubusercontent.com/hash-anmol/openeden/main/install.sh \| bash` | Clean workspace + `/setup` |
| **Guided setup wizard** | Step-by-step interactive prompts (ports, mode, HTTPS, Library) | `./wizard.sh` (or double-click `setup.command` on macOS) | Clean workspace + `/setup` |
| **Local dev + seeded demo** | Contributing or exploring 2,031 real X sample posts right away | `pnpm install && pnpm setup:local` | Pre-seeded Discover feed |

### Prerequisites

- **Docker paths:** [Docker Engine](https://docs.docker.com/get-docker/) with Compose v2 (`docker compose`).
- **Local dev path:** Node.js 22+, pnpm 10, and Docker (for Postgres).
- **Apify API key:** Optional. Demo mode runs with mocked Apify calls and zero spend.

---

### Option 1 · One-command install (Docker, automatic)

Run this from the folder where you want OpenEden installed:

```bash
curl -fsSL https://raw.githubusercontent.com/hash-anmol/openeden/main/install.sh | bash
```

Prefer cloning first?

```bash
git clone https://github.com/hash-anmol/openeden.git
cd openeden
./install.sh
```

What `install.sh` does for you:

1. Clones `hash-anmol/openeden` into `./openeden` if you ran the `curl` one-liner (override the folder with `OPENEDEN_DIR=/path`).
2. Creates `.env` from `.env.example` with mode `0600` and generates random secrets (`POSTGRES_PASSWORD`, `OPENEDEN_MASTER_KEY`, `BETTER_AUTH_SECRET`, `SETUP_TOKEN`, `OPENEDEN_INSTANCE_ID`). Existing `.env` values are never overwritten.
3. Builds and starts `postgres`, `migrate`, `web`, and `worker` with Docker Compose.
4. Waits for `http://127.0.0.1:<WEB_PORT>/api/health` to turn healthy (up to 3 minutes; prints logs if it times out).
5. Prints your app URL and next step.

**Finish setup in your browser:**

```bash
grep '^SETUP_TOKEN=' openeden/.env   # or .env if already inside the folder
```

Open `http://localhost:3000/setup?token=<SETUP_TOKEN>`, create your admin account and workspace, and `/setup` locks automatically. Sign in at `http://localhost:3000/login` afterwards.

> **Important:** Back up `OPENEDEN_MASTER_KEY` from `.env` in a password manager. Without it, saved Apify keys cannot be decrypted after a restore.

---

### Option 2 · Guided setup wizard (interactive)

Want a friendly step-by-step installer that checks Docker, lets you pick Demo vs. Live mode, checks ports, hides custom secrets, configures optional HTTPS with Caddy, and opens setup in your browser?

```bash
git clone https://github.com/hash-anmol/openeden.git
cd openeden
./wizard.sh
```

On **macOS**, you can also double-click **`setup.command`** inside the cloned folder.

The 6 wizard stages:

1. **Check prerequisites** — verifies Docker, Compose v2, and the Docker daemon (opens the install guide if missing).
2. **Mode, ports, and URL** — choose Demo mode (no spend) or Live mode (your own Apify key), set `WEB_PORT`, `POSTGRES_PORT`, `APP_URL`, and optional `SITE_ADDRESS` for automatic Caddy HTTPS.
3. **Database and security secrets** — keeps existing saved values untouched; auto-generates strong random secrets (or accepts hidden custom input).
4. **Apify and optional Shared Library** — opens your Apify integrations page when in Live mode and optionally sets `LIBRARY_BASE_URL`.
5. **Build and start OpenEden** — validates Compose, builds and starts the stack (with Caddy automatically when a real domain is entered), and waits for `/api/health`.
6. **First-run admin account** — copies `SETUP_TOKEN` to your clipboard without printing it in the terminal (when a clipboard tool is available) and opens `/setup` in your browser.

Stop anytime with `Ctrl-C` and re-run `./wizard.sh` — it remembers values already saved in `.env`.

---

### Option 3 · Local development + seeded demo workspace

Want to jump straight into a populated feed with **19 X creators, 2,031 posts (830 replies), 5 curated lists, 6 sample Library creators, and fixture runs `RUN-1004`–`RUN-1008`**?

```bash
git clone https://github.com/hash-anmol/openeden.git
cd openeden
pnpm install
pnpm setup:local
```

Then start the web app and background worker in two terminals:

```bash
PORT=3000 pnpm start   # web: http://localhost:3000
pnpm worker            # background worker (demo mode, no network spend)
```

For hot-reload development, run `pnpm dev` and `pnpm worker:dev` instead.

**Seeded demo credentials (local demo only — never expose publicly):**

- **Email:** `admin@openeden.local`
- **Password:** `openeden-demo`
- **Workspace:** `Anmol's GTM Lab` (onboarding complete, demo mode enabled)

---

### Demo mode vs. Live mode

| Mode | Setting | Behavior |
| --- | --- | --- |
| **Demo mode** (default) | `OPENEDEN_DEMO_MODE=1` | Uses mocked Apify runs and fixture data. Zero external calls, zero spend. Demo keys (`apify_api_demo_…`) pass connection testing offline. |
| **Live mode** | `OPENEDEN_DEMO_MODE=0` | Calls Apify with your workspace's encrypted API key. Enforces `maxItems` and `maxTotalChargeUsd` per run plus your workspace monthly budget cap. |

To switch a running install to live scraping, re-run `./wizard.sh` and choose option `2` (or set `OPENEDEN_DEMO_MODE=0` in `.env` and run `docker compose up -d web worker`), then enter your Apify token in **Onboarding** or **Settings**.

---

## What is OpenEden?

OpenEden is a self-hosted alternative to hosted creator-discovery tools. You bring your own Apify token (encrypted at rest, shown only as a masked last 4), pick creators on the platforms you care about, and let the worker collect public posts on a schedule. OpenEden calculates per-creator baselines and outlier multiples so you can spot the posts that broke out, save them to lists, and keep a private workspace.

- **Self-hosted by default:** `web`, `worker`, `postgres` (`pgvector/pgvector:pg18`), one-shot `migrate`, and an optional `caddy` HTTPS profile.
- **No extra infrastructure:** Background jobs, cron schedules, retries, and budget locks all run inside Postgres with `pg-boss`.
- **Bring your own keys:** Apify tokens are encrypted with HKDF + AES-256-GCM derived from `OPENEDEN_MASTER_KEY` and bound to the workspace, connection, and provider.
- **Opt-in Shared Library:** Optionally contribute and pull public creator/post snapshots through a Library API without ever sharing keys, lists, notes, emails, or account IDs.

## Screenshots

### Discover and curation

| Discover feed | Filters |
| --- | --- |
| ![Discover feed](docs/ui-samples/01-discover.png) | ![Discover filters](docs/ui-samples/01b-discover-filters.png) |

| Creators directory | Creator profile |
| --- | --- |
| ![Creators directory](docs/ui-samples/02-creators.png) | ![Creator profile](docs/ui-samples/02b-creator-profile.png) |

| Lists | List detail |
| --- | --- |
| ![Lists](docs/ui-samples/02c-lists.png) | ![List detail](docs/ui-samples/02d-list-detail.png) |

### Onboarding and shared Library

| Welcome | Connect Apify |
| --- | --- |
| ![Onboarding welcome](docs/ui-samples/03-onboarding-welcome.png) | ![Connect Apify key](docs/ui-samples/04-onboarding-apify-key.png) |

| Platforms and creators | Library pull |
| --- | --- |
| ![Platforms](docs/ui-samples/05-onboarding-platforms.png) | ![Library pull](docs/ui-samples/05a-onboarding-library-pull.png) |

| Library added | Schedule and Library |
| --- | --- |
| ![Library added](docs/ui-samples/05b-onboarding-platforms-library-added.png) | ![Schedule and Library](docs/ui-samples/06-onboarding-schedule-library.png) |

### Scraping and settings

| Scraping console | Run detail |
| --- | --- |
| ![Scraping console](docs/ui-samples/07-scraping-console.png) | ![Run detail](docs/ui-samples/08-scraping-run-detail.png) |

| Settings | Platform integrations |
| --- | --- |
| ![Settings](docs/ui-samples/09-settings.png) | ![Settings platforms](docs/ui-samples/09b-settings-platforms.png) |

## Features

- **Discover:** 4-column masonry and sortable table layouts (36 posts per batch), debounced search, category chips (**All**, **Breakouts**, **Hidden gems**, **Viral now**, **All-time greats**), filter popover (platforms, format, replies, follower range, min outlier multiple, top percentile, posted-within days), URL-synced filters, and a post detail modal with outlier math and save-to-list picker.
- **Creators:** Directory with search, creator-type filter, sorting, and tracking toggles; creator profile with bio, baseline stats, Top/All posts, Lists membership, and per-creator tracking drawer; Add Creator modal for X, LinkedIn, Instagram, and YouTube.
- **Lists:** Built-in curated lists (`GTM Engineers`, `Outbound Playbooks`, `Founder-Led Sales`, `Content Formats`), Saved posts, and custom user lists with Creators/Posts tabs, inline creation, rename, and delete protection for built-ins.
- **Onboarding (4 steps):** Workspace profile → Apify key test & budget cap (or skip) → platform toggles, handles/URLs & Shared Library pull modal → schedule, contribution toggle, cost estimate, and first queued run. Replayable anytime from Settings without wiping data.
- **Scraping console & worker:** Spend vs. budget cap meter, per-platform primary/fallback actor selector, **Run now**, run detail drawer with live steps/logs/cost/errors, DB-locked budget reservations, one active run per connection, retry/backoff polling, and 30-day raw-payload retention.
- **Shared OpenEden Library:** Opt-in outbox contribution and cursor-based incremental sync (`/api/v1/instances`, `/api/v1/contributions`, `/api/v1/changes`, `/api/v1/creators`) with `(platform, platform_post_id)` deduplication and tombstones. Six sample creators (`lib-1`–`lib-6`) are seeded in local demo mode.
- **Settings:** Daily schedule, timezone, max posts, editable outlier rules & creator types, platform actors/pricing, masked Apify key replacement & budget cap, Shared Library opt-in/stats, and account/replay/sign-out controls.

### Outlier scoring defaults

- **Primary metric:** X views (fallback likes), LinkedIn likes + comments, Instagram Reels views (else likes), YouTube views.
- **Baseline:** Same account and post kind; last 30 posts plus posts from the past 7 days; median of the primary metric. Badges require a baseline of ≥ 20 posts, ≥ 5 non-null samples, and median > 0.
- **Formula:** `multiple = value / median`; percentile computed with `percent_rank()` over the cohort.
- **Categories (editable in Settings):** **Breakout** ≥ 5× · **Hidden gem** ≥ 3× & followers < 10,000 · **Viral now** posted within 14 days & ≥ 3× · **All-time greats** top 1%.

## Architecture

![OpenEden architecture diagram](docs/architecture/architecture-diagram.png)

| Layer | Choice |
| --- | --- |
| Web | Next.js 15 App Router, React 19, TypeScript, Drizzle ORM (standalone output) |
| Database | Postgres 18 with `pgvector` (`pgvector/pgvector:pg18`) |
| Queue / jobs | `pg-boss` inside Postgres (no Redis); cron, retries, idempotency keys, locks |
| Worker | Same Docker image running `node worker.js` (esbuild bundle of `src/worker/index.ts`) |
| Auth | Better Auth email/password sessions; `/setup?token=…` bootstrap locks after first admin |
| Encryption | `OPENEDEN_MASTER_KEY` → HKDF → AES-256-GCM per connection with AAD; UI/API return last 4 only |
| Deploy | Docker Compose (`postgres`, `migrate`, `web`, `worker`, optional `caddy`) |
| License | `AGPL-3.0-only` app; `Apache-2.0` SDK/schema notice |

```mermaid
flowchart LR
  S[Scheduler cron] -->|pg-boss job| W[Worker]
  W -->|Lock & hold budget| DB[(Postgres 18)]
  W -->|Start + poll actor| A[Apify / Mock client]
  A -->|Dataset + cost| W
  W -->|Normalize, upsert, settle & score| DB
  DB --> U[Next.js Web UI]
  DB -->|Opt-in public only| L[Shared Library API]
```

More detail: [`docs/architecture/ARCHITECTURE.md`](docs/architecture/ARCHITECTURE.md) and [`docs/architecture/BUILD_SPEC.md`](docs/architecture/BUILD_SPEC.md).

## Platform integrations and cost estimate

Each platform has a primary actor and a fallback selectable in **Scraping** or **Settings**:

| Platform | Primary actor | Fallback actor | Listed primary pricing note |
| --- | --- | --- | --- |
| X / Twitter | `altimis/scweet` | `xquik/x-tweet-scraper` | $0.30 / 1k results + $0.006 start; posts, replies, quotes, views, media |
| LinkedIn | `harvestapi/linkedin-profile-posts` | `supreme_coder/linkedin-post` | $2.00 / 1k posts; reactions/comments add $0.002 each; empty page $0.001 |
| Instagram | `sones/instagram-posts-scraper-lowcost` | `apify/instagram-post-scraper` | $0.30 / 1k posts + $0.005 start; no login needed |
| YouTube | `streamers/youtube-channel-scraper` | `apidojo/youtube-scraper` | $1.00 / 1k videos on Apify BRONZE ($1.30 on FREE); likes on fallback |

**Cost estimate (not a bill):** At 20 creators × 20 new posts/day on each platform at Apify BRONZE pricing, listed rates work out to roughly X ≈ $3.78, LinkedIn ≈ $24.00 (+ empty-page charges), Instagram ≈ $3.75, YouTube ≈ $12.00 at 12k videos (typically ~$1 for 600–1k videos/month) — **about $33–44/month total**. Actual charges are billed directly by Apify to your key and may change; light users on Apify's free credit may pay $0. OpenEden enforces your budget cap client- and worker-side.

> **Testing note:** Automated checks and demo flows run against `MockApifyClient` with fixture data. `RealApifyClient` is unit-tested for cost caps, polling, `429 Retry-After`, and retries; run your first live-key test with a small budget cap (e.g. $1–$5).

## Security and before going public

- **Secrets live only in `.env`:** `.env` is gitignored and excluded from Docker builds. `.env.example` contains placeholders only. Both `install.sh` and `wizard.sh` create `.env` with `chmod 600`.
- **Back up `OPENEDEN_MASTER_KEY`:** Losing it makes stored encrypted Apify tokens unrecoverable. Keep it in a secret manager separately from database backups.
- **Apify tokens are write-only:** Encrypted at rest, decrypted only inside server/worker code, never logged, and returned only as a masked last 4.
- **Shared Library privacy:** Only public creator/post fields leave an opted-in instance — never Apify keys, lists, notes, workspace/user IDs, emails, or media binaries.
- **Authentication and signup:** Authenticated pages and APIs require a valid session with a workspace membership; unknown users get no default workspace. Public self-registration is disabled in Better Auth by default and only opens with `ALLOW_OPEN_SIGNUP=true` or a valid invite token. First-run `/setup?token=…` uses `SETUP_TOKEN` and locks atomically after the first admin/workspace is created.
- **Shared Library registration:** `POST /api/v1/instances` requires a workspace session or `Authorization: Bearer <LIBRARY_REGISTER_TOKEN>`; set `LIBRARY_OPEN_REGISTRATION=true` only for local/demo development.
- **Health endpoint:** `GET /api/health` is public and returns only `{ status, db }`.

Also set `OPENEDEN_DEMO_MODE=0`, remove or change `SEED_ADMIN_*`, and configure HTTPS (`SITE_ADDRESS` + `APP_URL` with Caddy or your own reverse proxy).

## Day-to-day operations

### Enable automatic HTTPS with Caddy

Set `SITE_ADDRESS=openeden.example.com` and `APP_URL=https://openeden.example.com` in `.env`, point DNS at the host, open ports 80/443, and run:

```bash
docker compose --profile caddy up -d
```

### Backup and restore

```bash
# Create a timestamped pg_dump backup in ./backups/ (or pass a custom path)
./scripts/backup.sh
./scripts/backup.sh /secure/backups/openeden-$(date -u +%F).dump

# Restore a backup (stop web and worker first)
docker compose stop web worker
./scripts/restore.sh /secure/backups/openeden-2026-12-24.dump
docker compose start web worker
```

Always back up `OPENEDEN_MASTER_KEY` alongside your database dumps.

### Upgrade

```bash
./scripts/backup.sh
git pull
docker compose up -d --build
curl -fsS http://localhost:3000/api/health
```

### Scale workers

```bash
docker compose up -d --scale worker=3
```

Workers coordinate safely through Postgres (`pg-boss` queues, budget reservation locks, and one-active-run-per-connection checks).

See [`docs/DEPLOYING.md`](docs/DEPLOYING.md) for the complete self-hosting reference and troubleshooting guide.

## Configuration reference

| Variable | Purpose |
| --- | --- |
| `WEB_PORT` | Host port for the web app (default `3000`). |
| `POSTGRES_PORT` | Host port for Postgres in Compose (default `5432`). |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | Postgres database and credentials (`POSTGRES_PASSWORD` is required). |
| `DATABASE_URL` | Host-side connection string for local scripts/dev; Compose services use the internal `postgres` host. |
| `OPENEDEN_MASTER_KEY` | 32-byte secret (64 hex chars) for encrypting Apify tokens. **Back it up.** |
| `BETTER_AUTH_SECRET` | Better Auth session signing secret. |
| `SETUP_TOKEN` | One-time bootstrap token for `/setup?token=…`. |
| `APP_URL` | Public base URL of this instance. |
| `AUTH_TRUSTED_ORIGINS` | Optional comma-separated extra origins allowed to sign in. |
| `OPENEDEN_INSTANCE_ID` | Random instance identifier (`oe-…`). |
| `LIBRARY_BASE_URL` | Optional hosted Library API base URL (empty = local-only). |
| `LIBRARY_REGISTER_TOKEN` | Bearer token accepted by `POST /api/v1/instances` (workspace sessions are also accepted). |
| `LIBRARY_OPEN_REGISTRATION` | `true` = allow unauthenticated instance registration for local dev/demo only (default closed). |
| `ALLOW_OPEN_SIGNUP` | `true` = re-enable public email signup (disabled by default; invite tokens also work). |
| `OPENEDEN_DEMO_MODE` | `1` = mocked Apify & fixtures; `0` = live Apify calls. |
| `SEED_DEMO`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | Local demo seeding only (`pnpm db:seed` / `pnpm setup:local`). |
| `SITE_ADDRESS` | Optional domain for the `caddy` automatic HTTPS profile. |

## Scripts

| Command | Purpose |
| --- | --- |
| `./install.sh` | One-command non-interactive Docker install (works locally or via `curl \| bash`). |
| `./wizard.sh` | Interactive 6-stage setup wizard (also double-clickable via `setup.command` on macOS). |
| `pnpm setup:local` | Local dev bootstrap: Compose Postgres, migrate, seed demo snapshot, build. |
| `pnpm dev` / `pnpm start` | Next.js dev server / production standalone server. |
| `pnpm worker:dev` / `pnpm worker` | TypeScript worker / bundled `worker.js`. |
| `pnpm lint` / `pnpm typecheck` / `pnpm test` | ESLint, `tsc --noEmit`, and Vitest suite (offline, mocked Apify). |
| `pnpm build` | Build Next.js standalone app, bundle `worker.js`, copy static/public assets. |
| `pnpm db:generate` / `pnpm db:migrate` / `pnpm db:seed` | Drizzle migration generation, migrate, and demo seed. |
| `./scripts/backup.sh` / `./scripts/restore.sh` | `pg_dump` / `pg_restore` helpers (Compose container or local fallback). |

## CI

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every push and pull request:

- **Verify:** Ubuntu runner + `pgvector/pgvector:pg18`, Node 22, pnpm 10, `node scripts/migrate.mjs`, `pnpm db:seed`, `pnpm lint`, `pnpm typecheck`, `pnpm test -- --no-file-parallelism`, `pnpm build`.
- **Docker:** `docker compose config -q` validation and production `docker build`.

All CI tests use mocked Apify clients and test-only secrets — CI never contacts Apify.

## Contributing

1. Fork or clone `hash-anmol/openeden` and use Node 22 + pnpm 10.
2. Run `pnpm install`, then `pnpm lint && pnpm typecheck && pnpm test && pnpm build` before opening a PR.
3. Keep tests offline (mock Apify) and never commit `.env` files, real tokens, or `OPENEDEN_MASTER_KEY`.
4. Generate schema changes with `pnpm db:generate` and keep migrations additive.

## License

- **Application:** GNU Affero General Public License v3.0 only ([`LICENSE`](LICENSE)). Running a modified version as a network service requires publishing the modified source.
- **SDK / schema notice:** Apache License 2.0 ([`LICENSE-SDK`](LICENSE-SDK)).

If you operate a hosted Shared Library, publish separate Library data terms and a takedown process alongside these licenses.
