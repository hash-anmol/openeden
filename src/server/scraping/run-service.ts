import { pool } from "@/lib/db";
import { isDemoMode } from "@/lib/env";
import { PLATFORM_ORDER } from "@/lib/adapters/registry";
import { normalizeActorOverrides, buildRunPlan, type PlanConfigInput } from "@/lib/scraping/run-plan";
import { budgetWindow, dailyBudgetWindow, roundUsd, withinBudget } from "@/lib/scraping/budget-math";
import { MAX_WORKSPACE_CONCURRENT_RUNS, STEP_NAMES } from "@/lib/scraping/constants";
import type { PublicRun, RunTrigger, ScrapeKind } from "@/lib/scraping/types";
import * as queueModule from "@/server/jobs/queue";
const { QUEUE } = queueModule;
import {
  ActiveRunError,
  BudgetCapError,
  DailyBudgetCapError,
  NotFoundError,
  ScrapingPausedError,
  WorkspaceConcurrencyError,
} from "./errors";
import { mapConnectionRow, mapRunRow } from "./mappers";
import { mapSettingsRow } from "./settings";
import { selectApifyAccountForRun } from "./apify-accounts";
import { resolveWorkspaceMonthlyCapUsd } from "./budget";

export interface ScrapeRunScopeInput {
  targetConfigIds?: string[];
  dueOnly?: boolean;
  platforms?: string[];
  scrapeKind?: ScrapeKind | null;
}

export interface CreateRunTarget {
  type: "workspace" | "creator";
  creatorId?: string;
  handle?: string;
  platform?: string;
}

export interface CreateRunInput extends ScrapeRunScopeInput {
  workspaceId: string;
  trigger: RunTrigger;
  requestedBy?: string;
  now?: Date;
  debounceSeconds?: number;
  platformKey?: string;
  allowMerge?: boolean;
  target?: CreateRunTarget;
  note?: string;
}

export interface ScrapeRunQueueMessage {
  workspaceId: string;
  runId: string;
  requestedBy?: string;
  targetConfigIds?: string[];
  platforms?: string[];
  platform?: string;
  scrapeKind?: ScrapeKind | null;
  singletonKey?: string;
  startAfter?: number;
  debounce?: boolean;
  batchCount?: number;
}

export interface CreateRunDeps {
  enqueueJob?: (data: ScrapeRunQueueMessage) => Promise<string | null>;
  updateJob?: (data: ScrapeRunQueueMessage) => Promise<string | null>;
}

export interface CreateRunResult {
  run: PublicRun;
  merged: boolean;
  targetConfigIds: string[];
  batchCount: number;
  startsInSeconds?: number;
  jobMessage?: ScrapeRunQueueMessage;
}

function normalizeIdList(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const id = String(raw ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function normalizePlatformList(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const platform = String(raw ?? "").trim().toLowerCase();
    if (!platform || seen.has(platform)) continue;
    if (!PLATFORM_ORDER.includes(platform as (typeof PLATFORM_ORDER)[number])) continue;
    seen.add(platform);
    out.push(platform);
  }
  return out;
}

function parseJsonStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return normalizeIdList(value);
  if (typeof value === "string") {
    try {
      return parseJsonStringArray(JSON.parse(value));
    } catch {
      return [];
    }
  }
  return [];
}

function sameStringSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((value) => set.has(value));
}

export function autoScrapeQueuedMessage(
  batchCount: number,
  startsInSeconds = 60,
  _demoMode = false,
): string {
  const creators = `creator${batchCount === 1 ? "" : "s"}`;
  return `Queued (starts in ~${startsInSeconds}s) · batching with ${batchCount} new ${creators}`;
}

export async function listRuns(workspaceId: string, limit = 25): Promise<PublicRun[]> {
  const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)));
  const res = await pool.query(
    `select sr.*, pc.label as account_label, pc.last4 as account_last4
       from scrape_runs sr
       left join provider_connections pc on pc.id = sr.connection_id
      where sr.workspace_id = $1
      order by coalesce(sr.started_at, sr.created_at) desc, sr.created_at desc, sr.id desc
      limit $2`,
    [workspaceId, safeLimit],
  );
  return res.rows.map(mapRunRow);
}

