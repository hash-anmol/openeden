import type { Job } from "pg-boss";
import { pool } from "@/lib/db";
import { isDemoMode } from "@/lib/env";
import { getAdapter } from "@/lib/adapters";
import {
  MockApifyClient,
  getApifyClient,
  type ApifyClient,
  type ApifyRunStatus,
} from "@/lib/apify/client";
import type { NormalizedDatasetItem, Platform } from "@/lib/adapters/types";
import { buildDemoDatasetItems } from "@/lib/scraping/demo-dataset";
import { formatDurationMs } from "@/lib/scraping/format";
import {
  DEFAULT_CACHE_DEDUP_TTL_HOURS,
  DEMO_RUN_COST_USD,
  MAX_WORKSPACE_CONCURRENT_RUNS,
  STEP_NAMES,
} from "@/lib/scraping/constants";
import { roundUsd } from "@/lib/scraping/budget-math";
import {
  estimatePlatformReserveUsd,
  plannedPlatformMap,
  resolveTargetMaxItems,
  MAX_POSTS_PER_BATCH,
  type ScrapeCaps,
  type ScrapeTarget,
} from "@/lib/scraping/run-plan";
import type { PublicRun, RunLog, RunLogEntry, RunStep, ScrapeKind } from "@/lib/scraping/types";
import { recomputeWorkspaceScores } from "@/lib/scoring-db";
import { AccountBudgetCapError, BudgetCapError } from "@/server/scraping/errors";
import { mapRunRow } from "@/server/scraping/mappers";
import { upsertNormalizedItems, type UpsertResult } from "@/server/scraping/post-upsert";
import {
  buildWorkspaceRunPlan,
  type WorkspaceSettingsRecord,
} from "@/server/scraping/settings";
import {
  reassignBudgetHold,
  releaseBudgetHold,
  reserveBudget,
  settleBudget,
} from "@/server/scraping/budget";
import {
  classifyApifyAccountFailure,
  decryptAccountToken,
  extractRetryAfterMs,
  getApifyAccountRow,
  markApifyAccountFailure,
  markApifyAccountSuccess,
  redactApifySecrets,
  selectApifyAccountForRun,
  type ApifyAccountRow,
} from "@/server/scraping/apify-accounts";
import { loadAccountWatermarks, type AccountWatermarkState } from "@/server/scraping/watermarks";
import {
  findFreshCachedBackfillTargets,
  type CacheHit,
} from "@/server/scraping/cache-dedup";
import {
  getOpenCircuitPlatforms,
  recordPlatformSuccess,
  recordPlatformTransientFailure,
} from "@/server/scraping/circuit-breaker";
import { applyScrapeFailure, applyScrapeSuccess } from "@/server/scraping/scheduling";
import { enqueue, QUEUE } from "./queue";
import { getYouTubeRuntimeConfig } from "@/server/youtube/settings";
import { fetchYouTubeTier1Items, type YouTubeTier1Result } from "@/server/youtube/tier1";
import {
  ingestSubstackTarget,
  type SubstackTargetIngestResult,
} from "@/server/substack/rss";

export interface ScrapeRunJob {
  workspaceId: string;
  configId?: string;
  runId: string;
  requestedBy?: string;
  dryRun?: boolean;
}

export interface ProcessScrapeRunDeps {
  now?: () => Date;
  apifyClient?: ApifyClient;
  sleep?: (ms: number) => Promise<void>;
  pollIntervalMs?: number;
  maxWaitMs?: number;
  useClientDataset?: boolean;
  skipReenqueue?: boolean;
  substackFetch?: typeof fetch;
  substackLookup?: (hostname: string) => Promise<string[]>;
}

export interface ProcessScrapeRunResult {
  runId: string;
  status: "succeeded" | "partial" | "failed" | "skipped" | "deferred";
  skipped?: boolean;
  error?: string;
  postsNew?: number;
  skippedDuplicates?: number;
  costUsd?: number;
}

interface PlatformRunState {
  platform: Platform;
  actor: string;
  targets: ScrapeTarget[];
  reserveUsd: number;
  maxItems: number;
  scrapeKind: ScrapeKind;
  runId: string | null;
  datasetId: string | null;
  status: "pending" | "started" | "succeeded" | "failed";
  initialStatus: ApifyRunStatus["status"] | null;
  usageUsd: number;
  since?: Date;
  includeReposts?: boolean;
  tier1?: boolean;
  tier1Items?: NormalizedDatasetItem[];
  freeRss?: boolean;
  substackResult?: SubstackTargetIngestResult;
  error?: string;
  connectionId?: string | null;
  accountLabel?: string | null;
  accountLast4?: string | null;
  token?: string;
  client?: ApifyClient;
  demo?: boolean;
}

export interface ScrapeBatch {
  platform: Platform;
  actor: string;
  isFallback: boolean;
  scrapeKind: ScrapeKind;
  maxItems: number;
  targets: ScrapeTarget[];
  reserveUsd: number;
  since?: Date;
  includeReposts: boolean;
}

function normalizeTargetHandle(handle: string): string {
  return (handle ?? "").trim().replace(/^@+/, "").toLowerCase();
}

function hasPlatformRunOutput(
  entry: Pick<PlatformRunState, "runId" | "tier1" | "freeRss">,
): boolean {
  return Boolean(entry.runId || entry.tier1 || entry.freeRss);
}

export function buildScrapeBatches(
  entries: {
    platform: Platform;
    actor: string;
    isFallback: boolean;
    scrapeKind?: ScrapeKind;
    maxItems?: number;
    targets: ScrapeTarget[];
  }[],
  watermarks: Map<string, AccountWatermarkState>,
  options: { caps?: ScrapeCaps | null } = {},
): ScrapeBatch[] {
  const batches: ScrapeBatch[] = [];
  for (const entry of entries) {
    const groups = new Map<
      string,
      {
        platform: Platform;
        actor: string;
        isFallback: boolean;
        scrapeKind: ScrapeKind;
        maxItems: number;
        targets: ScrapeTarget[];
        since?: Date;
        includeReposts: boolean;
      }
    >();
    for (const target of entry.targets) {
      const watermark = watermarks.get(target.accountId);
      const since = watermark?.since;
      const includeReposts = Boolean(target.includeReposts);
      const scrapeKind: ScrapeKind = since
        ? "ongoing"
        : (target.scrapeKind ?? entry.scrapeKind ?? "backfill");
      const maxItems = resolveTargetMaxItems(
        entry.platform,
        scrapeKind,
        target.maxItems,
        options.caps,
      );
      const normalizedTarget: ScrapeTarget = { ...target, maxItems, scrapeKind };
      const key = `${scrapeKind}|${since ? since.toISOString() : "backfill"}|${
        includeReposts ? "reposts" : "no-reposts"
      }|${maxItems}`;
      let group = groups.get(key);
      if (!group) {
        group = {
          platform: entry.platform,
          actor: entry.actor,
          isFallback: entry.isFallback,
          scrapeKind,
          maxItems,
          targets: [],
          since,
          includeReposts,
        };
        groups.set(key, group);
      }
      group.targets.push(normalizedTarget);
    }
    for (const group of groups.values()) {
      const perBatch = Math.max(
        1,
        Math.floor(MAX_POSTS_PER_BATCH / Math.max(1, group.maxItems)),
      );
      for (let index = 0; index < group.targets.length; index += perBatch) {
        const targets = group.targets.slice(index, index + perBatch);
        batches.push({
          platform: group.platform,
          actor: group.actor,
          isFallback: group.isFallback,
          scrapeKind: group.scrapeKind,
          maxItems: group.maxItems,
          targets,
          since: group.since,
          includeReposts: group.includeReposts,
          reserveUsd: estimatePlatformReserveUsd(
            group.platform,
            targets,
            undefined,
            group.actor,
          ),
        });
      }
    }
  }
  return batches;
}

interface RunUpdate {
  status?: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  durationMs?: number | null;
  creators?: number;
  postsScanned?: number;
  postsNew?: number;
  skippedDuplicates?: number;
  postsByPlatform?: Record<string, number>;
  costUsd?: number | string;
  reservedUsd?: number | string;
  contributedCount?: number;
  error?: string | null;
  note?: string | null;
  logs?: RunLog[];
  steps?: RunStep[];
  actor?: string | null;
  apifyRunId?: string | null;
  datasetId?: string | null;
}

const RUN_COLUMNS: Record<keyof RunUpdate, { col: string; json?: boolean }> = {
  status: { col: "status" },
  startedAt: { col: "started_at" },
  finishedAt: { col: "finished_at" },
  durationMs: { col: "duration_ms" },
  creators: { col: "creators" },
  postsScanned: { col: "posts_scanned" },
  postsNew: { col: "posts_new" },
  skippedDuplicates: { col: "skipped_duplicates" },
  postsByPlatform: { col: "posts_by_platform", json: true },
  costUsd: { col: "cost_usd" },
  reservedUsd: { col: "reserved_usd" },
  contributedCount: { col: "contributed_count" },
  error: { col: "error" },
  note: { col: "note" },
  logs: { col: "logs", json: true },
  steps: { col: "steps", json: true },
  actor: { col: "actor" },
  apifyRunId: { col: "apify_run_id" },
  datasetId: { col: "dataset_id" },
};

