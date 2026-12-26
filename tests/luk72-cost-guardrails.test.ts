import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "pg";

const envState = vi.hoisted(() => ({ demoMode: false }));
vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return { ...actual, isDemoMode: () => envState.demoMode };
});

import { env } from "@/lib/env";
import { pool } from "@/lib/db";
import type { ApifyClient, StartRunParams } from "@/lib/apify/client";
import type { NormalizedDatasetItem } from "@/lib/adapters/types";
import {
  computeNextRunAt,
  inactivityBackoffDays,
  nextRunAtForCadence,
  normalizeCadence,
} from "@/lib/scraping/cadence";
import {
  computeRetryBackoffMs,
  classifyScrapeError,
  planScrapeFailure,
} from "@/lib/scraping/error-classify";
import {
  cacheFreshnessCutoff,
  isCacheEntryFresh,
  normalizeCacheHandle,
} from "@/lib/scraping/cache-dedup";
import {
  CIRCUIT_BREAKER_COOLDOWN_MS,
  CIRCUIT_BREAKER_ERROR_THRESHOLD,
  DEFAULT_CACHE_DEDUP_TTL_HOURS,
  RETRY_BACKOFF_BASE_MS,
  TRANSIENT_RETRY_LIMIT,
} from "@/lib/scraping/constants";
import { dailyBudgetWindow } from "@/lib/scraping/budget-math";
import {
  createCreatorForWorkspace,
  retryCreatorDeadLetter,
  updateCreatorTracking,
} from "@/server/creators/service";
import { getCreatorTrackingStatus } from "@/lib/creators/status";
import { createRunForWorkspace } from "@/server/scraping/run-service";
import { processScrapeRun } from "@/server/jobs/scrape-processor";
import { runScheduler } from "@/server/jobs/scheduler";
import { upsertNormalizedItems } from "@/server/scraping/post-upsert";
import {
  DailyBudgetCapError,
  ScrapingPausedError,
} from "@/server/scraping/errors";
import {
  getScrapingGuardrails,
  getProjectedBackfillPreview,
} from "@/server/scraping/guardrails";
import {
  isPlatformCircuitOpen,
  recordPlatformTransientFailure,
  resetPlatformCircuit,
  toCircuitBreakerView,
} from "@/server/scraping/circuit-breaker";
import {
  applyScrapeFailure,
  applyScrapeSuccess,
} from "@/server/scraping/scheduling";
import { updateWorkspaceSettings } from "@/server/settings/service";
import { SettingsValidationError } from "@/server/settings/rules";

let dbAvailable = false;
const probe = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 1500 });
try {
  await probe.connect();
  await probe.query("select pin_active from tracking_configs limit 0");
  await probe.query("select daily_budget_cap_usd, scraping_paused, cache_dedup_ttl_hours from workspace_settings limit 0");
  await probe.query("select 1 from platform_circuit_breakers limit 0");
  dbAvailable = true;
} catch {
  dbAvailable = false;
} finally {
  await probe.end().catch(() => {});
}

const suffix = randomUUID().slice(0, 8);
const s4 = suffix.slice(0, 4);
const h = (tag: string) => `${tag}_${s4}`;
const prefix = `luk72-${suffix}`;
const cleanupWorkspaces = new Set<string>();
const cleanupUsers = new Set<string>();
const cleanupCreators = new Set<string>();

function xItem(input: {
  handle: string;
  platformPostId: string;
  text?: string;
  postedAt?: string;
  views?: number;
}): NormalizedDatasetItem {
  return {
    creator: {
      handle: input.handle,
      name: `Creator ${input.handle}`,
      bio: "bio",
      followers: 1000,
      profileUrl: `https://x.com/${input.handle}`,
      verified: false,
    },
    account: {
      platform: "x",
      handle: input.handle,
      platformUserId: input.handle,
      profileUrl: `https://x.com/${input.handle}`,
      followers: 1000,
      verified: false,
    },
    post: {
      platform: "x",
      platformPostId: input.platformPostId,
      url: `https://x.com/${input.handle}/status/${input.platformPostId}`,
      kind: "post",
      text: input.text ?? "Post text",
      postedAt: input.postedAt ?? "2026-12-26T18:00:00.000Z",
      views: input.views ?? 100,
      likes: 10,
    },
    metrics: {
      views: input.views ?? 100,
      likes: 10,
      replies: 1,
      comments: 1,
      reposts: 0,
      quotes: 0,
      bookmarks: 0,
      shares: 0,
      saves: 0,
    },
    warnings: [],
  };
}

async function insertWorkspace(options: { demoMode?: boolean; name?: string } = {}) {
  const demoMode = options.demoMode ?? false;
  const idSuffix = randomUUID().slice(0, 8);
  const workspaceId = `ws-${prefix}-${idSuffix}`;
  const userId = `usr-${prefix}-${idSuffix}`;
  cleanupWorkspaces.add(workspaceId);
  cleanupUsers.add(userId);
  await pool.query(
    `insert into users (id, name, email, email_verified, role, created_at, updated_at)
     values ($1, 'LUK72 Test', $2, true, 'admin', now(), now())`,
    [userId, `${prefix}-${idSuffix}@openeden.test`],
  );
  await pool.query(
    `insert into workspaces (id, name, slug, owner_id, onboarding_complete, created_at, updated_at)
     values ($1, $2, $3, $4, true, now(), now())`,
    [workspaceId, options.name ?? "LUK72 Test", `${prefix}-${idSuffix}`, userId],
  );
  await pool.query(
    `insert into workspace_settings
       (workspace_id, timezone, daily_time, max_posts_per_run, budget_cap_usd, demo_mode,
        contributor_opt_in, actor_choices, created_at, updated_at)
     values ($1, 'UTC', '06:00', 50, '5', $2, false, '{}'::jsonb, now(), now())`,
    [workspaceId, demoMode],
  );
  await pool.query(
    `insert into provider_connections
       (id, workspace_id, provider, label, status, last4, key_version, budget_cap_usd, actor_config, created_at, updated_at)
     values ($1, $2, 'apify', 'Apify test', $3, null, 1, '5', '{}'::jsonb, now(), now())`,
    [`conn-${workspaceId}-apify`, workspaceId, demoMode ? "demo" : "connected"],
  );
  return { workspaceId, userId };
}

