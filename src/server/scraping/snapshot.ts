import { pool } from "@/lib/db";
import { isDemoMode } from "@/lib/env";
import { PLATFORM_ORDER, PLATFORMS, type Platform } from "@/lib/adapters/registry";
import { isPlatformOn, resolvePlatformActor } from "@/lib/scraping/run-plan";
import { nextDailyRunAt } from "@/lib/scraping/time";
import type { PlatformCard, ScrapingSnapshot } from "@/lib/scraping/types";
import { getBudgetStatus } from "./budget";
import { listPublicApifyAccounts } from "./apify-accounts";
import { getScrapingGuardrails } from "./guardrails";
import { listRuns } from "./run-service";
import {
  ensureConnection,
  getLibrarySummary,
  toPublicConnection,
} from "./settings";
import { mergeActorOverrides } from "@/lib/scraping/run-plan";

export async function getScrapingSnapshot(
  workspaceId: string,
  workspaceName = "",
): Promise<ScrapingSnapshot> {
  const now = new Date();
  const { connection, settings } = await ensureConnection(workspaceId);
  const overrides = mergeActorOverrides(connection.actorConfig, settings.actorChoices);
  const [budget, runs, library, guardrails, accounts, countsRes, trackedRes, nextRunRes, workspaceRes] = await Promise.all([
    getBudgetStatus(workspaceId, { now }),
    listRuns(workspaceId, 50),
    getLibrarySummary(workspaceId, settings),
    getScrapingGuardrails(workspaceId, now),
    listPublicApifyAccounts(workspaceId, { now }),
    pool.query(
      `select
         (select count(*)::int from posts) as posts_total,
         (select coalesce(json_object_agg(platform, n), '{}'::json) from (
            select platform, count(*)::int as n from creator_platform_accounts group by platform
          ) s) as accounts_by_platform,
         (select coalesce(json_object_agg(platform, n), '{}'::json) from (
            select platform, count(*)::int as n from posts group by platform
          ) p) as posts_by_platform`,
    ),
    pool.query(
      `select count(*)::int as n
         from tracking_configs tc
         left join creator_platform_accounts a on a.id = tc.account_id
        where tc.workspace_id = $1 and tc.enabled = true and (a.id is null or a.enabled = true)`,
      [workspaceId],
    ),
    pool.query(
      `select min(next_run_at) as next_run_at
         from tracking_configs
        where workspace_id = $1 and enabled = true and next_run_at is not null`,
      [workspaceId],
    ),
    pool.query("select name from workspaces where id = $1 limit 1", [workspaceId]),
  ]);

  const counts = countsRes.rows[0] ?? {};
  const accountsByPlatform = (counts.accounts_by_platform ?? {}) as Record<string, number>;
  const postsByPlatform = (counts.posts_by_platform ?? {}) as Record<string, number>;
  const postsTotal = Number(counts.posts_total ?? 0);

  let trackedCreators = Number(trackedRes.rows[0]?.n ?? 0);
  if (trackedCreators === 0) {
    const fallback = await pool.query(
      "select count(*)::int as n from creator_platform_accounts where enabled = true",
    );
    trackedCreators = Number(fallback.rows[0]?.n ?? 0);
  }

  const nextRunRow = nextRunRes.rows[0]?.next_run_at;
  const nextRunAt = nextRunRow
    ? new Date(String(nextRunRow))
    : nextDailyRunAt(settings.dailyTime, settings.timezone, now);

  const platforms: PlatformCard[] = PLATFORM_ORDER.map((platform) => {
    const meta = PLATFORMS[platform];
    const actor = resolvePlatformActor(platform, overrides);
    return {
      key: platform,
      name: meta.name,
      short: meta.short,
      icon: meta.icon,
      actor,
      primaryActor: meta.actor,
      fallbackActor: meta.fallback,
      actorOptions: meta.actorOptions,
      actorChoice: actor,
      usingFallback: actor === meta.fallback && meta.fallback !== meta.actor,
      enabled: isPlatformOn(platform, overrides),
      price: meta.price,
      unit: meta.unit,
      note: meta.note,
      handleHint: meta.handleHint,
      creators: Number(accountsByPlatform[platform] ?? 0),
      posts: Number(postsByPlatform[platform] ?? 0),
    };
  });

  const enabledPlatforms = platforms.filter((p) => p.enabled).map((p) => p.key as Platform);
  const connectionPublic = {
    ...toPublicConnection(connection),
    budgetCapUsd: budget.capUsd,
    actorConfig: overrides,
  };

  return {
    fetchedAt: now.toISOString(),
    workspaceId,
    workspaceName: workspaceName || String(workspaceRes.rows[0]?.name ?? ""),
    workspace: {
      timezone: settings.timezone,
      dailyTime: settings.dailyTime,
      maxPostsPerRun: settings.maxPostsPerRun,
    },
    stats: {
      trackedCreators,
      postsTotal,
      spendUsd: budget.usedUsd,
      budgetCapUsd: budget.capUsd,
      budgetPercent: budget.capUsd > 0 ? (budget.usedUsd / budget.capUsd) * 100 : 0,
      nextRunAt: nextRunAt.toISOString(),
      dailyTime: settings.dailyTime,
      timezone: settings.timezone,
      enabledPlatforms,
      scrapingPaused: guardrails.paused,
      pausedReason: guardrails.pauseReason,
    },
    runs,
    platforms,
    connection: connectionPublic,
    accounts,
    library,
    guardrails,
    demoMode: settings.demoMode || isDemoMode(),
  };
}
