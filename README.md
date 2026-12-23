# OpenEden

**Open-source, self-hostable creator discovery workspace.** Find outlier posts across X, LinkedIn, Instagram and YouTube, track creators and lists, and schedule scraping with your own Apify key — or opt in to the shared OpenEden Library.

**Open source · Self-hostable · AGPL-3.0 app / Apache-2.0 SDK & schema**

Built with Next.js 15 (App Router), React 19, TypeScript, Drizzle ORM, Postgres 18 (`pgvector`), Better Auth and pg-boss. One Docker image runs both the web app and the background worker; one `docker compose` file runs the whole stack.

[![OpenEden Discover feed](docs/ui-samples/01-discover.png)](docs/ui-samples/01-discover.png)

## What is OpenEden?

OpenEden is a self-hosted alternative to hosted creator-discovery tools. You bring your own Apify token (encrypted at rest, shown only as a masked last 4), pick creators on the platforms you care about, and let the worker collect public posts on a schedule. OpenEden computes per-creator baselines and outlier multiples so you can sort and filter for the posts that broke out, save them to lists, and keep a private workspace.

- **Self-hosted by default:** Docker Compose with `web`, `worker`, `postgres` and an optional `caddy` TLS profile. No Redis, no external queue, no hosted dependencies required.
- **Demo mode:** Try the seeded X snapshot (19 creators, 2,031 posts, lists, fixture runs) with mocked Apify calls and zero network spend.
- **Bring your own keys:** Apify tokens are encrypted with a key derived from `OPENEDEN_MASTER_KEY`; the UI and API only ever return a last-4 mask.
- **Opt-in Shared Library:** Contribute and pull public creator/post data through a hosted Library API. Private fields, keys, lists, notes, emails and workspace/user identifiers are never included.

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

### Discover

- Outlier feed with 4-column masonry and dense table layout (36 posts per batch).
- Search, category chips (**All**, **Breakouts**, **Hidden gems**, **Viral now**, **All-time greats**), sort menu (recommended/outlier, views, likes, recent) and a filter popover for platforms, format, replies, follower range, minimum outlier multiple, top percentile and posted-within days.
- Post detail modal with full text, media, metric grid, outlier math (post value ÷ creator median, percentile, baseline sample), creator link, original URL and save-to-list picker (existing lists or create one).
- Replies are stored and kept in scoring baselines but hidden from Discover by default; reposts are excluded and quotes are included.

### Creators

- Directory with search, creator-type filter, sortable columns, tracking toggle and row actions.
- Creator profile with bio/followers/joined stats, Posts / Lists / Settings views, outlier stats and tracking controls (daily frequency, max posts, include replies/reposts, exclude from feed, baseline window).
- Add-creator modal across X, LinkedIn, Instagram and YouTube using a handle or profile URL; new creators wait in a pending state until their first scrape.

### Lists

- Built-in curated lists (GTM Engineers, Outbound Playbooks, Founder-Led Sales, Content Formats) plus Saved posts and user-created lists.
- List detail with Creators / Posts tabs, add/remove creators, remove posts, rename/delete custom lists; built-in lists cannot be deleted.

### Onboarding

Full-screen 4-step wizard for new workspaces:

1. **Welcome** — workspace name, role and goal.
2. **Connect Apify** — token input with test connection, masked last-4 success state, budget cap stepper ($1–$100, default $5), or skip for now. Demo tokens (`apify_api_demo_…`) succeed without network access.
3. **Platforms & creators** — per-platform toggles, X prefilled with the seeded creators, add handles/URLs, and pull creators from the OpenEden Library modal (search, platform tabs, multi-add).
4. **Schedule & Library** — daily run time (05:00–09:00, default 06:00 IST), max posts per run (100/200/500), shared-library contribution toggle, summary and cost estimate. Finishing creates tracking configs, queues the first run, marks onboarding complete and lands on Scraping.

Onboarding can be replayed from Settings without wiping data.

