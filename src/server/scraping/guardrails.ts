import { pool } from "@/lib/db";
import { PLATFORM_ORDER, type Platform } from "@/lib/adapters/registry";
import { normalizePlatform } from "@/lib/creators/handle";
import { roundUsd } from "@/lib/scraping/budget-math";
import {
  DEFAULT_CACHE_DEDUP_TTL_HOURS,
  DEFAULT_DAILY_BUDGET_CAP_USD,
} from "@/lib/scraping/constants";
import {
  estimatePlatformReserveUsd,
  isPlatformOn,
  mergeActorOverrides,
  normalizeScrapeCaps,
  resolveTargetMaxItems,
  type ScrapeCaps,
} from "@/lib/scraping/run-plan";
import type {
  CircuitBreakerView,
  DeadLetterCreatorView,
  GuardrailsSnapshot,
  ProjectedSpendPlatform,
  ProjectedSpendPreview,
} from "@/lib/scraping/types";
import { getBudgetStatus } from "./budget";
import { getCircuitBreakerStates, toCircuitBreakerView } from "./circuit-breaker";

export interface GuardrailSettingsRecord {
  workspaceId: string;
  dailyBudgetCapUsd: number | null;
  cacheDedupTtlHours: number;
  scrapingPaused: boolean;
  scrapingPausedAt: string | null;
  scrapingPauseReason: string | null;
  timezone: string;
  dailyTime: string;
  demoMode: boolean;
  scrapeCaps: ScrapeCaps;
}

