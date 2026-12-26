# OpenEden — proposed production architecture (LUK-32, v2)

Status: **proposal for Anmol's approval**. Not built yet. Prototype branch `prototype/luk-32-openeden-discover` (commit `86278fc`) is UI-only.
Diagram: `architecture-diagram.png` (same diagram is the `?view=architecture` page in the prototype).

## One-line call

**Next.js 15 + TypeScript, one Postgres 18 (pgvector image), pg-boss for jobs, worker containers running the same image, Better Auth, Docker Compose, AGPL-3.0 app with Apache-2.0 SDK/schema, opt-in shared public library.**

## Components

| Layer | Pick | Why |
| --- | --- | --- |
| Web | Next.js App Router + TypeScript (Node runtime), Drizzle migrations | UI + `/api/v1`; schema and platform adapters shared with the worker |
| Database | Postgres 18 (`pgvector/pgvector:pg18`) | Relational rows for creators/posts/metrics plus JSONB raw payloads, full-text search (`tsvector`), window functions for medians, `SKIP LOCKED` for jobs; pgvector later for semantic search |
| Queue / jobs | **pg-boss** (Postgres-backed) | Cron, retries, backoff, dead-letter, throttling and exclusive jobs without Redis. One datastore to back up. BullMQ + Redis can replace it later if throughput needs it; Temporal is overkill |
| Worker | Same image as web, `node worker.js`, scalable (`--scale worker=3`) | Web only queues jobs; workers poll Apify, normalize datasets, compute outlier scores, sync the library |
| Auth | Better Auth (MIT), admin + organization plugins | DB sessions; organization = workspace; first-run bootstrap token locks setup |
| Secrets | `OPENEDEN_MASTER_KEY` env/secret → HKDF subkey; AES-256-GCM per workspace connection with AAD `workspace_id|connection_id|provider` | UI sees only label/last4/status; only the worker decrypts; logs redact |
| Deploy | Docker Compose: `web`, `worker`, `postgres`, optional `caddy`; `./install.sh` generates `.env` + secrets and runs migrations | Self-host on a laptop, VPS or homelab; one repo, one lockfile, one compose file |
| Licence | AGPL-3.0 app; Apache-2.0 SDK/CLI/schema; separate terms for hosted Library data | Hosted forks must publish changes; SDK and schema stay permissive |

Patterns checked on comparable open-source products: Postiz (AGPL-3.0, one-command Compose, BYO keys), Twenty (AGPL, web+worker same image, env encryption key), Supabase (Apache-2.0, generated secrets), n8n (source-available; Redis loss breaks queued runs — avoided by Postgres queue), Cal.com / Cal.diy (open-core split), Mixpost Lite (MIT → AGPL).

## Data flow (daily scrape)

1. Scheduler enqueues due `tracking_configs` as `scrape_jobs` + pg-boss `scrape.start` (unique idempotency key).
2. Worker **reserves budget under a DB lock** by summing signed `usage_events` (holds + settled); rejects over-cap runs; one active run per connection (pg-boss `exclusive` on `connection_id`).
3. Worker decrypts the workspace Apify token, starts the platform actor with `maxItems` and `maxTotalChargeUsd`, saves run + dataset IDs. A started run is never auto-restarted.
4. `scrape.poll` polls with bounded backoff; 429/5xx retry; invalid token marks the connection invalid.
5. Terminal: read cost (`usageTotalUsd`, labelled *observed*) + dataset; adapter normalizes; one transaction upserts posts/metrics by `(platform, platform_post_id)`, settles the usage ledger, updates the run.
6. Recompute `creator_baselines` and `post_scores`; Discover reads latest counters + `tsvector` search.
7. Opted-in local posts go to `library_contributions` outbox → hosted Library; a scheduled pull fetches `/v1/changes?since=<seq>` and upserts `origin='library'` rows.

## Postgres tables (complete Eden-replica data model)

- **Auth/workspace:** `users`, `sessions`, `accounts`, `verifications`, `workspaces`, `workspace_members`, `invitations` (Better Auth); `instance_settings` (instance_id, bootstrap lock).
- **Creators:** `creators`; `creator_platform_accounts` (creator_id, platform, platform_user_id, handle, followers, profile snapshot, first/last synced, raw JSONB; unique platform + user).
- **Posts & metrics:** `posts` (account_id, platform, platform_post_id, url, kind, text, published_at, first_seen_at, latest counters views/likes/comments/shares/saves/reposts/bookmarks, raw JSONB, origin local|library, collected_by_instance_id, tsv; unique platform + post); `post_metrics` (post_id, captured_at, counters, source, scrape_run_id).
- **Scoring:** `creator_baselines` (account_id, post_kind, metric, sample_size, median, p90/p95/p99, window, method_version); `post_scores` (post_id, metric, baseline_id, multiple, percentile). Primary metric: X views (fallback likes), LinkedIn likes + comments, Instagram Reels views (else likes), YouTube views. Cohort: same account + kind, last 30 posts plus past-7-day posts; `multiple = value / median`; percentile via `percent_rank()`; badge only with ≥20 posts baseline and ≥5 non-null samples, median > 0.
- **Curation:** `saved_posts`, `lists`, `list_creators`, `list_topics`, `topics`, `post_topics`, `saved_creators`, `hidden_creators`.
- **Scraping:** `provider_connections` (label, secret_ciphertext, key_version, last4, status, caps); `tracking_configs` (account_id, connection_id, enabled, cadence, actor/build, input, max_items, per_run_cap, next/last run, failures); `scrape_jobs`; `scrape_runs` (apify_run_id, dataset_id, actor/build, reserved_usd, cost_usd, items, error); `usage_events` (signed amount, reserve/settle/adjust, idempotency key).
- **Library:** `library_contributions` outbox (UUID, platform + post_id, payload_hash, status, attempts, response), `library_sync_state` (cursor). Hosted adds `ingest_instances` (token hash, status, rate limit), `change_log` (seq, entity, op, changed_at).

