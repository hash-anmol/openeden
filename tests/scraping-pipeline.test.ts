import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db";
import { PLATFORMS } from "@/lib/adapters/registry";
import { ActiveRunError, BudgetCapError } from "@/server/scraping/errors";
import { createRunForWorkspace, getRun } from "@/server/scraping/run-service";
import { processScrapeRun } from "@/server/jobs/scrape-processor";

const suffix = randomUUID().slice(0, 8);
const workspaceId = `ws-test-pipeline-${suffix}`;
const creatorIds = [`cr-test-a-${suffix}`, `cr-test-b-${suffix}`];
const accountIds = [`acc-x-test-a-${suffix}`, `acc-x-test-b-${suffix}`];
const handles = [`testxa_${suffix}`, `testxb_${suffix}`];

async function ownerUserId(): Promise<string> {
  const res = await pool.query("select id from users order by created_at asc limit 1");
  if (res.rows[0]) return String(res.rows[0].id);
  const id = `usr-test-${suffix}`;
  await pool.query(
    "insert into users (id, name, email, email_verified, role, created_at, updated_at) values ($1, 'Test', $2, true, 'admin', now(), now())",
    [id, `test-${suffix}@openeden.local`],
  );
  return id;
}

async function setupWorkspace(): Promise<void> {
  const owner = await ownerUserId();
  await pool.query(
    `insert into workspaces (id, name, slug, owner_id, onboarding_complete, created_at, updated_at)
     values ($1, 'Test Scraping WS', $2, $3, true, now(), now())`,
    [workspaceId, `ws-test-${suffix}`, owner],
  );
  await pool.query(
    `insert into workspace_settings
       (workspace_id, timezone, daily_time, max_posts_per_run, budget_cap_usd, demo_mode, contributor_opt_in, actor_choices, created_at, updated_at)
     values ($1, 'Asia/Kolkata', '06:00', 50, '5', true, true, '{}'::jsonb, now(), now())`,
    [workspaceId],
  );
  const connectionId = `conn-${workspaceId}-apify`;
  await pool.query(
    `insert into provider_connections
       (id, workspace_id, provider, label, status, last4, key_version, budget_cap_usd, actor_config, created_at, updated_at)
     values ($1, $2, 'apify', 'Apify test', 'demo', 'demo', 1, '5', '{}'::jsonb, now(), now())`,
    [connectionId, workspaceId],
  );
  for (let i = 0; i < 2; i++) {
    await pool.query(
      `insert into creators (id, name, handle, bio, type, origin, created_at, updated_at)
       values ($1, $2, $3, '', 'Founder', 'local', now(), now())`,
      [creatorIds[i], `Test Creator ${i + 1}`, handles[i]],
    );
    await pool.query(
      `insert into creator_platform_accounts
         (id, creator_id, platform, platform_user_id, handle, followers, posts_count, median_views, enabled, created_at, updated_at)
       values ($1, $2, 'x', $3, $3, 2500, 25, 600, true, now(), now())`,
      [accountIds[i], creatorIds[i], handles[i]],
    );
    await pool.query(
      `insert into tracking_configs
         (id, workspace_id, account_id, connection_id, platform, target_handle, enabled, cadence, actor, max_items, created_at, updated_at)
       values ($1, $2, $3, $4, 'x', $5, true, 'Daily', $6, 10, now(), now())`,
      [`tc-test-${suffix}-${i}`, workspaceId, accountIds[i], connectionId, handles[i], PLATFORMS.x.actor],
    );
  }
}

async function cleanup(): Promise<void> {
  const runs = await pool.query("select id from scrape_runs where workspace_id = $1", [workspaceId]);
  for (const row of runs.rows) {
    const prefix = `demo-${String(row.id).toLowerCase()}-%`;
    await pool.query("delete from posts where platform_post_id like $1", [prefix]);
  }
  await pool.query("delete from usage_events where workspace_id = $1", [workspaceId]);
  await pool.query("delete from scrape_runs where workspace_id = $1", [workspaceId]);
  await pool.query("delete from scrape_jobs where workspace_id = $1", [workspaceId]);
  await pool.query("delete from tracking_configs where workspace_id = $1", [workspaceId]);
  await pool.query("delete from provider_connections where workspace_id = $1", [workspaceId]);
  await pool.query("delete from workspace_members where workspace_id = $1", [workspaceId]);
  await pool.query("delete from workspace_settings where workspace_id = $1", [workspaceId]);
  await pool.query("delete from workspaces where id = $1", [workspaceId]);
  await pool.query("delete from creators where id = any($1::text[])", [creatorIds]);
}

afterAll(async () => {
  await cleanup();
  try {
    await pool.end();
  } catch {
    // ignore
  }
});

