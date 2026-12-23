import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { pool } from "@/lib/db";
import { BudgetCapError } from "@/server/scraping/errors";
import {
  getBudgetStatus,
  releaseBudgetHold,
  reserveBudget,
  settleBudget,
} from "@/server/scraping/budget";

const suffix = randomUUID().slice(0, 8);
const createdWorkspaces = new Set<string>();

async function makeWorkspace(capUsd: string, label: string): Promise<{ workspaceId: string; runIds: string[] }> {
  const workspaceId = `ws-test-budget-${label}-${suffix}`;
  createdWorkspaces.add(workspaceId);
  await pool.query(
    `insert into provider_connections (id, workspace_id, provider, label, status, budget_cap_usd)
     values ($1, $2, 'apify', 'Apify test', 'demo', $3)`,
    [`conn-${workspaceId}`, workspaceId, capUsd],
  );
  return { workspaceId, runIds: [] };
}

async function makeRun(workspaceId: string, n: number): Promise<string> {
  const runId = `tbrun-${randomUUID().slice(0, 8)}-${n}`;
  await pool.query(
    `insert into scrape_runs (id, workspace_id, provider, status, trigger)
     values ($1, $2, 'apify', 'queued', 'manual')`,
    [runId, workspaceId],
  );
  return runId;
}

async function usageTotal(workspaceId: string): Promise<number> {
  const res = await pool.query(
    "select coalesce(sum(amount_usd), 0)::text as total from usage_events where workspace_id = $1",
    [workspaceId],
  );
  return Number(res.rows[0]?.total ?? 0);
}

async function cleanup(workspaceId: string) {
  await pool.query("delete from usage_events where workspace_id = $1", [workspaceId]);
  await pool.query("delete from scrape_runs where workspace_id = $1", [workspaceId]);
  await pool.query("delete from provider_connections where workspace_id = $1", [workspaceId]);
}

afterEach(async () => {
  for (const ws of createdWorkspaces) {
    await cleanup(ws);
  }
  createdWorkspaces.clear();
});

afterAll(async () => {
  try {
    await pool.end();
  } catch {
    // ignore
  }
});