### Scraping console and worker pipeline

- Console with tracked-creator/post counts, spend vs budget cap, next run, platform integration cards (actor selector with primary/fallback, enable/disable, price) and run history.
- **Run now** queues a real run; the run drawer shows steps, live logs, cost, contribution counts and errors. In demo mode a worker processes the run via the mocked Apify client and fixture data in a few seconds.
- The pg-boss worker (bundled to `worker.js`, same Docker image) schedules due workspaces, reserves budget under a database lock (holds + settled usage), rejects over-cap runs, enforces one active run per connection, polls Apify with bounded backoff, normalizes datasets through the platform adapters, upserts posts/metrics, recomputes scores and settles observed usage.
- Raw payloads are retained for 30 days by a periodic cleanup job.

### Shared OpenEden Library

- Opt-in per workspace (onboarding and Scraping/Settings). Local contributions go through an outbox and are pushed to `LIBRARY_BASE_URL`; a scheduled pull advances a cursor from `/api/v1/changes`.
- API routes: `POST /api/v1/instances`, `POST /api/v1/contributions`, `GET /api/v1/changes`, `GET /api/v1/creators`.
- Dedupe by `(platform, platform_post_id)` with `first_seen_at = LEAST`, newest content wins, metric snapshots append, no echo back to the contributing instance, and Library scores are recomputed.
- In local demo mode no network calls are made; six sample Library creators (`lib-1`…`lib-6`) are seeded for the onboarding pull modal.
- Opting out stops future writes and pulls; already pulled copies remain.

### Settings

- Schedule (daily time, timezone, max posts, run frequency).
- Outlier rules (breakout, hidden gem + follower ceiling, viral window/multiple, all-time percentile) and editable creator types.
- Platform integrations (primary/fallback actor per platform, enabled toggle, prices).
- Apify connection (masked last 4, status, test, replace key, budget cap).
- Shared Library (opt-in toggle, last sync, contribution stats).
- Account/workspace (workspace name, admin email, sign out, replay setup guide, demo-mode indicator).

### Outlier scoring defaults

- Primary metric: X views (fallback likes), LinkedIn likes + comments, Instagram Reels views (else likes), YouTube views.
- Baseline: same account + post kind; last 30 posts plus posts from the past 7 days; median of the primary metric. A badge requires a baseline of at least 20 posts, at least 5 non-null samples and median > 0.
- `multiple = value / median`; percentile is computed with `percent_rank()` over the cohort.
- Categories (editable in Settings): **Breakout** ≥ 5×, **Hidden gem** ≥ 3× and creator followers < 10,000, **Viral now** posted within 14 days and ≥ 3×, **All-time greats** top 1% by percentile.
- Default creator types: GTM Engineer, Founder, Content & Creative, AI & Automation.

## Quick start

### Requirements

- Docker Engine with Compose v2 (`docker compose`) for the Docker paths.
- For local development: Node.js 22+, pnpm 10, and Docker (for the bundled Postgres).
- An Apify account/token is optional — demo mode needs none.

### One-command install (Docker, production-style)

```bash
git clone https://github.com/hash-anmol/openeden.git
cd openeden
./install.sh
```

`install.sh`:

1. Copies `.env.example` to `.env` if missing and fills every `CHANGE_ME` secret with a random value (existing secrets and an existing `.env` are preserved).
2. Generates `POSTGRES_PASSWORD`, `OPENEDEN_MASTER_KEY`, `BETTER_AUTH_SECRET`, `SETUP_TOKEN` and `OPENEDEN_INSTANCE_ID`, and keeps `DATABASE_URL` in sync with the Postgres password/port.
3. Builds and starts `postgres`, `migrate`, `web` and `worker` with `docker compose`.
4. Waits for `GET /api/health` to return OK (up to 3 minutes; prints container logs if it times out).
5. Prints the app URL and setup instructions. Read the token from `.env`:

```bash
grep '^SETUP_TOKEN=' .env
# then open http://localhost:3000/setup?token=<SETUP_TOKEN>
```

