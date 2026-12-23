# OpenEden

Open-source, self-hostable outlier creator discovery workspace. Next.js 15 (App Router, TypeScript) + Drizzle ORM + Postgres 18 (pgvector) + Better Auth + pg-boss.

## Quick start (local dev)

1. `cp .env.example .env` and fill in secrets (generate with `openssl rand -hex 32`), set `DATABASE_URL` to a local Postgres instance.
2. `pnpm install`
3. `pnpm db:migrate` (applies `drizzle/0000_*.sql`)
4. `pnpm db:seed` (loads the demo X snapshot: 19 creators, 2,031 posts, 5 lists, 6 library creators, fixture runs, computed scores)
5. `pnpm dev` → `http://localhost:3000`
6. First-run setup: `http://localhost:3000/setup?token=<SETUP_TOKEN>`
7. For background jobs: `pnpm worker` (or `pnpm worker:dev`)

## Self-hosting (Docker)

```bash
./install.sh
```

Brings up `postgres` (pgvector/pgvector:pg18), `web` and `worker` via `docker-compose.yml`. Optional `caddy` profile terminates TLS. `scripts/backup.sh` and `scripts/restore.sh` handle `pg_dump`/`pg_restore`.

## Scripts

| Script | Purpose |
| --- | --- |
| `pnpm dev` | Next.js dev server |
| `pnpm build` | `next build` + bundle `worker.js` via esbuild |
| `pnpm start` | Next.js standalone server |
| `pnpm worker` | Run bundled `worker.js` |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm test` | Vitest unit tests |
| `pnpm db:generate` | Generate Drizzle migration from schema |
| `pnpm db:migrate` | Apply SQL migrations |
| `pnpm db:seed` | Load demo snapshot and recompute scores |

## Architecture

See `docs/architecture/BUILD_SPEC.md` and `docs/architecture/ARCHITECTURE.md`. Layout:

- `src/db/schema/` — Drizzle schema (auth, creators, posts, curation, scraping, library)
- `src/lib/` — `crypto.ts` (HKDF + AES-256-GCM with AAD), `scoring.ts` / `scoring-db.ts`, `apify/client.ts`, `adapters/registry.ts`
- `src/server/` — `auth/`, `setup.ts`, `jobs/` (pg-boss queue + stable handler modules)
- `src/app/` — App Router shell, production sidebar (Discover, Creators, Lists, Scraping, Settings), auth/setup routes, `/api/health`
- `src/worker/index.ts` — pg-boss worker entrypoint bundled to `worker.js`

Demo mode uses a mocked Apify client and seeded fixture runs (`RUN-1004`..`RUN-1008`); no live scraping or spend occurs.

## License

AGPL-3.0 (`LICENSE`); SDK/client notice in `LICENSE-SDK` (Apache-2.0).