async function createTracked(
  workspaceId: string,
  options: {
    platform?: string;
    handle?: string;
    frequency?: string;
    maxPosts?: number;
    pinActive?: boolean;
    autoScrape?: boolean;
    enqueueJob?: (message: unknown) => Promise<string | null>;
    now?: Date;
  } = {},
) {
  const platform = options.platform ?? "x";
  const handle = options.handle ?? `l72_${randomUUID().slice(0, 6)}`;
  const created = await createCreatorForWorkspace(
    {
      workspaceId,
      platform,
      handle,
      syncMetadata: false,
      autoScrape: options.autoScrape ?? false,
      frequency: options.frequency ?? "Daily",
      maxPosts: options.maxPosts ?? 50,
      pinActive: options.pinActive ?? false,
      track: true,
    },
    {
      enqueueJob: options.enqueueJob ?? (async () => "job-luk72"),
      updateJob: async () => "job-luk72",
      now: options.now,
    },
  );
  cleanupCreators.add(created.creator.id);
  return created;
}

async function getConfig(configId: string) {
  const res = await pool.query("select * from tracking_configs where id = $1", [configId]);
  return res.rows[0] as Record<string, unknown>;
}

async function insertFreshPost(input: {
  creatorId: string;
  accountId: string;
  platform?: string;
  platformPostId?: string;
  origin?: string;
  seenAt?: Date;
}) {
  const platform = input.platform ?? "x";
  const postId = input.platformPostId ?? `${prefix}-post-${randomUUID().slice(0, 8)}`;
  const seenAt = (input.seenAt ?? new Date()).toISOString();
  await pool.query(
    `insert into posts
       (id, creator_id, account_id, platform, platform_post_id, url, kind, creator_name, text,
        posted_at, first_seen_at, last_seen_at, origin, created_at)
     values ($1, $2, $3, $4, $5, $6, 'post', 'LUK72', 'cached text', now(), $7, $7, $8, now())`,
    [
      `luk72-${suffix}-postrow-${randomUUID().slice(0, 8)}`,
      input.creatorId,
      input.accountId,
      platform,
      postId,
      `https://x.com/${platform}/status/${postId}`,
      seenAt,
      input.origin ?? "local",
    ],
  );
  return postId;
}

function fakeClient(datasetItems: Record<string, unknown>[] = []): ApifyClient & {
  starts: StartRunParams[];
} {
  const starts: StartRunParams[] = [];
  const datasets = new Map<string, Record<string, unknown>[]>();
  let counter = 0;
  return {
    mode: "demo",
    starts,
    async testConnection() {
      return { ok: true, username: "fake", plan: "fake" };
    },
    async startActorRun(params: StartRunParams) {
      counter += 1;
      starts.push(params);
      const id = `luk72-fake-${counter}`;
      const datasetId = `ds-${id}`;
      datasets.set(datasetId, datasetItems);
      return { id, status: "SUCCEEDED", datasetId, usageTotalUsd: 0.01 };
    },
    async getRun(runId: string) {
      return { id: runId, status: "SUCCEEDED", usageTotalUsd: 0.01 };
    },
    async fetchDatasetItems(datasetId: string) {
      return datasets.get(datasetId) ?? [];
    },
  };
}

