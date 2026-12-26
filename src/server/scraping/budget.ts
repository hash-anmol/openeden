import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "@/lib/db";
import {
  budgetWindow,
  dailyBudgetWindow,
  roundUsd,
  withinBudget,
} from "@/lib/scraping/budget-math";
import { DEFAULT_BUDGET_CAP_USD } from "@/lib/scraping/constants";
import { AccountBudgetCapError, BudgetCapError, DailyBudgetCapError } from "./errors";

export interface BudgetStatus {
  capUsd: number;
  usedUsd: number;
  remainingUsd: number;
  periodStart: string;
  periodEnd: string;
  dailyCapUsd: number | null;
  dailyUsedUsd: number;
  dailyRemainingUsd: number | null;
  dailyPeriodStart: string;
  dailyPeriodEnd: string;
}

export interface ReserveBudgetInput {
  workspaceId: string;
  runId: string;
  connectionId?: string | null;
  amountUsd: number;
  capUsd?: number;
  now?: Date;
}

export interface ReserveBudgetResult {
  created: boolean;
  eventId: string;
  idempotencyKey: string;
  amountUsd: number;
  capUsd: number;
  usedUsd: number;
  remainingUsd: number;
}

export interface SettleBudgetInput {
  workspaceId: string;
  runId: string;
  observedUsd: number;
  reservedUsd?: number;
  connectionId?: string | null;
  now?: Date;
}

export interface ReassignBudgetHoldInput {
  workspaceId: string;
  runId: string;
  connectionId: string;
  now?: Date;
}

export interface SettleBudgetResult {
  created: boolean;
  eventId: string;
  settledUsd: number;
  releasedUsd: number;
}

export interface ReleaseBudgetResult {
  released: boolean;
  amountUsd: number;
  reason?: "no-hold" | "settled" | "already-released";
}

function budgetLockKey(workspaceId: string): string {
  return `budget:${workspaceId}`;
}

async function ledgerRunId(client: PoolClient, runId: string): Promise<string | null> {
  const res = await client.query("select id from scrape_runs where id = $1 limit 1", [runId]);
  return res.rows[0] ? String(res.rows[0].id) : null;
}

async function lockBudget(client: PoolClient, workspaceId: string): Promise<void> {
  await client.query("select pg_advisory_xact_lock(hashtext($1))", [budgetLockKey(workspaceId)]);
}

type BudgetQueryable = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

async function loadApifyAccountBudgets(
  client: BudgetQueryable,
  workspaceId: string,
): Promise<Array<{ id: string; label: string; capUsd: number | null }>> {
  const res = await client.query(
    `select id, label, budget_cap_usd
       from provider_connections
      where workspace_id = $1 and provider = 'apify'
      order by priority asc, created_at asc, id asc`,
    [workspaceId],
  );
  return res.rows.map((row) => {
    const raw = row.budget_cap_usd;
    const parsed = raw === null || raw === undefined || raw === "" ? null : Number(raw);
    return {
      id: String(row.id),
      label: String(row.label ?? "Apify"),
      capUsd: parsed !== null && Number.isFinite(parsed) ? parsed : null,
    };
  });
}

async function resolveCapUsd(
  client: BudgetQueryable,
  workspaceId: string,
  explicitCap?: number,
): Promise<number> {
  if (typeof explicitCap === "number" && Number.isFinite(explicitCap)) return explicitCap;
  const accounts = await loadApifyAccountBudgets(client, workspaceId);
  const settings = await client.query(
    "select budget_cap_usd from workspace_settings where workspace_id = $1 limit 1",
    [workspaceId],
  );
  const settingsRaw = settings.rows[0]?.budget_cap_usd;
  const settingsCap =
    settingsRaw !== undefined && settingsRaw !== null && Number.isFinite(Number(settingsRaw))
      ? Number(settingsRaw)
      : null;
  if (accounts.length === 1) {
    const accountCap = accounts[0].capUsd;
    if (accountCap !== null && settingsCap !== null) return Math.min(accountCap, settingsCap);
    if (accountCap !== null) return accountCap;
    if (settingsCap !== null) return settingsCap;
    return DEFAULT_BUDGET_CAP_USD;
  }
  if (accounts.length > 1) {
    return settingsCap ?? DEFAULT_BUDGET_CAP_USD;
  }
  return settingsCap ?? DEFAULT_BUDGET_CAP_USD;
}