describe("budget reservation ledger", () => {
  it("creates a hold within cap and rejects a reservation that would exceed the cap", async () => {
    const { workspaceId } = await makeWorkspace("1", "cap");
    const run1 = await makeRun(workspaceId, 1);
    const run2 = await makeRun(workspaceId, 2);

    const hold = await reserveBudget({ workspaceId, runId: run1, amountUsd: 0.3 });
    expect(hold.created).toBe(true);
    expect(hold.amountUsd).toBe(0.3);
    expect(hold.capUsd).toBe(1);
    expect(hold.usedUsd).toBe(0.3);
    expect(hold.remainingUsd).toBe(0.7);
    expect(hold.idempotencyKey).toBe(`run:${run1}:hold`);

    const row = await pool.query("select kind, amount_usd from usage_events where workspace_id = $1", [
      workspaceId,
    ]);
    expect(row.rows).toHaveLength(1);
    expect(row.rows[0].kind).toBe("hold");
    expect(Number(row.rows[0].amount_usd)).toBe(0.3);

    let error: unknown = null;
    try {
      await reserveBudget({ workspaceId, runId: run2, amountUsd: 0.8 });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(BudgetCapError);
    expect((error as Error).message).toMatch(/^Budget cap reached/);
    expect((error as BudgetCapError).usedUsd).toBe(0.3);
    expect((error as BudgetCapError).capUsd).toBe(1);
    const rowsAfter = await pool.query("select id from usage_events where workspace_id = $1", [workspaceId]);
    expect(rowsAfter.rows).toHaveLength(1);
    expect(await usageTotal(workspaceId)).toBeCloseTo(0.3, 6);

    const status = await getBudgetStatus(workspaceId);
    expect(status.capUsd).toBe(1);
    expect(status.usedUsd).toBeCloseTo(0.3, 6);
  });

  it("is idempotent on retry: repeating the hold does not double-charge", async () => {
    const { workspaceId } = await makeWorkspace("1", "idemhold");
    const run = await makeRun(workspaceId, 1);

    const first = await reserveBudget({ workspaceId, runId: run, amountUsd: 0.25 });
    const second = await reserveBudget({ workspaceId, runId: run, amountUsd: 0.25 });
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.eventId).toBe(first.eventId);
    const rows = await pool.query("select id from usage_events where workspace_id = $1", [workspaceId]);
    expect(rows.rows).toHaveLength(1);
    expect(await usageTotal(workspaceId)).toBeCloseTo(0.25, 6);
  });

  it("serializes concurrent reservations under the lock so they cannot oversubscribe", async () => {
    const { workspaceId } = await makeWorkspace("0.5", "conc");
    const runA = await makeRun(workspaceId, 1);
    const runB = await makeRun(workspaceId, 2);

    const results = await Promise.allSettled([
      reserveBudget({ workspaceId, runId: runA, amountUsd: 0.3 }),
      reserveBudget({ workspaceId, runId: runB, amountUsd: 0.3 }),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(BudgetCapError);

    const rows = await pool.query(
      "select id from usage_events where workspace_id = $1 and kind = 'hold'",
      [workspaceId],
    );
    expect(rows.rows).toHaveLength(1);
    expect(await usageTotal(workspaceId)).toBeCloseTo(0.3, 6);
  });
});

describe("budget settlement", () => {
  it("settles a hold to observed usage and never double-settles on retry", async () => {
    const { workspaceId } = await makeWorkspace("1", "settle");
    const run = await makeRun(workspaceId, 1);
    await reserveBudget({ workspaceId, runId: run, amountUsd: 0.3 });
    expect(await usageTotal(workspaceId)).toBeCloseTo(0.3, 6);

    const settled = await settleBudget({ workspaceId, runId: run, observedUsd: 0.12 });
    expect(settled.created).toBe(true);
    expect(settled.settledUsd).toBeCloseTo(0.12, 6);
    expect(settled.releasedUsd).toBeCloseTo(0.3, 6);
    expect(await usageTotal(workspaceId)).toBeCloseTo(0.12, 6);

    const rows = await pool.query(
      "select kind, amount_usd from usage_events where workspace_id = $1 order by kind",
      [workspaceId],
    );
    const kinds = rows.rows.map((r) => r.kind).sort();
    expect(kinds).toEqual(["adjust", "hold", "settle"]);
    const settleRow = rows.rows.find((r) => r.kind === "settle");
    expect(Number(settleRow.amount_usd)).toBeCloseTo(0.12, 6);

    const retry = await settleBudget({ workspaceId, runId: run, observedUsd: 0.9 });
    expect(retry.created).toBe(false);
    expect(retry.settledUsd).toBeCloseTo(0.12, 6);
    const rowsAfter = await pool.query("select id from usage_events where workspace_id = $1", [workspaceId]);
    expect(rowsAfter.rows).toHaveLength(3);
    expect(await usageTotal(workspaceId)).toBeCloseTo(0.12, 6);
  });

  it("releases a hold when a run fails before spend, idempotently", async () => {
    const { workspaceId } = await makeWorkspace("1", "release");
    const run = await makeRun(workspaceId, 1);
    await reserveBudget({ workspaceId, runId: run, amountUsd: 0.4 });
    const released = await releaseBudgetHold({ workspaceId, runId: run });
    expect(released.released).toBe(true);
    expect(released.amountUsd).toBeCloseTo(0.4, 6);
    expect(await usageTotal(workspaceId)).toBeCloseTo(0, 6);

    const again = await releaseBudgetHold({ workspaceId, runId: run });
    expect(again.released).toBe(false);
    expect(again.reason).toBe("already-released");
    const rows = await pool.query("select id from usage_events where workspace_id = $1", [workspaceId]);
    expect(rows.rows).toHaveLength(2);
    expect(await usageTotal(workspaceId)).toBeCloseTo(0, 6);
  });

  it("does not release a hold after it has been settled", async () => {
    const { workspaceId } = await makeWorkspace("1", "settled-release");
    const run = await makeRun(workspaceId, 1);
    await reserveBudget({ workspaceId, runId: run, amountUsd: 0.2 });
    await settleBudget({ workspaceId, runId: run, observedUsd: 0.05 });
    const release = await releaseBudgetHold({ workspaceId, runId: run });
    expect(release.released).toBe(false);
    expect(release.reason).toBe("settled");
    expect(await usageTotal(workspaceId)).toBeCloseTo(0.05, 6);
  });
});