describe("scrape run pipeline (demo mode)", () => {
  it("creates one queued run, processes it through mocked Apify, settles usage and is idempotent", async () => {
    await setupWorkspace();

    const enqueued: { workspaceId: string; runId: string }[] = [];
    const run = await createRunForWorkspace(
      { workspaceId, trigger: "manual", requestedBy: "test-user" },
      {
        enqueueJob: async (data) => {
          enqueued.push({ workspaceId: data.workspaceId, runId: data.runId });
          return "boss-job-test-1";
        },
      },
    );
    expect(run.id).toMatch(/^RUN-\d+$/);
    expect(run.status).toBe("queued");
    expect(run.trigger).toBe("manual");
    expect(run.creators).toBe(2);
    expect(run.postsByPlatform).toEqual({ x: 0 });
    expect(run.costUsd).toBe(0);
    expect(run.startedAt).toBeNull();
    expect(enqueued).toEqual([{ workspaceId, runId: run.id }]);

    const result = await processScrapeRun({ workspaceId, runId: run.id });
    expect(result.status).toBe("succeeded");
    expect(result.error).toBeUndefined();

    const finished = await getRun(workspaceId, run.id);
    expect(finished).not.toBeNull();
    expect(finished!.status).toBe("succeeded");
    expect(finished!.postsScanned).toBe(4);
    expect(finished!.postsNew).toBe(4);
    expect(finished!.postsByPlatform).toEqual({ x: 4 });
    expect(finished!.creators).toBe(2);
    expect(finished!.costUsd).toBeCloseTo(0.02, 6);
    expect(finished!.reservedUsd).toBeCloseTo(0.03, 6);
    expect(finished!.contributedCount).toBe(4);
    expect(finished!.error).toBeNull();
    expect(finished!.startedAt).not.toBeNull();
    expect(finished!.finishedAt).not.toBeNull();
    expect(finished!.durationMs).not.toBeNull();
    expect(finished!.apifyRunId).toBeTruthy();
    expect(finished!.logs.length).toBeGreaterThanOrEqual(6);
    expect(finished!.steps).toHaveLength(6);
    for (const step of finished!.steps) {
      expect(step.status).toBe("done");
      expect(typeof step.ms).toBe("number");
    }

    // Ledger: hold + release adjust + settle == observed usage.
    const ledger = await pool.query(
      "select kind, amount_usd from usage_events where workspace_id = $1 and run_id = $2 order by kind",
      [workspaceId, run.id],
    );
    expect(ledger.rows.map((r) => r.kind).sort()).toEqual(["adjust", "hold", "settle"]);
    const total = ledger.rows.reduce((sum, r) => sum + Number(r.amount_usd), 0);
    expect(total).toBeCloseTo(0.02, 6);

    // Posts + metric snapshots were written with this run id.
    const postPrefix = `demo-${run.id.toLowerCase()}-%`;
    const postsRes = await pool.query(
      "select id, text, views, platform from posts where platform_post_id like $1",
      [postPrefix],
    );
    expect(postsRes.rows).toHaveLength(4);
    for (const row of postsRes.rows) {
      expect(row.platform).toBe("x");
      expect(String(row.text).length).toBeGreaterThan(0);
      expect(Number(row.views)).toBeGreaterThan(0);
    }
    const metricsRes = await pool.query(
      "select count(*)::int as n from post_metrics where scrape_run_id = $1",
      [run.id],
    );
    expect(metricsRes.rows[0].n).toBe(4);

    // Re-delivering / retrying the same run never double-charges or dups posts.
    const logsBefore = finished!.logs.length;
    const retry = await processScrapeRun({ workspaceId, runId: run.id });
    expect(retry.status).toBe("skipped");
    expect(retry.skipped).toBe(true);
    const after = await getRun(workspaceId, run.id);
    expect(after!.logs.length).toBe(logsBefore);
    expect(after!.costUsd).toBeCloseTo(0.02, 6);
    const ledgerAfter = await pool.query("select count(*)::int as n from usage_events where run_id = $1", [
      run.id,
    ]);
    expect(ledgerAfter.rows[0].n).toBe(3);
    const postsAfter = await pool.query("select count(*)::int as n from posts where platform_post_id like $1", [
      postPrefix,
    ]);
    expect(postsAfter.rows[0].n).toBe(4);
  });

  it("guards duplicate active runs and rejects over-cap runs before creating one", async () => {
    const enqueued: string[] = [];
    const [first, second] = await Promise.allSettled([
      createRunForWorkspace(
        { workspaceId, trigger: "manual" },
        { enqueueJob: async (data) => {
          enqueued.push(data.runId);
          return null;
        } },
      ),
      createRunForWorkspace(
        { workspaceId, trigger: "manual" },
        { enqueueJob: async (data) => {
          enqueued.push(data.runId);
          return null;
        } },
      ),
    ]);
    const fulfilled = [first, second].filter((r) => r.status === "fulfilled");
    const rejected = [first, second].filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(ActiveRunError);
    expect(enqueued).toHaveLength(1);

    const activeRes = await pool.query(
      "select count(*)::int as n from scrape_runs where workspace_id = $1 and status in ('queued', 'running')",
      [workspaceId],
    );
    expect(activeRes.rows[0].n).toBe(1);

    // Third attempt while active still rejects with the existing run attached.
    let activeError: unknown = null;
    try {
      await createRunForWorkspace(
        { workspaceId, trigger: "manual" },
        { enqueueJob: async () => null },
      );
    } catch (err) {
      activeError = err;
    }
    expect(activeError).toBeInstanceOf(ActiveRunError);
    expect((activeError as ActiveRunError).run.status).toBe("queued");

    // Mark the active run failed so budget preflight is the next guard under test.
    await pool.query("update scrape_runs set status = 'failed' where workspace_id = $1 and status in ('queued', 'running')", [
      workspaceId,
    ]);
    const beforeCount = (await pool.query("select count(*)::int as n from scrape_runs where workspace_id = $1", [workspaceId]))
      .rows[0].n;

    // Cap below already-settled usage ($0.02); preflight rejects with no run created.
    await pool.query("update provider_connections set budget_cap_usd = '0.0001' where workspace_id = $1", [
      workspaceId,
    ]);
    let capError: unknown = null;
    try {
      await createRunForWorkspace(
        { workspaceId, trigger: "manual" },
        { enqueueJob: async () => "should-not-enqueue" },
      );
    } catch (err) {
      capError = err;
    }
    expect(capError).toBeInstanceOf(BudgetCapError);
    expect((capError as Error).message).toMatch(/^Budget cap reached/);
    const afterCount = (await pool.query("select count(*)::int as n from scrape_runs where workspace_id = $1", [workspaceId]))
      .rows[0].n;
    expect(afterCount).toBe(beforeCount);
  });

  it("fails a queued run cleanly if the cap is lowered before the worker reserves", async () => {
    await pool.query("update provider_connections set budget_cap_usd = '5' where workspace_id = $1", [
      workspaceId,
    ]);
    const run = await createRunForWorkspace(
      { workspaceId, trigger: "manual" },
      { enqueueJob: async () => "job-under-cap" },
    );
    // Tighten the cap after the queued run exists; the worker must reject the hold.
    await pool.query("update provider_connections set budget_cap_usd = '0.001' where workspace_id = $1", [
      workspaceId,
    ]);
    const usageBefore = await pool.query(
      "select count(*)::int as n from usage_events where workspace_id = $1",
      [workspaceId],
    );
    const result = await processScrapeRun({ workspaceId, runId: run.id });
    expect(result.status).toBe("failed");
    expect(result.error).toMatch(/^Budget cap reached/);
    const failed = await getRun(workspaceId, run.id);
    expect(failed!.status).toBe("failed");
    expect(failed!.costUsd).toBe(0);
    expect(failed!.postsNew).toBe(0);
    expect(failed!.error).toMatch(/^Budget cap reached/);
    expect(failed!.logs.some((l) => JSON.stringify(l).includes("Budget cap reached"))).toBe(true);
    const usageAfter = await pool.query(
      "select count(*)::int as n from usage_events where workspace_id = $1",
      [workspaceId],
    );
    expect(usageAfter.rows[0].n).toBe(usageBefore.rows[0].n);
    const failedPrefix = `demo-${run.id.toLowerCase()}-%`;
    const posts = await pool.query("select count(*)::int as n from posts where platform_post_id like $1", [
      failedPrefix,
    ]);
    expect(posts.rows[0].n).toBe(0);
  });

  it("defers a queued run when the workspace already has the max concurrent running runs", async () => {
    const runningIds = [`tbrun-${suffix}-run-1`, `tbrun-${suffix}-run-2`];
    const queuedId = `tbrun-${suffix}-queued`;
    for (const id of runningIds) {
      await pool.query(
        `insert into scrape_runs (id, workspace_id, provider, status, trigger, started_at)
         values ($1, $2, 'apify', 'running', 'manual', now())`,
        [id, workspaceId],
      );
    }
    await pool.query(
      `insert into scrape_runs (id, workspace_id, provider, status, trigger)
       values ($1, $2, 'apify', 'queued', 'manual')`,
      [queuedId, workspaceId],
    );

    const result = await processScrapeRun(
      { workspaceId, runId: queuedId },
      { skipReenqueue: true },
    );
    expect(result.status).toBe("deferred");
    const stillQueued = await getRun(workspaceId, queuedId);
    expect(stillQueued!.status).toBe("queued");
    expect(stillQueued!.startedAt).toBeNull();
    const runningCount = await pool.query(
      "select count(*)::int as n from scrape_runs where workspace_id = $1 and status = 'running'",
      [workspaceId],
    );
    expect(runningCount.rows[0].n).toBe(2);
  });
});
