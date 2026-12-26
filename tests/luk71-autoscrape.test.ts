import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { env } from "@/lib/env";
import { pool } from "@/lib/db";
import { buildRunPlan, estimatePlatformReserveUsd, type PlanConfigInput } from "@/lib/scraping/run-plan";
import { buildScrapeBatches } from "@/server/jobs/scrape-processor";
import {
  createCreatorForWorkspace,
  getCreatorsDirectoryData,
} from "@/server/creators/service";
import { createRunForWorkspace, getRun } from "@/server/scraping/run-service";
import { processScrapeRun } from "@/server/jobs/scrape-processor";
import { runScheduler } from "@/server/jobs/scheduler";
import { ActiveRunError } from "@/server/scraping/errors";
import type { ApifyClient, StartRunParams } from "@/lib/apify/client";
import type { AccountWatermarkState } from "@/server/scraping/watermarks";

let dbAvailable = false;
const probe = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 1500 });
try {
  await probe.connect();
  await probe.query("select target_config_ids, due_only, platforms, scrape_kind from scrape_runs limit 0");
  await probe.query("select scrape_caps from workspace_settings limit 0");
  dbAvailable = true;
} catch {
  dbAvailable = false;
} finally {
  await probe.end().catch(() => {});
}

const suffix = randomUUID().slice(0, 8);
const prefix = `luk71-${suffix}`;
const cleanupWorkspaces = new Set<string>();
const cleanupUsers = new Set<string>();
const cleanupCreators = new Set<string>();

async function insertWorkspace(demoMode = true) {
  const idSuffix = randomUUID().slice(0, 8);
  const workspaceId = `ws-${prefix}-${idSuffix}`;
  const userId = `usr-${prefix}-${idSuffix}`;
  cleanupWorkspaces.add(workspaceId);
  cleanupUsers.add(userId);
  await pool.query(
    `insert into users (id, name, email, email_verified, role, created_at, updated_at)
     values ($1, 'LUK71 Test', $2, true, 'admin', now(), now())`,
    [userId, `${prefix}-${idSuffix}@openeden.test`],
  );
  await pool.query(
    `insert into workspaces (id, name, slug, owner_id, onboarding_complete, created_at, updated_at)
     values ($1, 'LUK71 Test', $2, $3, true, now(), now())`,
    [workspaceId, `${prefix}-${idSuffix}`, userId],
  );
  await pool.query(
    `insert into workspace_settings
       (workspace_id, timezone, daily_time, max_posts_per_run, budget_cap_usd, demo_mode,
        contributor_opt_in, actor_choices, created_at, updated_at)
     values ($1, 'UTC', '06:00', 200, '5', $2, false, '{}'::jsonb, now(), now())`,
    [workspaceId, demoMode],
  );
  return { workspaceId, userId };
}

async function cleanup() {
  if (cleanupWorkspaces.size) {
    const wsIds = Array.from(cleanupWorkspaces);
    const accRes = await pool.query(
      `select id from creator_platform_accounts
        where id in (select account_id from tracking_configs where workspace_id = any($1::text[]))
           or creator_id = any($2::text[])`,
      [wsIds, Array.from(cleanupCreators)],
    );
    const accountIds = accRes.rows.map((row) => String(row.id));
    if (accountIds.length) {
      await pool.query(
        "delete from posts where account_id = any($1::text[]) or platform_post_id like $2",
        [accountIds, `${prefix}%`],
      );
    } else {
      await pool.query("delete from posts where platform_post_id like $1", [`${prefix}%`]);
    }
    for (const workspaceId of wsIds) {
      await pool.query("delete from usage_events where workspace_id = $1", [workspaceId]);
      await pool.query("delete from scrape_runs where workspace_id = $1", [workspaceId]);
      await pool.query("delete from scrape_jobs where workspace_id = $1", [workspaceId]);
      await pool.query("delete from tracking_configs where workspace_id = $1", [workspaceId]);
      await pool.query("delete from provider_connections where workspace_id = $1", [workspaceId]);
      await pool.query("delete from workspace_members where workspace_id = $1", [workspaceId]);
      await pool.query("delete from workspace_settings where workspace_id = $1", [workspaceId]);
      await pool.query("delete from workspaces where id = $1", [workspaceId]);
    }
    cleanupWorkspaces.clear();
  }
  if (cleanupCreators.size) {
    await pool.query("delete from creators where id = any($1::text[])", [Array.from(cleanupCreators)]);
    cleanupCreators.clear();
  }
  for (const userId of cleanupUsers) {
    await pool.query("delete from users where id = $1", [userId]);
  }
  cleanupUsers.clear();
}