The first admin creates the workspace, and `/setup` locks afterwards. Sign in at `/login` from then on.

> **Back up `OPENEDEN_MASTER_KEY`.** It is required to decrypt saved Apify tokens. A database backup without this key cannot restore your stored credentials.

### Manual Docker Compose path

```bash
cp .env.example .env
# Edit .env: set POSTGRES_PASSWORD, OPENEDEN_MASTER_KEY, BETTER_AUTH_SECRET, SETUP_TOKEN,
# OPENEDEN_INSTANCE_ID (generate values with: openssl rand -hex 32)

docker compose up -d --build
docker compose ps
docker compose logs -f web worker
```

The `migrate` service applies Drizzle migrations automatically once Postgres is healthy, and `web`/`worker` wait for it to finish. Open `http://localhost:3000/setup?token=$SETUP_TOKEN`, create the admin account and workspace, then complete onboarding.

Optional HTTPS with Caddy:

```bash
# In .env: SITE_ADDRESS=openeden.example.com and APP_URL=https://openeden.example.com
docker compose --profile caddy up -d
```

Caddy obtains and renews certificates automatically for `SITE_ADDRESS` and proxies to `web:3000`. If you use another reverse proxy, point it at `http://localhost:${WEB_PORT}` and set `APP_URL` to your public URL.

For upgrades, back up first (see below), then:

```bash
git pull
docker compose build
docker compose up -d
```

Migrations run again as needed before `web`/`worker` start.

### Local development + seeded demo instance

The seeded demo workspace gives you 19 X creators, 2,031 posts (including 830 replies), media/avatars, 5 lists, 6 sample Library creators and fixture runs `RUN-1004`…`RUN-1008`, with onboarding already complete so the app opens straight into Discover.

```bash
cp .env.example .env          # optional: setup:local creates and fills .env if missing
pnpm install
pnpm setup:local
```

`pnpm setup:local` (`scripts/setup-local.sh`):

- Generates any missing secrets in `.env` and syncs `DATABASE_URL`.
- Starts the `postgres` service from `docker-compose.yml` (host port `POSTGRES_PORT`, default 5432; change `POSTGRES_PORT`/`DATABASE_URL` if 5432 is already taken).
- Runs `node scripts/migrate.mjs`, seeds the demo snapshot (`SEED_DEMO=1 pnpm db:seed`) and runs `pnpm build` (Next standalone + `worker.js`).

Then start the app in two terminals:

```bash
PORT=3000 pnpm start   # web: http://localhost:3000
pnpm worker            # background worker (demo mode, no network spend)
```

Or use dev mode: `pnpm dev` (hot reload) and `pnpm worker:dev`.

**Seeded demo login (demo-only credentials — never expose publicly):**

- Email: `admin@openeden.local`
- Password: `openeden-demo`
- Workspace: `Anmol's GTM Lab` (onboarding complete, demo mode on)

These credentials come from `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` in `.env` and are only used by `pnpm db:seed`. If you already have a Postgres 18 instance running on 5432, point `DATABASE_URL` at it and run `node scripts/migrate.mjs && pnpm db:seed` directly instead of starting the compose Postgres.

## Architecture

![OpenEden architecture diagram](docs/architecture/architecture-diagram.png)

| Layer | Choice |
| --- | --- |
| Web | Next.js 15 App Router, React 19, TypeScript, Drizzle ORM; standalone output |
| Database | Postgres 18 with `pgvector` (`pgvector/pgvector:pg18`); JSONB raw payloads, full-text `tsvector`, window functions |
| Queue / jobs | pg-boss inside Postgres (no Redis); cron, retries/backoff, unique idempotency keys, exclusive jobs |
| Worker | Same Docker image as web, `node worker.js` (esbuild bundle of `src/worker/index.ts`), scalable |
| Auth | Better Auth email/password sessions; first-run `/setup?token=…` bootstrap that locks after the admin is created |
| Secrets | `OPENEDEN_MASTER_KEY` → HKDF → AES-256-GCM per connection with AAD `workspace_id\|connection_id\|provider`; UI/API return last4 only |
| Deploy | Docker Compose: `postgres`, `migrate`, `web`, `worker`, optional `caddy`; `./install.sh` or `pnpm setup:local` |
| Licence | AGPL-3.0-only app; Apache-2.0 SDK/schema notice |