export async function resolveWorkspaceMonthlyCapUsd(
  client: BudgetQueryable,
  workspaceId: string,
  explicitCap?: number,
): Promise<number> {
  return resolveCapUsd(client, workspaceId, explicitCap);
}

export async function resolveAccountForBudget(
  client: BudgetQueryable,
  workspaceId: string,
  connectionId?: string | null,
): Promise<{ id: string; label: string; capUsd: number | null } | null> {
  if (connectionId) {
    const res = await client.query(
      `select id, label, budget_cap_usd from provider_connections
        where workspace_id = $1 and id = $2 and provider = 'apify' limit 1`,
      [workspaceId, connectionId],
    );
    const row = res.rows[0];
    if (!row) return null;
    const parsed = row.budget_cap_usd === null || row.budget_cap_usd === undefined ? null : Number(row.budget_cap_usd);
    return {
      id: String(row.id),
      label: String(row.label ?? "Apify"),
      capUsd: parsed !== null && Number.isFinite(parsed) ? parsed : null,
    };
  }
  const accounts = await loadApifyAccountBudgets(client, workspaceId);
  return accounts[0] ?? null;
}

async function sumAccountUsageInPeriod(
  client: BudgetQueryable,
  workspaceId: string,
  connectionId: string,
  now: Date,
): Promise<number> {
  const { start, end } = budgetWindow(now);
  const res = await client.query(
    `select coalesce(sum(amount_usd), 0)::text as total
       from usage_events
      where workspace_id = $1
        and connection_id = $2
        and created_at >= $3
        and created_at < $4`,
    [workspaceId, connectionId, start.toISOString(), end.toISOString()],
  );
  return Number(res.rows[0]?.total ?? 0);
}

async function sumUsageInPeriod(
  client: PoolClient,
  workspaceId: string,
  now: Date,
): Promise<number> {
  const { start, end } = budgetWindow(now);
  const res = await client.query(
    `select coalesce(sum(amount_usd), 0)::text as total
       from usage_events
      where workspace_id = $1 and created_at >= $2 and created_at < $3`,
    [workspaceId, start.toISOString(), end.toISOString()],
  );
  return Number(res.rows[0]?.total ?? 0);
}