async function createTrackedCreator(
  workspaceId: string,
  platform: string,
  handle: string,
  deps: Parameters<typeof createCreatorForWorkspace>[1],
  extra: Record<string, unknown> = {},
) {
  const created = await createCreatorForWorkspace(
    { workspaceId, platform, handle, syncMetadata: false, ...extra },
    deps,
  );
  cleanupCreators.add(created.creator.id);
  return created;
}

function config(overrides: Partial<PlanConfigInput> = {}): PlanConfigInput {
  return {
    configId: "tc-1",
    accountId: "acc-1",
    creatorId: "cr-1",
    platform: "x",
    handle: "creatorone",
    name: "Creator One",
    followers: 1000,
    medianViews: 500,
    maxItems: 200,
    enabled: true,
    ...overrides,
  };
}

function watermark(accountId: string, since?: Date): AccountWatermarkState {
  return {
    accountId,
    newestPostAt: null,
    newestPostId: null,
    lastScrapedAt: null,
    hasPosts: Boolean(since),
    since,
    seenPostIds: new Set(),
  };
}

afterEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await pool.end().catch(() => {});
});

describe("LUK-71 per-creator caps and reserve estimates", () => {
  it("scales estimatePlatformReserveUsd with actual backfill/ongoing caps and start fee", () => {
    // X: 0.01 base + 0.006 start + items * $0.30/1k
    expect(estimatePlatformReserveUsd("x", 1, 100)).toBe(0.05);
    expect(estimatePlatformReserveUsd("x", [{ maxItems: 100 }])).toBe(0.05);
    expect(estimatePlatformReserveUsd("x", [{ maxItems: 100 }, { maxItems: 50 }])).toBe(0.07);
    expect(estimatePlatformReserveUsd("x", 2, [100, 50])).toBe(0.07);
    // Ongoing X cap is 50, not 100.
    expect(estimatePlatformReserveUsd("x", 1, 50)).toBe(0.04);
    expect(estimatePlatformReserveUsd("x", 0)).toBe(0);
    expect(estimatePlatformReserveUsd("linkedin", [{ maxItems: 30 }])).toBe(0.07);
    expect(estimatePlatformReserveUsd("youtube", [{ maxItems: 50 }])).toBe(0.06);
  });

  it("splits backfill vs ongoing plans and enforces per-creator caps without Math.max inflation", () => {
    const backfill = buildRunPlan({
      configs: [
        config({ configId: "tc-big", accountId: "acc-big", handle: "big", maxItems: 1000 }),
        config({ configId: "tc-small", accountId: "acc-small", handle: "small", maxItems: 50 }),
      ],
      overrides: {},
    });
    expect(backfill.platforms).toHaveLength(1);
    expect(backfill.platforms[0].scrapeKind).toBe("backfill");
    expect(
      Object.fromEntries(backfill.platforms[0].targets.map((t) => [t.configId, t.maxItems])),
    ).toEqual({ "tc-big": 100, "tc-small": 50 });
    expect(backfill.reserveUsd).toBe(0.07);

    const batches = buildScrapeBatches(backfill.platforms, new Map(), {
      caps: undefined,
    });
    expect(batches).toHaveLength(2);
    const bigBatch = batches.find((batch) => batch.targets.some((t) => t.configId === "tc-big"));
    const smallBatch = batches.find((batch) => batch.targets.some((t) => t.configId === "tc-small"));
    expect(bigBatch?.maxItems).toBe(100);
    expect(bigBatch?.targets.map((t) => t.configId)).toEqual(["tc-big"]);
    expect(smallBatch?.maxItems).toBe(50);
    expect(smallBatch?.targets.map((t) => t.configId)).toEqual(["tc-small"]);

    const lastRunAt = new Date("2026-12-20T00:00:00Z");
    const ongoing = buildRunPlan({
      configs: [
        config({
          configId: "tc-big",
          accountId: "acc-big",
          handle: "big",
          maxItems: 1000,
          lastRunAt,
        }),
        config({
          configId: "tc-small",
          accountId: "acc-small",
          handle: "small",
          maxItems: 50,
          lastRunAt,
        }),
      ],
      overrides: {},
    });
    expect(ongoing.platforms).toHaveLength(1);
    expect(ongoing.platforms[0].scrapeKind).toBe("ongoing");
    expect(ongoing.platforms[0].targets.map((t) => t.maxItems)).toEqual([50, 50]);
    const ongoingBatches = buildScrapeBatches(
      ongoing.platforms,
      new Map([
        ["acc-big", watermark("acc-big", new Date("2026-12-25T00:00:00Z"))],
        ["acc-small", watermark("acc-small", new Date("2026-12-25T00:00:00Z"))],
      ]),
    );
    expect(ongoingBatches).toHaveLength(1);
    expect(ongoingBatches[0].maxItems).toBe(50);
    expect(ongoingBatches[0].targets).toHaveLength(2);
  });

  it("chunks sub-batches at the 100-post hard ceiling", () => {
    const plan = buildRunPlan({
      configs: [
        config({ configId: "tc-1", accountId: "acc-1", handle: "a1", maxItems: 50 }),
        config({ configId: "tc-2", accountId: "acc-2", handle: "a2", maxItems: 50 }),
        config({ configId: "tc-3", accountId: "acc-3", handle: "a3", maxItems: 50 }),
      ],
      overrides: {},
    });
    const batches = buildScrapeBatches(plan.platforms, new Map());
    expect(batches.map((b) => b.targets.length)).toEqual([2, 1]);
    for (const batch of batches) {
      expect(batch.maxItems * batch.targets.length).toBeLessThanOrEqual(100);
    }
  });

  it("supports scrapeCaps settings overrides", () => {
    const plan = buildRunPlan({
      configs: [config({ maxItems: 1000 })],
      overrides: {},
      caps: { backfill: { x: 25 }, ongoing: { x: 15 } },
    });
    expect(plan.platforms[0].targets[0].maxItems).toBe(25);
  });
});