Data flow for a daily scrape:

1. The scheduler enqueues due tracking configs as scrape jobs with unique idempotency keys (`pg-boss`).
2. The worker reserves budget under a DB lock (summing signed usage events: holds + settlements), rejects over-cap runs, and allows one active run per connection.
3. The worker decrypts the workspace Apify token, starts the platform actor with `maxItems` and `maxTotalChargeUsd`, and records the run/dataset IDs. A started run is never auto-restarted.
4. `scrape.poll` polls with bounded backoff; 429/5xx responses retry; an invalid token marks the connection invalid.
5. Once terminal, observed cost (`usageTotalUsd`) and the dataset are fetched; the adapter normalizes rows; one transaction upserts posts/metrics, settles usage and updates the run.
6. Baselines and post scores are recomputed; Discover reads the latest counters.
7. Opted-in local posts enter the Library outbox; a scheduled pull merges Library changes via `/api/v1/changes`.

More detail: [`docs/architecture/ARCHITECTURE.md`](docs/architecture/ARCHITECTURE.md) and [`docs/architecture/BUILD_SPEC.md`](docs/architecture/BUILD_SPEC.md).

## Platform integrations

OpenEden talks to Apify actors through a mockable client. Each platform has a primary actor and a fallback; users can switch actors per platform in Scraping/Settings.

| Platform | Primary actor | Fallback actor | Primary pricing note |
| --- | --- | --- | --- |
| X / Twitter | `altimis/scweet` | `xquik/x-tweet-scraper` | $0.30 / 1k results + $0.006 start; posts, replies, quotes, views, media |
| LinkedIn | `harvestapi/linkedin-profile-posts` | `supreme_coder/linkedin-post` | $2.00 / 1k posts; reactions/comments add $0.002 each; empty page $0.001 |
| Instagram | `sones/instagram-posts-scraper-lowcost` | `apify/instagram-post-scraper` | $0.30 / 1k posts + $0.005 start; no login needed |
| YouTube | `streamers/youtube-channel-scraper` | `apidojo/youtube-scraper` | $1.00 / 1k videos on Apify BRONZE ($1.30 on FREE); likes on fallback |

### Cost estimate (not a bill)

At 20 creators × 20 new posts/day on each platform at Apify BRONZE pricing, Apify's listed rates work out to roughly: X ≈ $3.78, LinkedIn ≈ $24.00 (+ empty-page charges), Instagram ≈ $3.75, YouTube ≈ $12.00 at 12k videos (more realistically 600–1k videos/month ≈ $1). **Total ≈ $33–44/month at 12k posts/platform** — this is an estimate, not a bill; actual charges are billed by Apify to the user's own key, prices can change, and light users on Apify's free credit may pay $0. OpenEden records observed `usageTotalUsd` per run and enforces the workspace budget cap client- and worker-side.

## Shared Library privacy

The OpenEden Library is opt-in on both sides. When enabled, an instance contributes only public data: platform, platform post ID, URL, post text, media URLs, timestamps, public metrics, public creator profile snapshot and actor provenance. It never contributes Apify keys, lists, notes, workspace/user IDs, emails or media binaries. Each contribution carries a random `instance_id` rather than an account identity, and batches are limited, validated and idempotent (`Idempotency-Key`). Contributions update a change log; other instances pull incrementally from `/api/v1/changes?since=<sequence>` and merge by `(platform, platform_post_id)`.

If you run your own hosted Library, publish separate data terms and a takedown path. Local instances can point `LIBRARY_BASE_URL` at it, or leave it empty in demo mode.