async function updateRunColumns(runId: string, fields: RunUpdate): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    const def = RUN_COLUMNS[key as keyof RunUpdate];
    if (!def) continue;
    params.push(def.json ? JSON.stringify(value) : value);
    sets.push(`${def.col} = $${params.length}${def.json ? "::jsonb" : ""}`);
  }
  if (!sets.length) return;
  params.push(runId);
  await pool.query(`update scrape_runs set ${sets.join(", ")} where id = $${params.length}`, params);
}

function normalizeSteps(steps: RunStep[] | undefined): RunStep[] {
  const existing = Array.isArray(steps) ? steps : [];
  const byName = new Map(existing.map((s) => [s.name, s]));
  const out: RunStep[] = STEP_NAMES.map((name) => byName.get(name) ?? { name, status: "pending" });
  for (const step of existing) {
    if (!STEP_NAMES.includes(step.name as (typeof STEP_NAMES)[number])) out.push(step);
  }
  return out;
}

function isTerminalStatus(status: string): boolean {
  return status === "SUCCEEDED" || status === "FAILED" || status === "ABORTED" || status === "TIMED-OUT";
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err ?? "unknown error");
}

function sanitizeError(err: unknown): string {
  return redactApifySecrets(
    messageOf(err).replace(/\s+/g, " ").trim().slice(0, 500) || "Unexpected error",
    500,
  );
}

function isAuthError(err: unknown): boolean {
  return classifyApifyAccountFailure(err).status === "invalid";
}

function isRetryableError(err: unknown): boolean {
  if (err && typeof err === "object") {
    const record = err as { status?: unknown; statusCode?: unknown; retryable?: unknown };
    if (record.status === 429 || record.statusCode === 429) return true;
    if (typeof record.status === "number" && record.status >= 500) return true;
    if (record.retryable === true) return true;
  }
  const msg = messageOf(err);
  if (/\(HTTP 429\)|\(HTTP 5\d\d\)|\b429\b|\b5\d\d\b/.test(msg)) return true;
  return /fetch failed|timeout|timed out|ECONNRESET|ECONNREFUSED|ETIMEDOUT|socket hang up/i.test(msg);
}

function parseStoredIds(value: string | null): (string | null)[] {
  if (!value) return [];
  return value.split(",").map((part) => (part.trim() ? part.trim() : null));
}

