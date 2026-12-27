import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "pg";

const envState = vi.hoisted(() => ({ demoMode: false }));
vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return { ...actual, isDemoMode: () => envState.demoMode };
});

type FakeCtx = {
  user: { id: string; name: string; email: string; role: string };
  workspace: {
    id: string;
    name: string;
    slug: string;
    onboardingComplete: boolean;
    settings: Record<string, unknown>;
  };
  instance: Record<string, unknown>;
};
const authState = vi.hoisted(() => ({ ctx: null as FakeCtx | null }));
vi.mock("@/server/auth/helpers", () => ({
  getActiveContext: async () => authState.ctx,
  requireActiveContext: async () => authState.ctx,
}));

import { env } from "@/lib/env";
import { pool } from "@/lib/db";
import { encryptSecret } from "@/lib/crypto";
import { ApifyHttpError, type ApifyClient, type ApifyRunStatus } from "@/lib/apify/client";
import { budgetWindow } from "@/lib/scraping/budget-math";
import { PLATFORMS } from "@/lib/adapters/registry";
import {
  AccountBudgetCapError,
  BudgetCapError,
  DailyBudgetCapError,
} from "@/server/scraping/errors";
import {
  getBudgetStatus,
  releaseBudgetHold,
  reserveBudget,
  settleBudget,
} from "@/server/scraping/budget";
import { listPublicApifyAccounts } from "@/server/scraping/apify-accounts";
import { createRunForWorkspace, getRun, listRuns } from "@/server/scraping/run-service";
import { processScrapeRun } from "@/server/jobs/scrape-processor";
import { getPublicConnection } from "@/server/scraping/settings";
import { GET as listAccountsRoute, POST as addAccountRoute, PATCH as reorderAccountsRoute } from "@/app/api/settings/apify/accounts/route";
import { PATCH as patchAccountRoute, DELETE as deleteAccountRoute } from "@/app/api/settings/apify/accounts/[id]/route";
import { POST as testAccountRoute } from "@/app/api/settings/apify/accounts/[id]/test/route";
import { POST as replaceKeyRoute } from "@/app/api/settings/apify/accounts/[id]/key/route";
import { POST as orderRoute } from "@/app/api/settings/apify/accounts/order/route";


let dbAvailable = false;
const probe = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 1500 });
try {
  await probe.connect();
  await probe.query(
    "select priority, enabled, cooldown_until, last_error, last_error_at from provider_connections limit 0",
  );
  await probe.query("select connection_id from usage_events limit 0");
  dbAvailable = true;
} catch {
  dbAvailable = false;
} finally {
  await probe.end().catch(() => {});
}

const suffix = randomUUID().slice(0, 8);
const prefix = `luk49-${suffix}`;
const cleanupWorkspaces = new Set<string>();
const cleanupUsers = new Set<string>();
const cleanupCreators = new Set<string>();

function tokenFor(tag: string): string {
  return `apify_api_luk49_${tag}_${suffix}`;
}

async function insertWorkspace(options: {
  budgetCap?: string;
  dailyBudgetCap?: string | null;
  demoMode?: boolean;
  name?: string;
} = {}) {
  const idSuffix = randomUUID().slice(0, 8);
  const workspaceId = `ws-${prefix}-${idSuffix}`;
  const userId = `usr-${prefix}-${idSuffix}`;
  cleanupWorkspaces.add(workspaceId);
  cleanupUsers.add(userId);
  await pool.query(
    `insert into users (id, name, email, email_verified, role, created_at, updated_at)
     values ($1, 'LUK49 Test', $2, true, 'admin', now(), now())`,
    [userId, `${prefix}-${idSuffix}@openeden.test`],
  );
  await pool.query(
    `insert into workspaces (id, name, slug, owner_id, onboarding_complete, created_at, updated_at)
     values ($1, $2, $3, $4, true, now(), now())`,
    [workspaceId, options.name ?? "LUK49 Test", `${prefix}-${idSuffix}`, userId],
  );
  await pool.query(
    `insert into workspace_settings
       (workspace_id, timezone, daily_time, max_posts_per_run, budget_cap_usd, daily_budget_cap_usd,
        demo_mode, contributor_opt_in, actor_choices, created_at, updated_at)
     values ($1, 'UTC', '06:00', 50, $2, $3, $4, false, '{}'::jsonb, now(), now())`,
    [
      workspaceId,
      options.budgetCap ?? "5",
      options.dailyBudgetCap ?? null,
      options.demoMode ?? false,
    ],
  );
  return { workspaceId, userId };
}