describe.skipIf(!dbAvailable)("LUK-71 auto-scrape database flows", () => {
  it("coalesces 5 creators added within 60s into one debounced micro-batch job with all 5 target IDs", async () => {
    const { workspaceId } = await insertWorkspace(true);
    const enqueueCalls: unknown[] = [];
    const updateCalls: unknown[] = [];
    const deps = {
      enqueueJob: async (message: { runId: string; singletonKey?: string; startAfter?: number }) => {
        enqueueCalls.push(message);
        return "boss-job-luk71";
      },
      updateJob: async (message: unknown) => {
        updateCalls.push(message);
        return "boss-job-luk71";
      },
      now: new Date("2026-12-27T00:00:00.000Z"),
    };
    const configIds: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      const created = await createCreatorForWorkspace(
        {
          workspaceId,
          platform: "x",
          handle: `l71b${suffix.slice(0, 4)}_${index}`,
          autoScrape: true,
          syncMetadata: false,
        },
        deps,
      );
      expect(created.autoScrape?.queued).toBe(true);
      expect(created.autoScrape?.message).toContain("Queued (starts in ~60s)");
      configIds.push(created.trackingConfigId!);
      cleanupCreators.add(created.creator.id);
    }

    expect(enqueueCalls).toHaveLength(1);
    expect(updateCalls).toHaveLength(4);
    expect(enqueueCalls[0]).toMatchObject({
      singletonKey: `ws:${workspaceId}:platform:x`,
      startAfter: 60,
      targetConfigIds: [configIds[0]],
    });
    expect(updateCalls.at(-1)).toMatchObject({
      singletonKey: `ws:${workspaceId}:platform:x`,
      startAfter: 60,
      targetConfigIds: configIds,
      batchCount: 5,
    });

    const runs = await pool.query(
      "select id, status, creators, target_config_ids, platforms, scrape_kind from scrape_runs where workspace_id = $1 and status = 'queued'",
      [workspaceId],
    );
    expect(runs.rows).toHaveLength(1);
    expect(runs.rows[0].creators).toBe(5);
    expect(runs.rows[0].target_config_ids).toEqual(configIds);
    expect(runs.rows[0].platforms).toEqual(["x"]);
    expect(runs.rows[0].scrape_kind).toBe("backfill");

    const job = await pool.query(
      "select payload from scrape_jobs where workspace_id = $1 and payload->>'runId' = $2",
      [workspaceId, runs.rows[0].id],
    );
    expect(job.rows[0].payload.targetConfigIds).toEqual(configIds);
    expect(job.rows[0].payload.batchCount).toBe(5);

    const configs = await pool.query(
      "select next_run_at, last_run_at from tracking_configs where workspace_id = $1 and id = any($2::text[])",
      [workspaceId, configIds],
    );
    expect(configs.rows).toHaveLength(5);
    for (const row of configs.rows) {
      expect(row.last_run_at).toBeNull();
      expect(new Date(row.next_run_at).getTime()).toBe(deps.now.getTime());
    }
  });

  it("autoScrape: false creates the creator without queuing a paid run", async () => {
    const { workspaceId } = await insertWorkspace(true);
    const enqueue = vi.fn(async () => "should-not-enqueue");
    const created = await createCreatorForWorkspace(
      {
        workspaceId,
        platform: "x",
        handle: `l71n${suffix.slice(0, 5)}`,
        autoScrape: false,
        syncMetadata: false,
      },
      { enqueueJob: enqueue, updateJob: async () => null },
    );
    cleanupCreators.add(created.creator.id);
    expect(created.autoScrape?.queued).toBe(false);
    expect(enqueue).not.toHaveBeenCalled();
    const runs = await pool.query("select id from scrape_runs where workspace_id = $1", [workspaceId]);
    expect(runs.rows).toHaveLength(0);
    const config = await pool.query(
      "select next_run_at, last_run_at from tracking_configs where id = $1",
      [created.trackingConfigId],
    );
    expect(config.rows[0].last_run_at).toBeNull();
    expect(new Date(config.rows[0].next_run_at).getTime()).toBeGreaterThan(Date.now());

    const directory = await getCreatorsDirectoryData(workspaceId, { demoMode: true });
    const row = directory.creators.find((item) => item.id === created.creator.id);
    expect(row?.configId).toBe(created.trackingConfigId);
    expect(row?.lastRunAt).toBeNull();
    expect(row?.unscraped).toBe(true);
  });

  it("adds a creator while a run is running into the next queued run without ActiveRunError", async () => {
    const { workspaceId } = await insertWorkspace(true);
    const runningId = `RUN-900${Math.floor(Math.random() * 90 + 10)}${suffix.length}`;
    await pool.query(
      `insert into scrape_runs (id, workspace_id, provider, status, trigger, started_at)
       values ($1, $2, 'apify', 'running', 'manual', now())`,
      [runningId, workspaceId],
    );
    const enqueue = vi.fn(async () => "boss-job-next");
    const update = vi.fn(async () => "boss-job-next");
    const deps = { enqueueJob: enqueue, updateJob: update, now: new Date("2026-12-27T00:00:00Z") };
    const first = await createCreatorForWorkspace(
      {
        workspaceId,
        platform: "x",
        handle: `l71r${suffix.slice(0, 4)}a`,
        autoScrape: true,
        syncMetadata: false,
      },
      deps,
    );
    cleanupCreators.add(first.creator.id);
    const second = await createCreatorForWorkspace(
      {
        workspaceId,
        platform: "x",
        handle: `l71r${suffix.slice(0, 4)}b`,
        autoScrape: true,
        syncMetadata: false,
      },
      deps,
    );
    cleanupCreators.add(second.creator.id);
    expect(first.autoScrape?.queued).toBe(true);
    expect(second.autoScrape?.queued).toBe(true);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);

    const queued = await pool.query(
      "select id, status, target_config_ids, creators from scrape_runs where workspace_id = $1 and status = 'queued'",
      [workspaceId],
    );
    expect(queued.rows).toHaveLength(1);
    expect(queued.rows[0].target_config_ids).toEqual([
      first.trackingConfigId,
      second.trackingConfigId,
    ]);
    expect(queued.rows[0].creators).toBe(2);
    const running = await getRun(workspaceId, runningId);
    expect(running?.status).toBe("running");

    // Full-workspace manual duplicate clicks still keep ActiveRunError.
    await expect(
      createRunForWorkspace({ workspaceId, trigger: "manual" }, { enqueueJob: async () => null }),
    ).rejects.toBeInstanceOf(ActiveRunError);
  });

  it("leaves failed platform targets' last_run_at untouched and records target-level last_error", async () => {
    const { workspaceId } = await insertWorkspace(true);
    const xCreator = await createTrackedCreator(
      workspaceId,
      "x",
      `l71x${suffix.slice(0, 5)}`,
      { enqueueJob: async () => null, updateJob: async () => null },
      { autoScrape: false },
    );
    const liCreator = await createTrackedCreator(
      workspaceId,
      "linkedin",
      `l71li${suffix.slice(0, 5)}`,
      { enqueueJob: async () => null, updateJob: async () => null },
      { autoScrape: false },
    );

    const datasets = new Map<string, Record<string, unknown>[]>();
    const fakeClient: ApifyClient = {
      mode: "demo",
      async testConnection() {
        return { ok: true, username: "fake", plan: "fake" };
      },
      async startActorRun(params: StartRunParams) {
        if (params.actor.includes("linkedin")) {
          throw new Error("HTTP 502 LinkedIn actor start failed");
        }
        const id = `luk71fake-${randomUUID().slice(0, 6)}`;
        const datasetId = `ds-${id}`;
        const input = params.input as { urls?: string[] };
        const urls = Array.isArray(input.urls) ? input.urls : [];
        datasets.set(
          datasetId,
          urls.map((url, index) => ({
            id: `${prefix}-x-${index}`,
            handle: String(url).split("/").pop() ?? "",
            authorName: "X Creator",
            createdAt: "2026-12-26T18:00:00.000Z",
            text: "new x post",
            views: 100,
            likes: 10,
            replies: 1,
            reposts: 0,
            quotes: 0,
            bookmarks: 0,
          })),
        );
        return { id, status: "SUCCEEDED", datasetId, usageTotalUsd: 0 };
      },
      async getRun(runId: string) {
        return { id: runId, status: "SUCCEEDED", usageTotalUsd: 0 };
      },
      async fetchDatasetItems(datasetId: string) {
        return datasets.get(datasetId) ?? [];
      },
    };

    const fixedNow = new Date("2026-12-27T01:00:00.000Z");
    const run = await createRunForWorkspace(
      { workspaceId, trigger: "manual", now: fixedNow },
      { enqueueJob: async () => "job-luk71-partial" },
    );
    const result = await processScrapeRun(
      { workspaceId, runId: run.id },
      {
        apifyClient: fakeClient,
        now: () => fixedNow,
        sleep: async () => undefined,
        skipReenqueue: true,
        useClientDataset: true,
      },
    );
    expect(result.status).toBe("partial");

    const storedX = await pool.query(
      "select last_run_at, last_error from tracking_configs where id = $1",
      [xCreator.trackingConfigId],
    );
    expect(storedX.rows[0].last_run_at).not.toBeNull();
    expect(storedX.rows[0].last_error).toBeNull();
    const storedLi = await pool.query(
      "select last_run_at, last_error from tracking_configs where id = $1",
      [liCreator.trackingConfigId],
    );
    expect(storedLi.rows[0].last_run_at).toBeNull();
    expect(String(storedLi.rows[0].last_error)).toMatch(/LinkedIn actor start failed|HTTP 502/);
  });

  it("scheduler targets only due creators and only advances their next_run_at", async () => {
    const { workspaceId } = await insertWorkspace(true);
    const due = await createTrackedCreator(
      workspaceId,
      "x",
      `l71d${suffix.slice(0, 5)}`,
      { enqueueJob: async () => null, updateJob: async () => null },
      { autoScrape: false },
    );
    const future = await createTrackedCreator(
      workspaceId,
      "x",
      `l71f${suffix.slice(0, 5)}`,
      { enqueueJob: async () => null, updateJob: async () => null },
      { autoScrape: false },
    );
    const now = new Date("2026-12-27T06:00:00.000Z");
    const futureAt = new Date("2026-12-28T06:00:00.000Z");
    await pool.query(
      "update tracking_configs set next_run_at = $1, last_run_at = null where id = $2",
      ["2026-12-26T06:00:00.000Z", due.trackingConfigId],
    );
    await pool.query("update tracking_configs set next_run_at = $1 where id = $2", [
      futureAt.toISOString(),
      future.trackingConfigId,
    ]);

    const summary = await runScheduler({
      workspaceId,
      now,
      enqueueJob: async () => "job-luk71-sched",
    });
    expect(summary.queued).toHaveLength(1);
    const runs = await pool.query(
      "select id, target_config_ids, due_only from scrape_runs where workspace_id = $1",
      [workspaceId],
    );
    expect(runs.rows).toHaveLength(1);
    expect(runs.rows[0].target_config_ids).toEqual([due.trackingConfigId]);
    expect(runs.rows[0].due_only).toBe(true);

    const dueAfter = await pool.query(
      "select next_run_at, last_run_at from tracking_configs where id = $1",
      [due.trackingConfigId],
    );
    expect(dueAfter.rows[0].last_run_at).toBeNull();
    expect(new Date(dueAfter.rows[0].next_run_at).getTime()).toBeGreaterThan(now.getTime());
    const futureAfter = await pool.query(
      "select next_run_at from tracking_configs where id = $1",
      [future.trackingConfigId],
    );
    expect(new Date(futureAfter.rows[0].next_run_at).toISOString()).toBe(futureAt.toISOString());

    const processed = await processScrapeRun(
      { workspaceId, runId: String(runs.rows[0].id) },
      {
        now: () => new Date(now.getTime() + 60_000),
        sleep: async () => undefined,
        skipReenqueue: true,
      },
    );
    expect(["succeeded", "partial"]).toContain(processed.status);
    const dueDone = await pool.query(
      "select last_run_at from tracking_configs where id = $1",
      [due.trackingConfigId],
    );
    expect(dueDone.rows[0].last_run_at).not.toBeNull();
    const futureDone = await pool.query(
      "select last_run_at from tracking_configs where id = $1",
      [future.trackingConfigId],
    );
    expect(futureDone.rows[0].last_run_at).toBeNull();
  });

  it("Demo Mode makes zero external network calls for auto-add + demo scrape", async () => {
    const { workspaceId } = await insertWorkspace(true);
    const fetchSpy = vi.fn(async () => {
      throw new Error("external network forbidden in Demo Mode");
    });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    try {
      const created = await createCreatorForWorkspace(
        {
          workspaceId,
          platform: "youtube",
          handle: `l71yt${suffix.slice(0, 5)}`,
          autoScrape: true,
          syncMetadata: true,
        },
        {
          enqueueJob: async () => "job-luk71-demo",
          updateJob: async () => null,
          now: new Date("2026-12-27T00:00:00Z"),
        },
      );
      cleanupCreators.add(created.creator.id);
      expect(created.autoScrape?.queued).toBe(true);
      expect(created.autoScrape?.demoMode).toBe(true);
      expect(created.autoScrape?.message).toContain("Queued (starts in ~60s)");
      expect(fetchSpy).not.toHaveBeenCalled();

      const runs = await pool.query(
        "select id from scrape_runs where workspace_id = $1 and status = 'queued'",
        [workspaceId],
      );
      expect(runs.rows).toHaveLength(1);
      const result = await processScrapeRun(
        { workspaceId, runId: runs.rows[0].id },
        {
          now: () => new Date("2026-12-27T01:00:00Z"),
          sleep: async () => undefined,
          skipReenqueue: true,
        },
      );
      expect(["succeeded", "partial"]).toContain(result.status);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
