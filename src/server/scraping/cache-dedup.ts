import { pool } from "@/lib/db";
import {
  cacheFreshnessCutoff,
  normalizeCacheHandle,
  normalizeCacheTtlHours,
  type CacheDedupScope,
} from "@/lib/scraping/cache-dedup";
import { STEP_NAMES } from "@/lib/scraping/constants";
import type { Platform } from "@/lib/adapters/registry";
import type { PublicRun, RunLogEntry, RunStep } from "@/lib/scraping/types";
import { mapRunRow } from "./mappers";

export interface CacheDedupTarget {
  configId: string;
  accountId: string;
  platform: string;
  handle: string;
  targetHandle?: string | null;
  accountHandle?: string | null;
}

export interface CacheHit {
  configId: string;
  accountId: string;
  platform: string;
  handle: string;
  cachedCount: number;
  latestCachedAt: Date;
  scope: CacheDedupScope;
  postIds: string[];
}

interface CachedPostRow {
  account_id: string | null;
  id: string;
  platform: string;
  platform_post_id: string;
  cached_at: Date | string;
  account_handle: string | null;
  target_handle: string | null;
  in_workspace: boolean;
  cache_scope: string;
}

function toDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Find targets whose public/same-workspace cached posts are fresh enough to
 * skip a paid backfill. Cross-workspace local posts are never considered:
 * only posts for accounts tracked by this workspace, or rows explicitly
 * marked origin = 'library' (public shared library content).
 */
export async function findFreshCachedBackfillTargets(input: {
  workspaceId: string;
  targets: CacheDedupTarget[];
  ttlHours?: number | null;
  now?: Date;
}): Promise<Map<string, CacheHit>> {
  const ttlHours = normalizeCacheTtlHours(input.ttlHours);
  const hits = new Map<string, CacheHit>();
  if (ttlHours <= 0 || input.targets.length === 0) return hits;
  const now = input.now ?? new Date();
  const cutoff = cacheFreshnessCutoff(now, ttlHours);

  const platforms = Array.from(new Set(input.targets.map((t) => t.platform.toLowerCase())));
  const handles = new Set<string>();
  const accountIds = new Set<string>();
  for (const target of input.targets) {
    for (const candidate of [target.handle, target.targetHandle, target.accountHandle]) {
      const normalized = normalizeCacheHandle(candidate);
      if (normalized) handles.add(normalized);
    }
    if (target.accountId) accountIds.add(target.accountId);
  }
  if (!platforms.length || (!handles.size && !accountIds.size)) return hits;

  const res = await pool.query(
    `select p.account_id, p.id, p.platform, p.platform_post_id,
            greatest(p.last_seen_at, p.first_seen_at) as cached_at,
            a.handle as account_handle,
            tc.target_handle,
            exists (
              select 1 from tracking_configs wtc
               where wtc.workspace_id = $1 and wtc.account_id = p.account_id
            ) as in_workspace,
            case when p.origin = 'library' or c.origin = 'library' then 'library' else 'local' end as cache_scope
       from posts p
       left join creator_platform_accounts a on a.id = p.account_id
       left join creators c on c.id = a.creator_id
       left join lateral (
         select x.target_handle
           from tracking_configs x
          where x.account_id = p.account_id and x.workspace_id = $1
          order by x.created_at asc, x.id asc
          limit 1
       ) tc on true
      where p.platform = any($2::text[])
        and greatest(p.last_seen_at, p.first_seen_at) >= $3::timestamptz
        and (
          p.account_id = any($4::text[])
          or lower(regexp_replace(coalesce(a.handle, ''), '^@+', '')) = any($5::text[])
          or lower(regexp_replace(coalesce(tc.target_handle, ''), '^@+', '')) = any($5::text[])
        )
        and (
          exists (
            select 1 from tracking_configs wtc
             where wtc.workspace_id = $1 and wtc.account_id = p.account_id
          )
          or p.origin = 'library'
          or c.origin = 'library'
        )`,
    [
      input.workspaceId,
      platforms,
      cutoff.toISOString(),
      Array.from(accountIds),
      Array.from(handles),
    ],
  );

  const rows = res.rows as CachedPostRow[];
  for (const target of input.targets) {
    const platform = target.platform.toLowerCase();
    const targetHandles = new Set(
      [target.handle, target.targetHandle, target.accountHandle]
        .map((value) => normalizeCacheHandle(value))
        .filter(Boolean),
    );
    let cachedCount = 0;
    let latest: Date | null = null;
    let scope: CacheDedupScope = "workspace";
    const postIds: string[] = [];
    for (const row of rows) {
      if (String(row.platform).toLowerCase() !== platform) continue;
      const rowHandles = [
        normalizeCacheHandle(row.account_handle),
        normalizeCacheHandle(row.target_handle),
      ].filter(Boolean);
      const matchesAccount = Boolean(target.accountId) && row.account_id === target.accountId;
      const matchesHandle = rowHandles.some((value) => targetHandles.has(value));
      if (!matchesAccount && !matchesHandle) continue;
      const cachedAt = toDate(row.cached_at);
      if (!cachedAt) continue;
      cachedCount += 1;
      postIds.push(String(row.id));
      if (!latest || cachedAt.getTime() > latest.getTime()) latest = cachedAt;
      if (!row.in_workspace) scope = "library";
    }
    if (cachedCount > 0 && latest) {
      hits.set(target.configId, {
        configId: target.configId,
        accountId: target.accountId,
        platform,
        handle: target.handle,
        cachedCount,
        latestCachedAt: latest,
        scope,
        postIds: postIds.slice(0, 20),
      });
    }
  }
  return hits;
}