async function resolveDailyCapUsd(
  client: PoolClient,
  workspaceId: string,
): Promise<number | null> {
  const res = await client.query(
    "select daily_budget_cap_usd from workspace_settings where workspace_id = $1 limit 1",
    [workspaceId],
  );
  const raw = res.rows[0]?.daily_budget_cap_usd;
  if (raw === null || raw === undefined) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

async function sumDailyUsage(
  client: PoolClient,
  workspaceId: string,
  now: Date,
): Promise<number> {
  const { start, end } = dailyBudgetWindow(now);
  const res = await client.query(
    `select coalesce(sum(amount_usd), 0)::text as total
       from usage_events
      where workspace_id = $1 and created_at >= $2 and created_at < $3`,
    [workspaceId, start.toISOString(), end.toISOString()],
  );
  return Number(res.rows[0]?.total ?? 0);
}

export async function getBudgetStatus(
  workspaceId: string,
  opts?: { now?: Date; capUsd?: number },
): Promise<BudgetStatus> {
  const now = opts?.now ?? new Date();
  const { start, end } = budgetWindow(now);
  const client = await pool.connect();
  try {
    const capUsd = await resolveCapUsd(client, workspaceId, opts?.capUsd);
    const usedUsd = await sumUsageInPeriod(client, workspaceId, now);
    const dailyCapUsd = await resolveDailyCapUsd(client, workspaceId);
    const dailyUsedUsd = await sumDailyUsage(client, workspaceId, now);
    const dailyWindow = dailyBudgetWindow(now);
    return {
      capUsd,
      usedUsd: roundUsd(usedUsd, 6),
      remainingUsd: roundUsd(Math.max(0, capUsd - usedUsd), 6),
      periodStart: start.toISOString(),
      periodEnd: end.toISOString(),
      dailyCapUsd,
      dailyUsedUsd: roundUsd(dailyUsedUsd, 6),
      dailyRemainingUsd:
        dailyCapUsd === null ? null : roundUsd(Math.max(0, dailyCapUsd - dailyUsedUsd), 6),
      dailyPeriodStart: dailyWindow.start.toISOString(),
      dailyPeriodEnd: dailyWindow.end.toISOString(),
    };
  } finally {
    client.release();
  }
}

export async function reserveBudget(input: ReserveBudgetInput): Promise<ReserveBudgetResult> {
  const amountUsd = roundUsd(input.amountUsd, 6);
  if (!Number.isFinite(amountUsd) || amountUsd < 0) {
    throw new Error("Invalid budget reservation amount");
  }
  const now = input.now ?? new Date();
  const holdKey = `run:${input.runId}:hold`;
  const client = await pool.connect();
  try {
    await client.query("begin");
    await lockBudget(client, input.workspaceId);

    const existing = await client.query(
      "select id, amount_usd from usage_events where idempotency_key = $1 limit 1",
      [holdKey],
    );
    if (existing.rows[0]) {
      const capUsd = await resolveCapUsd(client, input.workspaceId, input.capUsd);
      const usedUsd = await sumUsageInPeriod(client, input.workspaceId, now);
      await client.query("commit");
      return {
        created: false,
        eventId: String(existing.rows[0].id),
        idempotencyKey: holdKey,
        amountUsd: Number(existing.rows[0].amount_usd),
        capUsd,
        usedUsd: roundUsd(usedUsd, 6),
        remainingUsd: roundUsd(Math.max(0, capUsd - usedUsd), 6),
      };
    }

    const capUsd = await resolveCapUsd(client, input.workspaceId, input.capUsd);
    const currentUsed = await sumUsageInPeriod(client, input.workspaceId, now);
    const dailyCapUsd = await resolveDailyCapUsd(client, input.workspaceId);
    if (dailyCapUsd !== null) {
      const dailyUsed = await sumDailyUsage(client, input.workspaceId, now);
      if (!withinBudget(dailyUsed, amountUsd, dailyCapUsd)) {
        throw new DailyBudgetCapError(roundUsd(dailyUsed, 6), dailyCapUsd, amountUsd);
      }
    }

    const account = await resolveAccountForBudget(
      client,
      input.workspaceId,
      input.connectionId ?? null,
    );
    if (account && account.capUsd !== null) {
      const accountUsed = await sumAccountUsageInPeriod(
        client,
        input.workspaceId,
        account.id,
        now,
      );
      if (!withinBudget(accountUsed, amountUsd, account.capUsd)) {
        throw new AccountBudgetCapError(
          roundUsd(accountUsed, 6),
          account.capUsd,
          amountUsd,
          account.label,
          account.id,
        );
      }
    }
    if (!withinBudget(currentUsed, amountUsd, capUsd)) {
      throw new BudgetCapError(roundUsd(currentUsed, 6), capUsd, amountUsd);
    }

    const eventId = `ue-${randomUUID()}`;
    const runRef = await ledgerRunId(client, input.runId);
    const accountConnectionId = account?.id ?? input.connectionId ?? null;
    await client.query(
      `insert into usage_events (id, workspace_id, run_id, connection_id, kind, amount_usd, idempotency_key, created_at)
       values ($1, $2, $3, $4, 'hold', $5, $6, $7)`,
      [
        eventId,
        input.workspaceId,
        runRef,
        accountConnectionId,
        amountUsd.toFixed(6),
        holdKey,
        now.toISOString(),
      ],
    );
    const usedUsd = roundUsd(currentUsed + amountUsd, 6);
    await client.query("commit");
    return {
      created: true,
      eventId,
      idempotencyKey: holdKey,
      amountUsd,
      capUsd,
      usedUsd,
      remainingUsd: roundUsd(Math.max(0, capUsd - usedUsd), 6),
    };
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function settleBudget(input: SettleBudgetInput): Promise<SettleBudgetResult> {
  const observedUsd = roundUsd(Math.max(0, input.observedUsd), 6);
  const now = input.now ?? new Date();
  const settleKey = `run:${input.runId}:settle`;
  const releaseKey = `run:${input.runId}:release`;
  const holdKey = `run:${input.runId}:hold`;
  const client = await pool.connect();
  try {
    await client.query("begin");
    await lockBudget(client, input.workspaceId);

    const existingSettle = await client.query(
      "select id, amount_usd from usage_events where idempotency_key = $1 limit 1",
      [settleKey],
    );
    if (existingSettle.rows[0]) {
      await client.query("commit");
      return {
        created: false,
        eventId: String(existingSettle.rows[0].id),
        settledUsd: Number(existingSettle.rows[0].amount_usd),
        releasedUsd: 0,
      };
    }

    const holdRow = await client.query(
      "select id, amount_usd, connection_id from usage_events where idempotency_key = $1 limit 1",
      [holdKey],
    );
    const reservedUsd = roundUsd(
      Math.max(0, holdRow.rows[0] ? Number(holdRow.rows[0].amount_usd) : input.reservedUsd ?? 0),
      6,
    );
    const connectionId =
      holdRow.rows[0]?.connection_id ?? input.connectionId ?? null;

    const runRef = await ledgerRunId(client, input.runId);
    if (reservedUsd > 0) {
      await client.query(
        `insert into usage_events (id, workspace_id, run_id, connection_id, kind, amount_usd, idempotency_key, created_at)
         values ($1, $2, $3, $4, 'adjust', $5, $6, $7)
         on conflict (idempotency_key) do nothing`,
        [
          `ue-${randomUUID()}`,
          input.workspaceId,
          runRef,
          connectionId,
          (-reservedUsd).toFixed(6),
          releaseKey,
          now.toISOString(),
        ],
      );
    }

    const settleId = `ue-${randomUUID()}`;
    await client.query(
      `insert into usage_events (id, workspace_id, run_id, connection_id, kind, amount_usd, idempotency_key, created_at)
       values ($1, $2, $3, $4, 'settle', $5, $6, $7)
       on conflict (idempotency_key) do nothing`,
      [
        settleId,
        input.workspaceId,
        runRef,
        connectionId,
        observedUsd.toFixed(6),
        settleKey,
        now.toISOString(),
      ],
    );
    const settled = await client.query(
      "select id, amount_usd from usage_events where idempotency_key = $1 limit 1",
      [settleKey],
    );
    await client.query("commit");
    return {
      created: true,
      eventId: String(settled.rows[0]?.id ?? settleId),
      settledUsd: Number(settled.rows[0]?.amount_usd ?? observedUsd),
      releasedUsd: reservedUsd,
    };
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function releaseBudgetHold(input: {
  workspaceId: string;
  runId: string;
  now?: Date;
}): Promise<ReleaseBudgetResult> {
  const now = input.now ?? new Date();
  const holdKey = `run:${input.runId}:hold`;
  const releaseKey = `run:${input.runId}:release`;
  const settleKey = `run:${input.runId}:settle`;
  const client = await pool.connect();
  try {
    await client.query("begin");
    await lockBudget(client, input.workspaceId);

    const settled = await client.query(
      "select id from usage_events where idempotency_key = $1 limit 1",
      [settleKey],
    );
    if (settled.rows[0]) {
      await client.query("commit");
      return { released: false, amountUsd: 0, reason: "settled" };
    }
    const released = await client.query(
      "select id from usage_events where idempotency_key = $1 limit 1",
      [releaseKey],
    );
    if (released.rows[0]) {
      await client.query("commit");
      return { released: false, amountUsd: 0, reason: "already-released" };
    }
    const holdRow = await client.query(
      "select id, amount_usd, connection_id from usage_events where idempotency_key = $1 limit 1",
      [holdKey],
    );
    if (!holdRow.rows[0]) {
      await client.query("commit");
      return { released: false, amountUsd: 0, reason: "no-hold" };
    }
    const reservedUsd = roundUsd(Math.max(0, Number(holdRow.rows[0].amount_usd)), 6);
    const connectionId = holdRow.rows[0].connection_id ?? null;
    const runRef = await ledgerRunId(client, input.runId);
    await client.query(
      `insert into usage_events (id, workspace_id, run_id, connection_id, kind, amount_usd, idempotency_key, created_at)
       values ($1, $2, $3, $4, 'adjust', $5, $6, $7)
       on conflict (idempotency_key) do nothing`,
      [
        `ue-${randomUUID()}`,
        input.workspaceId,
        runRef,
        connectionId,
        (-reservedUsd).toFixed(6),
        releaseKey,
        now.toISOString(),
      ],
    );
    await client.query("commit");
    return { released: true, amountUsd: reservedUsd };
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function reassignBudgetHold(
  input: ReassignBudgetHoldInput,
): Promise<{ reassigned: boolean; accountId: string; amountUsd: number; alreadySettled?: boolean }> {
  const now = input.now ?? new Date();
  const holdKey = `run:${input.runId}:hold`;
  const settleKey = `run:${input.runId}:settle`;
  const client = await pool.connect();
  try {
    await client.query("begin");
    await lockBudget(client, input.workspaceId);
    const holdRow = await client.query(
      "select id, amount_usd, connection_id from usage_events where idempotency_key = $1 limit 1",
      [holdKey],
    );
    const settled = await client.query(
      "select id from usage_events where idempotency_key = $1 limit 1",
      [settleKey],
    );
    if (!holdRow.rows[0]) {
      await client.query("commit");
      return { reassigned: false, accountId: input.connectionId, amountUsd: 0 };
    }
    if (settled.rows[0]) {
      await client.query("commit");
      return {
        reassigned: false,
        accountId: input.connectionId,
        amountUsd: Number(holdRow.rows[0].amount_usd),
        alreadySettled: true,
      };
    }
    const amountUsd = roundUsd(Math.max(0, Number(holdRow.rows[0].amount_usd)), 6);
    const previousConnectionId = holdRow.rows[0].connection_id
      ? String(holdRow.rows[0].connection_id)
      : null;
    if (previousConnectionId === input.connectionId) {
      await client.query("commit");
      return { reassigned: false, accountId: input.connectionId, amountUsd };
    }
    const account = await resolveAccountForBudget(client, input.workspaceId, input.connectionId);
    if (!account) {
      await client.query("rollback");
      throw new BudgetCapError(0, 0, amountUsd, "Apify account not found for budget hold.");
    }
    if (account.capUsd !== null) {
      const accountUsed = await sumAccountUsageInPeriod(
        client,
        input.workspaceId,
        account.id,
        now,
      );
      if (!withinBudget(accountUsed, amountUsd, account.capUsd)) {
        throw new AccountBudgetCapError(
          roundUsd(accountUsed, 6),
          account.capUsd,
          amountUsd,
          account.label,
          account.id,
        );
      }
    }
    await client.query(
      "update usage_events set connection_id = $1 where idempotency_key = $2",
      [input.connectionId, holdKey],
    );
    await client.query("commit");
    return { reassigned: true, accountId: input.connectionId, amountUsd };
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