async function insertAccount(
  workspaceId: string,
  options: {
    label: string;
    token: string;
    priority?: number;
    budgetCapUsd?: string | null;
    status?: string;
    enabled?: boolean;
    cooldownUntil?: string | null;
    lastError?: string | null;
  },
) {
  const id = `conn-${prefix}-${randomUUID().slice(0, 8)}`;
  const encrypted = encryptSecret(options.token, {
    workspaceId,
    connectionId: id,
    provider: "apify",
    masterKey: env.OPENEDEN_MASTER_KEY,
  });
  await pool.query(
    `insert into provider_connections
       (id, workspace_id, provider, label, secret_ciphertext, key_version, last4, status,
        tested_at, budget_cap_usd, actor_config, priority, enabled, cooldown_until, last_error,
        created_at, updated_at)
     values ($1, $2, 'apify', $3, $4, $5, $6, $7, now(), $8, '{}'::jsonb, $9, $10, $11, $12,
             now(), now())`,
    [
      id,
      workspaceId,
      options.label,
      encrypted.ciphertext,
      encrypted.keyVersion,
      encrypted.last4,
      options.status ?? "active",
      options.budgetCapUsd === undefined ? "5" : options.budgetCapUsd,
      options.priority ?? 1,
      options.enabled ?? true,
      options.cooldownUntil ?? null,
      options.lastError ?? null,
    ],
  );
  return { id, last4: encrypted.last4 };
}

async function addTrackedCreator(workspaceId: string, connectionId: string, tag: string) {
  const handle = `l49_${tag}_${randomUUID().slice(0, 5)}`;
  const creatorId = `cr-${prefix}-${randomUUID().slice(0, 8)}`;
  const accountId = `cpa-${prefix}-${randomUUID().slice(0, 8)}`;
  const configId = `tc-${prefix}-${randomUUID().slice(0, 8)}`;
  cleanupCreators.add(creatorId);
  await pool.query(
    `insert into creators (id, name, handle, bio, type, origin, created_at, updated_at)
     values ($1, $2, $3, '', 'Founder', 'local', now(), now())`,
    [creatorId, `Creator ${handle}`, handle],
  );
  await pool.query(
    `insert into creator_platform_accounts
       (id, creator_id, platform, platform_user_id, handle, followers, posts_count, median_views,
        enabled, created_at, updated_at)
     values ($1, $2, 'x', $3, $3, 1000, 10, 500, true, now(), now())`,
    [accountId, creatorId, handle],
  );
  await pool.query(
    `insert into tracking_configs
       (id, workspace_id, account_id, connection_id, platform, target_handle, enabled, cadence,
        actor, max_items, created_at, updated_at)
     values ($1, $2, $3, $4, 'x', $5, true, 'Daily', $6, 10, now(), now())`,
    [configId, workspaceId, accountId, connectionId, handle, PLATFORMS.x.actor],
  );
  return configId;
}

async function insertUsage(
  workspaceId: string,
  connectionId: string,
  amountUsd: number,
  now: Date = new Date(),
) {
  await pool.query(
    `insert into usage_events
       (id, workspace_id, run_id, connection_id, kind, amount_usd, idempotency_key, created_at)
     values ($1, $2, null, $3, 'settle', $4, $5, $6)`,
    [
      `ue-${prefix}-${randomUUID().slice(0, 8)}`,
      workspaceId,
      connectionId,
      amountUsd.toFixed(6),
      `luk49-${randomUUID()}`,
      now.toISOString(),
    ],
  );
}

async function insertRunRow(workspaceId: string, runId: string) {
  await pool.query(
    `insert into scrape_runs (id, workspace_id, provider, status, trigger)
     values ($1, $2, 'apify', 'queued', 'manual')`,
    [runId, workspaceId],
  );
}

function makeFakeClient(config: {
  starts?: Record<string, Error | ((token: string) => ApifyRunStatus | Promise<ApifyRunStatus>)>;
  getRun?: (runId: string, token: string) => ApifyRunStatus | Promise<ApifyRunStatus>;
  fetch?: (datasetId: string, token: string) => Record<string, unknown>[] | Promise<Record<string, unknown>[]>;
  startStatus?: ApifyRunStatus["status"];
  startUsageUsd?: number;
} = {}) {
  const startCalls: string[] = [];
  const getRunCalls: { runId: string; token: string }[] = [];
  const fetchCalls: { datasetId: string; token: string }[] = [];
  const runTokens = new Map<string, string>();
  let counter = 0;
  const client: ApifyClient & {
    startCalls: string[];
    getRunCalls: { runId: string; token: string }[];
    fetchCalls: { datasetId: string; token: string }[];
  } = {
    mode: "demo",
    startCalls,
    getRunCalls,
    fetchCalls,
    async testConnection() {
      return { ok: true, username: "fake", plan: "fake" };
    },
    async startActorRun(params) {
      startCalls.push(params.token);
      const behavior = config.starts?.[params.token];
      if (behavior instanceof Error) throw behavior;
      if (typeof behavior === "function") return behavior(params.token);
      counter += 1;
      const id = `luk49-run-${counter}`;
      const datasetId = `luk49-ds-${counter}`;
      runTokens.set(id, params.token);
      return {
        id,
        status: config.startStatus ?? "RUNNING",
        datasetId,
        usageTotalUsd: config.startUsageUsd ?? 0,
      };
    },
    async getRun(runId, token) {
      getRunCalls.push({ runId, token });
      if (config.getRun) return config.getRun(runId, token);
      return { id: runId, status: "SUCCEEDED", usageTotalUsd: 0.01 };
    },
    async fetchDatasetItems(datasetId, token) {
      fetchCalls.push({ datasetId, token });
      if (config.fetch) return config.fetch(datasetId, token);
      return [];
    },
  };
  return client;
}