function joinIds(values: (string | null)[]): string | null {
  if (!values.some(Boolean)) return null;
  return values.map((value) => value ?? "").join(",");
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function markConnectionInvalid(
  workspaceId: string,
  connectionId: string,
  error?: unknown,
): Promise<void> {
  await markApifyAccountFailure(
    workspaceId,
    connectionId,
    error ?? new Error("Apify rejected the token (HTTP 401)"),
    { forcedStatus: "invalid" },
  ).catch(() => undefined);
}

async function prepareAccountApifyClient(
  account: ApifyAccountRow,
  settings: WorkspaceSettingsRecord,
  deps: ProcessScrapeRunDeps,
): Promise<{ demo: boolean; client: ApifyClient; token: string } | { error: string; invalidate?: boolean }> {
  const demoWorkspace =
    settings.demoMode || isDemoMode() || account.status === "demo";
  if (demoWorkspace) {
    return {
      demo: true,
      client: deps.apifyClient ?? new MockApifyClient(),
      token: "apify_api_demo_local",
    };
  }
  if (!account.secretCiphertext) {
    return {
      error: `No Apify key stored for account “${account.label}”. Replace the key in Scraping or enable demo mode.`,
      invalidate: true,
    };
  }
  let token: string;
  try {
    token = decryptAccountToken(account, account.workspaceId);
  } catch {
    return {
      error: `Stored Apify key for account “${account.label}” could not be decrypted. Replace the key in Scraping.`,
      invalidate: true,
    };
  }
  if (token.startsWith("apify_api_demo_")) {
    return { demo: true, client: deps.apifyClient ?? new MockApifyClient(), token };
  }
  return {
    demo: false,
    client: deps.apifyClient ?? getApifyClient({ demoMode: false, token }),
    token,
  };
}

export async function processScrapeRun(
  data: ScrapeRunJob,
  deps: ProcessScrapeRunDeps = {},
): Promise<ProcessScrapeRunResult> {
  if (!data?.runId || !data?.workspaceId) throw new Error("Scrape run job missing runId/workspaceId");
  const { runId, workspaceId } = data;
  const nowFn = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? defaultSleep;
  const pollIntervalDefault = deps.pollIntervalMs ?? 2000;
  const maxWaitMs = deps.maxWaitMs ?? 10 * 60 * 1000;

  // 1) Claim the run atomically (per-run advisory lock + queued -> running transition).
  let run: PublicRun;
  let resumed = false;
  const claimClient = await pool.connect();
  try {
    await claimClient.query("begin");
    await claimClient.query("select pg_advisory_xact_lock(hashtext($1))", [`scrape-process:${runId}`]);
    const rowRes = await claimClient.query(
      "select * from scrape_runs where id = $1 and workspace_id = $2 limit 1",
      [runId, workspaceId],
    );
    const row = rowRes.rows[0];
    if (!row) {
      await claimClient.query("commit");
      return { runId, status: "skipped", skipped: true };
    }
    const status = String(row.status);
    if (status === "succeeded" || status === "partial" || status === "failed") {
      await claimClient.query("commit");
      return { runId, status: "skipped", skipped: true };
    }
    if (status === "queued") {
      const runningRes = await claimClient.query(
        "select count(*)::int as n from scrape_runs where workspace_id = $1 and status = 'running' and id <> $2",
        [workspaceId, runId],
      );
      if (Number(runningRes.rows[0]?.n ?? 0) >= MAX_WORKSPACE_CONCURRENT_RUNS) {
        await claimClient.query("commit");
        if (!deps.skipReenqueue) {
          await enqueue(
            QUEUE.SCRAPE_RUN,
            { workspaceId, runId, requestedBy: data.requestedBy },
            { startAfter: 2 },
          ).catch(() => undefined);
        }
        return { runId, status: "deferred" };
      }
      const nowIso = nowFn().toISOString();
      const upd = await claimClient.query(
        `update scrape_runs
            set status = 'running', started_at = coalesce(started_at, $3::timestamptz), error = null
          where id = $1 and workspace_id = $2 and status = 'queued'
          returning *`,
        [runId, workspaceId, nowIso],
      );
      await claimClient.query("commit");
      run = mapRunRow(upd.rows[0]);
      resumed = false;
    } else {
      await claimClient.query("commit");
      run = mapRunRow(row);
      resumed = true;
    }
  } catch (err) {
    await claimClient.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    claimClient.release();
  }

  const steps = normalizeSteps(run.steps);
  const logs: RunLog[] = Array.isArray(run.logs) ? [...run.logs] : [];
  const stepStartedMs = new Map<string, number>();
  const startedAt = run.startedAt ? new Date(run.startedAt) : nowFn();
  let reservedUsd = run.reservedUsd;
  let finalized = false;
  let platformRuns: PlatformRunState[] = [];
  let plannedConfigIds: string[] = [];
  let runSettings: WorkspaceSettingsRecord | null = null;
  let cacheSkippedHits: CacheHit[] = [];
  let cacheSkippedConfigIds: string[] = [];
  let cacheTtlHoursUsed = DEFAULT_CACHE_DEDUP_TTL_HOURS;
  const platformCircuitSkipped: string[] = [];
  let createdByAccountMap: Record<string, number> = {};
  const plannedAccountByConfig = new Map<string, string>();
  const plannedPlatformByConfig = new Map<string, string>();

  const markStep = (name: string, status: RunStep["status"], detail?: string) => {
    const idx = steps.findIndex((s) => s.name === name);
    const currentMs = nowFn().getTime();
    if (status === "running") stepStartedMs.set(name, currentMs);
    const ms =
      status === "done" || status === "failed"
        ? Math.max(0, currentMs - (stepStartedMs.get(name) ?? currentMs))
        : undefined;
    if (idx >= 0) {
      steps[idx] = {
        ...steps[idx],
        status,
        ...(ms !== undefined ? { ms } : {}),
        ...(detail ? { detail } : {}),
      };
    } else {
      steps.push({ name, status, ...(ms !== undefined ? { ms } : {}), ...(detail ? { detail } : {}) });
    }
  };

  const addLog = (level: RunLogEntry["level"], text: string) => {
    logs.push({ at: nowFn().toISOString(), level, text });
  };

  const flush = async (extra: RunUpdate = {}) => {
    await updateRunColumns(runId, { steps, logs, ...extra });
  };

  const finalize = async (params: {
    status: "succeeded" | "partial" | "failed";
    error?: string | null;
    note?: string | null;
    creators: number;
    postsScanned: number;
    postsNew: number;
    skippedDuplicates?: number;
    postsByPlatform: Record<string, number>;
    costUsd: number;
    contributedCount: number;
    actor?: string | null;
    apifyRunId?: string | null;
    datasetId?: string | null;
    succeededConfigIds?: string[];
    failedTargets?: { configId: string; error: string }[];
  }): Promise<ProcessScrapeRunResult> => {
    const finished = nowFn();
    const durationMs = Math.max(0, finished.getTime() - startedAt.getTime());
    const skippedDuplicates = params.skippedDuplicates ?? 0;
    if (cacheSkippedHits.length) {
      addLog(
        "ok",
        `Cache dedup · skipped paid backfill for ${cacheSkippedHits.length} creator(s) within ${cacheTtlHoursUsed}h TTL (existing rows preserved)`,
      );
    }
    let finalNote = params.note ?? null;
    if (cacheSkippedHits.length) {
      const cacheNote = `Skipped paid backfill for ${cacheSkippedHits.length} creator${
        cacheSkippedHits.length === 1 ? "" : "s"
      } — fresh cached posts within ${cacheTtlHoursUsed}h TTL`;
      finalNote = finalNote ? `${cacheNote} · ${finalNote}` : cacheNote;
    }
    if (params.status === "failed") {
      addLog("error", `Run failed · ${params.error ?? "Unknown error"}`);
    } else {
      addLog(
        "ok",
        `Done · ${params.postsNew} new posts · ${skippedDuplicates} skipped duplicates · $${params.costUsd.toFixed(2)} · ${formatDurationMs(durationMs)}`,
      );
      if (params.contributedCount > 0) {
        addLog("info", `${params.contributedCount} public posts contributed to OpenEden Library`);
      }
    }
    finalized = true;
    await updateRunColumns(runId, {
      status: params.status,
      finishedAt: finished.toISOString(),
      durationMs,
      creators: params.creators,
      postsScanned: params.postsScanned,
      postsNew: params.postsNew,
      skippedDuplicates,
      postsByPlatform: params.postsByPlatform,
      costUsd: params.costUsd,
      reservedUsd,
      contributedCount: params.contributedCount,
      error: params.error ?? null,
      note: finalNote,
      steps,
      logs,
      actor: params.actor,
      apifyRunId: params.apifyRunId,
      datasetId: params.datasetId,
    });
    await pool
      .query("update scrape_jobs set status = $1, updated_at = now() where workspace_id = $2 and payload->>'runId' = $3", [
        params.status,
        workspaceId,
        runId,
      ])
      .catch(() => undefined);
    const succeededIds = Array.from(
      new Set(
        params.succeededConfigIds ??
          platformRuns
            .filter((entry) => entry.status === "succeeded" && hasPlatformRunOutput(entry))
            .flatMap((entry) => entry.targets.map((target) => String(target.configId))),
      ),
    );
    const succeededSet = new Set(succeededIds);

    const cachedOutcomes = cacheSkippedConfigIds
      .filter((configId) => !succeededSet.has(configId))
      .map((configId) => ({ configId, newPosts: 0, cacheSkip: true }));
    const successOutcomes = [
      ...succeededIds.map((configId) => ({
        configId,
        newPosts:
          createdByAccountMap[plannedAccountByConfig.get(configId) ?? ""] ?? 0,
      })),
      ...cachedOutcomes,
    ];
    if (successOutcomes.length) {
      await applyScrapeSuccess({
        workspaceId,
        outcomes: successOutcomes,
        finished,
        timezone: runSettings?.timezone ?? "UTC",
        dailyTime: runSettings?.dailyTime ?? "06:00",
      }).catch(() => undefined);
    }

    const failedDetails = new Map<string, { error: string; platform: string }>();
    if (params.failedTargets) {
      for (const item of params.failedTargets) {
        if (!succeededSet.has(item.configId)) {
          failedDetails.set(item.configId, {
            error: item.error,
            platform: plannedPlatformByConfig.get(item.configId) ?? "x",
          });
        }
      }
    } else {
      for (const entry of platformRuns) {
        if (entry.status !== "failed") continue;
        const entryError = entry.error ?? params.error ?? "Scrape target failed";
        for (const target of entry.targets) {
          if (!succeededSet.has(String(target.configId))) {
            failedDetails.set(String(target.configId), {
              error: entryError,
              platform: entry.platform,
            });
          }
        }
      }
      if (params.status === "failed" && failedDetails.size === 0) {
        const fallbackError = params.error ?? "Run failed";
        for (const configId of plannedConfigIds) {
          if (!succeededSet.has(configId)) {
            failedDetails.set(configId, {
              error: fallbackError,
              platform: plannedPlatformByConfig.get(configId) ?? "x",
            });
          }
        }
      }
    }
    const failureInputs = Array.from(failedDetails.entries())
      .filter(([configId]) => !succeededSet.has(configId))
      .map(([configId, detail]) => ({
        configId,
        platform: detail.platform,
        error: detail.error,
      }));
    if (failureInputs.length) {
      const applied = await applyScrapeFailure({
        workspaceId,
        failures: failureInputs,
        finished,
      }).catch(() => []);
      const failedPlatformSet = new Set(failureInputs.map((item) => item.platform));
      const transientByPlatform = new Map<string, string>();
      for (const item of applied) {
        if (item.decision.kind === "transient") {
          transientByPlatform.set(item.platform, item.decision.message);
        }
      }
      for (const [platform, errorMessage] of transientByPlatform) {
        await recordPlatformTransientFailure(
          workspaceId,
          platform as Platform,
          errorMessage,
          { now: finished },
        ).catch(() => undefined);
      }
      const succeededPlatforms = new Set(
        platformRuns
          .filter((entry) => entry.status === "succeeded" && hasPlatformRunOutput(entry))
          .map((entry) => entry.platform),
      );
      for (const platform of succeededPlatforms) {
        if (failedPlatformSet.has(platform)) continue;
        await recordPlatformSuccess(workspaceId, platform, finished).catch(() => undefined);
      }
    } else {
      const succeededPlatforms = new Set(
        platformRuns
          .filter((entry) => entry.status === "succeeded" && hasPlatformRunOutput(entry))
          .map((entry) => entry.platform),
      );
      for (const platform of succeededPlatforms) {
        await recordPlatformSuccess(workspaceId, platform, finished).catch(() => undefined);
      }
    }
    return {
      runId,
      status: params.status,
      error: params.error ?? undefined,
      postsNew: params.postsNew,
      skippedDuplicates,
      costUsd: params.costUsd,
    };
  };

  try {
    const hasExplicitTargets = run.targetConfigIds.length > 0;
    const { plan, settings, connection } = await buildWorkspaceRunPlan(workspaceId, {
      targetConfigIds: hasExplicitTargets ? run.targetConfigIds : undefined,
      dueOnly: run.dueOnly && !hasExplicitTargets,
      platforms: run.platforms.length ? run.platforms : undefined,
      scrapeKind: run.scrapeKind ?? undefined,
      now: nowFn(),
    });
    runSettings = settings;
    const targetAccountIds = plan.platforms.flatMap((entry) =>
      entry.targets.map((target) => target.accountId),
    );
    const watermarks = await loadAccountWatermarks(targetAccountIds);

    const workspaceDemoPre = settings.demoMode || isDemoMode() || connection.status === "demo";
    if (settings.scrapingPaused && !workspaceDemoPre) {
      markStep("Reserve budget", "failed", "Scraping paused");
      addLog(
        "error",
        "All scraping is paused — run stopped before any paid actor was started (no spend).",
      );
      await releaseBudgetHold({ workspaceId, runId, now: nowFn() }).catch(() => undefined);
      return await finalize({
        status: "failed",
        error: "All scraping is paused. Resume scraping in Settings → Scraping.",
        creators: 0,
        postsScanned: 0,
        postsNew: 0,
        postsByPlatform: {},
        costUsd: 0,
        contributedCount: 0,
      });
    }

    const openCircuits = await getOpenCircuitPlatforms(workspaceId, nowFn()).catch(
      () => new Set<Platform>(),
    );
    if (openCircuits.size) {
      const kept = [];
      for (const entry of plan.platforms) {
        if (openCircuits.has(entry.platform)) {
          platformCircuitSkipped.push(entry.platform);
          addLog(
            "warn",
            `Platform ${entry.platform} circuit breaker is open — skipping during cooldown`,
          );
        } else {
          kept.push(entry);
        }
      }
      plan.platforms = kept;
      plan.creatorsCount = kept.reduce((sum, entry) => sum + entry.targets.length, 0);
      plan.reserveUsd = roundUsd(
        kept.reduce((sum, entry) => sum + entry.reserveUsd, 0),
        6,
      );
    }

    const cacheTtlHours = settings.cacheDedupTtlHours ?? DEFAULT_CACHE_DEDUP_TTL_HOURS;
    const backfillTargets = plan.platforms.flatMap((entry) =>
      entry.targets
        .filter((target) => {
          if (entry.platform === "substack") return false;
          if ((target.scrapeKind ?? entry.scrapeKind) !== "backfill") return false;
          const watermark = watermarks.get(target.accountId);
          if (!watermark?.since) return true;
          // Posts exist locally but this account has never been scraped through
          // Apify (last_scraped_at is null): treat it as an initial backfill.
          return watermark.lastScrapedAt === null;
        })
        .map((target) => ({
          configId: String(target.configId),
          accountId: target.accountId,
          platform: entry.platform,
          handle: target.handle,
          targetHandle: target.handle,
          accountHandle: target.handle,
        })),
    );
    if (backfillTargets.length) {
      const cacheHits = await findFreshCachedBackfillTargets({
        workspaceId,
        targets: backfillTargets,
        ttlHours: cacheTtlHours,
        now: nowFn(),
      }).catch(() => new Map());
      if (cacheHits.size) {
        cacheSkippedHits = Array.from(cacheHits.values());
        cacheSkippedConfigIds = cacheSkippedHits.map((hit) => hit.configId);
        cacheTtlHoursUsed = cacheTtlHours;
        for (const hit of cacheSkippedHits) {
          addLog(
            "info",
            `Cache hit · @${hit.handle} (${hit.platform}) · ${hit.cachedCount} fresh post${
              hit.cachedCount === 1 ? "" : "s"
            } within ${cacheTtlHours}h TTL · skipping paid backfill (${hit.scope} cache)`,
          );
        }
        plan.platforms = plan.platforms
          .map((entry) => ({
            ...entry,
            targets: entry.targets.filter((target) => !cacheHits.has(String(target.configId))),
          }))
          .filter((entry) => entry.targets.length > 0);
        plan.creatorsCount = plan.platforms.reduce((sum, entry) => sum + entry.targets.length, 0);
        plan.reserveUsd = roundUsd(
          plan.platforms.reduce((sum, entry) => sum + entry.reserveUsd, 0),
          6,
        );
      }
    }

    plannedConfigIds = plan.platforms.flatMap((entry) =>
      entry.targets.map((target) => String(target.configId)),
    );
    for (const entry of plan.platforms) {
      for (const target of entry.targets) {
        plannedAccountByConfig.set(String(target.configId), target.accountId);
        plannedPlatformByConfig.set(String(target.configId), entry.platform);
      }
    }
    const plannedZeros = plannedPlatformMap(plan);
    const freeRssEntries = plan.platforms.filter((entry) => entry.platform === "substack");
    const freeRssStates: PlatformRunState[] = [];
    if (freeRssEntries.length) {
      const freeTargets = freeRssEntries.flatMap((entry) =>
        entry.targets.map((target) => ({
          target,
          scrapeKind: target.scrapeKind ?? entry.scrapeKind,
        })),
      );
      addLog(
        "info",
        `Substack free RSS · ${freeTargets.length} publication${freeTargets.length === 1 ? "" : "s"} · $0 Apify cost · no API key required`,
      );
      for (const item of freeTargets) {
        const result = await ingestSubstackTarget(
          {
            accountId: item.target.accountId,
            handle: item.target.handle,
            name: item.target.name,
            profileUrl: item.target.profileUrl,
            maxItems: item.target.maxItems,
          },
          {
            demo: workspaceDemoPre,
            now: nowFn(),
            fetchImpl: deps.substackFetch,
            lookup: deps.substackLookup,
          },
        );
        const state: PlatformRunState = {
          platform: "substack",
          actor: "rss",
          targets: [item.target],
          reserveUsd: 0,
          maxItems: item.target.maxItems,
          scrapeKind: item.scrapeKind,
          runId: null,
          datasetId: null,
          status: result.ok ? "succeeded" : "failed",
          initialStatus: null,
          usageUsd: 0,
          freeRss: true,
          substackResult: result,
          error: result.ok
            ? undefined
            : result.errors[0] ?? "Substack RSS fetch failed",
        };
        freeRssStates.push(state);
        if (result.ok) {
          addLog(
            "info",
            `Substack RSS · @${item.target.handle.replace(/^@+/, "")} · ${
              result.notModified
                ? "304 Not Modified"
                : `${result.entries} feed item(s), ${result.items.length} new, ${result.skippedDuplicates} skipped`
            } · $0 Apify cost`,
          );
          for (const warning of result.warnings.slice(0, 5)) {
            addLog("warn", `Substack RSS: ${warning}`);
          }
          for (const error of result.errors.slice(0, 5)) {
            addLog("warn", `Substack RSS: ${error}`);
          }
        } else {
          addLog(
            "warn",
            `Substack RSS · @${item.target.handle.replace(/^@+/, "")} failed: ${state.error}`,
          );
          for (const error of result.errors.slice(0, 5)) {
            addLog("warn", `Substack RSS: ${error}`);
          }
        }
      }
    }
    const apifyPlanEntries = plan.platforms.filter((entry) => entry.platform !== "substack");
    const batches = buildScrapeBatches(apifyPlanEntries, watermarks, {
      caps: settings.scrapeCaps,
    });
    const batchReserveTotal = roundUsd(
      batches.reduce((sum, batch) => sum + batch.reserveUsd, 0),
      6,
    );
    const filteredPlanReserve = roundUsd(
      plan.platforms.reduce(
        (sum, entry) =>
          sum + estimatePlatformReserveUsd(entry.platform, entry.targets, undefined, entry.actor),
        0,
      ),
      6,
    );
    const effectivePlanReserveUsd = roundUsd(
      Math.max(filteredPlanReserve, batchReserveTotal),
      6,
    );
    let client: ApifyClient | null = null;
    let token = "";
    let demo = false;
    let youtubeTier1Result: YouTubeTier1Result | null = null;

    if (resumed) {
      if (batches.length === 0) {
        markStep("Reserve budget", "done", "Free RSS · $0 Apify cost");
        markStep("Decrypt key", "done", "Free RSS · no Apify key required");
        client = deps.apifyClient ?? new MockApifyClient();
        token = "";
        demo = false;
        platformRuns = [...freeRssStates];
        await flush({ reservedUsd });
      } else {
      if (!run.apifyRunId) {
        markStep("Start actor", "failed", "Interrupted before Apify run was recorded");
        addLog(
          "error",
          "Run was interrupted before an Apify run id was recorded; not auto-restarting.",
        );
        await releaseBudgetHold({ workspaceId, runId, now: nowFn() }).catch(() => undefined);
        return await finalize({
          status: "failed",
          error: "Run was interrupted before an Apify run id was recorded; not auto-restarting.",
          creators: plan.creatorsCount,
          postsScanned: run.postsScanned,
          postsNew: run.postsNew,
          postsByPlatform: run.postsByPlatform ?? plannedZeros,
          costUsd: 0,
          contributedCount: run.contributedCount,
          actor: run.actor,
          apifyRunId: run.apifyRunId,
          datasetId: run.datasetId,
        });
      }
      const pinnedAccount = run.connectionId
        ? await getApifyAccountRow(workspaceId, run.connectionId)
        : await getApifyAccountRow(workspaceId, connection.id);
      if (!pinnedAccount) {
        const msg =
          "The Apify account that started this run is no longer available; in-flight runs stay pinned to their starting account and are never restarted on another key.";
        markStep("Decrypt key", "failed", msg);
        addLog("error", msg);
        await releaseBudgetHold({ workspaceId, runId, now: nowFn() }).catch(() => undefined);
        return await finalize({
          status: "failed",
          error: msg,
          creators: run.creators,
          postsScanned: run.postsScanned,
          postsNew: run.postsNew,
          postsByPlatform: run.postsByPlatform ?? plannedZeros,
          costUsd: 0,
          contributedCount: 0,
          actor: run.actor,
          apifyRunId: run.apifyRunId,
          datasetId: run.datasetId,
        });
      }
      const prepared = await prepareAccountApifyClient(pinnedAccount, settings, deps);
      if ("error" in prepared) {
        if (prepared.invalidate) {
          await markConnectionInvalid(workspaceId, pinnedAccount.id, new Error(prepared.error));
        }
        markStep("Decrypt key", "failed", prepared.error);
        addLog("error", prepared.error);
        await releaseBudgetHold({ workspaceId, runId, now: nowFn() }).catch(() => undefined);
        return await finalize({
          status: "failed",
          error: prepared.error,
          creators: run.creators,
          postsScanned: run.postsScanned,
          postsNew: run.postsNew,
          postsByPlatform: run.postsByPlatform ?? plannedZeros,
          costUsd: 0,
          contributedCount: 0,
          actor: run.actor,
          apifyRunId: run.apifyRunId,
          datasetId: run.datasetId,
        });
      }
      client = prepared.client;
      token = prepared.token;
      demo = prepared.demo;
      const storedRunIds = parseStoredIds(run.apifyRunId);
      const storedDatasetIds = parseStoredIds(run.datasetId);
      platformRuns = batches.map((batch, index) => ({
        platform: batch.platform,
        actor: batch.actor,
        targets: batch.targets,
        reserveUsd: batch.reserveUsd,
        maxItems: batch.maxItems,
        scrapeKind: batch.scrapeKind,
        since: batch.since,
        includeReposts: batch.includeReposts,
        runId: storedRunIds[index] ?? null,
        datasetId: storedDatasetIds[index] ?? null,
        status: storedRunIds[index] ? "started" : "failed",
        initialStatus: null,
        usageUsd: 0,
        error: storedRunIds[index] ? undefined : "Actor run was not recorded",
        connectionId: pinnedAccount.id,
        accountLabel: pinnedAccount.label,
        accountLast4: pinnedAccount.last4,
        token: prepared.token,
        client: prepared.client,
        demo: prepared.demo,
      }));
      addLog(
        "warn",
        `Resuming existing Apify run(s) on account “${pinnedAccount.label}” (••••${pinnedAccount.last4 ?? "????"}) — started actors are never auto-restarted or switched mid-run`,
      );
      try {
        const resumedReserve = await reserveBudget({
          workspaceId,
          runId,
          connectionId: pinnedAccount.id,
          amountUsd: effectivePlanReserveUsd,
          now: nowFn(),
        });
        reservedUsd = resumedReserve.amountUsd;
      } catch (err) {
        const msg = sanitizeError(err);
        markStep("Reserve budget", "failed", msg);
        addLog("error", msg);
        return await finalize({
          status: "failed",
          error: msg,
          creators: run.creators,
          postsScanned: run.postsScanned,
          postsNew: run.postsNew,
          postsByPlatform: run.postsByPlatform ?? plannedZeros,
          costUsd: 0,
          contributedCount: 0,
          actor: run.actor,
          apifyRunId: run.apifyRunId,
          datasetId: run.datasetId,
        });
      }
      await flush({ reservedUsd });
      platformRuns.push(...freeRssStates);
      }
    } else {
      addLog(
        "info",
        `Worker picked up ${runId} · trigger ${run.trigger} · ${plan.creatorsCount} creators`,
      );
      await flush({ creators: plan.creatorsCount, postsByPlatform: plannedZeros });

      if (plan.creatorsCount === 0) {
        const skippedDetail =
          cacheSkippedHits.length > 0
            ? "Skipped — fresh cache hit"
            : platformCircuitSkipped.length > 0
              ? "Skipped — circuit breaker open"
              : undefined;
        markStep("Reserve budget", "done", skippedDetail);
        for (const name of STEP_NAMES) {
          if (name !== "Reserve budget") markStep(name, "done", skippedDetail);
        }
        if (cacheSkippedHits.length > 0) {
          addLog(
            "info",
            `Skipped paid backfill for ${cacheSkippedHits.length} creator${
              cacheSkippedHits.length === 1 ? "" : "s"
            } — fresh cached posts within ${cacheTtlHours}h TTL (no actor launched, no spend)`,
          );
        } else if (platformCircuitSkipped.length > 0) {
          addLog(
            "warn",
            `Skipped ${platformCircuitSkipped.join(", ")} — platform circuit breaker is open`,
          );
        } else {
          addLog("info", "No enabled platforms or tracked creators configured — nothing to scrape");
        }
        const circuitOnlySkipped =
          platformCircuitSkipped.length > 0 && cacheSkippedHits.length === 0;
        return await finalize({
          status: circuitOnlySkipped ? "partial" : "succeeded",
          error: null,
          note: circuitOnlySkipped
            ? `Skipped ${platformCircuitSkipped.join(", ")} — platform circuit breaker open (cooldown)`
            : null,
          creators: 0,
          postsScanned: 0,
          postsNew: 0,
          postsByPlatform: plannedZeros,
          costUsd: 0,
          contributedCount: 0,
          actor: plan.platforms[0]?.actor ?? null,
        });
      }

      const workspaceDemo = settings.demoMode || isDemoMode() || connection.status === "demo";
      const youtubeEntries = plan.platforms.filter((entry) => entry.platform === "youtube");
      const youtubeTargets = youtubeEntries.flatMap((entry) => entry.targets);
      if (!workspaceDemo && youtubeTargets.length) {
        try {
          const runtime = await getYouTubeRuntimeConfig(workspaceId);
          if (runtime.activeStrategy === "RSS + YouTube API" && runtime.apiKey) {
            const tier1 = await fetchYouTubeTier1Items({
              workspaceId,
              targets: youtubeTargets.map((target) => ({
                accountId: target.accountId,
                handle: target.handle,
                name: target.name,
                bio: target.bio,
                avatarUrl: target.avatarUrl,
                followers: target.followers,
                since: watermarks.get(target.accountId)?.since,
                seenVideoIds: watermarks.get(target.accountId)?.seenPostIds,
              })),
              deps: { now: nowFn() },
            });
            youtubeTier1Result = tier1;
            addLog(
              "info",
              `YouTube Tier 1 · RSS + YouTube Data API · ${tier1.resolvedChannels} channel(s), ${tier1.entries} video(s) discovered`,
            );
            for (const warning of tier1.warnings.slice(0, 5)) addLog("warn", `YouTube Tier 1: ${warning}`);
            for (const error of tier1.errors.slice(0, 5)) addLog("warn", `YouTube Tier 1: ${error}`);
          }
        } catch (err) {
          addLog("warn", `YouTube Tier 1 discovery failed; falling back to Apify: ${sanitizeError(err)}`);
        }
      }
      const youtubeTier1Discount =
        youtubeTier1Result && youtubeTargets.length
          ? youtubeEntries.reduce((sum, entry) => sum + entry.reserveUsd, 0)
          : 0;
      const reserveAmountUsd = roundUsd(
        Math.max(0, effectivePlanReserveUsd - youtubeTier1Discount),
        6,
      );

      const attemptedAccountIds = new Set<string>();
      let holdAccountId: string | null = null;
      let lastAccountBudgetError: AccountBudgetCapError | null = null;
      let activeAccount: ApifyAccountRow | null = null;
      let actorAccountId: string | null = null;

      const updateRunAccount = async (account: ApifyAccountRow): Promise<void> => {
        await pool
          .query(
            "update scrape_runs set connection_id = $1 where id = $2 and workspace_id = $3",
            [account.id, runId, workspaceId],
          )
          .catch(() => undefined);
        await pool
          .query(
            "update scrape_jobs set connection_id = $1, updated_at = now() where workspace_id = $2 and payload->>'runId' = $3",
            [account.id, workspaceId, runId],
          )
          .catch(() => undefined);
        run = {
          ...run,
          connectionId: account.id,
          accountLabel: account.label,
          accountLast4: account.last4,
        };
      };

      const assignAccount = async (
        requiredUsd: number,
        requireClient = true,
      ): Promise<
        | { ok: true; account: ApifyAccountRow; client: ApifyClient; token: string; demo: boolean }
        | { ok: false; error: string }
      > => {
        while (true) {
          const selection = await selectApifyAccountForRun({
            workspaceId,
            requiredUsd,
            excludeIds: attemptedAccountIds,
            now: nowFn(),
          });
          if (!selection.account) {
            const error =
              lastAccountBudgetError && selection.accounts.length <= 1
                ? lastAccountBudgetError.message
                : (selection.message ??
                  "All Apify accounts are exhausted, invalid, or rate-limited until an account is reset in Settings → Scraping.");
            return { ok: false, error };
          }
          const account = selection.account;
          try {
            if (holdAccountId) {
              const reassigned = await reassignBudgetHold({
                workspaceId,
                runId,
                connectionId: account.id,
                now: nowFn(),
              });
              if (reassigned.amountUsd > 0) reservedUsd = reassigned.amountUsd;
            } else {
              const reserved = await reserveBudget({
                workspaceId,
                runId,
                connectionId: account.id,
                amountUsd: requiredUsd,
                now: nowFn(),
              });
              reservedUsd = reserved.amountUsd;
            }
            holdAccountId = account.id;
          } catch (err) {
            if (err instanceof AccountBudgetCapError) {
              lastAccountBudgetError = err;
              await markApifyAccountFailure(workspaceId, account.id, err, {
                now: nowFn(),
              }).catch(() => undefined);
              attemptedAccountIds.add(account.id);
              addLog(
                "warn",
                `Apify account “${account.label}” budget exhausted — trying next account`,
              );
              continue;
            }
            throw err;
          }
          const prepared = requireClient
            ? await prepareAccountApifyClient(account, settings, deps)
            : {
                demo: false,
                client: deps.apifyClient ?? new MockApifyClient(),
                token: "",
              };
          if ("error" in prepared) {
            await markApifyAccountFailure(
              workspaceId,
              account.id,
              new Error(prepared.error),
              {
                now: nowFn(),
                ...(prepared.invalidate ? { forcedStatus: "invalid" as const } : {}),
              },
            ).catch(() => undefined);
            attemptedAccountIds.add(account.id);
            addLog("warn", `Apify account “${account.label}” unavailable: ${prepared.error}`);
            continue;
          }
          if (!actorAccountId) await updateRunAccount(account);
          return { ok: true, account, ...prepared };
        }
      };

      const apifyPlanPlatforms = plan.platforms.filter(
        (entry) =>
          entry.platform !== "substack" &&
          !(youtubeTier1Result && entry.platform === "youtube"),
      );

      if (apifyPlanPlatforms.length === 0) {
        markStep("Reserve budget", "done", "Free RSS · $0 Apify cost");
        addLog(
          "info",
          `Free RSS · ${freeRssStates.length} Substack publication(s) · $0 Apify cost · no Apify key required`,
        );
        await flush({ creators: plan.creatorsCount, postsByPlatform: plannedZeros });
        markStep("Decrypt key", "running");
        await flush();
        client = deps.apifyClient ?? new MockApifyClient();
        token = "";
        demo = false;
        markStep(
          "Decrypt key",
          "done",
          youtubeTier1Result
            ? "YouTube Tier 1 + Free RSS (no Apify actor needed)"
            : "Free Substack RSS (no Apify actor needed)",
        );
        await flush();
      } else {
        // Reserve budget under a DB lock (idempotent hold) on the selected account.
        markStep("Reserve budget", "running");
        await flush();
        let assignment: Awaited<ReturnType<typeof assignAccount>>;
        try {
          assignment = await assignAccount(
            reserveAmountUsd,
            apifyPlanPlatforms.length > 0 || workspaceDemo,
          );
        } catch (err) {
          if (!(err instanceof BudgetCapError)) throw err;
          const msg = sanitizeError(err);
          markStep("Reserve budget", "failed", msg);
          addLog("error", msg);
          await releaseBudgetHold({ workspaceId, runId, now: nowFn() }).catch(() => undefined);
          return await finalize({
            status: "failed",
            error: msg,
            creators: plan.creatorsCount,
            postsScanned: 0,
            postsNew: 0,
            postsByPlatform: plannedZeros,
            costUsd: 0,
            contributedCount: 0,
          });
        }
        if (!assignment.ok) {
          markStep("Reserve budget", "failed", assignment.error);
          addLog("error", assignment.error);
          await releaseBudgetHold({ workspaceId, runId, now: nowFn() }).catch(() => undefined);
          return await finalize({
            status: "failed",
            error: assignment.error,
            creators: plan.creatorsCount,
            postsScanned: 0,
            postsNew: 0,
            postsByPlatform: plannedZeros,
            costUsd: 0,
            contributedCount: 0,
          });
        }
        activeAccount = assignment.account;
        markStep("Reserve budget", "done");
        addLog(
          "info",
          `Reserved $${reservedUsd.toFixed(2)} budget hold · ${plan.creatorsCount} creators across ${plan.platforms
            .map((p) => p.platform)
            .join(", ")} · Apify account “${assignment.account.label}” (••••${assignment.account.last4 ?? "????"})`,
        );
        await flush({ reservedUsd, creators: plan.creatorsCount, postsByPlatform: plannedZeros });

        // Decrypt key / choose client for the selected account.
        markStep("Decrypt key", "running");
        await flush();
        if (apifyPlanPlatforms.length === 0 && !workspaceDemo) {
          client = deps.apifyClient ?? new MockApifyClient();
          token = "";
          demo = false;
          markStep("Decrypt key", "done", "YouTube Tier 1 RSS + API (no Apify actor needed)");
        } else {
          client = assignment.client;
          token = assignment.token;
          demo = assignment.demo;
          markStep("Decrypt key", "done");
          if (demo) {
            addLog(
              "info",
              `Demo mode · mocked Apify client via account “${assignment.account.label}” (no network, no external spend)`,
            );
          } else {
            addLog(
              "info",
              `Using Apify account “${assignment.account.label}” (••••${assignment.account.last4 ?? "????"}) · priority ${assignment.account.priority} · key decrypted in memory only`,
            );
          }
        }

      }

      await flush();

      // Start one Apify actor run per scrape window batch. Never mix new
      // backfill creators (since = undefined) with incremental creators.
      markStep("Start actor", "running");
      await flush();
      platformRuns = [...freeRssStates];
      for (const batch of batches) {
        if (youtubeTier1Result && batch.platform === "youtube") {
          if (!platformRuns.some((entry) => entry.platform === "youtube" && entry.tier1)) {
            platformRuns.push({
              platform: "youtube",
              actor: batch.actor,
              targets: youtubeTargets,
              reserveUsd: 0,
              maxItems: batch.maxItems,
              scrapeKind: batch.scrapeKind,
              runId: null,
              datasetId: null,
              status: "succeeded",
              initialStatus: null,
              usageUsd: 0,
              tier1: true,
              tier1Items: youtubeTier1Result.items,
            });
          }
          continue;
        }
        const state: PlatformRunState = {
          platform: batch.platform,
          actor: batch.actor,
          targets: batch.targets,
          reserveUsd: batch.reserveUsd,
          maxItems: batch.maxItems,
          scrapeKind: batch.scrapeKind,
          since: batch.since,
          includeReposts: batch.includeReposts,
          runId: null,
          datasetId: null,
          status: "pending",
          initialStatus: null,
          usageUsd: 0,
        };
        const adapter = getAdapter(batch.platform);
        const handles = batch.targets
          .map((target) => {
            if (batch.platform === "linkedin") {
              const storedProfileUrl = (target.profileUrl ?? "").trim();
              return storedProfileUrl || target.handle;
            }
            return target.handle;
          })
          .filter(Boolean);
        const input = adapter.buildInput(
          handles,
          batch.maxItems,
          batch.since,
          batch.actor,
          { includeReposts: batch.includeReposts },
        );
        while (true) {
          if (!activeAccount || !client) {
            let nextAssignment: Awaited<ReturnType<typeof assignAccount>>;
            try {
              nextAssignment = await assignAccount(reserveAmountUsd);
            } catch (err) {
              if (err instanceof BudgetCapError) {
                nextAssignment = { ok: false, error: sanitizeError(err) };
              } else {
                throw err;
              }
            }
            if (!nextAssignment.ok) {
              state.status = "failed";
              state.error = nextAssignment.error;
              addLog(
                "error",
                `Platform ${batch.platform} could not start: ${nextAssignment.error}`,
              );
              break;
            }
            activeAccount = nextAssignment.account;
            client = nextAssignment.client;
            token = nextAssignment.token;
            demo = nextAssignment.demo;
            addLog(
              "info",
              `Rotated to Apify account “${nextAssignment.account.label}” (••••${nextAssignment.account.last4 ?? "????"}) for ${batch.platform}`,
            );
          }
          const attemptAccount = activeAccount;
          const attemptClient = client;
          if (!attemptAccount || !attemptClient) {
            state.status = "failed";
            state.error = "No healthy Apify account available";
            break;
          }
          try {
            const started = await attemptClient.startActorRun({
              token,
              actor: batch.actor,
              input,
              maxTotalChargeUsd: batch.reserveUsd,
            });
            state.connectionId = attemptAccount.id;
            state.accountLabel = attemptAccount.label;
            state.accountLast4 = attemptAccount.last4;
            state.token = token;
            state.client = attemptClient;
            state.demo = demo;
            state.runId = started.id;
            state.datasetId = started.datasetId ?? null;
            state.initialStatus = started.status;
            state.usageUsd = started.usageTotalUsd ?? 0;
            if (
              started.status === "FAILED" ||
              started.status === "ABORTED" ||
              started.status === "TIMED-OUT"
            ) {
              const terminalError = started.error ?? `Apify run ${started.status.toLowerCase()}`;
              const terminalClassification = classifyApifyAccountFailure(terminalError);
              if (terminalClassification.status) {
                await markApifyAccountFailure(
                  workspaceId,
                  attemptAccount.id,
                  terminalError,
                  { now: nowFn() },
                ).catch(() => undefined);
                attemptedAccountIds.add(attemptAccount.id);
                addLog(
                  "warn",
                  `Apify account “${attemptAccount.label}” ${terminalClassification.status} on ${batch.platform}: ${sanitizeError(terminalError)} — trying next account`,
                );
                activeAccount = null;
                client = null;
                token = "";
                state.runId = null;
                state.datasetId = null;
                state.initialStatus = null;
                state.connectionId = null;
                state.token = undefined;
                state.client = undefined;
                state.status = "pending";
                state.error = undefined;
                continue;
              }
              await markApifyAccountSuccess(workspaceId, attemptAccount.id, {
                now: nowFn(),
              }).catch(() => undefined);
              state.status = "failed";
              state.error = terminalError;
              addLog("error", `Platform ${batch.platform} actor run failed: ${state.error}`);
              if (isAuthError(state.error)) {
                await markConnectionInvalid(workspaceId, attemptAccount.id, new Error(state.error));
              }
            } else {
              await markApifyAccountSuccess(workspaceId, attemptAccount.id, {
                now: nowFn(),
              }).catch(() => undefined);
              if (!actorAccountId && state.runId) {
                actorAccountId = attemptAccount.id;
              }
              state.status = "started";
              addLog(
                "info",
                `Apify actor ${batch.actor} started on account “${attemptAccount.label}” · ${batch.targets.length} creators on ${batch.platform}${batch.since ? ` · since ${batch.since.toISOString()}` : " · backfill"} · maxTotalChargeUsd $${batch.reserveUsd.toFixed(2)} · run ${started.id}`,
              );
            }
            break;
          } catch (err) {
            const classification = classifyApifyAccountFailure(err);
            const msg = sanitizeError(err);
            if (classification.status) {
              await markApifyAccountFailure(workspaceId, attemptAccount.id, err, {
                now: nowFn(),
              }).catch(() => undefined);
              attemptedAccountIds.add(attemptAccount.id);
              const detail =
                classification.status === "cooldown" && classification.retryAfterMs
                  ? `cooldown ${Math.round(classification.retryAfterMs / 1000)}s`
                  : classification.status;
              addLog(
                "warn",
                `Apify account “${attemptAccount.label}” ${detail} on ${batch.platform}: ${msg} — trying next account`,
              );
              activeAccount = null;
              client = null;
              token = "";
              continue;
            }
            state.status = "failed";
            state.error = msg;
            addLog("warn", `Platform ${batch.platform} failed to start: ${msg}`);
            if (isAuthError(err)) {
              await markConnectionInvalid(workspaceId, attemptAccount.id, err);
            }
            break;
          }
        }
        platformRuns.push(state);
      }

      const started = platformRuns.filter((p) => p.status !== "failed" && hasPlatformRunOutput(p));
      const actor = platformRuns[0]?.actor ?? plan.platforms[0]?.actor ?? null;
      const apifyRunIds = joinIds(platformRuns.map((p) => p.runId));
      const datasetIds = joinIds(platformRuns.map((p) => p.datasetId));
      if (!started.length) {
        const firstError = platformRuns.find((p) => p.error)?.error ?? "All Apify actor starts failed";
        markStep("Start actor", "failed", firstError);
        await releaseBudgetHold({ workspaceId, runId, now: nowFn() }).catch(() => undefined);
        return await finalize({
          status: "failed",
          error: firstError,
          creators: plan.creatorsCount,
          postsScanned: 0,
          postsNew: 0,
          postsByPlatform: plannedZeros,
          costUsd: 0,
          contributedCount: 0,
          actor,
          apifyRunId: apifyRunIds,
          datasetId: datasetIds,
        });
      }
      if (started.length < platformRuns.length) {
        markStep("Start actor", "done", `${started.length}/${platformRuns.length} platforms started`);
      } else {
        markStep("Start actor", "done");
      }
      await flush({ actor, apifyRunId: apifyRunIds, datasetId: datasetIds });
      const startedWithClient = platformRuns.find((entry) => entry.client);
      if (!client && startedWithClient?.client) {
        client = startedWithClient.client;
        token = startedWithClient.token ?? token;
        demo = startedWithClient.demo ?? demo;
      }
    }

    if (!client) {
      // Every platform batch failed before an Apify run was started; the
      // failure message was already recorded and finalised above.
      throw new Error("Apify client was not initialised");
    }

    // 2) Poll non-terminal actor runs with bounded backoff. In-flight runs stay
    // pinned to the account that started each Apify run id.
    markStep("Poll dataset", "running");
    await flush();

    for (const entry of platformRuns) {
      if (entry.status === "failed" || !entry.runId) continue;
      const entryDemo = entry.demo ?? demo;
      if (resumed && entryDemo) {
        entry.status = "succeeded";
        entry.usageUsd = entry.usageUsd || DEMO_RUN_COST_USD;
        continue;
      }
      if (entry.initialStatus && isTerminalStatus(entry.initialStatus)) {
        if (entry.initialStatus === "SUCCEEDED") {
          entry.status = "succeeded";
        } else {
          entry.status = "failed";
          entry.error = entry.error ?? `Apify run ${entry.initialStatus.toLowerCase()}`;
        }
        continue;
      }
      const entryClient = entry.client ?? client;
      const entryToken = entry.token ?? token;
      const entryConnectionId = entry.connectionId ?? run.connectionId ?? null;
      let st: ApifyRunStatus | null = null;
      const pollStarted = Date.now();
      let interval = pollIntervalDefault;
      let retries = 0;
      let nextSleepOverride: number | null = null;
      while (true) {
        if (Date.now() - pollStarted > maxWaitMs) {
          entry.status = "failed";
          entry.error = "Timed out waiting for Apify run";
          break;
        }
        const sleepMs = nextSleepOverride ?? interval;
        nextSleepOverride = null;
        await sleep(sleepMs);
        if (sleepMs === interval) {
          interval = Math.min(15000, Math.max(interval + 1, Math.round(interval * 1.5)));
        }
        try {
          st = await entryClient.getRun(entry.runId, entryToken);
          retries = 0;
        } catch (err) {
          if (isRetryableError(err) && retries < 5) {
            retries += 1;
            const classification = classifyApifyAccountFailure(err);
            const retryAfter = extractRetryAfterMs(err, nowFn().getTime());
            if (classification.status && entryConnectionId) {
              await markApifyAccountFailure(workspaceId, entryConnectionId, err, {
                now: nowFn(),
              }).catch(() => undefined);
              addLog(
                "warn",
                `Apify account rate-limited while polling run ${entry.runId} — honoring Retry-After without switching keys`,
              );
            }
            if (retryAfter !== null) nextSleepOverride = Math.max(0, retryAfter);
            continue;
          }
          const msg = sanitizeError(err);
          entry.status = "failed";
          entry.error = msg;
          if (isAuthError(err) && entryConnectionId) {
            await markConnectionInvalid(workspaceId, entryConnectionId, err);
          }
          break;
        }
        if (isTerminalStatus(st.status)) break;
      }
      if (entry.status === "failed") continue;
      if (st) {
        entry.datasetId = st.datasetId ?? entry.datasetId;
        entry.usageUsd = st.usageTotalUsd ?? entry.usageUsd;
        if (st.status === "SUCCEEDED") {
          entry.status = "succeeded";
        } else {
          entry.status = "failed";
          entry.error = st.error ?? `Apify run ${st.status.toLowerCase()}`;
          if (isAuthError(entry.error) && entryConnectionId) {
            await markConnectionInvalid(workspaceId, entryConnectionId, new Error(entry.error));
          }
        }
      }
    }

    const polledSucceeded = platformRuns.filter(
      (p) => p.status !== "failed" && hasPlatformRunOutput(p),
    );
    const polledFailed = platformRuns.filter((p) => p.status === "failed");
    if (!polledSucceeded.length) {
      const firstError = polledFailed.find((p) => p.error)?.error ?? "All Apify runs failed";
      markStep("Poll dataset", "failed", firstError);
      addLog("error", firstError);
      const observedFailed = roundUsd(
        platformRuns.reduce((sum, p) => sum + p.usageUsd, 0),
        6,
      );
      if (observedFailed > 0) {
        await settleBudget({ workspaceId, runId, observedUsd: observedFailed, reservedUsd, now: nowFn() }).catch(
          () => undefined,
        );
      } else {
        await releaseBudgetHold({ workspaceId, runId, now: nowFn() }).catch(() => undefined);
      }
      return await finalize({
        status: "failed",
        error: firstError,
        creators: plan.creatorsCount,
        postsScanned: 0,
        postsNew: 0,
        postsByPlatform: plannedZeros,
        costUsd: observedFailed,
        contributedCount: 0,
        actor: platformRuns[0]?.actor ?? null,
        apifyRunId: joinIds(platformRuns.map((p) => p.runId)),
        datasetId: joinIds(platformRuns.map((p) => p.datasetId)),
      });
    }
    markStep(
      "Poll dataset",
      "done",
      polledFailed.length ? `${polledFailed.length} platform run(s) failed` : undefined,
    );
    addLog(
      "info",
      `Polled Apify datasets · ${polledSucceeded.length} succeeded${polledFailed.length ? `, ${polledFailed.length} failed` : ""}`,
    );
    await flush({
      apifyRunId: joinIds(platformRuns.map((p) => p.runId)),
      datasetId: joinIds(platformRuns.map((p) => p.datasetId)),
    });

    // 3) Fetch datasets, normalize through adapters, upsert posts + metrics.
    markStep("Normalize & upsert", "running");
    await flush();

    const normalized: NormalizedDatasetItem[] = [];
    const fetchErrors: { platform: string; error: string }[] = [];
    const fetchNow = nowFn();
    const targetStateByKey = new Map<string, AccountWatermarkState>();
    for (const entry of plan.platforms) {
      for (const target of entry.targets) {
        const state = watermarks.get(target.accountId);
        if (state) {
          targetStateByKey.set(
            `${entry.platform}:${normalizeTargetHandle(target.handle)}`,
            state,
          );
        }
      }
    }
    let preFilterSkippedDuplicates = 0;
    const shouldSkipSeenOrOld = (
      platform: Platform,
      item: NormalizedDatasetItem,
      entry: PlatformRunState,
    ): boolean => {
      const handle = normalizeTargetHandle(item.creator.handle || item.account.handle);
      const state =
        targetStateByKey.get(`${platform}:${handle}`) ??
        (entry.targets.length === 1 ? watermarks.get(entry.targets[0].accountId) : undefined);
      if (!state) return false;
      if (state.seenPostIds.has(item.post.platformPostId)) return true;
      if (state.since) {
        const posted = new Date(item.post.postedAt);
        if (!Number.isNaN(posted.getTime()) && posted.getTime() < state.since.getTime()) {
          return true;
        }
      }
      return false;
    };
    for (const entry of polledSucceeded) {
      if (entry.freeRss) {
        preFilterSkippedDuplicates += entry.substackResult?.skippedDuplicates ?? 0;
        for (const item of entry.substackResult?.items ?? []) {
          if (shouldSkipSeenOrOld(entry.platform, item, entry)) {
            preFilterSkippedDuplicates += 1;
            continue;
          }
          normalized.push(item);
        }
        continue;
      }
      if (entry.tier1) {
        for (const item of entry.tier1Items ?? []) {
          if (shouldSkipSeenOrOld(entry.platform, item, entry)) {
            preFilterSkippedDuplicates += 1;
            continue;
          }
          normalized.push(item);
        }
        continue;
      }
      let rawItems: Record<string, unknown>[] = [];
      const entryDemo = entry.demo ?? demo;
      const entryClient = entry.client ?? client;
      const entryToken = entry.token ?? token;
      const entryConnectionId = entry.connectionId ?? run.connectionId ?? null;
      const fetchWithRetry = async (datasetId: string): Promise<Record<string, unknown>[]> => {
        let attempt = 0;
        while (true) {
          try {
            return await entryClient.fetchDatasetItems(datasetId, entryToken);
          } catch (err) {
            if (isRetryableError(err) && attempt < 4) {
              attempt += 1;
              const retryAfter = extractRetryAfterMs(err, nowFn().getTime());
              const classification = classifyApifyAccountFailure(err);
              if (classification.status && entryConnectionId) {
                await markApifyAccountFailure(workspaceId, entryConnectionId, err, {
                  now: nowFn(),
                }).catch(() => undefined);
              }
              const delay =
                retryAfter !== null && retryAfter > 0
                  ? retryAfter
                  : Math.min(5000, Math.max(1, pollIntervalDefault) * 2 ** attempt);
              await sleep(delay);
              continue;
            }
            throw err;
          }
        }
      };
      try {
        if (deps.useClientDataset) {
          if (!entry.datasetId) throw new Error("Dataset id missing");
          rawItems = await fetchWithRetry(entry.datasetId);
        } else if (entryDemo) {
          rawItems = buildDemoDatasetItems({
            platform: entry.platform,
            actor: entry.actor,
            runId,
            targets: entry.targets,
            now: fetchNow,
          });
        } else {
          if (!entry.datasetId) throw new Error("Dataset id missing");
          rawItems = await fetchWithRetry(entry.datasetId);
        }
      } catch (err) {
        const msg = sanitizeError(err);
        fetchErrors.push({ platform: entry.platform, error: msg });
        entry.status = "failed";
        entry.error = msg;
        addLog("warn", `Dataset fetch failed for ${entry.platform}: ${msg}`);
        if (isAuthError(err) && entryConnectionId) {
          await markConnectionInvalid(workspaceId, entryConnectionId, err);
        }
        continue;
      }

      const adapter = getAdapter(entry.platform);
      for (const raw of rawItems) {
        try {
          const item = adapter.normalizeDatasetItem(raw, {
            platform: entry.platform,
            actor: entry.actor,
            workspaceId,
            asOf: fetchNow,
          });
          if (item) {
            if (shouldSkipSeenOrOld(entry.platform, item, entry)) {
              preFilterSkippedDuplicates += 1;
              continue;
            }
            normalized.push(item);
          }
        } catch {
          // tolerate malformed individual items
        }
      }
    }

    let upsertResult: UpsertResult = {
      scanned: 0,
      created: 0,
      updated: 0,
      skippedDuplicates: 0,
      warnings: 0,
      createdByAccount: {},
      byPlatform: {},
    };
    if (normalized.length > 0) {
      const tx = await pool.connect();
      try {
        await tx.query("begin");
        upsertResult = await upsertNormalizedItems(tx, {
          workspaceId,
          runId,
          items: normalized,
          now: nowFn(),
        });
        await tx.query("commit");
      } catch (err) {
        await tx.query("rollback").catch(() => undefined);
        throw err;
      } finally {
        tx.release();
      }
    }

    upsertResult.skippedDuplicates += preFilterSkippedDuplicates;
    createdByAccountMap = upsertResult.createdByAccount ?? {};
    const postsByPlatform: Record<string, number> = { ...plannedZeros };
    for (const [platform, counts] of Object.entries(upsertResult.byPlatform)) {
      postsByPlatform[platform] = counts.scanned;
    }
    addLog(
      "info",
      `Normalized ${upsertResult.scanned} posts · ${upsertResult.created} new · ${upsertResult.updated} updated · ${upsertResult.skippedDuplicates} skipped duplicates${
        upsertResult.warnings ? ` · ${upsertResult.warnings} adapter warnings` : ""
      }`,
    );
    if (fetchErrors.length) {
      markStep(
        "Normalize & upsert",
        "done",
        `${fetchErrors.length} platform dataset(s) failed`,
      );
      addLog("warn", `Some datasets failed: ${fetchErrors.map((f) => `${f.platform}: ${f.error}`).join("; ")}`);
    } else {
      markStep("Normalize & upsert", "done");
    }
    await flush({
      postsScanned: upsertResult.scanned,
      postsNew: upsertResult.created,
      skippedDuplicates: upsertResult.skippedDuplicates,
      postsByPlatform,
      apifyRunId: joinIds(platformRuns.map((p) => p.runId)),
      datasetId: joinIds(platformRuns.map((p) => p.datasetId)),
    });

    if (normalized.length === 0 && fetchErrors.length === polledSucceeded.length) {
      const firstError = fetchErrors[0]?.error ?? "Could not fetch dataset items";
      markStep("Recompute scores", "pending");
      const observedFailed = roundUsd(
        platformRuns.reduce((sum, p) => sum + p.usageUsd, 0),
        6,
      );
      if (observedFailed > 0) {
        await settleBudget({ workspaceId, runId, observedUsd: observedFailed, reservedUsd, now: nowFn() }).catch(
          () => undefined,
        );
      } else {
        await releaseBudgetHold({ workspaceId, runId, now: nowFn() }).catch(() => undefined);
      }
      return await finalize({
        status: "failed",
        error: firstError,
        creators: plan.creatorsCount,
        postsScanned: 0,
        postsNew: 0,
        postsByPlatform,
        costUsd: observedFailed,
        contributedCount: 0,
        actor: platformRuns[0]?.actor ?? null,
        apifyRunId: joinIds(platformRuns.map((p) => p.runId)),
        datasetId: joinIds(platformRuns.map((p) => p.datasetId)),
      });
    }

    // 4) Recompute baselines + scores.
    markStep("Recompute scores", "running");
    await flush();
    let scoreError: string | null = null;
    try {
      await recomputeWorkspaceScores(workspaceId, { asOf: nowFn() });
      markStep("Recompute scores", "done");
      addLog("info", "Recomputed creator medians and outlier scores");
    } catch (err) {
      scoreError = sanitizeError(err);
      markStep("Recompute scores", "failed", scoreError);
      addLog("warn", `Score recompute failed: ${scoreError}`);
    }
    await flush();

    // 5) Settle observed Apify usage (hold -> settle; idempotent).
    const observedUsd = roundUsd(
      platformRuns.reduce((sum, p) => sum + (Number.isFinite(p.usageUsd) ? p.usageUsd : 0), 0),
      6,
    );
    const settlement =
      reservedUsd > 0 || observedUsd > 0
        ? await settleBudget({
            workspaceId,
            runId,
            observedUsd,
            reservedUsd,
            now: nowFn(),
          })
        : { settledUsd: 0 };
    addLog(
      "ok",
      `Settled observed cost $${settlement.settledUsd.toFixed(2)} (reserved $${reservedUsd.toFixed(2)})`,
    );

    // 6) Final status.
    const failedPlatforms = platformRuns.filter(
      (p) => p.status === "failed" || !hasPlatformRunOutput(p),
    );
    const succeededPlatforms = platformRuns.filter(
      (p) => p.status !== "failed" && hasPlatformRunOutput(p),
    );
    let status: "succeeded" | "partial" | "failed" = "succeeded";
    let error: string | null = null;
    let note: string | null = null;
    if (!succeededPlatforms.length) {
      status = "failed";
      error =
        failedPlatforms.find((p) => p.error)?.error ??
        fetchErrors[0]?.error ??
        "All platforms failed";
    } else if (failedPlatforms.length > 0 || fetchErrors.length > 0 || scoreError) {
      status = "partial";
      const parts: string[] = [];
      if (failedPlatforms.length) {
        parts.push(
          `${failedPlatforms.length} of ${platformRuns.length} platform(s) failed: ${
            failedPlatforms.find((p) => p.error)?.error ?? "unknown error"
          }`,
        );
      }
      if (fetchErrors.length && !failedPlatforms.length) {
        parts.push(`${fetchErrors.length} dataset fetch(es) failed: ${fetchErrors[0].error}`);
      }
      if (scoreError) parts.push(`score recompute failed: ${scoreError}`);
      note = parts.join(" · ").slice(0, 500);
    }
    if (status === "succeeded" && upsertResult.scanned === 0) {
      note = "No new posts returned by the actors";
    }
    const contributedCount = settings.contributorOptIn ? upsertResult.created : 0;

    return await finalize({
      status,
      error,
      note,
      creators: plan.creatorsCount,
      postsScanned: upsertResult.scanned,
      postsNew: upsertResult.created,
      skippedDuplicates: upsertResult.skippedDuplicates,
      postsByPlatform,
      costUsd: settlement.settledUsd,
      contributedCount,
      actor: platformRuns[0]?.actor ?? null,
      apifyRunId: joinIds(platformRuns.map((p) => p.runId)),
      datasetId: joinIds(platformRuns.map((p) => p.datasetId)),
    });
  } catch (err) {
    if (finalized) throw err;
    const message = sanitizeError(err);
    console.error(`[scrape-processor] ${runId} error: ${message}`);
    await releaseBudgetHold({ workspaceId, runId, now: nowFn() }).catch(() => undefined);
    const runningStep = steps.find((s) => s.status === "running");
    if (runningStep) markStep(runningStep.name, "failed", message);
    addLog("error", message);
    await updateRunColumns(runId, {
      status: "failed",
      finishedAt: nowFn().toISOString(),
      durationMs: Math.max(0, nowFn().getTime() - startedAt.getTime()),
      error: message,
      steps,
      logs,
    }).catch(() => undefined);
    await pool
      .query("update scrape_jobs set status = 'failed', updated_at = now() where workspace_id = $1 and payload->>'runId' = $2", [
        workspaceId,
        runId,
      ])
      .catch(() => undefined);
    const succeededIds = new Set(
      platformRuns
        .filter((entry) => entry.status === "succeeded" && hasPlatformRunOutput(entry))
        .flatMap((entry) => entry.targets.map((target) => String(target.configId))),
    );
    const failedIds = platformRuns
      .filter((entry) => entry.status === "failed")
      .flatMap((entry) => entry.targets.map((target) => String(target.configId)));
    const targetIdsToFail = (failedIds.length ? failedIds : plannedConfigIds).filter(
      (configId) => !succeededIds.has(configId),
    );
    if (targetIdsToFail.length) {
      await applyScrapeFailure({
        workspaceId,
        failures: targetIdsToFail.map((configId) => ({
          configId,
          platform: plannedPlatformByConfig.get(configId) ?? "x",
          error: message,
        })),
        finished: nowFn(),
      }).catch(() => undefined);
    }
    return { runId, status: "failed", error: message };
  }
}

export async function scrapeRunHandler(job: Job<ScrapeRunJob>): Promise<void> {
  const data = job.data;
  if (!data?.runId || !data?.workspaceId) throw new Error("Scrape run job missing runId/workspaceId");
  const result = await processScrapeRun(data);
  console.log(
    `[scrape-processor] ${data.runId} → ${result.status}${result.error ? ` (${result.error})` : ""}`,
  );
}
