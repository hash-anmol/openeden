import { pool } from "@/lib/db";
import { isDemoMode } from "@/lib/env";
import { normalizeActorOverrides, buildRunPlan, type PlanConfigInput } from "@/lib/scraping/run-plan";
import { budgetWindow, roundUsd, withinBudget } from "@/lib/scraping/budget-math";
import { MAX_WORKSPACE_CONCURRENT_RUNS, STEP_NAMES } from "@/lib/scraping/constants";
import type { PublicRun, RunTrigger } from "@/lib/scraping/types";
import { QUEUE, enqueue } from "@/server/jobs/queue";
import { ActiveRunError, BudgetCapError, NotFoundError, WorkspaceConcurrencyError } from "./errors";
import { mapConnectionRow, mapRunRow } from "./mappers";
import { mapSettingsRow } from "./settings";

export interface CreateRunTarget {
  type: "workspace" | "creator";
  creatorId?: string;
  handle?: string;
  platform?: string;
}

export interface CreateRunInput {
  workspaceId: string;
  trigger: RunTrigger;
  requestedBy?: string;
  now?: Date;
  target?: CreateRunTarget;
  note?: string;
}

export interface ScrapeRunQueueMessage {
  workspaceId: string;
  runId: string;
  requestedBy?: string;
}

export interface CreateRunDeps {
  enqueueJob?: (data: ScrapeRunQueueMessage) => Promise<string | null>;
}

export async function listRuns(workspaceId: string, limit = 25): Promise<PublicRun[]> {
  const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)));
  const res = await pool.query(
    `select * from scrape_runs
      where workspace_id = $1
      order by coalesce(started_at, created_at) desc, created_at desc, id desc
      limit $2`,
    [workspaceId, safeLimit],
  );
  return res.rows.map(mapRunRow);
}

export async function getRun(workspaceId: string, runId: string): Promise<PublicRun | null> {
  const res = await pool.query(
    "select * from scrape_runs where id = $1 and workspace_id = $2 limit 1",
    [runId, workspaceId],
  );
  return res.rows[0] ? mapRunRow(res.rows[0]) : null;
}

async function defaultEnqueue(data: ScrapeRunQueueMessage): Promise<string | null> {
  return enqueue(QUEUE.SCRAPE_RUN, data, { singletonKey: `scrape:${data.runId}` });
}

/**
 * Create a queued scrape run with:
 * - per-workspace advisory lock (double-click safety)
 * - one active run per connection guard
 * - workspace concurrency limit
 * - budget preflight (authoritative hold is still reserved under lock by the worker)
 * - pg-boss enqueue after commit
 */