async function cleanup() {
  if (cleanupWorkspaces.size) {
    const wsIds = Array.from(cleanupWorkspaces);
    await pool.query("delete from posts where platform_post_id like $1", [`${prefix}%`]);
    for (const workspaceId of wsIds) {
      await pool.query("delete from platform_circuit_breakers where workspace_id = $1", [workspaceId]);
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
    await pool.query("delete from posts where platform_post_id like $1", [`${prefix}%`]);
    await pool.query("delete from creators where id = any($1::text[])", [Array.from(cleanupCreators)]);
    cleanupCreators.clear();
  }
  for (const userId of cleanupUsers) {
    await pool.query("delete from users where id = $1", [userId]);
  }
  cleanupUsers.clear();
}

afterEach(async () => {
  envState.demoMode = false;
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await pool.end().catch(() => {});
});

describe("LUK-72 cadence, backoff and error classification (pure)", () => {
  it("normalizes cadences and computes distinct per-creator next run times", () => {
    expect(normalizeCadence("Every 12h")).toBe("Every 12h");
    expect(normalizeCadence("12h")).toBe("Every 12h");
    expect(normalizeCadence("weekly")).toBe("Weekly");
    expect(normalizeCadence("garbage")).toBe("Daily");
    const now = new Date("2026-12-27T10:00:00.000Z");
    const every12 = nextRunAtForCadence("Every 12h", "06:00", "UTC", now);
    const daily = nextRunAtForCadence("Daily", "06:00", "UTC", now);
    const weekly = nextRunAtForCadence("Weekly", "06:00", "UTC", now);
    expect(every12.toISOString()).toBe("2026-12-27T22:00:00.000Z");
    expect(daily.toISOString()).toBe("2026-12-28T06:00:00.000Z");
    expect(weekly.toISOString()).toBe("2027-01-03T10:00:00.000Z");
    expect(new Set([every12.getTime(), daily.getTime(), weekly.getTime()]).size).toBe(3);
  });

  it("backs off 3d -> 7d -> 14d -> 30d -> 30d and honors pin active", () => {
    const from = new Date("2026-12-27T06:00:00.000Z");
    const days = [1, 2, 3, 4, 5, 9].map((n) => inactivityBackoffDays(n));
    expect(days).toEqual([3, 7, 14, 30, 30, 30]);
    expect(inactivityBackoffDays(0)).toBeNull();
    for (const [runCount, expectedDays] of [
      [1, 3],
      [2, 7],
      [3, 14],
      [4, 30],
      [6, 30],
    ] as const) {
      const next = computeNextRunAt({
        cadence: "Daily",
        dailyTime: "06:00",
        timezone: "UTC",
        from,
        consecutiveEmptyRuns: runCount,
      });
      expect(next.getTime()).toBe(from.getTime() + expectedDays * 86400000);
    }
    const pinned = computeNextRunAt({
      cadence: "Daily",
      dailyTime: "06:00",
      timezone: "UTC",
      from,
      consecutiveEmptyRuns: 5,
      pinActive: true,
    });
    expect(pinned.toISOString()).toBe(nextRunAtForCadence("Daily", "06:00", "UTC", from).toISOString());
  });

  it("classifies permanent vs transient errors with zero permanent retries and exponential transient backoff", () => {
    for (const sample of [
      "HTTP 404 not found",
      "account is private",
      "post was deleted",
      "invalid_handle supplied",
      "account suspended",
      "HTTP 401 unauthorized",
      "HTTP 403 forbidden",
    ]) {
      expect(classifyScrapeError(sample).kind).toBe("permanent");
    }
    expect(classifyScrapeError("account is private").code).toBe("private");
    expect(classifyScrapeError("post was deleted").code).toBe("deleted");
    expect(classifyScrapeError("HTTP 404").code).toBe("not_found");
    expect(classifyScrapeError("invalid_handle").code).toBe("invalid_handle");
    expect(classifyScrapeError("account suspended").code).toBe("suspended");
    expect(classifyScrapeError("HTTP 401").code).toBe("auth");
    for (const sample of [
      "HTTP 429 rate limited",
      "HTTP 503 service unavailable",
      "fetch failed ECONNRESET",
      "request timed out",
    ]) {
      expect(classifyScrapeError(sample).kind).toBe("transient");
    }
    const now = new Date("2026-12-27T00:00:00.000Z");
    const permanent = planScrapeFailure({
      error: "HTTP 404 not found",
      priorRetries: 0,
      now,
    });
    expect(permanent).toMatchObject({ kind: "permanent", retry: false, deadLetter: true, delayMs: 0 });
    expect(permanent.nextRetryAt).toBeNull();
    expect(computeRetryBackoffMs(1)).toBe(RETRY_BACKOFF_BASE_MS);
    expect(computeRetryBackoffMs(2)).toBe(RETRY_BACKOFF_BASE_MS * 2);
    expect(computeRetryBackoffMs(3)).toBe(RETRY_BACKOFF_BASE_MS * 4);
    const first = planScrapeFailure({ error: "HTTP 429", priorRetries: 0, now });
    expect(first).toMatchObject({ kind: "transient", retry: true, deadLetter: false, attempt: 1 });
    expect(first.nextRetryAt?.toISOString()).toBe(
      new Date(now.getTime() + RETRY_BACKOFF_BASE_MS).toISOString(),
    );
    const second = planScrapeFailure({ error: "HTTP 429", priorRetries: 1, now });
    expect(second.nextRetryAt?.toISOString()).toBe(
      new Date(now.getTime() + RETRY_BACKOFF_BASE_MS * 2).toISOString(),
    );
    const exhausted = planScrapeFailure({
      error: "HTTP 429",
      priorRetries: TRANSIENT_RETRY_LIMIT,
      now,
    });
    expect(exhausted).toMatchObject({ retry: false, deadLetter: true, nextRetryAt: null });
  });

  it("checks cache TTL freshness and handle normalization", () => {
    const now = new Date("2026-12-27T12:00:00.000Z");
    expect(normalizeCacheHandle("  @Creator_Alias/ ")).toBe("creator_alias");
    expect(normalizeCacheHandle("https://x.com/Creator_Alias")).toBe("creator_alias");
    expect(isCacheEntryFresh({ lastSeenAt: "2026-12-27T00:00:00.000Z", now, ttlHours: 24 })).toBe(true);
    expect(isCacheEntryFresh({ lastSeenAt: "2026-12-25T00:00:00.000Z", now, ttlHours: 24 })).toBe(false);
    expect(isCacheEntryFresh({ lastSeenAt: now, now, ttlHours: 0 })).toBe(false);
    expect(cacheFreshnessCutoff(now, 24).toISOString()).toBe("2026-12-26T12:00:00.000Z");
    expect(DEFAULT_CACHE_DEDUP_TTL_HOURS).toBe(24);
  });

  it("uses a UTC calendar day window for the daily budget cap", () => {
    const day = dailyBudgetWindow(new Date("2026-12-27T23:59:59.000Z"));
    expect(day.start.toISOString()).toBe("2026-12-27T00:00:00.000Z");
    expect(day.end.toISOString()).toBe("2026-12-28T00:00:00.000Z");
  });

  it("shows a dead-lettered badge for dead-letter state", () => {
    const status = getCreatorTrackingStatus({
      enabled: true,
      pending: false,
      lastScrapedAt: "2026-12-26T00:00:00.000Z",
      nextRunAt: "2026-12-27T06:00:00.000Z",
      lastError: "HTTP 404 not found",
      lastErrorKind: "permanent",
      deadLetterAt: "2026-12-27T00:00:00.000Z",
    });
    expect(status.kind).toBe("dead_letter");
    expect(status.label).toMatch(/Dead-lettered/);
  });
});

describe.skipIf(!dbAvailable)("LUK-72 database guardrails", () => {
  it("schedules mixed Every 12h / Daily / Weekly creators with distinct next_run_at and only due rows", async () => {
    const { workspaceId } = await insertWorkspace({ demoMode: true });
    const every12 = await createTracked(workspaceId, {
      handle: h("cad12"),
      frequency: "Every 12h",
    });
    const daily = await createTracked(workspaceId, {
      handle: h("cadd"),
      frequency: "Daily",
    });
    const weekly = await createTracked(workspaceId, {
      handle: h("cadw"),
      frequency: "Weekly",
    });
    const future = await createTracked(workspaceId, {
      handle: h("cadf"),
      frequency: "Daily",
    });
    const now = new Date("2026-12-27T10:00:00.000Z");
    const past = "2026-12-26T00:00:00.000Z";
    const futureAt = new Date("2026-12-29T00:00:00.000Z");
    await pool.query(
      "update tracking_configs set next_run_at = $1, last_run_at = null where id = any($2::text[])",
      [past, [every12.trackingConfigId, daily.trackingConfigId, weekly.trackingConfigId]],
    );
    await pool.query("update tracking_configs set next_run_at = $1 where id = $2", [
      futureAt.toISOString(),
      future.trackingConfigId,
    ]);

    const summary = await runScheduler({
      workspaceId,
      now,
      enqueueJob: async () => "job-luk72-mixed",
    });
    expect(summary.queued).toHaveLength(1);
    const runs = await pool.query(
      "select target_config_ids, due_only from scrape_runs where workspace_id = $1",
      [workspaceId],
    );
    expect(runs.rows).toHaveLength(1);
    expect(new Set(runs.rows[0].target_config_ids as string[])).toEqual(
      new Set([every12.trackingConfigId, daily.trackingConfigId, weekly.trackingConfigId]),
    );
    expect(runs.rows[0].due_only).toBe(true);

    const nextRows = await pool.query(
      "select id, next_run_at from tracking_configs where workspace_id = $1 and id = any($2::text[])",
      [workspaceId, [every12.trackingConfigId, daily.trackingConfigId, weekly.trackingConfigId, future.trackingConfigId]],
    );
    const byId = new Map(
      (nextRows.rows as { id: string; next_run_at: Date | string }[]).map((row) => [
        row.id,
        new Date(row.next_run_at),
      ]),
    );
    expect(byId.get(every12.trackingConfigId!)!.getTime()).toBe(
      nextRunAtForCadence("Every 12h", "06:00", "UTC", now).getTime(),
    );
    expect(byId.get(daily.trackingConfigId!)!.getTime()).toBe(
      nextRunAtForCadence("Daily", "06:00", "UTC", now).getTime(),
    );
    expect(byId.get(weekly.trackingConfigId!)!.getTime()).toBe(
      nextRunAtForCadence("Weekly", "06:00", "UTC", now).getTime(),
    );
    expect(byId.get(future.trackingConfigId!)!.toISOString()).toBe(futureAt.toISOString());
    expect(
      new Set([
        byId.get(every12.trackingConfigId!)!.getTime(),
        byId.get(daily.trackingConfigId!)!.getTime(),
        byId.get(weekly.trackingConfigId!)!.getTime(),
      ]).size,
    ).toBe(3);
  });

  it("backs off inactive creators 3d -> 7d -> 14d -> 30d, resets on new posts, and pin_active bypasses backoff", async () => {
    const { workspaceId } = await insertWorkspace({ demoMode: true });
    const normal = await createTracked(workspaceId, { handle: h("back") });
    const pinned = await createTracked(workspaceId, {
      handle: h("pin"),
      pinActive: true,
    });
    const base = new Date("2026-12-27T06:00:00.000Z");
    const dayMs = 86400000;
    for (let index = 0; index < 5; index += 1) {
      const finished = new Date(base.getTime() + index * 10 * dayMs);
      await applyScrapeSuccess({
        workspaceId,
        outcomes: [{ configId: normal.trackingConfigId!, newPosts: 0 }],
        finished,
        timezone: "UTC",
        dailyTime: "06:00",
      });
      const row = await getConfig(normal.trackingConfigId!);
      const expectedDays = [3, 7, 14, 30, 30][index];
      expect(Number(row.consecutive_empty_runs)).toBe(index + 1);
      expect(new Date(String(row.next_run_at)).getTime()).toBe(finished.getTime() + expectedDays * dayMs);
    }
    await applyScrapeSuccess({
      workspaceId,
      outcomes: [{ configId: pinned.trackingConfigId!, newPosts: 0 }],
      finished: base,
      timezone: "UTC",
      dailyTime: "06:00",
    });
    const pinnedRow = await getConfig(pinned.trackingConfigId!);
    expect(Number(pinnedRow.consecutive_empty_runs)).toBe(1);
    expect(new Date(String(pinnedRow.next_run_at)).getTime()).toBe(
      nextRunAtForCadence("Daily", "06:00", "UTC", base).getTime(),
    );

    const resetAt = new Date(base.getTime() + 60 * dayMs);
    await applyScrapeSuccess({
      workspaceId,
      outcomes: [{ configId: normal.trackingConfigId!, newPosts: 2 }],
      finished: resetAt,
      timezone: "UTC",
      dailyTime: "06:00",
    });
    const resetRow = await getConfig(normal.trackingConfigId!);
    expect(Number(resetRow.consecutive_empty_runs)).toBe(0);
    expect(new Date(String(resetRow.next_run_at)).getTime()).toBe(
      nextRunAtForCadence("Daily", "06:00", "UTC", resetAt).getTime(),
    );

    const toggled = await updateCreatorTracking(workspaceId, h("back"), {
      pinActive: true,
    });
    expect(toggled.trackingConfig?.pinActive).toBe(true);
    const toggledRow = await getConfig(normal.trackingConfigId!);
    expect(toggledRow.pin_active).toBe(true);
  });

  it("enforces daily budget cap on new paid runs and scheduler skips budget-blocked creators", async () => {
    const { workspaceId } = await insertWorkspace({ demoMode: false });
    const created = await createTracked(workspaceId, { handle: h("cap") });
    const now = new Date("2026-12-27T12:00:00.000Z");
    await pool.query(
      `insert into usage_events (id, workspace_id, kind, amount_usd, idempotency_key, created_at)
       values ($1, $2, 'settle', '0.05', $3, $4)`,
      [`ue-${prefix}-cap-${randomUUID().slice(0, 6)}`, workspaceId, `luk72-cap-${suffix}`, now.toISOString()],
    );
    await pool.query("update workspace_settings set daily_budget_cap_usd = '0.03' where workspace_id = $1", [
      workspaceId,
    ]);
    await expect(
      createRunForWorkspace(
        { workspaceId, trigger: "manual", now },
        { enqueueJob: async () => "should-not-queue" },
      ),
    ).rejects.toBeInstanceOf(DailyBudgetCapError);
    const noRuns = await pool.query("select count(*)::int as n from scrape_runs where workspace_id = $1", [
      workspaceId,
    ]);
    expect(noRuns.rows[0].n).toBe(0);

    await pool.query(
      "update tracking_configs set next_run_at = $1 where id = $2",
      ["2026-12-26T00:00:00.000Z", created.trackingConfigId],
    );
    const summary = await runScheduler({
      workspaceId,
      now,
      enqueueJob: async () => "job-cap",
    });
    expect(summary.queued).toHaveLength(0);
    expect(summary.skippedBudget).toContain(workspaceId);

    await pool.query("update workspace_settings set daily_budget_cap_usd = null where workspace_id = $1", [
      workspaceId,
    ]);
    const allowed = await createRunForWorkspace(
      { workspaceId, trigger: "manual", now },
      { enqueueJob: async () => "job-day-ok" },
    );
    expect(allowed.status).toBe("queued");
  });

  it("kill switch blocks scheduled, auto-add and manual paid runs while allowing free Demo Mode", async () => {
    const paid = await insertWorkspace({ demoMode: false });
    await updateWorkspaceSettings({
      workspaceId: paid.workspaceId,
      patch: { scrapingPaused: true, scrapingPauseReason: "Invoice review" },
    });
    const enqueueSpy = vi.fn(async () => "should-not-queue");
    const blockedCreate = await createTracked(paid.workspaceId, {
      handle: h("paused"),
      autoScrape: true,
      enqueueJob: enqueueSpy,
    });
    expect(blockedCreate.autoScrape?.queued).toBe(false);
    expect(blockedCreate.autoScrape?.message).toMatch(/paused/i);
    expect(enqueueSpy).not.toHaveBeenCalled();
    const blockedConfig = await getConfig(blockedCreate.trackingConfigId!);
    expect(blockedConfig.next_run_at).not.toBeNull();
    expect(new Date(String(blockedConfig.next_run_at)).getTime()).toBeGreaterThan(Date.now());
    await pool.query(
      "update tracking_configs set next_run_at = $1 where id = $2",
      ["2026-12-26T00:00:00.000Z", blockedCreate.trackingConfigId],
    );
    const runNow = new Date("2026-12-27T12:00:00.000Z");
    const summary = await runScheduler({
      workspaceId: paid.workspaceId,
      now: runNow,
      enqueueJob: async () => "job-paused",
    });
    expect(summary.queued).toHaveLength(0);
    expect(summary.skippedPaused).toContain(paid.workspaceId);
    await expect(
      createRunForWorkspace(
        { workspaceId: paid.workspaceId, trigger: "manual", now: runNow },
        { enqueueJob: async () => "should-not-queue" },
      ),
    ).rejects.toBeInstanceOf(ScrapingPausedError);

    const demo = await insertWorkspace({ demoMode: true });
    await updateWorkspaceSettings({
      workspaceId: demo.workspaceId,
      patch: { scrapingPaused: true },
    });
    await createTracked(demo.workspaceId, { handle: h("demop") });
    const demoRun = await createRunForWorkspace(
      { workspaceId: demo.workspaceId, trigger: "manual", now: runNow },
      { enqueueJob: async () => "job-demo-paused" },
    );
    expect(demoRun.status).toBe("queued");

    const settings = await getScrapingGuardrails(paid.workspaceId, runNow);
    expect(settings.paused).toBe(true);
    expect(settings.pauseReason).toBe("Invoice review");
    expect(settings.pausedAt).not.toBeNull();
  });

  it("processor refuses a queued paid run when the kill switch is flipped before execution", async () => {
    const { workspaceId } = await insertWorkspace({ demoMode: false });
    const created = await createTracked(workspaceId, { handle: h("procp") });
    const now = new Date("2026-12-27T12:00:00.000Z");
    const run = await createRunForWorkspace(
      { workspaceId, trigger: "manual", now },
      { enqueueJob: async () => "job-proc-pause" },
    );
    await pool.query("update workspace_settings set scraping_paused = true where workspace_id = $1", [
      workspaceId,
    ]);
    const client = fakeClient();
    const result = await processScrapeRun(
      { workspaceId, runId: run.id },
      { apifyClient: client, now: () => now, sleep: async () => undefined, skipReenqueue: true },
    );
    expect(result.status).toBe("failed");
    expect(result.error).toMatch(/paused/i);
    expect(client.starts).toHaveLength(0);
    const usage = await pool.query("select count(*)::int as n from usage_events where workspace_id = $1", [
      workspaceId,
    ]);
    expect(usage.rows[0].n).toBe(0);
    const config = await getConfig(created.trackingConfigId!);
    expect(config.dead_letter_at).toBeNull();
  });

  it("persists guardrail settings and projects backfill spend estimates", async () => {
    const { workspaceId } = await insertWorkspace({ demoMode: true });
    await createTracked(workspaceId, { handle: h("proj1"), maxPosts: 50 });
    await createTracked(workspaceId, { handle: h("proj2"), maxPosts: 50 });
    await createTracked(workspaceId, {
      platform: "linkedin",
      handle: h("projli"),
      maxPosts: 30,
    });
    const updated = await updateWorkspaceSettings({
      workspaceId,
      patch: {
        dailyBudgetCapUsd: 0.75,
        cacheDedupTtlHours: 12,
        scrapingPaused: true,
        scrapingPauseReason: "Reviewing bill",
      },
    });
    expect(updated.settings.dailyBudgetCapUsd).toBe(0.75);
    expect(updated.settings.cacheDedupTtlHours).toBe(12);
    expect(updated.settings.scrapingPaused).toBe(true);
    expect(updated.settings.scrapingPauseReason).toBe("Reviewing bill");
    expect(updated.settings.scrapingPausedAt).not.toBeNull();
    await expect(
      updateWorkspaceSettings({
        workspaceId,
        patch: { dailyBudgetCapUsd: -1 },
      }),
    ).rejects.toBeInstanceOf(SettingsValidationError);
    await expect(
      updateWorkspaceSettings({
        workspaceId,
        patch: { cacheDedupTtlHours: 9999 },
      }),
    ).rejects.toBeInstanceOf(SettingsValidationError);

    const resumed = await updateWorkspaceSettings({
      workspaceId,
      patch: { scrapingPaused: false },
    });
    expect(resumed.settings.scrapingPaused).toBe(false);
    expect(resumed.settings.scrapingPausedAt).toBeNull();
    expect(resumed.settings.scrapingPauseReason).toBeNull();

    const preview = await getProjectedBackfillPreview({ workspaceId });
    expect(preview.estimated).toBe(true);
    expect(preview.unscrapedCreators).toBe(3);
    expect(preview.disclaimer).toMatch(/Estimate only/i);
    expect(preview.disclaimer).not.toMatch(/verified live/i);
    const byPlatform = new Map(preview.platforms.map((entry) => [entry.platform, entry]));
    expect(byPlatform.get("x")).toMatchObject({ creators: 2, postCap: 50 });
    expect(byPlatform.get("linkedin")).toMatchObject({ creators: 1, postCap: 30 });
    const expectedTotal =
      byPlatform.get("x")!.estimatedUsd + byPlatform.get("linkedin")!.estimatedUsd;
    expect(preview.estimatedTotalUsd).toBeCloseTo(expectedTotal, 2);

    const guardrails = await getScrapingGuardrails(workspaceId);
    expect(guardrails.cacheDedupTtlHours).toBe(12);
    expect(guardrails.projectedBackfill.unscrapedCreators).toBe(3);
    expect(guardrails.circuitBreakers).toHaveLength(4);
  });

  it("idempotent post upsert never duplicates (platform, post_id) rows on retry", async () => {
    const { workspaceId } = await insertWorkspace({ demoMode: true });
    const created = await createTracked(workspaceId, { handle: h("ups") });
    const platformPostId = `${prefix}-upsert-${randomUUID().slice(0, 6)}`;
    const item = xItem({ handle: created.account.handle, platformPostId, postedAt: new Date().toISOString() });
    const client = await pool.connect();
    try {
      await client.query("begin");
      const first = await upsertNormalizedItems(client, {
        workspaceId,
        runId: `RUN-LUK72-${suffix}`,
        items: [item],
        now: new Date(),
      });
      const second = await upsertNormalizedItems(client, {
        workspaceId,
        runId: `RUN-LUK72-${suffix}`,
        items: [item],
        now: new Date(),
      });
      await client.query("commit");
      expect(first.created).toBe(1);
      expect(first.createdByAccount[created.account.id]).toBe(1);
      expect(second.created).toBe(0);
      const count = await pool.query(
        "select count(*)::int as n from posts where platform = 'x' and platform_post_id = $1",
        [platformPostId],
      );
      expect(count.rows[0].n).toBe(1);
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  });

  it("skips a paid backfill when fresh cached posts exist within TTL, preserves rows, and fetches when stale", async () => {
    const { workspaceId } = await insertWorkspace({ demoMode: true });
    const freshHandle = h("cache");
    const freshCreator = await createTracked(workspaceId, { handle: freshHandle });
    const freshPostId = await insertFreshPost({
      creatorId: freshCreator.creator.id,
      accountId: freshCreator.account.id,
      platformPostId: `${prefix}-fresh-${randomUUID().slice(0, 6)}`,
      origin: "local",
    });
    const now = new Date("2026-12-27T12:00:00.000Z");
    const run = await createRunForWorkspace(
      {
        workspaceId,
        trigger: "manual",
        targetConfigIds: [freshCreator.trackingConfigId!],
        platforms: ["x"],
        scrapeKind: "backfill",
        now,
      },
      { enqueueJob: async () => "job-cache-skip" },
    );
    const skipClient = fakeClient();
    const skipped = await processScrapeRun(
      { workspaceId, runId: run.id },
      { apifyClient: skipClient, now: () => now, sleep: async () => undefined, skipReenqueue: true },
    );
    expect(skipped.status).toBe("succeeded");
    expect(skipClient.starts).toHaveLength(0);
    const storedRun = await pool.query("select note, logs, cost_usd from scrape_runs where id = $1", [run.id]);
    expect(String(storedRun.rows[0].note)).toMatch(/Skipped paid backfill/i);
    expect(JSON.stringify(storedRun.rows[0].logs)).toMatch(/Cache hit/i);
    expect(Number(storedRun.rows[0].cost_usd)).toBe(0);
    const postsAfterSkip = await pool.query(
      "select count(*)::int as n from posts where platform_post_id = $1",
      [freshPostId],
    );
    expect(postsAfterSkip.rows[0].n).toBe(1);
    const configAfterSkip = await getConfig(freshCreator.trackingConfigId!);
    expect(configAfterSkip.last_run_at).not.toBeNull();
    expect(Number(configAfterSkip.consecutive_empty_runs)).toBe(0);

    // Stale cache (older than 24h TTL) must still fetch from the actor.
    await pool.query(
      "update posts set last_seen_at = $1, first_seen_at = $1 where platform_post_id = $2",
      [new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString(), freshPostId],
    );
    const staleHandle = h("stale");
    const staleCreator = await createTracked(workspaceId, { handle: staleHandle });
    const staleLibraryCreatorId = `cr-luk72-stale-${randomUUID().slice(0, 8)}`;
    const staleLibraryAccountId = `acc-luk72-stale-${randomUUID().slice(0, 8)}`;
    cleanupCreators.add(staleLibraryCreatorId);
    await pool.query(
      `insert into creators (id, name, handle, bio, type, origin, created_at, updated_at)
       values ($1, 'Stale Library Creator', $2, '', 'Founder', 'library', now(), now())`,
      [staleLibraryCreatorId, `@${staleHandle}`],
    );
    await pool.query(
      `insert into creator_platform_accounts
         (id, creator_id, platform, platform_user_id, handle, followers, posts_count, enabled, created_at, updated_at)
       values ($1, $2, 'x', $3, $4, 5000, 10, true, now(), now())`,
      [staleLibraryAccountId, staleLibraryCreatorId, `@${staleHandle}`, `@${staleHandle}`],
    );
    await insertFreshPost({
      creatorId: staleLibraryCreatorId,
      accountId: staleLibraryAccountId,
      platformPostId: `${prefix}-stalebank-${randomUUID().slice(0, 6)}`,
      origin: "library",
      seenAt: new Date(now.getTime() - 48 * 60 * 60 * 1000),
    });
    const staleRun = await createRunForWorkspace(
      {
        workspaceId,
        trigger: "manual",
        targetConfigIds: [staleCreator.trackingConfigId!],
        platforms: ["x"],
        scrapeKind: "backfill",
        now,
      },
      { enqueueJob: async () => "job-cache-stale" },
    );
    const newPostId = `${prefix}-stale-new-${randomUUID().slice(0, 6)}`;
    const staleClient = fakeClient([
      {
        id: newPostId,
        handle: staleCreator.account.handle,
        authorName: "Creator",
        createdAt: "2026-12-27T11:00:00.000Z",
        text: "newly fetched post",
        views: 200,
        likes: 20,
        replies: 1,
        reposts: 0,
        quotes: 0,
        bookmarks: 0,
      },
    ]);
    const fetched = await processScrapeRun(
      { workspaceId, runId: staleRun.id },
      { apifyClient: staleClient, now: () => now, sleep: async () => undefined, skipReenqueue: true, useClientDataset: true },
    );
    expect(fetched.status).toBe("succeeded");
    expect(staleClient.starts).toHaveLength(1);
    expect(fetched.postsNew).toBe(1);
    const storedStaleRun = await pool.query("select note, logs from scrape_runs where id = $1", [staleRun.id]);
    expect(String(storedStaleRun.rows[0].note ?? "")).not.toMatch(/Skipped paid backfill/i);
    expect(JSON.stringify(storedStaleRun.rows[0].logs)).not.toMatch(/Cache hit/i);
    const newPostCount = await pool.query(
      "select count(*)::int as n from posts where platform_post_id = $1",
      [newPostId],
    );
    expect(newPostCount.rows[0].n).toBe(1);
  });

  it("skips auto-add paid backfill for fresh public Library cache but ignores local cross-workspace posts", async () => {
    const target = await insertWorkspace({ demoMode: true });
    const alias = h("lib");
    const libraryCreatorId = `cr-luk72-lib-${randomUUID().slice(0, 8)}`;
    const libraryAccountId = `acc-luk72-lib-${randomUUID().slice(0, 8)}`;
    cleanupCreators.add(libraryCreatorId);
    await pool.query(
      `insert into creators (id, name, handle, bio, type, origin, created_at, updated_at)
       values ($1, 'Library Creator', $2, '', 'Founder', 'library', now(), now())`,
      [libraryCreatorId, `@${alias}`],
    );
    await pool.query(
      `insert into creator_platform_accounts
         (id, creator_id, platform, platform_user_id, handle, followers, posts_count, enabled, created_at, updated_at)
       values ($1, $2, 'x', $3, $4, 5000, 10, true, now(), now())`,
      [libraryAccountId, libraryCreatorId, `@${alias}`, `@${alias}`],
    );
    const libraryPostId = await insertFreshPost({
      creatorId: libraryCreatorId,
      accountId: libraryAccountId,
      platformPostId: `${prefix}-lib-${randomUUID().slice(0, 6)}`,
      origin: "library",
    });
    const enqueueSpy = vi.fn(async () => "should-not-enqueue");
    const cached = await createTracked(target.workspaceId, {
      handle: alias,
      autoScrape: true,
      enqueueJob: enqueueSpy,
    });
    expect(cached.autoScrape?.queued).toBe(false);
    expect(cached.autoScrape?.cached).toBe(true);
    expect(cached.autoScrape?.message).toMatch(/Skipped paid backfill/i);
    expect(enqueueSpy).not.toHaveBeenCalled();
    const queuedRuns = await pool.query(
      "select count(*)::int as n from scrape_runs where workspace_id = $1 and status = 'queued'",
      [target.workspaceId],
    );
    expect(queuedRuns.rows[0].n).toBe(0);
    const skipRuns = await pool.query(
      "select note, platforms, target_config_ids from scrape_runs where workspace_id = $1",
      [target.workspaceId],
    );
    expect(skipRuns.rows).toHaveLength(1);
    expect(String(skipRuns.rows[0].note)).toMatch(/Skipped paid backfill/i);
    expect(skipRuns.rows[0].platforms).toContain("x");
    const libraryPost = await pool.query("select count(*)::int as n from posts where platform_post_id = $1", [
      libraryPostId,
    ]);
    expect(libraryPost.rows[0].n).toBe(1);

    // Cross-workspace local (non-library) posts are private and must not satisfy the cache check.
    const privateCreatorId = `cr-luk72-priv-${randomUUID().slice(0, 8)}`;
    const privateAccountId = `acc-luk72-priv-${randomUUID().slice(0, 8)}`;
    const privateAlias = h("priv");
    cleanupCreators.add(privateCreatorId);
    await pool.query(
      `insert into creators (id, name, handle, bio, type, origin, created_at, updated_at)
       values ($1, 'Private Local', $2, '', 'Founder', 'local', now(), now())`,
      [privateCreatorId, `@${privateAlias}`],
    );
    await pool.query(
      `insert into creator_platform_accounts
         (id, creator_id, platform, platform_user_id, handle, followers, posts_count, enabled, created_at, updated_at)
       values ($1, $2, 'x', $3, $4, 5000, 10, true, now(), now())`,
      [privateAccountId, privateCreatorId, `@${privateAlias}`, `@${privateAlias}`],
    );
    await insertFreshPost({
      creatorId: privateCreatorId,
      accountId: privateAccountId,
      platformPostId: `${prefix}-priv-${randomUUID().slice(0, 6)}`,
      origin: "local",
    });
    const privateTarget = await insertWorkspace({ demoMode: true });
    const privateSpy = vi.fn(async () => "job-private-allowed");
    const privateCreated = await createTracked(privateTarget.workspaceId, {
      handle: privateAlias,
      autoScrape: true,
      enqueueJob: privateSpy,
    });
    expect(privateCreated.autoScrape?.queued).toBe(true);
    expect(privateCreated.autoScrape?.cached).toBeUndefined();
    expect(privateSpy).toHaveBeenCalledTimes(1);
  });

  it("dead-letters permanent errors without retry, retries transient errors with exponential backoff, and manual retry clears", async () => {
    const { workspaceId } = await insertWorkspace({ demoMode: true });
    const permanent = await createTracked(workspaceId, { handle: h("perm") });
    const transient = await createTracked(workspaceId, { handle: h("trans") });
    const t0 = new Date("2026-12-27T00:00:00.000Z");

    await applyScrapeFailure({
      workspaceId,
      failures: [
        { configId: permanent.trackingConfigId!, platform: "x", error: "HTTP 404 not found" },
      ],
      finished: t0,
    });
    const permanentRow = await getConfig(permanent.trackingConfigId!);
    expect(permanentRow.last_error_kind).toBe("permanent");
    expect(permanentRow.last_error_code).toBe("not_found");
    expect(permanentRow.dead_letter_at).not.toBeNull();
    expect(permanentRow.next_run_at).toBeNull();
    expect(Number(permanentRow.retry_count)).toBe(0);
    expect(permanentRow.last_error_at).not.toBeNull();

    const retryStartedAt = Date.now();
    const retried = await retryCreatorDeadLetter(workspaceId, h("perm"), "retry");
    expect(retried.cleared).toBe(true);
    expect(retried.nextRunAt).not.toBeNull();
    const clearedRow = await getConfig(permanent.trackingConfigId!);
    expect(clearedRow.dead_letter_at).toBeNull();
    expect(clearedRow.last_error_kind).toBeNull();
    expect(clearedRow.last_error).toBeNull();
    expect(clearedRow.retry_count).toBe(0);
    expect(new Date(String(clearedRow.next_run_at)).getTime()).toBeGreaterThanOrEqual(retryStartedAt - 1000);

    const t1 = new Date("2026-12-27T01:00:00.000Z");
    const t2 = new Date("2026-12-27T01:01:00.000Z");
    const t3 = new Date("2026-12-27T01:02:00.000Z");
    await applyScrapeFailure({
      workspaceId,
      failures: [{ configId: transient.trackingConfigId!, platform: "x", error: "HTTP 429 rate limited" }],
      finished: t1,
    });
    const retry1 = await getConfig(transient.trackingConfigId!);
    expect(retry1.last_error_kind).toBe("transient");
    expect(retry1.dead_letter_at).toBeNull();
    expect(Number(retry1.retry_count)).toBe(1);
    expect(new Date(String(retry1.next_run_at)).getTime()).toBe(t1.getTime() + RETRY_BACKOFF_BASE_MS);

    await applyScrapeFailure({
      workspaceId,
      failures: [{ configId: transient.trackingConfigId!, platform: "x", error: "HTTP 503 server error" }],
      finished: t2,
    });
    const retry2 = await getConfig(transient.trackingConfigId!);
    expect(Number(retry2.retry_count)).toBe(2);
    expect(new Date(String(retry2.next_run_at)).getTime()).toBe(
      t2.getTime() + RETRY_BACKOFF_BASE_MS * 2,
    );

    await applyScrapeFailure({
      workspaceId,
      failures: [{ configId: transient.trackingConfigId!, platform: "x", error: "HTTP 503 server error" }],
      finished: t3,
    });
    const exhausted = await getConfig(transient.trackingConfigId!);
    expect(exhausted.dead_letter_at).not.toBeNull();
    expect(exhausted.next_run_at).toBeNull();
    expect(exhausted.last_error_kind).toBe("transient");
    expect(Number(exhausted.retry_count)).toBe(TRANSIENT_RETRY_LIMIT + 1);
  });

  it("trips per-platform circuit breaker on consecutive transient failures, pauses scheduling, and recovers after cooldown or reset", async () => {
    const now = new Date("2026-12-27T12:00:00.000Z");
    const wsA = await insertWorkspace({ demoMode: true });
    const creatorA = await createTracked(wsA.workspaceId, { handle: h("circa") });
    await pool.query(
      "update tracking_configs set next_run_at = $1 where id = $2",
      ["2026-12-26T00:00:00.000Z", creatorA.trackingConfigId],
    );
    for (let index = 0; index < CIRCUIT_BREAKER_ERROR_THRESHOLD; index += 1) {
      const state = await recordPlatformTransientFailure(
        wsA.workspaceId,
        "x",
        "HTTP 503 upstream unavailable",
        { now },
      );
      expect(state.consecutiveErrors).toBe(index + 1);
      if (index < CIRCUIT_BREAKER_ERROR_THRESHOLD - 1) {
        expect(state.state).toBe("closed");
      } else {
        expect(state.state).toBe("open");
        expect(state.openUntil?.getTime()).toBe(now.getTime() + CIRCUIT_BREAKER_COOLDOWN_MS);
      }
    }
    expect(await isPlatformCircuitOpen(wsA.workspaceId, "x", now)).toBe(true);
    expect(await isPlatformCircuitOpen(wsA.workspaceId, "x", new Date(now.getTime() + CIRCUIT_BREAKER_COOLDOWN_MS + 1000))).toBe(
      false,
    );
    const guardrails = await getScrapingGuardrails(wsA.workspaceId, new Date(now.getTime() + 60_000));
    const xBreaker = guardrails.circuitBreakers.find((breaker) => breaker.platform === "x");
    expect(xBreaker?.tripped).toBe(true);
    expect(xBreaker?.lastError).toMatch(/503/);
    expect(toCircuitBreakerView(await recordPlatformTransientFailure(wsA.workspaceId, "x", "HTTP 503", { now }), now).tripped).toBe(true);

    const duringCooldown = await runScheduler({
      workspaceId: wsA.workspaceId,
      now: new Date(now.getTime() + 5 * 60 * 1000),
      enqueueJob: async () => "job-during-cooldown",
    });
    expect(duringCooldown.queued).toHaveLength(0);
    const afterCooldown = await runScheduler({
      workspaceId: wsA.workspaceId,
      now: new Date(now.getTime() + CIRCUIT_BREAKER_COOLDOWN_MS + 60_000),
      enqueueJob: async () => "job-after-cooldown",
    });
    expect(afterCooldown.queued).toHaveLength(1);

    const wsB = await insertWorkspace({ demoMode: true });
    const creatorB = await createTracked(wsB.workspaceId, { handle: h("circb") });
    await pool.query(
      "update tracking_configs set next_run_at = $1 where id = $2",
      ["2026-12-26T00:00:00.000Z", creatorB.trackingConfigId],
    );
    for (let index = 0; index < CIRCUIT_BREAKER_ERROR_THRESHOLD; index += 1) {
      await recordPlatformTransientFailure(wsB.workspaceId, "x", "HTTP 503 upstream unavailable", { now });
    }
    await resetPlatformCircuit(wsB.workspaceId, "x", now);
    const resetGuardrails = await getScrapingGuardrails(wsB.workspaceId, new Date(now.getTime() + 60_000));
    expect(resetGuardrails.circuitBreakers.find((b) => b.platform === "x")?.tripped).toBe(false);
    const afterReset = await runScheduler({
      workspaceId: wsB.workspaceId,
      now: new Date(now.getTime() + 5 * 60 * 1000),
      enqueueJob: async () => "job-after-reset",
    });
    expect(afterReset.queued).toHaveLength(1);
  });

  it("processor honors circuit breaker for a queued platform and tracks backoff after an empty run", async () => {
    const { workspaceId } = await insertWorkspace({ demoMode: true });
    const created = await createTracked(workspaceId, { handle: h("procc") });
    const now = new Date("2026-12-27T12:00:00.000Z");
    for (let index = 0; index < CIRCUIT_BREAKER_ERROR_THRESHOLD; index += 1) {
      await recordPlatformTransientFailure(workspaceId, "x", "HTTP 503 outage", { now });
    }
    const protectedRun = await createRunForWorkspace(
      {
        workspaceId,
        trigger: "manual",
        targetConfigIds: [created.trackingConfigId!],
        platforms: ["x"],
        scrapeKind: "backfill",
        now,
      },
      { enqueueJob: async () => "job-circuit-processor" },
    );
    const blockedClient = fakeClient();
    const blocked = await processScrapeRun(
      { workspaceId, runId: protectedRun.id },
      { apifyClient: blockedClient, now: () => now, sleep: async () => undefined, skipReenqueue: true },
    );
    expect(blockedClient.starts).toHaveLength(0);
    expect(blocked.status).toBe("partial");
    const blockedRun = await pool.query("select note from scrape_runs where id = $1", [protectedRun.id]);
    expect(String(blockedRun.rows[0].note)).toMatch(/circuit breaker/i);

    // Reset circuit and process an empty dataset: that counts as a 0-new-post run -> 3d backoff.
    await resetPlatformCircuit(workspaceId, "x", now);
    const emptyRun = await createRunForWorkspace(
      {
        workspaceId,
        trigger: "manual",
        targetConfigIds: [created.trackingConfigId!],
        platforms: ["x"],
        scrapeKind: "backfill",
        now,
      },
      { enqueueJob: async () => "job-empty-processor" },
    );
    const emptyClient = fakeClient([]);
    const emptyResult = await processScrapeRun(
      { workspaceId, runId: emptyRun.id },
      { apifyClient: emptyClient, now: () => now, sleep: async () => undefined, skipReenqueue: true, useClientDataset: true },
    );
    expect(emptyResult.status).toBe("succeeded");
    expect(emptyClient.starts).toHaveLength(1);
    const config = await getConfig(created.trackingConfigId!);
    expect(Number(config.consecutive_empty_runs)).toBe(1);
    expect(new Date(String(config.next_run_at)).getTime()).toBe(now.getTime() + 3 * 86400000);
  });
});