async function createAndProcess(
  workspaceId: string,
  client: ApifyClient,
  opts: { now?: Date; sleep?: (ms: number) => Promise<void>; pollIntervalMs?: number; maxWaitMs?: number; useClientDataset?: boolean } = {},
) {
  const run = await createRunForWorkspace(
    { workspaceId, trigger: "manual", now: opts.now },
    { enqueueJob: async () => "job-luk49" },
  );
  const result = await processScrapeRun(
    { workspaceId, runId: run.id },
    {
      apifyClient: client,
      now: opts.now ? () => opts.now as Date : undefined,
      sleep: opts.sleep ?? (async () => undefined),
      pollIntervalMs: opts.pollIntervalMs ?? 1,
      maxWaitMs: opts.maxWaitMs ?? 60_000,
      useClientDataset: opts.useClientDataset,
      skipReenqueue: true,
    },
  );
  const finished = await getRun(workspaceId, run.id);
  return { run, result, finished };
}

async function usageForAccount(workspaceId: string, connectionId: string, now?: Date): Promise<number> {
  const { start, end } = budgetWindow(now ?? new Date());
  const res = await pool.query(
    `select coalesce(sum(amount_usd), 0)::text as total
       from usage_events
      where workspace_id = $1 and connection_id = $2 and created_at >= $3 and created_at < $4`,
    [workspaceId, connectionId, start.toISOString(), end.toISOString()],
  );
  return Number(res.rows[0]?.total ?? 0);
}

async function cleanupWorkspace(workspaceId: string) {
  await pool.query("delete from posts where platform_post_id like $1", [`${prefix}-%`]);
  await pool.query("delete from platform_circuit_breakers where workspace_id = $1", [workspaceId]);
  for (const table of [
    "usage_events",
    "scrape_runs",
    "scrape_jobs",
    "tracking_configs",
    "provider_connections",
    "workspace_members",
    "workspace_settings",
  ]) {
    await pool.query(`delete from ${table} where workspace_id = $1`, [workspaceId]);
  }
  await pool.query("delete from workspaces where id = $1", [workspaceId]);
}

afterEach(async () => {
  envState.demoMode = false;
  authState.ctx = null;
  for (const workspaceId of cleanupWorkspaces) {
    await cleanupWorkspace(workspaceId);
  }
  cleanupWorkspaces.clear();
  if (cleanupCreators.size) {
    await pool.query("delete from creators where id = any($1::text[])", [Array.from(cleanupCreators)]);
    cleanupCreators.clear();
  }
  if (cleanupUsers.size) {
    await pool.query("delete from users where id = any($1::text[])", [Array.from(cleanupUsers)]);
    cleanupUsers.clear();
  }
});

afterAll(async () => {
  await pool.end().catch(() => {});
});