export async function createRunForWorkspace(
  input: CreateRunInput,
  deps: CreateRunDeps = {},
): Promise<PublicRun> {
  const now = input.now ?? new Date();
  const enqueueJob = deps.enqueueJob ?? defaultEnqueue;
  const client = await pool.connect();
  let createdRun: PublicRun;
  let jobId = "";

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
      "select * from provider_connections where workspace_id = $1 and provider = 'apify' limit 1",
      [input.workspaceId],
    );
    if (!connRes.rows[0]) {
      const demo = settings.demoMode || isDemoMode();
      await client.query(
        `insert into provider_connections
           (id, workspace_id, provider, label, status, last4, key_version, budget_cap_usd, actor_config, tested_at, created_at, updated_at)
         values ($1, $2, 'apify', 'Apify', $3, null, 1, $4, $5::jsonb, null, now(), now())
         on conflict (workspace_id, provider) do nothing`,
        [
          `conn-${input.workspaceId}-apify`,
          input.workspaceId,
          demo ? "demo" : "connected",
          (settings.budgetCapUsd ?? 5).toFixed(4),
          JSON.stringify(settings.actorChoices ?? {}),
        ],
      );
      connRes = await client.query(
        "select * from provider_connections where workspace_id = $1 and provider = 'apify' limit 1",
        [input.workspaceId],
      );
    }
    const connection = mapConnectionRow(connRes.rows[0]);

    const configParams: unknown[] = [input.workspaceId];
    const targetFilter =
      input.target?.type === "creator" && input.target.creatorId
        ? (configParams.push(input.target.creatorId), " and a.creator_id = $2")
        : "";
    const configRes = await client.query(
      `select tc.id as config_id, tc.account_id, tc.platform, tc.target_handle, tc.max_items, tc.enabled,
              a.creator_id, a.handle as account_handle, a.followers, a.median_views,
              a.enabled as account_enabled,
              c.name as creator_name, c.bio, c.avatar_url
         from tracking_configs tc
         left join creator_platform_accounts a on a.id = tc.account_id
         left join creators c on c.id = a.creator_id
        where tc.workspace_id = $1${targetFilter}`,
      configParams,
    );
    const configs: PlanConfigInput[] = configRes.rows.map((row) => {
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
        medianViews: row.median_views === null || row.median_views === undefined ? null : Number(row.median_views),
        maxItems: Number(row.max_items ?? settings.maxPostsPerRun),
        enabled: Boolean(row.enabled) && accountEnabled && Boolean(row.account_id),
      };
    });
    const overrides = normalizeActorOverrides({
      ...connection.actorConfig,
      ...settings.actorChoices,
    });
    const plan = buildRunPlan({ configs, overrides, defaultMaxItems: settings.maxPostsPerRun });

    const activeRes = await client.query(
      `select * from scrape_runs
        where workspace_id = $1 and connection_id = $2 and status in ('queued', 'running')
        order by created_at desc limit 1`,
      [input.workspaceId, connection.id],
    );
    if (activeRes.rows[0]) throw new ActiveRunError(mapRunRow(activeRes.rows[0]));

    const activeCountRes = await client.query(
      "select count(*)::int as n from scrape_runs where workspace_id = $1 and status in ('queued', 'running')",
      [input.workspaceId],
    );
    if (Number(activeCountRes.rows[0]?.n ?? 0) >= MAX_WORKSPACE_CONCURRENT_RUNS) {
      throw new WorkspaceConcurrencyError(MAX_WORKSPACE_CONCURRENT_RUNS);
    }

    if (plan.creatorsCount > 0) {
      const { start, end } = budgetWindow(now);
      const usedRes = await client.query(
        `select coalesce(sum(amount_usd), 0)::text as total
           from usage_events
          where workspace_id = $1 and created_at >= $2 and created_at < $3`,
        [input.workspaceId, start.toISOString(), end.toISOString()],
      );
      const usedUsd = Number(usedRes.rows[0]?.total ?? 0);
      const capUsd = connection.budgetCapUsd ?? settings.budgetCapUsd;
      if (!withinBudget(usedUsd, plan.reserveUsd, capUsd)) {
        throw new BudgetCapError(roundUsd(usedUsd, 6), capUsd, plan.reserveUsd);
      }
    }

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
        text: `Queued ${input.trigger} run · waiting for worker`,
      },
    ];

    await client.query(
      `insert into scrape_jobs
         (id, workspace_id, connection_id, trigger, status, payload, idempotency_key, created_at, updated_at)
       values ($1, $2, $3, $4, 'queued', $5::jsonb, $6, $7, $7)`,
      [
        jobId,
        input.workspaceId,
        connection.id,
        input.trigger,
        JSON.stringify({
          runId,
          trigger: input.trigger,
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
          posts_by_platform, cost_usd, reserved_usd, contributed_count, logs, steps, created_at)
       values ($1, $2, 'apify', $3, $4, 'queued', $5, $6, $7::jsonb, '0', '0', 0, $8::jsonb, $9::jsonb, $10)
       returning *`,
      [
        runId,
        input.workspaceId,
        connection.id,
        jobId,
        input.trigger,
        plan.creatorsCount,
        JSON.stringify(plannedPlatforms),
        JSON.stringify(initialLogs),
        JSON.stringify(initialSteps),
        now.toISOString(),
      ],
    );
    createdRun = mapRunRow(insertRes.rows[0]);
    if (input.note) {
      await client.query("update scrape_runs set note = $1 where id = $2 and workspace_id = $3", [
        input.note,
        runId,
        input.workspaceId,
      ]);
      createdRun = { ...createdRun, note: input.note };
    }
    await client.query("commit");
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  try {
    const bossJobId = await enqueueJob({
      workspaceId: input.workspaceId,
      runId: createdRun.id,
      requestedBy: input.requestedBy,
    });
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
          createdRun.id,
        ],
      )
      .catch(() => undefined);
    await pool
      .query("update scrape_jobs set status = 'failed', updated_at = now() where id = $1", [jobId])
      .catch(() => undefined);
    throw err;
  }

  return createdRun;
}