export async function getRun(workspaceId: string, runId: string): Promise<PublicRun | null> {
  const res = await pool.query(
    `select sr.*, pc.label as account_label, pc.last4 as account_last4
       from scrape_runs sr
       left join provider_connections pc on pc.id = sr.connection_id
      where sr.id = $1 and sr.workspace_id = $2 limit 1`,
    [runId, workspaceId],
  );
  return res.rows[0] ? mapRunRow(res.rows[0]) : null;
}

async function defaultEnqueue(data: ScrapeRunQueueMessage): Promise<string | null> {
  if (data.debounce && data.singletonKey) {
    return queueModule.enqueue(QUEUE.SCRAPE_RUN, data, {
      singletonKey: data.singletonKey,
      startAfter: data.startAfter ?? 60,
    });
  }
  return queueModule.enqueue(QUEUE.SCRAPE_RUN, data, { singletonKey: `scrape:${data.runId}` });
}

async function defaultUpdateJob(data: ScrapeRunQueueMessage): Promise<string | null> {
  if (!data.singletonKey) return null;
  const options = {
    singletonKey: data.singletonKey,
    startAfter: data.startAfter ?? 60,
  };
  if (typeof queueModule.upsertEnqueue === "function") {
    return queueModule.upsertEnqueue(QUEUE.SCRAPE_RUN, data, options);
  }
  return queueModule.enqueue(QUEUE.SCRAPE_RUN, data, options);
}

async function findConfigsForScope(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> },
  workspaceId: string,
  settings: ReturnType<typeof mapSettingsRow>,
  target?: CreateRunTarget,
): Promise<PlanConfigInput[]> {
  const configParams: unknown[] = [workspaceId];
  const targetFilter =
    target?.type === "creator" && target.creatorId
      ? (configParams.push(target.creatorId), " and a.creator_id = $2")
      : "";
  const configRes = await client.query(
    `select tc.id as config_id, tc.account_id, tc.platform, tc.target_handle, tc.max_items, tc.enabled,
            tc.last_run_at, tc.next_run_at, tc.dead_letter_at,
            a.creator_id, a.handle as account_handle, a.followers, a.median_views,
            a.enabled as account_enabled, a.include_reposts, a.profile_url,
            c.name as creator_name, c.bio, c.avatar_url
       from tracking_configs tc
       left join creator_platform_accounts a on a.id = tc.account_id
       left join creators c on c.id = a.creator_id
      where tc.workspace_id = $1${targetFilter}`,
    configParams,
  );
  return configRes.rows.map((row) => {
    const accountEnabled =
      row.account_enabled === null || row.account_enabled === undefined
        ? true
        : Boolean(row.account_enabled);
    return {
      configId: String(row.config_id),
      accountId: row.account_handle ? String(row.account_id) : "",
      creatorId: row.creator_id ? String(row.creator_id) : null,
      platform: String(row.platform),
      handle: String(row.account_handle ?? row.target_handle ?? ""),
      name: String(row.creator_name ?? row.account_handle ?? ""),
      bio: row.bio ? String(row.bio) : null,
      avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
      followers: Number(row.followers ?? 0),
      medianViews:
        row.median_views === null || row.median_views === undefined ? null : Number(row.median_views),
      maxItems: Number(row.max_items ?? settings.maxPostsPerRun),
      enabled:
        Boolean(row.enabled) &&
        accountEnabled &&
        Boolean(row.account_id) &&
        !row.dead_letter_at,
      includeReposts: Boolean(row.include_reposts),
      profileUrl: row.profile_url ? String(row.profile_url) : null,
      lastRunAt: row.last_run_at ? new Date(String(row.last_run_at)) : null,
      nextRunAt: row.next_run_at ? new Date(String(row.next_run_at)) : null,
    };
  });
}