describe.skipIf(!dbAvailable)("LUK-49 Apify account rotation", () => {
  it("(a) rotates to the second account when the first account budget is exhausted", async () => {
    const { workspaceId } = await insertWorkspace({ budgetCap: "5" });
    const token1 = tokenFor("a1");
    const token2 = tokenFor("a2");
    const acc1 = await insertAccount(workspaceId, {
      label: "Budget exhausted account",
      token: token1,
      priority: 1,
      budgetCapUsd: "0.5",
    });
    const acc2 = await insertAccount(workspaceId, {
      label: "Backup account",
      token: token2,
      priority: 2,
      budgetCapUsd: "5",
    });
    await addTrackedCreator(workspaceId, acc1.id, "a");
    await insertUsage(workspaceId, acc1.id, 0.5);

    const client = makeFakeClient();
    const { run, result, finished } = await createAndProcess(workspaceId, client, {
      useClientDataset: true,
    });
    expect(result.status).toBe("succeeded");
    expect(client.startCalls).toEqual([token2]);
    expect(finished?.status).toBe("succeeded");
    expect(finished?.connectionId).toBe(acc2.id);
    expect(finished?.accountLabel).toBe("Backup account");
    expect(finished?.accountLast4).toBe(acc2.last4);

    const accounts = await pool.query(
      "select id, status from provider_connections where workspace_id = $1 order by priority",
      [workspaceId],
    );
    expect(accounts.rows[0]).toMatchObject({ id: acc1.id, status: "exhausted" });
    expect(accounts.rows[1]).toMatchObject({ id: acc2.id, status: "active" });
    expect(await usageForAccount(workspaceId, acc1.id)).toBeCloseTo(0.5, 6);
    expect(await usageForAccount(workspaceId, acc2.id)).toBeCloseTo(0.01, 6);

    const runs = await listRuns(workspaceId, 10);
    expect(runs.filter((entry) => entry.id === run.id)).toHaveLength(1);
    expect(runs[0]?.accountLabel).toBe("Backup account");
  });

  it("(b) honors Retry-After on 429, cools down the first account and rotates without duplicate runs or holds", async () => {
    const now = new Date("2026-12-27T12:00:00.000Z");
    const { workspaceId } = await insertWorkspace({ budgetCap: "5" });
    const token1 = tokenFor("b1");
    const token2 = tokenFor("b2");
    const acc1 = await insertAccount(workspaceId, {
      label: "Rate limited account",
      token: token1,
      priority: 1,
      budgetCapUsd: "5",
    });
    const secondAcc = await insertAccount(workspaceId, {
      label: "Second account",
      token: token2,
      priority: 2,
      budgetCapUsd: "5",
    });
    await addTrackedCreator(workspaceId, acc1.id, "b");

    const client = makeFakeClient({
      starts: {
        [token1]: new ApifyHttpError("Apify POST failed (HTTP 429)", {
          status: 429,
          retryAfterMs: 60_000,
        }),
      },
    });
    const { run, result, finished } = await createAndProcess(workspaceId, client, {
      now,
      useClientDataset: true,
    });
    expect(result.status).toBe("succeeded");
    expect(client.startCalls).toEqual([token1, token2]);
    expect(finished?.connectionId).toBe(secondAcc.id);
    expect(finished?.accountLabel).toBe("Second account");

    const accounts = await pool.query(
      "select id, status, cooldown_until, last_error from provider_connections where workspace_id = $1 order by priority",
      [workspaceId],
    );
    expect(accounts.rows[0].id).toBe(acc1.id);
    expect(accounts.rows[0].status).toBe("cooldown");
    expect(new Date(String(accounts.rows[0].cooldown_until)).getTime()).toBe(
      now.getTime() + 60_000,
    );
    expect(String(accounts.rows[0].last_error)).toContain("429");
    expect(String(accounts.rows[0].last_error)).not.toContain(token1);
    expect(accounts.rows[1].id).toBe(secondAcc.id);
    expect(accounts.rows[1].status).toBe("active");

    const runRows = await pool.query(
      "select id, status, connection_id from scrape_runs where workspace_id = $1",
      [workspaceId],
    );
    expect(runRows.rows).toHaveLength(1);
    expect(runRows.rows[0].id).toBe(run.id);
    expect(runRows.rows[0].connection_id).toBe(secondAcc.id);

    const events = await pool.query(
      "select kind, connection_id, amount_usd from usage_events where workspace_id = $1 and run_id = $2 order by kind",
      [workspaceId, run.id],
    );
    expect(events.rows.filter((row) => row.kind === "hold")).toHaveLength(1);
    for (const row of events.rows) {
      expect(row.connection_id).toBe(secondAcc.id);
    }
    expect(await usageForAccount(workspaceId, acc1.id)).toBe(0);
    expect(await usageForAccount(workspaceId, secondAcc.id)).toBeCloseTo(0.01, 6);
  });

  it("(c) marks 401/402/quota failures invalid/exhausted, rotates to next key and never leaks tokens", async () => {
    const { workspaceId } = await insertWorkspace({ budgetCap: "5" });
    const token1 = tokenFor("c1");
    const token2 = tokenFor("c2");
    const token3 = tokenFor("c3");
    const acc1 = await insertAccount(workspaceId, {
      label: "Invalid auth account",
      token: token1,
      priority: 1,
    });
    await insertAccount(workspaceId, {
      label: "Quota exhausted account",
      token: token2,
      priority: 2,
    });
    const acc3 = await insertAccount(workspaceId, {
      label: "Healthy third account",
      token: token3,
      priority: 3,
    });
    await addTrackedCreator(workspaceId, acc1.id, "c");

    const client = makeFakeClient({
      starts: {
        [token1]: new Error(`invalid token ${token1} (HTTP 401)`),
        [token2]: new ApifyHttpError("Apify POST failed (HTTP 402) quota exceeded", {
          status: 402,
        }),
      },
    });
    const { run, result, finished } = await createAndProcess(workspaceId, client, {
      useClientDataset: true,
    });
    expect(result.status).toBe("succeeded");
    expect(client.startCalls).toEqual([token1, token2, token3]);
    expect(finished?.connectionId).toBe(acc3.id);

    const accounts = await pool.query(
      "select id, status, last_error from provider_connections where workspace_id = $1 order by priority",
      [workspaceId],
    );
    expect(accounts.rows.map((row) => row.status)).toEqual(["invalid", "exhausted", "active"]);
    const serialized = JSON.stringify({
      accounts: accounts.rows,
      logs: finished?.logs ?? [],
      error: finished?.error,
    });
    expect(serialized).not.toContain(token1);
    expect(serialized).not.toContain(token2);
    expect(serialized).not.toContain(token3);

    const holds = await pool.query(
      "select connection_id from usage_events where workspace_id = $1 and run_id = $2 and kind = 'hold'",
      [workspaceId, run.id],
    );
    expect(holds.rows).toHaveLength(1);
    expect(holds.rows[0].connection_id).toBe(acc3.id);
  });

  it("(d) fails the run cleanly with an actionable message when all accounts are unavailable", async () => {
    const now = new Date("2026-12-27T12:00:00.000Z");
    const { workspaceId } = await insertWorkspace({ budgetCap: "5" });
    const until = new Date(now.getTime() + 3_600_000).toISOString();
    const acc1 = await insertAccount(workspaceId, {
      label: "Exhausted",
      token: tokenFor("d1"),
      priority: 1,
      status: "exhausted",
    });
    await insertAccount(workspaceId, {
      label: "Cooling",
      token: tokenFor("d2"),
      priority: 2,
      status: "cooldown",
      cooldownUntil: until,
    });
    await addTrackedCreator(workspaceId, acc1.id, "d");

    const client = makeFakeClient();
    const { finished } = await createAndProcess(workspaceId, client, { now });
    expect(finished?.status).toBe("failed");
    expect(finished?.error).toMatch(
      /^All Apify accounts are exhausted, invalid, or rate-limited until /,
    );
    expect(finished?.error).toContain(until);
    expect(client.startCalls).toEqual([]);
    const events = await pool.query("select count(*)::int as n from usage_events where workspace_id = $1", [
      workspaceId,
    ]);
    expect(events.rows[0].n).toBe(0);
  });

  it("(e) keeps polling and dataset fetch pinned to the starting account, honoring Retry-After mid-run", async () => {
    const { workspaceId } = await insertWorkspace({ budgetCap: "5" });
    const token1 = tokenFor("e1");
    const token2 = tokenFor("e2");
    const acc1 = await insertAccount(workspaceId, { label: "Starting account", token: token1, priority: 1 });
    await insertAccount(workspaceId, { label: "Unused account", token: token2, priority: 2 });
    await addTrackedCreator(workspaceId, acc1.id, "e");

    let polls = 0;
    const sleeps: number[] = [];
    const client = makeFakeClient({
      getRun: (runId, _token) => {
        polls += 1;
        if (polls === 1) {
          throw new ApifyHttpError("Apify GET failed (HTTP 429)", {
            status: 429,
            retryAfterMs: 3000,
          });
        }
        return { id: runId, status: "SUCCEEDED", usageTotalUsd: 0.02 };
      },
      fetch: (_datasetId, fetchToken) => {
        expect(fetchToken).toBe(token1);
        return [];
      },
    });
    const { result, finished } = await createAndProcess(workspaceId, client, {
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      pollIntervalMs: 5,
      useClientDataset: true,
    });
    expect(result.status).toBe("succeeded");
    expect(client.startCalls).toEqual([token1]);
    expect(client.getRunCalls.length).toBeGreaterThanOrEqual(2);
    expect(client.getRunCalls.every((call) => call.token === token1)).toBe(true);
    expect(client.fetchCalls).toHaveLength(1);
    expect(client.fetchCalls[0]?.token).toBe(token1);
    expect(sleeps).toContain(3000);
    expect(finished?.connectionId).toBe(acc1.id);
    expect(finished?.accountLabel).toBe("Starting account");

    const accounts = await pool.query(
      "select id, status, cooldown_until from provider_connections where workspace_id = $1 order by priority",
      [workspaceId],
    );
    expect(accounts.rows[0].status).toBe("cooldown");
    expect(accounts.rows[0].cooldown_until).not.toBeNull();
  });

  it("(e2) resumed in-flight runs stay pinned to the account stored on the run", async () => {
    const { workspaceId } = await insertWorkspace({ budgetCap: "5" });
    const token1 = tokenFor("e2a");
    const token2 = tokenFor("e2b");
    await insertAccount(workspaceId, { label: "Account one", token: token1, priority: 1 });
    const acc2 = await insertAccount(workspaceId, { label: "Pinned account", token: token2, priority: 2 });
    const configId = await addTrackedCreator(workspaceId, acc2.id, "e2");
    const runId = `luk49-resumed-${randomUUID().slice(0, 8)}`;
    await pool.query(
      `insert into scrape_runs
         (id, workspace_id, provider, connection_id, apify_run_id, dataset_id, status, trigger,
          target_config_ids, platforms, created_at)
       values ($1, $2, 'apify', $3, 'resumed-apify-run', 'resumed-dataset', 'running', 'manual',
               $4::jsonb, $5::jsonb, now())`,
      [runId, workspaceId, acc2.id, JSON.stringify([configId]), JSON.stringify(["x"])],
    );
    const client = makeFakeClient();
    const result = await processScrapeRun(
      { workspaceId, runId },
      {
        apifyClient: client,
        sleep: async () => undefined,
        pollIntervalMs: 1,
        skipReenqueue: true,
        useClientDataset: true,
      },
    );
    expect(result.status).toBe("succeeded");
    expect(client.startCalls).toEqual([]);
    expect(client.getRunCalls).toHaveLength(1);
    expect(client.getRunCalls[0]?.token).toBe(token2);
    expect(client.fetchCalls).toHaveLength(1);
    expect(client.fetchCalls[0]?.token).toBe(token2);
  });

  it("(f) records holds and settlements per account while enforcing workspace aggregate and daily caps", async () => {
    const now = new Date("2026-12-27T12:00:00.000Z");
    const { workspaceId } = await insertWorkspace({ budgetCap: "1" });
    const acc1 = await insertAccount(workspaceId, {
      label: "Account one",
      token: tokenFor("f1"),
      priority: 1,
      budgetCapUsd: "0.5",
    });
    const acc2 = await insertAccount(workspaceId, {
      label: "Account two",
      token: tokenFor("f2"),
      priority: 2,
      budgetCapUsd: "1",
    });
    const run1 = `luk49-f-run1-${randomUUID().slice(0, 8)}`;
    const run2 = `luk49-f-run2-${randomUUID().slice(0, 8)}`;
    const run3 = `luk49-f-run3-${randomUUID().slice(0, 8)}`;
    const run4 = `luk49-f-run4-${randomUUID().slice(0, 8)}`;
    for (const runId of [run1, run2, run3, run4]) await insertRunRow(workspaceId, runId);

    const hold1 = await reserveBudget({
      workspaceId,
      runId: run1,
      connectionId: acc1.id,
      amountUsd: 0.3,
      now,
    });
    expect(hold1.created).toBe(true);
    const holdRow = await pool.query(
      "select connection_id from usage_events where workspace_id = $1 and idempotency_key = $2",
      [workspaceId, `run:${run1}:hold`],
    );
    expect(holdRow.rows[0].connection_id).toBe(acc1.id);

    let accountCapError: unknown = null;
    try {
      await reserveBudget({
        workspaceId,
        runId: run2,
        connectionId: acc1.id,
        amountUsd: 0.4,
        now,
      });
    } catch (err) {
      accountCapError = err;
    }
    expect(accountCapError).toBeInstanceOf(AccountBudgetCapError);
    expect((accountCapError as AccountBudgetCapError).code).toBe("ACCOUNT_BUDGET_CAP");
    expect((accountCapError as AccountBudgetCapError).accountId).toBe(acc1.id);

    const hold2 = await reserveBudget({
      workspaceId,
      runId: run2,
      connectionId: acc2.id,
      amountUsd: 0.4,
      now,
    });
    expect(hold2.created).toBe(true);

    let workspaceCapError: unknown = null;
    try {
      await reserveBudget({
        workspaceId,
        runId: run3,
        connectionId: acc2.id,
        amountUsd: 0.4,
        now,
      });
    } catch (err) {
      workspaceCapError = err;
    }
    expect(workspaceCapError).toBeInstanceOf(BudgetCapError);
    expect(workspaceCapError).not.toBeInstanceOf(AccountBudgetCapError);

    const settled = await settleBudget({
      workspaceId,
      runId: run1,
      observedUsd: 0.12,
      reservedUsd: 0.3,
      now,
    });
    expect(settled.created).toBe(true);
    expect(settled.settledUsd).toBeCloseTo(0.12, 6);
    expect(await usageForAccount(workspaceId, acc1.id, now)).toBeCloseTo(0.12, 6);
    expect(await usageForAccount(workspaceId, acc2.id, now)).toBeCloseTo(0.4, 6);

    const released = await releaseBudgetHold({ workspaceId, runId: run2, now });
    expect(released.released).toBe(true);
    expect(await usageForAccount(workspaceId, acc2.id, now)).toBeCloseTo(0, 6);
    expect(await usageForAccount(workspaceId, acc1.id, now)).toBeCloseTo(0.12, 6);
    const status = await getBudgetStatus(workspaceId, { now });
    expect(status.usedUsd).toBeCloseTo(0.12, 6);

    await pool.query(
      "update workspace_settings set daily_budget_cap_usd = $2 where workspace_id = $1",
      [workspaceId, "0.05"],
    );
    let dailyError: unknown = null;
    try {
      await reserveBudget({
        workspaceId,
        runId: run4,
        connectionId: acc1.id,
        amountUsd: 0.1,
        now,
      });
    } catch (err) {
      dailyError = err;
    }
    expect(dailyError).toBeInstanceOf(DailyBudgetCapError);
  });

  it("(g) legacy single-key workspace rows read and run seamlessly as account #1", async () => {
    const { workspaceId } = await insertWorkspace({ budgetCap: "5" });
    const legacyToken = tokenFor("legacy");
    const acc = await insertAccount(workspaceId, {
      label: "Legacy Apify key",
      token: legacyToken,
      status: "connected",
      budgetCapUsd: "5",
    });
    await addTrackedCreator(workspaceId, acc.id, "g");

    const accounts = await listPublicApifyAccounts(workspaceId);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      id: acc.id,
      label: "Legacy Apify key",
      status: "active",
      priority: 1,
      enabled: true,
      hasKey: true,
      last4: acc.last4,
      budgetCapUsd: 5,
    });
    const serialized = JSON.stringify(accounts);
    expect(serialized).not.toContain(legacyToken);
    expect(serialized).not.toContain("secretCiphertext");
    expect(serialized).not.toContain("secret_ciphertext");
    expect(serialized).not.toContain("ciphertext");

    const legacyPublic = await getPublicConnection(workspaceId);
    expect(legacyPublic.label).toBe("Legacy Apify key");
    expect(legacyPublic.hasKey).toBe(true);
    expect(legacyPublic.last4).toBe(acc.last4);

    const client = makeFakeClient();
    const { result, finished } = await createAndProcess(workspaceId, client, {
      useClientDataset: true,
    });
    expect(result.status).toBe("succeeded");
    expect(client.startCalls).toEqual([legacyToken]);
    expect(finished?.accountLabel).toBe("Legacy Apify key");
  });

  it("(h) Settings API validates auth/input, manages accounts, masks secrets and stays offline for demo tokens", async () => {
    const { workspaceId } = await insertWorkspace({ budgetCap: "5" });
    authState.ctx = {
      user: { id: "usr-luk49", name: "LUK49", email: "luk49@openeden.test", role: "admin" },
      workspace: {
        id: workspaceId,
        name: "LUK49 API",
        slug: `luk49-api-${suffix}`,
        onboardingComplete: true,
        settings: { demoMode: false },
      },
      instance: {},
    };
    const jsonRequest = (url: string, method: string, body?: unknown) =>
      new Request(url, {
        method,
        headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });

    authState.ctx = null;
    const unauthResponses = await Promise.all([
      listAccountsRoute(),
      addAccountRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts", "POST", {
          token: "apify_api_demo_unauthed_1234",
        }),
      ),
      patchAccountRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts/x", "PATCH", { enabled: false }),
        { params: Promise.resolve({ id: "x" }) },
      ),
      deleteAccountRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts/x", "DELETE"),
        { params: Promise.resolve({ id: "x" }) },
      ),
      testAccountRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts/x/test", "POST", {}),
        { params: Promise.resolve({ id: "x" }) },
      ),
      replaceKeyRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts/x/key", "POST", {
          token: "apify_api_demo_unauthed_5678",
        }),
        { params: Promise.resolve({ id: "x" }) },
      ),
      orderRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts/order", "POST", {
          accountIds: ["x"],
        }),
      ),
      reorderAccountsRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts", "PATCH", {
          accountIds: ["x"],
        }),
      ),
    ]);
    for (const response of unauthResponses) {
      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toEqual({ error: "Unauthorized" });
    }
    authState.ctx = {
      user: { id: "usr-luk49", name: "LUK49", email: "luk49@openeden.test", role: "admin" },
      workspace: {
        id: workspaceId,
        name: "LUK49 API",
        slug: `luk49-api-${suffix}`,
        onboardingComplete: true,
        settings: { demoMode: false },
      },
      instance: {},
    };

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("network should not be called"));
    try {
      const token1 = "apify_api_demo_route_1111";
      const token2 = "apify_api_demo_route_2222";
      const add1 = await addAccountRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts", "POST", {
          token: token1,
          label: "Primary route account",
          budgetCapUsd: 2.5,
        }),
      );
      expect(add1.status).toBe(200);
      const add1Data = (await add1.json()) as Record<string, unknown>;
      const account1 = add1Data.account as Record<string, unknown>;
      expect(account1.label).toBe("Primary route account");
      expect(account1.priority).toBe(1);
      expect(account1.hasKey).toBe(true);
      expect(String(account1.maskedKey)).toContain("1111");
      expect(JSON.stringify(add1Data)).not.toContain(token1);
      expect(JSON.stringify(add1Data)).not.toContain("ciphertext");

      const add2 = await addAccountRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts", "POST", {
          token: token2,
          label: "Backup route account",
          budgetCapUsd: null,
        }),
      );
      expect(add2.status).toBe(200);
      const add2Data = (await add2.json()) as Record<string, unknown>;
      const account2 = add2Data.account as Record<string, unknown>;
      expect(account2.priority).toBe(2);
      expect(account2.budgetCapUsd).toBeNull();

      const list = await listAccountsRoute();
      expect(list.status).toBe(200);
      const listData = (await list.json()) as { accounts: Record<string, unknown>[] };
      expect(listData.accounts).toHaveLength(2);
      const listSerialized = JSON.stringify(listData);
      expect(listSerialized).not.toContain(token1);
      expect(listSerialized).not.toContain(token2);
      expect(listSerialized).not.toContain("secretCiphertext");
      expect(listSerialized).not.toContain("secret_ciphertext");
      expect(listSerialized).not.toContain("ciphertext");

      const update = await patchAccountRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts/" + String(account2.id), "PATCH", {
          label: "Backup renamed",
          budgetCapUsd: 3.5,
          enabled: false,
        }),
        { params: Promise.resolve({ id: String(account2.id) }) },
      );
      expect(update.status).toBe(200);
      const updateData = (await update.json()) as { account: Record<string, unknown> };
      expect(updateData.account.label).toBe("Backup renamed");
      expect(updateData.account.budgetCapUsd).toBe(3.5);
      expect(updateData.account.status).toBe("disabled");

      const enable = await patchAccountRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts/" + String(account2.id), "PATCH", {
          enabled: true,
        }),
        { params: Promise.resolve({ id: String(account2.id) }) },
      );
      expect(enable.status).toBe(200);

      const reorder = await orderRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts/order", "POST", {
          accountIds: [String(account2.id), String(account1.id)],
        }),
      );
      expect(reorder.status).toBe(200);
      const reorderData = (await reorder.json()) as { accounts: Record<string, unknown>[] };
      expect(reorderData.accounts.map((entry) => entry.id)).toEqual([
        account2.id,
        account1.id,
      ]);
      expect(reorderData.accounts.map((entry) => entry.priority)).toEqual([1, 2]);

      const replacedToken = "apify_api_demo_route_9999";
      const replace = await replaceKeyRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts/" + String(account2.id) + "/key", "POST", {
          token: replacedToken,
        }),
        { params: Promise.resolve({ id: String(account2.id) }) },
      );
      expect(replace.status).toBe(200);
      const replaceData = (await replace.json()) as { account: Record<string, unknown> };
      expect(replaceData.account.last4).toBe("9999");
      expect(JSON.stringify(replaceData)).not.toContain(replacedToken);

      const tested = await testAccountRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts/" + String(account2.id) + "/test", "POST", {}),
        { params: Promise.resolve({ id: String(account2.id) }) },
      );
      expect(tested.status).toBe(200);
      const testedData = (await tested.json()) as Record<string, unknown>;
      expect(testedData.ok).toBe(true);
      expect(testedData.demo).toBe(true);
      expect(JSON.stringify(testedData)).not.toContain(replacedToken);

      const badToken = await addAccountRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts", "POST", {
          token: "not-an-apify-token",
        }),
      );
      expect(badToken.status).toBe(400);
      const badTokenData = (await badToken.json()) as { error?: string };
      expect(badTokenData.error).not.toContain("not-an-apify-token");

      const badAdd = await addAccountRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts", "POST", { token: 123 }),
      );
      expect(badAdd.status).toBe(400);
      const emptyPatch = await patchAccountRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts/" + String(account2.id), "PATCH", {}),
        { params: Promise.resolve({ id: String(account2.id) }) },
      );
      expect(emptyPatch.status).toBe(400);
      const badReorder = await orderRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts/order", "POST", {
          accountIds: ["missing-account"],
        }),
      );
      expect(badReorder.status).toBe(400);

      const other = await insertWorkspace({ budgetCap: "5" });
      const otherAccount = await insertAccount(other.workspaceId, {
        label: "Other workspace",
        token: tokenFor("other"),
        priority: 1,
      });
      const foreignDelete = await deleteAccountRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts/" + otherAccount.id, "DELETE"),
        { params: Promise.resolve({ id: otherAccount.id }) },
      );
      expect(foreignDelete.status).toBe(404);
      const stillThere = await pool.query(
        "select id from provider_connections where id = $1",
        [otherAccount.id],
      );
      expect(stillThere.rows).toHaveLength(1);

      const deleted = await deleteAccountRoute(
        jsonRequest("http://localhost/api/settings/apify/accounts/" + String(account1.id), "DELETE"),
        { params: Promise.resolve({ id: String(account1.id) }) },
      );
      expect(deleted.status).toBe(200);
      const deletedData = (await deleted.json()) as { accounts: Record<string, unknown>[] };
      expect(deletedData.accounts).toHaveLength(1);

      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