## Security notes

- **Secrets stay in the environment.** `.env` is gitignored and excluded from Docker builds; `.env.example` contains placeholders only. `install.sh`/`setup-local.sh` generate random secrets and restrict `.env` permissions. Never commit real credentials.
- **`OPENEDEN_MASTER_KEY` is backup-critical.** It derives (HKDF) the AES-256-GCM key used to encrypt stored Apify tokens. The ciphertext is bound to workspace, connection and provider via AAD. Losing the master key means saved Apify keys cannot be decrypted — keep it in your secret manager and back it up separately from the database.
- **Apify tokens are write-only.** They are validated server-side, encrypted at rest, decrypted only inside server/worker code when starting or polling a run, never logged, and exposed to the UI/API only as label, status and last 4 digits.
- **Auth and setup.** Better Auth email/password sessions (httpOnly, SameSite=Lax, Secure when `APP_URL` is https). `/setup` requires a timing-safe `SETUP_TOKEN` match and locks after the first admin is created. App routes are protected by middleware and a server-side active-context check; workspaces without completed onboarding are routed to `/onboarding`. Add LAN/tailnet origins explicitly with `AUTH_TRUSTED_ORIGINS` when needed.
- **Demo mode.** `OPENEDEN_DEMO_MODE=1` uses a mocked Apify client and seeded fixture runs with no external network calls or spend. Set it to `0` for production and do not reuse the demo admin credentials or demo Apify tokens.
- **Shared Library privacy.** Only public post/creator fields leave an opted-in instance. Opting out stops future contributions and pulls; copies already pulled stay local and can be removed independently.

## Backup and restore

Backups use `pg_dump` custom format. If the Compose `postgres` container is running, the scripts execute `pg_dump`/`pg_restore` inside it; otherwise they fall back to local `pg_dump`/`pg_restore` using `DATABASE_URL` from `.env`.

```bash
# Timestamped backup in ./backups/ (or pass an explicit path)
./scripts/backup.sh
./scripts/backup.sh /secure/backups/openeden-$(date -u +%F).dump

# Restore a backup (stop web and worker first)
docker compose stop web worker
./scripts/restore.sh /secure/backups/openeden-2026-12-24.dump
docker compose start web worker
```

- **Also back up `OPENEDEN_MASTER_KEY`** (and the rest of `.env`) separately from the database. Without the same master key, restored encrypted Apify tokens cannot be decrypted; users must re-enter their keys.
- Scheduled example: `0 3 * * * cd /opt/openeden && ./scripts/backup.sh >> /var/log/openeden-backup.log 2>&1`.
- Test restores on a copy before relying on them.

See [`docs/DEPLOYING.md`](docs/DEPLOYING.md) for the full self-hosting guide, environment reference and troubleshooting.

## Configuration

Copy `.env.example` to `.env` and adjust. Key variables:

| Variable | Purpose |
| --- | --- |
| `WEB_PORT` | Host port for the web container (default `3000`). |
| `POSTGRES_PORT` | Host port bound to Postgres in Compose (default `5432`). |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | Postgres database and credentials (`POSTGRES_PASSWORD` is required by Compose). |
| `DATABASE_URL` | Host-side connection string for migrations/seed/backup/local dev; Compose services use the internal `postgres` hostname. |
| `OPENEDEN_MASTER_KEY` | 32-byte secret (64 hex chars) for encrypting Apify tokens. **Back it up.** |
| `BETTER_AUTH_SECRET` | Better Auth session signing secret. |
| `SETUP_TOKEN` | First-run bootstrap token for `/setup?token=…`. |
| `APP_URL` | Public base URL of the instance. |
| `AUTH_TRUSTED_ORIGINS` | Optional comma-separated extra origins allowed to sign in. |
| `OPENEDEN_INSTANCE_ID` | Random instance identifier (`oe-…`). |
| `LIBRARY_BASE_URL` | Optional hosted Library base URL (empty in demo/local mode). |
| `OPENEDEN_DEMO_MODE` | `1` = mocked Apify and fixture runs; `0` = real Apify calls. |
| `SEED_DEMO`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | Local demo seeding only (`pnpm db:seed` / `setup:local`). |
| `SITE_ADDRESS` | Optional Caddy hostname for the `caddy` profile. |