## Shared OpenEden Library (opt-in)

- **Contribute:** `schema_version`, random `instance_id` (no email, domain, workspace, user or list data), `contribution_id`, `collected_at`, actor ID/build, public creator snapshot, normalized public post + raw JSONB, metrics. No media binaries, comments/DMs or private data. Batches ≤500, rate-limited per instance.
- **API:** `POST /v1/instances` → instance_id + one-time ingest token; `POST /v1/contributions` (Bearer, `Idempotency-Key`); `GET /v1/changes?since=<seq>&limit=500` → cursor + changed creators/posts/scores/tombstones (public, ETag).
- **Merge:** unique `(platform, platform_post_id)`; `first_seen_at = LEAST`; content/raw/profile latest `collected_at` wins; append metric snapshots and update latest only if newer (local wins ties, then instance hash); recompute Library scores. Only rows with `collected_by_instance_id = this` are contributable (no echo). Opt-out stops future sync; already pulled copies remain; hosted keeps a takedown path.
- **Safeguards:** contributors warrant lawful collection/redistribution; Apify terms put target-site compliance on the customer; publish separate Library terms; validation, provenance and takedown.

## Platform integrations (Apify actors, verified 2026-12-23)

| Platform | Primary actor | Price / 1k | Fallback | Notes |
| --- | --- | --- | --- | --- |
| X / Twitter | `altimis/scweet` | $0.30 (+$0.006 start) | `xquik/x-tweet-scraper` ($0.15 + compute) | Proven in Tara's export; replies/quotes/media; 4,986 users, updated 2026-12-23 |
| LinkedIn | `harvestapi/linkedin-profile-posts` | $2.00 | `supreme_coder/linkedin-post` ($2.00) | Profiles + company pages; reactions/comments add $0.002 each; empty page $0.001 |
| Instagram | `sones/instagram-posts-scraper-lowcost` | $0.30 (+$0.005 start) | `apify/instagram-post-scraper` ($2.30 on BRONZE) | No login; usernames list, posts per profile, newerThan; views/likes/comments |
| YouTube | `streamers/youtube-channel-scraper` | $1.00 BRONZE ($1.30 FREE) | `apidojo/youtube-scraper` ($0.50 flat, likes via metadata) | Channel uploads + Shorts + views; no per-video likes/comments on primary |

Estimated monthly cost with 20 creators × 20 new posts/day on each platform (BRONZE): X ≈ $3.78, LinkedIn ≈ $24.00 (+ empties), Instagram ≈ $3.75, YouTube ≈ $12.00 at 12k videos (more realistically 600–1k videos → ≈ $1). Total ≈ $33–44/month billed to each user's own Apify key; light users on Apify's free credit may pay $0.


**Multi-platform scraping notes (LUK-67):** per-account watermarks (`newest_post_at`, `newest_post_id`, plus 24h overlap; 48h `last_scraped_at` fallback only when posts exist) split backfill and incremental actor batches; posts dedupe on `(platform, platform_post_id)` with canonical URL fallback; unchanged posts older than 7 days skip content rewrites and duplicate metric snapshots (`skippedDuplicates` on `scrape_runs`). Selectable no-cookie value actors include `rowfinch/linkedin-posts-scraper`, `privatebyte/instagram-scraper` and `apidojo/instagram-scraper` (with `xquik/x-tweet-scraper` for X). Pricing and server-side pagination early-stop behavior for active actors (`altimis/scweet`, `xquik/x-tweet-scraper`, `harvestapi/linkedin-profile-posts`, `rowfinch/linkedin-posts-scraper`, `sones/instagram-posts-scraper-lowcost`, `privatebyte/instagram-scraper`, `apidojo/instagram-scraper`) are estimates to re-verify live once an Apify key is active; never spend credits in CI/tests. On-demand Instagram Reel transcripts reuse `post_transcripts` through the same `/api/posts/[id]/transcript` route (demo fixture offline; BYO Apify fallback budget-guarded and never run in batch scrapes).

## Decisions for Anmol

1. **Approve the stack:** Next.js + Postgres 18 + pg-boss workers in Docker Compose (no Redis).
2. **Licence:** AGPL-3.0 for the app, Apache-2.0 for SDK/schema (or MIT if you prefer maximum adoption and allow closed hosted forks).
3. **Shared library:** opt-in contribution of public post data; hosted by us, readable by every instance. Separate Library terms.
4. **Actor picks:** four primary actors above with fallbacks; users can switch actor per platform in the Scraping console.
5. **Integrations:** all four platforms at once, X seeded with the 19 real creators; other platforms start with 0 tracked creators until added.

## Sources

- Apify Store API (`https://api.apify.com/v2/acts/<username~name>` and `/v2/store?search=…`), pulled 2026-12-23; public pages `apify.com/<slug>`.
- Initial 18 Dec X creator posts export index: [`docs/seed/x-snapshot/INDEX.md`](../seed/x-snapshot/INDEX.md).
- Architecture brief sources: Eden outlier help page, Postiz, Twenty, Supabase, n8n, Better Auth, pg-boss, BullMQ, Temporal, Mixpost, Cal.com/Cal.diy, pgvector, Apify API/terms.