async function createOrMergeRun(
  input: CreateRunInput,
  deps: CreateRunDeps = {},
): Promise<CreateRunResult> {
  const now = input.now ?? new Date();
  const enqueueJob = deps.enqueueJob ?? defaultEnqueue;
  const updateJob = deps.updateJob ?? defaultUpdateJob;
  const targetIdsInput = normalizeIdList(input.targetConfigIds);
  const platformsInput = normalizePlatformList(input.platforms);
  const dueOnlyInput = Boolean(input.dueOnly);
  const kindInput: ScrapeKind | null = input.scrapeKind ?? null;
  const debounceSeconds =
    typeof input.debounceSeconds === "number" && input.debounceSeconds > 0
      ? Math.floor(input.debounceSeconds)
      : undefined;
  const debounce = debounceSeconds !== undefined;
  const targeted =
    targetIdsInput.length > 0 ||
    platformsInput.length > 0 ||
    dueOnlyInput ||
    kindInput !== null;
  const mergeMode = input.allowMerge ?? targeted;

  const client = await pool.connect();
  let resultRun: PublicRun;
  let jobId = "";
  let jobMessage: ScrapeRunQueueMessage | undefined;
  let createdNew = true;
  let batchTargets: string[] = targetIdsInput;
  let batchCount = targetIdsInput.length;

  try {
    await client.query("begin");
    await client.query("select pg_advisory_xact_lock(hashtext($1))", ["openeden:scrape-run-id"]);
    await client.query("select pg_advisory_xact_lock(hashtext($1))", [
      `openeden:scrape-create:${input.workspaceId}`,
    ]);

    const settingsRes = await client.query(
      "select * from workspace_settings where workspace_id = $1 limit 1",
      [input.workspaceId],
    );
    if (!settingsRes.rows[0]) throw new NotFoundError("Workspace not found or settings missing");
    const settings = mapSettingsRow(settingsRes.rows[0]);

    let connRes = await client.query(
      `select * from provider_connections
        where workspace_id = $1 and provider = 'apify'
        order by priority asc, created_at asc, id asc
        limit 1`,
      [input.workspaceId],
    );
    if (!connRes.rows[0]) {
      const demo = settings.demoMode || isDemoMode();
      await client.query(
        `insert into provider_connections
           (id, workspace_id, provider, label, status, last4, key_version, budget_cap_usd, actor_config, tested_at, created_at, updated_at)
         values ($1, $2, 'apify', 'Apify', $3, null, 1, $4, $5::jsonb, null, now(), now())
         on conflict (id) do nothing`,
        [
          `conn-${input.workspaceId}-apify`,
          input.workspaceId,
          demo ? "demo" : "connected",
          (settings.budgetCapUsd ?? 5).toFixed(4),
          JSON.stringify(settings.actorChoices ?? {}),
        ],
      );
      connRes = await client.query(
        `select * from provider_connections
          where workspace_id = $1 and provider = 'apify'
          order by priority asc, created_at asc, id asc
          limit 1`,
        [input.workspaceId],
      );
    }
    const connection = mapConnectionRow(connRes.rows[0]);
    const workspaceDemo = settings.demoMode || isDemoMode() || connection.status === "demo";
    if (settings.scrapingPaused && !workspaceDemo) {
      throw new ScrapingPausedError(settings.scrapingPauseReason);
    }

    const configs = await findConfigsForScope(client, input.workspaceId, settings, input.target);
    const overrides = normalizeActorOverrides({
      ...connection.actorConfig,
      ...settings.actorChoices,
    });

    const scopePlatforms = platformsInput.length
      ? platformsInput
      : targetIdsInput.length
        ? normalizePlatformList(
            configs
              .filter((config) => targetIdsInput.includes(config.configId))
              .map((config) => config.platform),
          )
        : [];

    const plan = buildRunPlan({
      configs,
      overrides,
      defaultMaxItems: settings.maxPostsPerRun,
      targetConfigIds: targetIdsInput.length ? targetIdsInput : undefined,
      dueOnly: dueOnlyInput,
      platforms: platformsInput.length ? platformsInput : undefined,
      scrapeKind: kindInput ?? undefined,
      now,
      caps: settings.scrapeCaps,
    });

    const hasPaidPlatform = plan.platforms.some((entry) => entry.platform !== "substack");
    const selectedAccountResult = hasPaidPlatform
      ? await selectApifyAccountForRun({
          workspaceId: input.workspaceId,
          requiredUsd: plan.reserveUsd,
          now,
          client,
        })
      : { account: null };
    const selectedAccount = selectedAccountResult.account;
    const executableConnectionId = selectedAccount?.id ?? connection.id;
    const executableAccountLabel = selectedAccount?.label ?? connection.label;
    const executableAccountLast4 = selectedAccount?.last4 ?? connection.last4;

    const checkBudget = async (reserveUsd: number): Promise<void> => {
      if (reserveUsd <= 0) return;
      const { start, end } = budgetWindow(now);
      const usedRes = await client.query(
        `select coalesce(sum(amount_usd), 0)::text as total
           from usage_events
          where workspace_id = $1 and created_at >= $2 and created_at < $3`,
        [input.workspaceId, start.toISOString(), end.toISOString()],
      );
      const usedUsd = Number(usedRes.rows[0]?.total ?? 0);
      const capUsd = await resolveWorkspaceMonthlyCapUsd(client, input.workspaceId);
      if (!withinBudget(usedUsd, reserveUsd, capUsd)) {
        throw new BudgetCapError(roundUsd(usedUsd, 6), capUsd, reserveUsd);
      }
      if (settings.dailyBudgetCapUsd !== null && settings.dailyBudgetCapUsd > 0) {
        const day = dailyBudgetWindow(now);
        const dailyRes = await client.query(
          `select coalesce(sum(amount_usd), 0)::text as total
             from usage_events
            where workspace_id = $1 and created_at >= $2 and created_at < $3`,
          [input.workspaceId, day.start.toISOString(), day.end.toISOString()],
        );
        const dailyUsed = Number(dailyRes.rows[0]?.total ?? 0);
        if (!withinBudget(dailyUsed, reserveUsd, settings.dailyBudgetCapUsd)) {
          throw new DailyBudgetCapError(
            roundUsd(dailyUsed, 6),
            settings.dailyBudgetCapUsd,
            reserveUsd,
          );
        }
      }
    };

    let mergedRow: Record<string, unknown> | null = null;

    if (mergeMode) {
      const queuedRes = await client.query(
        `select * from scrape_runs
          where workspace_id = $1 and status = 'queued'
          order by created_at asc, id asc`,
        [input.workspaceId],
      );
      const sortedScope = [...scopePlatforms].sort();
      mergedRow =
        (queuedRes.rows.find((row) => {
          const rowPlatforms = normalizePlatformList(parseJsonStringArray(row.platforms)).sort();
          const rowKind = row.scrape_kind ? (String(row.scrape_kind) as ScrapeKind) : null;
          return sameStringSet(rowPlatforms, sortedScope) && rowKind === kindInput;
        }) as Record<string, unknown> | undefined) ?? null;
    }

    if (mergedRow) {
      const existingTargets = parseJsonStringArray(mergedRow.target_config_ids);
      const mergedTargets =
        existingTargets.length || targetIdsInput.length
          ? normalizeIdList([...existingTargets, ...targetIdsInput])
          : [];
      const existingPlatforms = normalizePlatformList(parseJsonStringArray(mergedRow.platforms));
      const mergedPlatforms = existingPlatforms.length ? existingPlatforms : scopePlatforms;
      const mergedDueOnly = Boolean(mergedRow.due_only) || dueOnlyInput;
      const mergedKind = mergedRow.scrape_kind
        ? (String(mergedRow.scrape_kind) as ScrapeKind)
        : kindInput;
      const mergedPlan = buildRunPlan({
        configs,
        overrides,
        defaultMaxItems: settings.maxPostsPerRun,
        targetConfigIds: mergedTargets.length ? mergedTargets : undefined,
        dueOnly: mergedDueOnly,
        platforms: mergedPlatforms.length ? mergedPlatforms : undefined,
        scrapeKind: mergedKind ?? undefined,
        now,
        caps: settings.scrapeCaps,
      });
      if (mergedPlan.creatorsCount > 0) await checkBudget(mergedPlan.reserveUsd);

      const plannedPlatforms: Record<string, number> = {};
      for (const entry of mergedPlan.platforms) plannedPlatforms[entry.platform] = 0;

      const upd = await client.query(
        `update scrape_runs
            set target_config_ids = $1::jsonb,
                due_only = $2,
                platforms = $3::jsonb,
                scrape_kind = $4,
                creators = $5,
                posts_by_platform = $6::jsonb
          where id = $7
          returning *`,
        [
          JSON.stringify(mergedTargets),
          mergedDueOnly,
          JSON.stringify(mergedPlatforms),
          mergedKind,
          mergedPlan.creatorsCount,
          JSON.stringify(plannedPlatforms),
          String(mergedRow.id),
        ],
      );
      const runDbId = String(mergedRow.id);
      const jobRowId = mergedRow.job_id ? String(mergedRow.job_id) : "";
      batchTargets = mergedTargets;
      batchCount = mergedTargets.length || mergedPlan.creatorsCount;
      const platformForJob = input.platformKey ?? mergedPlatforms[0] ?? "all";
      const msg: ScrapeRunQueueMessage = {
        workspaceId: input.workspaceId,
        runId: runDbId,
      };
      if (input.requestedBy !== undefined) msg.requestedBy = input.requestedBy;
      if (mergedTargets.length) msg.targetConfigIds = mergedTargets;
      if (mergedPlatforms.length) msg.platforms = mergedPlatforms;
      if (mergedKind !== null) msg.scrapeKind = mergedKind;
      if (debounceSeconds !== undefined) {
        msg.debounce = true;
        msg.platform = platformForJob;
        msg.singletonKey = `ws:${input.workspaceId}:platform:${platformForJob}`;
        msg.startAfter = debounceSeconds;
        msg.batchCount = batchCount;
      } else if (targeted) {
        msg.batchCount = batchCount;
      }
      if (jobRowId) {
        await client.query(
          `update scrape_jobs
              set payload = coalesce(payload, '{}'::jsonb) || $1::jsonb,
                  updated_at = now()
            where id = $2`,
          [
            JSON.stringify({
              targetConfigIds: mergedTargets,
              platforms: mergedPlatforms,
              scrapeKind: mergedKind,
              dueOnly: mergedDueOnly,
              batchCount,
            }),
            jobRowId,
          ],
        );
      }
      await client.query("commit");
      resultRun = {
        ...mapRunRow(upd.rows[0]),
        accountLabel: executableAccountLabel,
        accountLast4: executableAccountLast4,
      };
      createdNew = false;
      jobMessage = msg;
      batchCount = batchCount || resultRun.creators;
    } else {
      const activeRes = await client.query(
        `select * from scrape_runs
          where workspace_id = $1 and status in ('queued', 'running')
          order by created_at desc limit 1`,
        [input.workspaceId],
      );
      if (activeRes.rows[0] && !mergeMode) throw new ActiveRunError(mapRunRow(activeRes.rows[0]));

      if (!mergeMode) {
        const activeCountRes = await client.query(
          "select count(*)::int as n from scrape_runs where workspace_id = $1 and status in ('queued', 'running')",
          [input.workspaceId],
        );
        if (Number(activeCountRes.rows[0]?.n ?? 0) >= MAX_WORKSPACE_CONCURRENT_RUNS) {
          throw new WorkspaceConcurrencyError(MAX_WORKSPACE_CONCURRENT_RUNS);
        }
      }

      if (plan.creatorsCount > 0) await checkBudget(plan.reserveUsd);

      const maxRes = await client.query(
        "select coalesce(max((substring(id from 5))::int), 0)::int as max from scrape_runs where id ~ '^RUN-[0-9]+$'",
      );
      const nextNumber = Number(maxRes.rows[0]?.max ?? 0) + 1;
      const runId = `RUN-${nextNumber}`;
      jobId = `job-${runId}-${Date.now().toString(36)}`;

      const plannedPlatforms: Record<string, number> = {};
      for (const entry of plan.platforms) plannedPlatforms[entry.platform] = 0;
      const initialSteps = STEP_NAMES.map((name) => ({ name, status: "pending" }));
      const initialLogs = [
        {
          at: now.toISOString(),
          level: "info",
          text: debounce
            ? `Queued ${input.trigger} micro-batch · starts in ~${debounceSeconds}s`
            : `Queued ${input.trigger} run · waiting for worker`,
        },
      ];
      const initialBatchCount = targetIdsInput.length || plan.creatorsCount;
      const runPlatforms = scopePlatforms;

      await client.query(
        `insert into scrape_jobs
           (id, workspace_id, connection_id, trigger, status, payload, idempotency_key, created_at, updated_at)
         values ($1, $2, $3, $4, 'queued', $5::jsonb, $6, $7, $7)`,
        [
          jobId,
          input.workspaceId,
          executableConnectionId,
          input.trigger,
          JSON.stringify({
            runId,
            trigger: input.trigger,
            targetConfigIds: targetIdsInput,
            platforms: runPlatforms,
            scrapeKind: kindInput,
            dueOnly: dueOnlyInput,
            batchCount: initialBatchCount,
            ...(input.target ? { target: input.target } : {}),
            ...(input.note ? { note: input.note } : {}),
          }),
          `scrape-run:${runId}`,
          now.toISOString(),
        ],
      );
      const insertRes = await client.query(
        `insert into scrape_runs
           (id, workspace_id, provider, connection_id, job_id, status, trigger, creators,
            posts_by_platform, cost_usd, reserved_usd, contributed_count, logs, steps,
            target_config_ids, due_only, platforms, scrape_kind, created_at)
         values ($1, $2, 'apify', $3, $4, 'queued', $5, $6, $7::jsonb, '0', '0', 0, $8::jsonb, $9::jsonb,
                 $10::jsonb, $11, $12::jsonb, $13, $14)
         returning *`,
        [
          runId,
          input.workspaceId,
          executableConnectionId,
          jobId,
          input.trigger,
          plan.creatorsCount,
          JSON.stringify(plannedPlatforms),
          JSON.stringify(initialLogs),
          JSON.stringify(initialSteps),
          JSON.stringify(targetIdsInput),
          dueOnlyInput,
          JSON.stringify(runPlatforms),
          kindInput,
          now.toISOString(),
        ],
      );
      if (input.note) {
        await client.query(
          "update scrape_runs set note = $1 where id = $2 and workspace_id = $3",
          [input.note, runId, input.workspaceId],
        );
      }
      await client.query("commit");
      resultRun = {
        ...mapRunRow(insertRes.rows[0]),
        ...(input.note ? { note: input.note } : {}),
        accountLabel: executableAccountLabel,
        accountLast4: executableAccountLast4,
      };
      batchTargets = targetIdsInput;
      batchCount = initialBatchCount;
      const platformForJob = input.platformKey ?? runPlatforms[0] ?? "all";
      const msg: ScrapeRunQueueMessage = {
        workspaceId: input.workspaceId,
        runId,
      };
      if (input.requestedBy !== undefined) msg.requestedBy = input.requestedBy;
      if (targetIdsInput.length) msg.targetConfigIds = targetIdsInput;
      if (runPlatforms.length) msg.platforms = runPlatforms;
      if (kindInput !== null) msg.scrapeKind = kindInput;
      if (debounceSeconds !== undefined) {
        msg.debounce = true;
        msg.platform = platformForJob;
        msg.singletonKey = `ws:${input.workspaceId}:platform:${platformForJob}`;
        msg.startAfter = debounceSeconds;
        msg.batchCount = batchCount;
      } else if (targeted) {
        msg.batchCount = batchCount;
      }
      jobMessage = msg;
    }  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  if (jobMessage) {
    const latestRes = await pool
      .query(
        "select target_config_ids, platforms, scrape_kind, creators from scrape_runs where id = $1 limit 1",
        [resultRun.id],
      )
      .catch(() => ({ rows: [] as Record<string, unknown>[] }));
    const latestRow = latestRes.rows[0];
    if (latestRow) {
      const latestTargets = parseJsonStringArray(latestRow.target_config_ids);
      if (latestTargets.length) {
        jobMessage.targetConfigIds = latestTargets;
        batchTargets = latestTargets;
      }
      const latestPlatforms = normalizePlatformList(parseJsonStringArray(latestRow.platforms));
      if (latestPlatforms.length) jobMessage.platforms = latestPlatforms;
      const latestKind = latestRow.scrape_kind
        ? (String(latestRow.scrape_kind) as ScrapeKind)
        : null;
      if (latestKind) jobMessage.scrapeKind = latestKind;
      const latestBatchCount = latestTargets.length || Number(latestRow.creators ?? 0);
      if (latestBatchCount > 0) batchCount = latestBatchCount;
      if (jobMessage.debounce) jobMessage.batchCount = batchCount;
      resultRun = {
        ...resultRun,
        targetConfigIds: latestTargets.length ? latestTargets : resultRun.targetConfigIds,
        platforms: latestPlatforms.length ? latestPlatforms : resultRun.platforms,
        scrapeKind: latestKind ?? resultRun.scrapeKind,
      };
    }
  }

  if (createdNew && jobMessage) {
    try {
      const bossJobId = await enqueueJob(jobMessage);
      if (bossJobId) {
        await pool.query("update scrape_jobs set boss_job_id = $1, updated_at = now() where id = $2", [
          bossJobId,
          jobId,
        ]);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not enqueue worker job";
      await pool
        .query(
          `update scrape_runs
              set status = 'failed',
                  error = $1,
                  finished_at = now(),
                  logs = logs || $2::jsonb
            where id = $3`,
          [
            `Could not enqueue worker job: ${message}`,
            JSON.stringify([
              {
                at: new Date().toISOString(),
                level: "error",
                text: `Could not enqueue worker job: ${message}`,
              },
            ]),
            resultRun.id,
          ],
        )
        .catch(() => undefined);
      await pool
        .query("update scrape_jobs set status = 'failed', updated_at = now() where id = $1", [jobId])
        .catch(() => undefined);
      throw err;
    }
  } else if (!createdNew && jobMessage && jobMessage.debounce && jobMessage.singletonKey) {
    try {
      await updateJob(jobMessage);
    } catch (err) {
      console.error(
        "[scrape-run] could not update debounced batch job:",
        err instanceof Error ? err.message : "unknown error",
      );
    }
  }

  return {
    run: resultRun,
    merged: !createdNew,
    targetConfigIds: batchTargets,
    batchCount: batchCount || resultRun.creators,
    startsInSeconds: debounceSeconds,
    jobMessage,
  };
}

/**
 * Create or merge a targeted run. Targeted auto-add / unscraped / due-only runs
 * append to an existing queued run for the same workspace+connection+platform/kind,
 * or create the next queued run while another run is running.
 */
export async function enqueueOrMergeTargetRun(
  input: CreateRunInput,
  deps: CreateRunDeps = {},
): Promise<CreateRunResult> {
  return createOrMergeRun({ ...input, allowMerge: input.allowMerge ?? true }, deps);
}

/**
 * Create a queued scrape run. Full-workspace manual duplicates keep ActiveRunError;
 * targeted runs merge cleanly under the workspace advisory lock.
 */
export async function createRunForWorkspace(
  input: CreateRunInput,
  deps: CreateRunDeps = {},
): Promise<PublicRun> {
  const result = await createOrMergeRun(input, deps);
  return result.run;
}