function toIso(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function parseDailyBudgetCap(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return DEFAULT_DAILY_BUDGET_CAP_USD;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function mapGuardrailSettingsRow(
  workspaceId: string,
  row: Record<string, unknown>,
): GuardrailSettingsRecord {
  const rawTtl = Number(row.cache_dedup_ttl_hours);
  return {
    workspaceId,
    dailyBudgetCapUsd: parseDailyBudgetCap(row.daily_budget_cap_usd),
    cacheDedupTtlHours: Number.isFinite(rawTtl)
      ? Math.max(0, Math.min(720, Math.floor(rawTtl)))
      : DEFAULT_CACHE_DEDUP_TTL_HOURS,
    scrapingPaused: Boolean(row.scraping_paused),
    scrapingPausedAt: toIso(row.scraping_paused_at),
    scrapingPauseReason: row.scraping_pause_reason ? String(row.scraping_pause_reason) : null,
    timezone: String(row.timezone ?? "UTC"),
    dailyTime: String(row.daily_time ?? "06:00"),
    demoMode: Boolean(row.demo_mode),
    scrapeCaps: normalizeScrapeCaps(row.scrape_caps),
  };
}

export async function getProjectedBackfillPreview(input: {
  workspaceId: string;
  caps?: ScrapeCaps | null;
  targetConfigIds?: string[];
  platforms?: string[];
  now?: Date;
}): Promise<ProjectedSpendPreview> {
  const [settingsRes, connectionRes] = await Promise.all([
    pool.query(
      "select scrape_caps, actor_choices from workspace_settings where workspace_id = $1 limit 1",
      [input.workspaceId],
    ),
    pool.query(
      `select actor_config from provider_connections
        where workspace_id = $1 and provider = 'apify'
        order by priority asc, created_at asc, id asc
        limit 1`,
      [input.workspaceId],
    ),
  ]);
  const caps = input.caps ?? normalizeScrapeCaps(settingsRes.rows[0]?.scrape_caps);
  const overrides = mergeActorOverrides(
    connectionRes.rows[0]?.actor_config as Record<string, { actor?: string; enabled?: boolean }> | null,
    settingsRes.rows[0]?.actor_choices as Record<string, { actor?: string; enabled?: boolean }> | null,
  );
  const platformFilter = Array.from(
    new Set(
      (input.platforms ?? [])
        .map((platform) => String(platform).toLowerCase())
        .filter((platform) => PLATFORM_ORDER.includes(platform as Platform)),
    ),
  );
  const targetIds = (input.targetConfigIds ?? []).filter(Boolean);

  const res = await pool.query(
    `select tc.id, tc.platform, tc.max_items
       from tracking_configs tc
       left join creator_platform_accounts a on a.id = tc.account_id
      where tc.workspace_id = $1
        and tc.enabled = true
        and tc.last_run_at is null
        and tc.dead_letter_at is null
        and (a.id is null or a.enabled = true)
        and ($2::text[] = '{}'::text[] or tc.platform = any($2::text[]))
        and ($3::text[] = '{}'::text[] or tc.id = any($3::text[]))`,
    [input.workspaceId, platformFilter, targetIds],
  );

  const byPlatform = new Map<Platform, { caps: number[]; creators: number }>();
  for (const row of res.rows as Record<string, unknown>[]) {
    const platform = normalizePlatform(row.platform ? String(row.platform) : null);
    if (!platform) continue;
    if (!isPlatformOn(platform, overrides)) continue;
    const maxItems = resolveTargetMaxItems(
      platform,
      "backfill",
      Number(row.max_items ?? 200),
      caps,
    );
    const entry = byPlatform.get(platform) ?? { caps: [], creators: 0 };
    entry.caps.push(maxItems);
    entry.creators += 1;
    byPlatform.set(platform, entry);
  }

  const platforms: ProjectedSpendPlatform[] = [];
  let estimatedTotalUsd = 0;
  for (const platform of PLATFORM_ORDER) {
    const entry = byPlatform.get(platform);
    if (!entry || entry.creators === 0) continue;
    const estimatedUsd = estimatePlatformReserveUsd(
      platform,
      entry.caps.map((maxItems) => ({ maxItems })),
      undefined,
      undefined,
      { scrapeKind: "backfill", caps },
    );
    estimatedTotalUsd += estimatedUsd;
    platforms.push({
      platform,
      creators: entry.creators,
      postCap: Math.max(...entry.caps),
      estimatedUsd,
    });
  }
  const unscrapedCreators = platforms.reduce((sum, entry) => sum + entry.creators, 0);
  return {
    estimated: true,
    unscrapedCreators,
    platforms,
    estimatedTotalUsd: Math.round(roundUsd(estimatedTotalUsd, 6) * 100) / 100,
    disclaimer:
      "Estimate only — based on your per-creator post caps plus per-platform start fees, not a live Apify quote or verified pricing.",
  };
}

async function getDeadLetters(workspaceId: string): Promise<DeadLetterCreatorView[]> {
  const res = await pool.query(
    `select tc.id as config_id, tc.account_id, a.creator_id, tc.platform,
            coalesce(tc.target_handle, a.handle, '') as handle,
            coalesce(c.name, a.handle, tc.target_handle, '') as name,
            tc.last_error, tc.last_error_kind, tc.last_error_code,
            tc.dead_letter_at, tc.retry_count
       from tracking_configs tc
       left join creator_platform_accounts a on a.id = tc.account_id
       left join creators c on c.id = a.creator_id
      where tc.workspace_id = $1 and tc.dead_letter_at is not null
      order by tc.dead_letter_at desc
      limit 100`,
    [workspaceId],
  );
  return (res.rows as Record<string, unknown>[]).map((row) => ({
    configId: String(row.config_id),
    accountId: row.account_id ? String(row.account_id) : null,
    creatorId: row.creator_id ? String(row.creator_id) : null,
    handle: String(row.handle ?? ""),
    name: String(row.name ?? ""),
    platform: String(row.platform ?? "x"),
    lastError: row.last_error ? String(row.last_error) : null,
    lastErrorKind: row.last_error_kind ? String(row.last_error_kind) : null,
    lastErrorCode: row.last_error_code ? String(row.last_error_code) : null,
    deadLetterAt: toIso(row.dead_letter_at) ?? new Date(0).toISOString(),
    retryCount: Number(row.retry_count ?? 0),
  }));
}

export async function getScrapingGuardrails(
  workspaceId: string,
  now: Date = new Date(),
): Promise<GuardrailsSnapshot> {
  const settingsRes = await pool.query(
    "select * from workspace_settings where workspace_id = $1 limit 1",
    [workspaceId],
  );
  const row = (settingsRes.rows[0] ?? {}) as Record<string, unknown>;
  const settings = mapGuardrailSettingsRow(workspaceId, row);
  const [budget, breakerStates, deadLetters, projectedBackfill] = await Promise.all([
    getBudgetStatus(workspaceId, { now }),
    getCircuitBreakerStates(workspaceId),
    getDeadLetters(workspaceId),
    getProjectedBackfillPreview({ workspaceId, caps: settings.scrapeCaps, now }),
  ]);
  const circuitBreakers: CircuitBreakerView[] = breakerStates.map((state) =>
    toCircuitBreakerView(state, now),
  );
  return {
    paused: settings.scrapingPaused,
    pausedAt: settings.scrapingPausedAt,
    pauseReason: settings.scrapingPauseReason,
    dailyBudgetCapUsd: settings.dailyBudgetCapUsd,
    dailySpendUsd: budget.dailyUsedUsd,
    dailyRemainingUsd: budget.dailyRemainingUsd,
    monthlyCapUsd: budget.capUsd,
    monthlySpendUsd: budget.usedUsd,
    cacheDedupTtlHours: settings.cacheDedupTtlHours,
    circuitBreakers,
    deadLetters,
    projectedBackfill,
  };
}
