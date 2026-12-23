# OpenEden production build spec (v3, approved by Anmol 2026-12-23)

This is the build contract for the full, open-source, self-hostable OpenEden app. It replaces the UI-only prototype. The approved look is in `docs/ui-samples/` and `prototype-reference/`.

## Guardrails (every job)
- Work only inside your own worktree/branch. Commit your changes. Never push, merge, deploy, contact anyone, or spend money.
- Never make live Apify calls, buy credits, or use real credentials. Tests and demo runs use fixtures and a mocked Apify client. Real Apify code paths exist but are only exercised against mocks.
- No secrets in the repo. Generate local `.env` files on the machine; commit `.env.example` only.
- Production sidebar has **Discover, Creators, Lists, Scraping, Settings** only. Do not add Architecture or Setup guide to the app navigation. Architecture/self-hosting docs live in the repo `docs/` and README.
- Match the screenshots and prototype exactly in tokens, layout, spacing, copy and interaction patterns. Use the Geist font and assets from `prototype-reference/`.
- Use `/Users/anmol/.nvm/versions/node/v22.14.0/bin` on PATH for node/pnpm. OrbStack Docker is running. There is no global `gh`.

## Stack (foundation)
- Next.js 15 App Router, React 19, TypeScript, pnpm. Styling: design tokens/classes used by the prototype, plus Tailwind v4 if useful. No light theme required.
- Postgres 18 (`pgvector/pgvector:pg18`), Drizzle ORM + migrations.
- pg-boss job queue inside Postgres. No Redis.
- Better Auth (email/password, admin + organization/workspace support) with first-run setup at `/setup?token=$SETUP_TOKEN`. First admin creates workspace, then `/setup` is locked. `/login` afterwards. Seed instance also gets a seeded admin account.
- Docker Compose: `web` (:3000), `worker` (same image, `node worker.js`, scalable), `postgres` (:5432 volume), optional `caddy` profile. Healthchecks. `./install.sh` generates `.env` secrets and starts the stack. `scripts/backup.sh` + `scripts/restore.sh`. `.env.example` documents `DATABASE_URL`, `OPENEDEN_MASTER_KEY`, `BETTER_AUTH_SECRET`, `SETUP_TOKEN`, `APP_URL`, `OPENEDEN_INSTANCE_ID`, optional `LIBRARY_BASE_URL`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`.
- Worker entry `worker.js` built from the same TS codebase, imports `src/server/jobs/*`. Keep job handler files separate per feature so parallel work does not collide.
- Licence: AGPL-3.0 for the app (`LICENSE`), Apache-2.0 for SDK/schema code (`packages/sdk` or `LICENSE-SDK`). Document both in README. No licence copy needed to be fetched online; use standard SPDX identifier/notice if full text unavailable.

## Design system (from prototype-reference/styles.css)
Tokens: bg `#0b0c0f`, elevated `#101216`, panel `#14161a`, lines `#24272d`/`#2c3037`, text `#f2f3f5`, muted `#9a9fa9`, green `#67d99d`, blue `#8bb6ee`, orange `#f19563`, pink `#ef8fb0`, gold `#e8c26d`. Font: Geist from `fonts/geist-latin.woff2`. Sidebar 272px; content column 1208px; 4-column 295px masonry with 10px gaps; top tabs 26px height; rounded panels 12–16px; modal/drawer overlays like the prototype. Components to share: AppShell (sidebar/top tabs), buttons, inputs, toggles, badges/pills, modal, drawer, toast, empty states.

### Screenshots (`docs/ui-samples/`)
- `01-discover.png`, `01b-discover-filters.png`, `02-creators.png`, `02b-creator-profile.png`, `02c-lists.png`, `02d-list-detail.png`
- `03-onboarding-welcome.png`, `04-onboarding-apify-key.png`, `05-onboarding-platforms.png`, `05a-onboarding-library-pull.png`, `05b-onboarding-platforms-library-added.png`, `06-onboarding-schedule-library.png`
- `07-scraping-console.png`, `08-scraping-run-detail.png`, `09-settings.png`, `09b-settings-platforms.png`
- `docs/architecture-diagram.png` (context only; not an app page)

## Routes
- `/` → redirect to `/discover` (when onboarded/authenticated) or `/login` / `/onboarding` as appropriate.
- `/login`, `/setup?token=…`, `/onboarding` (full-screen, 4 steps; users without completed onboarding are redirected here after login until skipped/finished).
- `(app)` routes: `/discover`, `/creators`, `/creators/[handle]`, `/lists`, `/lists/[id]`, `/scraping` (run drawer via `?run=RUN-…` or client state), `/settings`.
- `/api/health` for Compose healthcheck.

## Data model (see `docs/ARCHITECTURE.md` for full notes)
Auth/workspace: `users`, `sessions`, `accounts`, `verifications`, `workspaces`, `workspace_members`, `invitations`, `instance_settings`, plus `workspace_settings` (timezone, daily_time default `06:00`, max_posts_per_run 200, budget_cap_usd default 5, default_include_replies true, default_include_reposts false, demo_mode boolean default false, contributor_opt_in boolean default false, outlier rules JSONB defaults, creator_types JSONB defaults, actor choices JSONB). Seeded instance sets demo_mode true.
Creators: `creators` (name, handle, bio, avatar_url, type, origin local|library, public profile snapshot JSONB), `creator_platform_accounts` (creator_id, platform, platform_user_id, handle, followers, posts_count, median_views, max_views, median_likes, last_scraped_at, tracking fields: enabled, frequency, max_posts, include_replies, include_reposts, exclude_from_feed, baseline, raw JSONB), unique (platform, handle/platform_user_id).
Posts: `posts` (creator/account ids, platform, platform_post_id, url, kind post|repost|reply|quote, text, language, media JSONB, posted_at, first_seen_at, last_seen_at, views, likes, replies, reposts, quotes, bookmarks, shares, saves, raw JSONB, origin local|library, collected_by_instance_id, search tsvector), unique (platform, platform_post_id). `post_metrics` (post_id, captured_at, counters, source scrape|seed|library, scrape_run_id).
Scoring: `creator_baselines` (account_id, kind, metric, sample_size, median, p90/p95/p99, window_days/method_version), `post_scores` (post_id, metric, baseline_id, multiple numeric, percentile numeric).
Curation: `saved_posts` (workspace_id, post_id, created_at), `lists` (id slug, workspace_id, name, description, builtin boolean, kind creators|posts, created_at), `list_creators`, `list_posts` (list_id, post_id, added_at), `topics`, `post_topics`.
Scraping: `provider_connections` (workspace_id, provider apify, label, secret_ciphertext bytea, key_version, last4, status connected|invalid|demo, tested_at, budget_cap_usd, actor_config JSONB), `tracking_configs` (workspace/account, connection_id, enabled, cadence, actor, input JSONB, max_items, next_run_at, last_run_at, last_error), `scrape_jobs`, `scrape_runs` (workspace_id, provider, status queued|running|succeeded|partial|failed, trigger scheduled|manual|onboarding, started_at, finished_at, duration_ms, posts_scanned, posts_new, posts_by_platform JSONB, cost_usd, reserved_usd, contributed_count, error, logs JSONB, steps JSONB, connection_id), `usage_events` (workspace_id, run_id, kind hold|settle|adjust, amount_usd signed numeric, idempotency_key unique, created_at).
Library: `library_contributions` outbox (id UUID, workspace_id, platform, platform_post_id, payload_hash, payload JSONB, status pending|sent|failed, attempts, last_error, created_at, sent_at), `library_sync_state` (workspace_id, cursor bigint, updated_at), `ingest_instances` (instance_id, token_hash, status, rate_limit, created_at), `library_creators` (or reuse creators/accounts origin library plus fields contributor_count, public_post_count, last_contributed_at), `change_log` (seq bigserial, entity, entity_id, op upsert|delete, changed_at). Add any indexes needed for feed queries/search.
Raw payload retention: keep `posts.raw` for 30 days; cleanup job nulls older raw while keeping normalized posts/metrics.

## Scoring rules (defaults)
- Primary metric per platform: X views (fallback likes), LinkedIn likes + comments, Instagram Reels views else likes, YouTube views.
- Baseline: same account + kind; last 30 posts plus posts from past 7 days; median of primary metric. Badge needs ≥20 posts baseline, ≥5 non-null samples, median > 0. `multiple = value / median`. Percentile via `percent_rank()` over posts for same platform/metric/creator-kind or workspace feed (use same account cohort for All-time top 1%? follow prototype calculation). `post_scores` stores multiple and percentile.
- Categories (configurable in Settings): Breakout ≥5×; Hidden gem ≥3× and creator followers < 10,000; Viral now = posted within 14 days and ≥3×; All-time greats = top 1% by views (percentile ≥0.99); default chip `Breakouts` uses Breakout.
- Prototype `data.js` posts include precomputed-looking fields; production must compute from metrics on seed and after runs, not rely on fixture `ratio`. Compare outputs to prototype logic for sanity. 830 replies stay in DB/baseline but hidden from Discover by default (`includeReplies=false`); reposts excluded; quotes included.
- Default creator types: GTM Engineer, Founder, Content & Creative, AI & Automation (editable list in Settings).

## Feature tickets

### LUK-33 — Discover feed
Build `/discover` matching screenshots `01-discover.png` and `01b-discover-filters.png`.
- Header with count/date/snapshot label, search (`q`), category chips (All, Breakouts, Hidden gems, Viral now, All-time greats), layout toggle (masonry/list), sort menu (default recommended/outlier, views, likes, recent).
- 4-column masonry cards (295px, 10px gaps) with creator avatar/name/handle/type, text clamp, media thumbnails, metric row, outlier badge with tier colour, relative time. Load more/36 per batch. Responsive 2-col under 1280px.
- Dense 3-column filter popover on funnel button with active count badge: platforms, format (image/video/text?), include replies, followers range, min outlier multiple, top percentile, posted within days, sort; Reset + Done.
- Post detail modal: full text, media, metrics grid, outlier math box (value ÷ creator median = multiple, percentile, baseline sample size), save-to-list picker (existing lists + create list), creator link, original URL, timestamp. Matches prototype.
- Query from Postgres with indexes; server rendering + search params or client fetch; empty/loading/error states. 2,031 seeded posts must display fast.
- Acceptance: filtering 10x outlier shows fewer results, badge count updates, search works, replies hidden by default then appear with toggle, save-to-list persists to DB, direct URL reload keeps state, no console errors at 1920×1080 and 1440 wide.

### LUK-34 — Creators
Build `/creators` and `/creators/[handle]` matching `02-creators.png`, `02b-creator-profile.png`.
- Creators defaults to row table: avatar, name/handle, type, followers, posts tracked, median views, outlier count, tracking toggle, open menu. Search, type filter, sortable columns. Cards/list toggle if space allows (prototype has row default).
- Profile: header with avatar/name/bio/followers/joined stats, tabs Posts / Lists / Settings; posts grid or sortable list; outlier stats; tracking controls (daily frequency, max posts, include replies/reposts, exclude from feed, baseline window) saved to DB; configure drawer from row menu; add to list.
- Add creator modal: platform picker (X, LinkedIn, Instagram, YouTube), handle or profile URL, name optional, type picker, track toggle; persist creator + platform account; default platform X. New creator gets pending/empty state until first scrape. Duplicate handling.
- Acceptance: add creator appears in directory + profile route; toggle tracking persists; configure drawer saves; `itsjacobbreton` seeded profile matches screenshot; counts consistent.

### LUK-35 — Lists
Build `/lists` and `/lists/[id]` matching `02c-lists.png` and `02d-list-detail.png`.
- Show built-in curated lists (GTM Engineers, Outbound Playbooks, Founder-Led Sales, Content Formats as seeded from prototype) and Saved posts, plus user lists. Create list modal (name, description). Each list card shows creator avatars/count + post count + description.
- List detail: header, tabs/segments Creators / Posts, post masonry/table sorted by outlier/views/date, creator chips, add/remove creators for creator lists, remove posts, rename/delete custom lists (built-ins not deletable), save picker writes here.
- Acceptance: save post from Discover → appears in Saved + chosen list after reload; create list, add creator, remove item; built-in lists seeded from prototype `data.lists`.

### LUK-36 — Outlier rules, creator types and schedule defaults
Part of Settings (LUK-43) and scoring (LUK-37). Persist editable values: breakout multiple, hidden gem multiple + follower ceiling, viral window + multiple, all-time top percentile, include replies default, creator types list. Changing thresholds persists and recalculates badges on next read (or trigger recompute). Document defaults from scoring section.

### LUK-37 — Data model and outlier scoring pipeline
Foundation owns schema/migrations/scoring library + tests. Score seeded posts correctly; baseline query and percentile query; upsert path reused after scrape runs; `recomputeWorkspaceScores(workspaceId)`. Unit tests for: median (even/odd), below 20 posts → no badge, zero median, ratio, percentile, each category boundary, replies excluded from Discover but in baseline, custom thresholds. Include seeding script mapping Tara's snapshot.

### LUK-38 — Self-hosting package: Docker Compose, auth, installer, backup
Foundation. `Dockerfile` multi-stage building Next.js standalone + worker bundle; `docker-compose.yml` with web, worker, postgres (pgvector/pgvector:pg18), optional caddy; healthchecks; volumes. `install.sh` copies `.env.example` → `.env` if missing, generates random DB password, `OPENEDEN_MASTER_KEY` (32 bytes hex/base64), `BETTER_AUTH_SECRET`, `SETUP_TOKEN`, `OPENEDEN_INSTANCE_ID`, starts compose, waits for health, runs migrations. First-run setup page validates `SETUP_TOKEN`, creates admin/workspace, locks setup. Backup/restore scripts using `pg_dump`/`pg_restore` and note that `OPENEDEN_MASTER_KEY` is backup-critical (without it saved Apify tokens cannot be decrypted). `.dockerignore`; next config `output: "standalone"`. Build and smoke test the containers locally on Mac; record actual Docker verification in final report.
- Auth: Better Auth email/password; admin role; workspace organization plugin or custom workspace tables compatible with Better Auth; seed admin with credentials. Middleware protects `(app)` routes and redirects to `/login`; onboarding gate redirects new workspaces without completed setup to `/onboarding`. Logout works.

### LUK-39 — Onboarding wizard + BYO Apify key + budget cap
Build `/onboarding` matching `03`, `04`, `05`, `06` screenshots. Full-screen outside AppShell.
- Step 1 Welcome: workspace name, role choices (Founder / GTM, Marketer, Creator, Engineer, Investor / VC, Other), goal choices; persist workspace name and profile fields.
- Step 2 Connect Apify: token input show/hide, Test connection button, verified state with masked key + last4 + account/plan line, error text for short/invalid, budget cap stepper ($1–$100, default $5), encryption note, Skip for now. Real backend `POST /api/apify/test`: validate format; if env `OPENEDEN_DEMO_MODE=1` or token starts `apify_api_demo_` return demo success without network; otherwise call Apify `GET https://api.apify.com/v2/users/me` with token (server side only, short timeout), never log token. Save connection encrypted: AES-256-GCM under HKDF key derived from `OPENEDEN_MASTER_KEY`; AAD includes workspace id, connection id, provider; store ciphertext/key_version/last4/status. Client/API never returns ciphertext or token.
- Step 3 Platforms & creators: 4 platform cards with actor/pricing from PLATFORMS config, toggles; X prefilled with 19 seeded creators selectable/clear all; add handle input (extract handle from URL; validate; duplicates); **OpenEden Library pull (LUK-45)**: callout + modal with search, platform tabs, rows, multi-add, chips, summary; see below.
- Step 4 Schedule & Library: daily time choices 05:00–09:00 default 06:00 IST, max posts 100/200/500, timezone note, shared-library contribution toggle, summary rows (platforms, creators incl. Library count, key state, schedule, cap, shared library), cost estimate note, Start first scrape button creates tracking configs + queues run + marks onboarding complete → `/scraping`. Steps can be revisited from Settings (Replay setup guide) without wiping data.
- Acceptance: cannot continue step 2 without test or skip; DB stores encrypted token not plaintext; step 3 selections and library additions persist to tracking configs on finish; finish redirects to scraping and run appears; demo token works without network; failing test shows error; logout/login keeps onboarding complete.

### LUK-40 — Platform adapters (X, LinkedIn, Instagram, YouTube)
Implement under `src/lib/adapters/` with per-platform files + registry; tests with fixtures. Exact actor picks and fallbacks:
| Platform | Primary | Fallback |
| X | `altimis/scweet` | `xquik/x-tweet-scraper` |
| LinkedIn | `harvestapi/linkedin-profile-posts` | `supreme_coder/linkedin-post` |
| Instagram | `sones/instagram-posts-scraper-lowcost` | `apify/instagram-post-scraper` |
| YouTube | `streamers/youtube-channel-scraper` | `apidojo/youtube-scraper` |
Each adapter exports actor metadata (slug, label, price note, handle hint, unit) and functions: `buildInput(targets/maxItems/since)`, `normalizeDatasetItem(raw, context)` → `{creator, account, post, metrics}`, mapping metrics per platform, handles media/avatars, parses dates, tolerates missing fields, returns warnings. Mockable Apify client (start run with `maxTotalChargeUsd`, poll run, fetch dataset). Timeouts/429/5xx retry logic helper. No live API calls in tests. Fixture-based tests assert canonical rows for each platform and fallback. LinkedIn empty page costs noted; don't fabricate metrics when missing.
- Acceptance: unit tests for all four adapters pass; adapter registry drives platform cards/settings/actor config; price constants match prototype `PLATFORMS`; README lists actor choices and estimate (≈$33–44/mo total at 12k posts/platform, not a bill).

### LUK-41 — Scraping console + worker pipeline
Build `/scraping`, run drawer, actor config modal, connection/library panels matching `07`, `08`.
- Stats: tracked creators, posts in library, spend vs cap, next run.
- Integration cards per platform: logo/name, actor slug, price, creators/posts counts, toggle, Configure actor modal listing primary/fallback actors (persist per workspace actor_config; disabled platform excluded from runs). Actor toggle maybe from settings.
- Runs table with status pill, trigger, started, duration, creators, posts scanned/new, cost, contributed; Run now button. Run detail drawer with stats, step list, shared-library contribution line, live log lines. `08` sample uses successful run with 19 creators, 64 new posts, $0.02, etc. Seed fixture runs RUN-1005..1008 for demo workspace matching prototype. Run now creates real run: in demo_mode worker processes with fixture/mocked adapter and succeeds in a few seconds (no external network); in real mode worker calls Apify with encrypted key. Show queued/running/succeeded via polling or router refresh.
- Apify panel: masked key last4, status, Test connection (demo or real `/users/me`), Replace key (modal or route using same onboarding step 2 logic) — never returns plaintext. Budget cap editable. Shared library contribution nonce toggle + counts.
- Worker: pg-boss queues/schedules; daily cron per workspace timezone; one active run per connection (exclusive lock/DB constraint); budget reserve under DB transaction lock summing holds+settled usage_events, reject if cap exceeded, store hold; start Apify run passing `maxTotalChargeUsd`; poll with bounded backoff; terminal fetch dataset, normalize, upsert posts/metrics, settle usage from observed `usageTotalUsd`, update run fields/logs; failure keeps error + cost visible; invalid token marks connection invalid. Per-workspace concurrency limit (e.g. 2 runs) for fairness. Raw retention cleanup job. No auto-restart of a started Apify run. Idempotency keys on jobs/usage so retries don't duplicate.
- Acceptance: Run now in demo mode transitions queued→running→succeeded with visible log and cost; double-click doesn't create duplicate active runs; over-cap shows clear message and no run; seeded fixture drawer matches; unit/integration tests for budget reservation, settlement, idempotency/fairness; Docker worker starts and processes a demo run.

### LUK-42 — Shared OpenEden Library
Opt-in hosted library API + local outbox/puller; browser pull endpoint used by LUK-45.
- Tables listed above. API routes under `/api/v1`: `POST /api/v1/instances` (create instance_id + one-time ingest token; token hash stored), `POST /api/v1/contributions` (Bearer ingest token, `Idempotency-Key`, validate schema, limit batch ≤500, rate-limit per instance, upsert creators/posts/metrics/tombstones into Library, append change_log with sequence, update contributor count), `GET /api/v1/changes?since=<seq>&limit=500` (public cursor + items/tombstones + next seq; ETag), `GET /api/v1/creators?q=&platform=&cursor=&limit=` (public browse for onboarding). Merge rule: unique (platform, platform_post_id); first_seen_at = LEAST; latest collected content/profile wins; append metric snapshot and update latest only if newer (local wins ties); no echo back into library origin; recompute Library scores; only public fields: platform, platform_post_id, url, text, media URLs, timestamps, public metrics, public creator profile snapshot, actor provenance. Never keys, lists, notes, workspace/user ids, emails, media bytes.
- Local: workspace opt-in toggle (onboarding + scraping panel); when on, worker outbox job enqueues local rows (`origin=local`, collected_by_instance_id=this) and posts batches; pull job fetches `/api/v1/changes` since cursor, upserts `origin=library` rows/creators/accounts, advances cursor atomically; opt-out stops future writes and pulls (already pulled stays). In demo_mode local instance, no network calls; seed sample Library creators (`lib-1..lib-6` from prototype UI sample: Maya Chen/LinkedIn, Lena Ortiz/Instagram, Sam Whitfield/YouTube, Ops Daily/X, Priya Nair/LinkedIn, Marco Silva/Instagram) as public Library items clearly marked demo? At minimum `/api/v1/creators` returns them so the onboarding modal works locally.
- Acceptance: tests (two instances/local API) cover contribution dedupe, idempotent retry, change cursor pull, private field rejection/absence, opt-out behavior; `/api/v1/creators?q=maya&platform=linkedin` returns Maya Chen.

### LUK-43 — Production shell + Settings
Foundation builds AppShell; Settings feature thread builds `/settings` matching `09-settings.png`, `09b-settings-platforms.png`.
- Settings sections: Schedule (daily time, timezone, max posts, run frequency), Outlier rules (breakout, hidden gem + follower ceiling, viral window/multiple, all-time percentile) + creator types editable, Platform integrations (actor primary/fallback selector per platform + toggle + prices), Apify connection (masked last4, Test, Replace key, budget cap, cap behavior), Shared Library (opt-in toggle, last sync, contribution stats), Account/Workspace (workspace name, admin email, sign out, Replay setup guide link, demo mode indicator).
- Persist settings to workspace_settings/provider_connections; invalidate/recompute scores if thresholds change (can be immediate or marked next read). Toast confirmations. Match dark panels and spacing from prototype.
- Sidebar only production nav; account chip shows workspace admin name/email from auth. On mobile/narrow 1440 still usable.

### LUK-44 — Local seeded instance (Tara's X snapshot)
Our locally-run version must be fully set up for Anmol and Nadia:
- Seed 19 real creators + their avatars, all 2,031 X posts (including 830 replies), media thumbnails, metrics, types, lists from `prototype-reference/data.js` + `prototype-reference/assets/` (also raw `docs/seed/x-snapshot/items.csv`). Use `SEED_DEMO=1` / `pnpm db:seed`.
- Seed or create admin account + workspace via Better Auth (credentials from env `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`; print them only locally / tell the operator, not in repo). Workspace named "Anmol's GTM Lab" perhaps; onboarding marked complete; all 19 creators tracked, daily 06:00 IST, 200 max, budget $5; demo_mode true; provider connection status demo with masked `••••••••` / no real key? Or onboarding skip key state. The seeded workspace should open straight into Discover with 2,031 posts and Creators/Lists populated, no onboarding gate. Shared library on with 6 sample Library creators available. Seed fixture runs RUN-1005..RUN-1008 for Scraping history. Lists from data.lists.
- Provide one-command local bootstrap (`pnpm setup:local` or documented sequence) that starts Postgres, migrates, seeds, and builds/starts web+worker; and a production-style `docker compose up` path. Verify login + all pages with seeded data. Final foundation report must include exact admin credentials and URL to access locally.

### LUK-45 — Onboarding Library pull
Add to onboarding Step 3 (LUK-39) matching `05-onboarding-platforms.png`, `05a-onboarding-library-pull.png`, `05b-onboarding-platforms-library-added.png`, `06-onboarding-schedule-library.png`.
- Callout card "Or pull creators from the OpenEden Library" + Browse library button. Modal "Pull from the OpenEden Library" with search, platform tabs All/X/LinkedIn/Instagram/YouTube, rows showing platform logo, name, handle · platform · actor, followers, public posts, number of contributing instances + updated time, Add/Added toggle, footer count + Add N to scraping. Demo entries `lib-1..lib-6` as in prototype. Data from `/api/v1/creators` (or server action) with loading/empty/error states; disabled if Library unreachable with explanation.
- Selected items show as chips under "Added from Library" on Step 3 with remove; Step 4 summary includes "+ N from OpenEden Library"; on finish create tracked creator/platform account (origin library) so they appear in Creators/Lists/Scraping creators counts and pull existing library posts if any. Must not create Apify jobs for creators with no local key? Scheduling for them via Apify still applies (no posts until run); local demo posts not required for sample entries. Persist.
- Acceptance: modal search/tabs/add works; additions survive step navigation and appear in summary; finishing persists creators; matches screenshots.

### LUK-46 — QA gate + post-build review video (Nadia)
After integration and local seeded instance running, Nadia validates the real production app end-to-end in browser (login, seeded Discover 2,031 posts, filters, post modal, Creators/profile/add, Lists, Onboarding incl. Library pull, Scraping Run now demo run → succeeded, Settings), checks no console errors, accessibility basics, responsive 1920/1440, Docker Compose health/logs. Then record a post-build review video of the working app (per post-build-review-video skill, 60–90s target, 2:00 cap), showing real UI, what was built, how Anmol can access it. Report verdict + video link; do not approve release if serious issues.

### LUK-47 — GitHub repository, CI, docs and release
After QA: create GitHub repo `hash-anmol/openeden` (public; no secrets), push `main` with full history/README, CI workflow (install, lint, typecheck, test, build, and Docker build where feasible), README with hero/screenshot gallery from `docs/ui-samples`, quick start (`./install.sh` / docker compose), architecture summary/diagram, actor table + cost note, licence section, local seeded demo login note (not real credentials), security notes (env secrets, master key backup, BYO key encryption, shared Library privacy). Open-source labels. Keep docs accurate to what actually works.

## Foundation deliverables (job 1)
1. Next.js app scaffold, configs, globals/tokens/font, shared UI primitives, AppShell sidebar (production nav only) + top tabs, placeholder pages for all routes (each feature thread will replace its own page).
2. Full Drizzle schema/migrations above, `src/lib/db.ts`, seed pipeline importing prototype data + assets + 6 library sample creators, lists, fixture runs; scoring library + tests; crypto library + tests; auth config, `/login`, `/setup`, middleware, workspace/settings helpers; `/api/health`; Apify client wrapper interface (mockable) and encryption; pg-boss queue config + worker entrypoint + job registry with stable job names and stub handler modules per domain (scrape processor, scheduler, library sync/outbox, raw retention).
3. Dockerfile, docker-compose.yml, install.sh, backup/restore scripts, `.env.example`, README skeleton, package scripts (`dev`, `build`, `start`, `worker`, `lint`, `typecheck`, `test`, `db:generate`, `db:migrate`, `db:seed`, `setup:local`).
4. Run: install, start Postgres via Docker, migrate, seed, tests, typecheck, lint, production build. Confirm login + discover shell renders with seeded data (even if Discover page is a placeholder at foundation stage). Leave Postgres container running for later jobs. Commit on your branch. Report branch/SHA, test/build output, DB/container info, admin credentials for local seeded instance, any caveats.

## Parallel feature jobs (after foundation is merged)
Each gets its own worktree/branch from the integration branch, edits only its own feature files, runs typecheck/tests/build, commits, and reports. Shared files (schema/config/package.json) should already be ready from foundation; if a small addition is truly needed, keep it minimal and report it so integration can merge cleanly.