## Scripts

| Command | Purpose |
| --- | --- |
| `./install.sh` | Generate `.env` secrets, build/start Compose stack, wait for health, print setup instructions. |
| `pnpm setup:local` | Local dev bootstrap: start compose Postgres, migrate, seed demo snapshot, build. |
| `pnpm dev` | Next.js dev server (`next dev -H 0.0.0.0`). |
| `pnpm build` | `next build` (standalone) + bundle `worker.js` + copy static/public into standalone. |
| `pnpm start` | Run the production standalone server (`node .next/standalone/server.js`). |
| `pnpm worker` / `pnpm worker:dev` | Run the bundled worker / TS worker in watch-free dev. |
| `pnpm lint` | ESLint. |
| `pnpm typecheck` | `tsc --noEmit`. |
| `pnpm test` | Vitest unit/integration tests (no live network calls). |
| `pnpm db:generate` | Generate a Drizzle migration from the schema. |
| `pnpm db:migrate` | Apply migrations via `tsx src/db/migrate.ts`. |
| `pnpm db:seed` | Seed demo snapshot, Library sample creators, lists, fixture runs and scores. |
| `node scripts/migrate.mjs` | Apply `drizzle/*.sql` migrations (used by Docker/CI/install). |
| `node scripts/build-worker.mjs` | Bundle `src/worker/index.ts` to `worker.js` with esbuild. |
| `./scripts/backup.sh [file]` | `pg_dump` custom-format backup (Compose container or local fallback). |
| `./scripts/restore.sh <file>` | Restore a custom-format backup into the database. |

## CI

`.github/workflows/ci.yml` runs on every push and pull request:

- **Verify job:** Ubuntu runner with a `pgvector/pgvector:pg18` Postgres service, Node 22, pnpm 10 (cached), `pnpm install --frozen-lockfile`, `node scripts/migrate.mjs`, `pnpm db:seed` (tests expect the seeded demo workspace), `pnpm lint`, `pnpm typecheck`, `pnpm test -- --no-file-parallelism` (DB-backed test files run sequentially against the one test database), `pnpm build`.
- **Docker job:** validates `docker compose config -q` and builds the production image.

All test Apify paths use mocks/fixtures; CI uses fixed test-only secrets and never contacts Apify.

## Contributing and self-hosting

- Repository: `hash-anmol/openeden`. Issues and PRs are welcome.
- Use Node 22 and pnpm 10. Run `pnpm install`, then `pnpm lint && pnpm typecheck && pnpm test && pnpm build` before opening a PR.
- Never commit `.env` files, real Apify tokens, `OPENEDEN_MASTER_KEY`, or other secrets. Keep tests offline (mock the Apify client) and avoid live Apify calls in development unless you intend to spend on your own token.
- Schema changes should be additive and generated with `pnpm db:generate` (`drizzle/`).
- Self-hosters: run one instance per host or environment, back up Postgres **and** `OPENEDEN_MASTER_KEY`, and set `OPENEDEN_DEMO_MODE=0` with a real setup token before exposing the app. To scale workers, use `docker compose up -d --scale worker=3`; they share the Postgres-backed queue and exclusive locks.

## License

- **Application:** GNU Affero General Public License v3.0 only (`AGPL-3.0-only`) — see [`LICENSE`](LICENSE). If you run a modified version as a network service, the AGPL requires making the modified source available.
- **SDK / schema notice:** Apache License 2.0 — see [`LICENSE-SDK`](LICENSE-SDK).

If you operate a hosted shared OpenEden Library, publish separate Library data terms and a takedown process alongside these licences.