export async function recordCachedSkipRun(input: {
  workspaceId: string;
  trigger: string;
  connectionId?: string | null;
  hits: CacheHit[];
  ttlHours: number;
  now: Date;
  platforms?: string[];
  targetConfigIds?: string[];
}): Promise<PublicRun> {
  const nowIso = input.now.toISOString();
  const hitCount = input.hits.length;
  const platforms = Array.from(
    new Set(
      (input.platforms?.length ? input.platforms : input.hits.map((hit) => hit.platform)).map((p) =>
        p.toLowerCase(),
      ),
    ),
  );
  const targetIds = Array.from(
    new Set(
      (input.targetConfigIds?.length
        ? input.targetConfigIds
        : input.hits.map((hit) => hit.configId)
      ).filter(Boolean),
    ),
  );
  const postsByPlatform: Record<string, number> = {};
  for (const platform of platforms) postsByPlatform[platform] = 0;
  const logs: RunLogEntry[] = [
    {
      at: nowIso,
      level: "info",
      text: `Skipped paid backfill · ${hitCount} creator${hitCount === 1 ? "" : "s"} have fresh cached posts within ${input.ttlHours}h TTL (no actor launched, no spend)`,
    },
    ...input.hits.map((hit) => ({
      at: nowIso,
      level: "info" as const,
      text: `Cache hit · @${hit.handle} (${hit.platform}) · ${hit.cachedCount} cached post${hit.cachedCount === 1 ? "" : "s"} · ${hit.scope} scope · latest ${hit.latestCachedAt.toISOString()}`,
    })),
  ];
  const steps: RunStep[] = STEP_NAMES.map((name) => ({
    name,
    status: "done",
    detail: "Skipped — fresh cache hit",
  }));
  const note = `Skipped paid backfill — ${hitCount} creator${hitCount === 1 ? "" : "s"} have fresh cached posts within ${input.ttlHours}h cache TTL (existing rows preserved).`;

  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("select pg_advisory_xact_lock(hashtext($1))", ["openeden:scrape-run-id"]);
    const maxRes = await client.query(
      "select coalesce(max((substring(id from 5))::int), 0)::int as max from scrape_runs where id ~ '^RUN-[0-9]+$'",
    );
    const runId = `RUN-${Number(maxRes.rows[0]?.max ?? 0) + 1}`;
    const insertRes = await client.query(
      `insert into scrape_runs
         (id, workspace_id, provider, connection_id, status, trigger, started_at, finished_at,
          duration_ms, creators, posts_scanned, posts_new, skipped_duplicates, posts_by_platform,
          cost_usd, reserved_usd, contributed_count, error, note, logs, steps, target_config_ids,
          due_only, platforms, scrape_kind, created_at)
       values ($1, $2, 'apify', $3, 'succeeded', $4, $5, $5, 0, 0, 0, 0, 0, $6::jsonb,
               '0', '0', 0, null, $7, $8::jsonb, $9::jsonb, $10::jsonb, false, $11::jsonb, 'backfill', $5)
       returning *`,
      [
        runId,
        input.workspaceId,
        input.connectionId ?? null,
        input.trigger,
        nowIso,
        JSON.stringify(postsByPlatform),
        note,
        JSON.stringify(logs),
        JSON.stringify(steps),
        JSON.stringify(targetIds),
        JSON.stringify(platforms),
      ],
    );
    await client.query("commit");
    return mapRunRow(insertRes.rows[0]);
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export function cachedSkipLogEntry(hit: CacheHit): RunLogEntry {
  return {
    at: new Date().toISOString(),
    level: "info",
    text: `Cache hit · @${hit.handle} (${hit.platform}) · ${hit.cachedCount} cached post${hit.cachedCount === 1 ? "" : "s"} within TTL · skipped paid backfill (${hit.scope} scope)`,
  };
}

// Helper kept for callers/tests checking cache scope semantics.
export function isAllowedCacheScope(scope: string): scope is CacheDedupScope {
  return scope === "workspace" || scope === "library";
}

export function cachedPlatformList(hits: CacheHit[]): Platform[] {
  return Array.from(new Set(hits.map((hit) => hit.platform as Platform)));
}
