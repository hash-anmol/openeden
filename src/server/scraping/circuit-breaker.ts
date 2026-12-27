import { pool } from "@/lib/db";
import { PLATFORM_ORDER, type Platform } from "@/lib/adapters/registry";
import {
  CIRCUIT_BREAKER_COOLDOWN_MS,
  CIRCUIT_BREAKER_ERROR_THRESHOLD,
} from "@/lib/scraping/constants";
import { sanitizeScrapeErrorMessage } from "@/lib/scraping/error-classify";

export interface CircuitBreakerState {
  workspaceId: string;
  platform: Platform;
  state: "closed" | "open";
  consecutiveErrors: number;
  openedAt: Date | null;
  openUntil: Date | null;
  lastError: string | null;
  lastErrorAt: Date | null;
  updatedAt: Date | null;
}

export interface CircuitBreakerView {
  platform: Platform;
  state: "closed" | "open";
  tripped: boolean;
  consecutiveErrors: number;
  openedAt: string | null;
  openUntil: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  threshold: number;
  cooldownMinutes: number;
}

function toDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

function mapRow(row: Record<string, unknown>): CircuitBreakerState {
  const platform = String(row.platform ?? "").toLowerCase() as Platform;
  return {
    workspaceId: String(row.workspace_id),
    platform,
    state: row.state === "open" ? "open" : "closed",
    consecutiveErrors: Number(row.consecutive_errors ?? 0),
    openedAt: toDate(row.opened_at),
    openUntil: toDate(row.open_until),
    lastError: row.last_error ? String(row.last_error) : null,
    lastErrorAt: toDate(row.last_error_at),
    updatedAt: toDate(row.updated_at),
  };
}

export function isCircuitTripped(
  row: Pick<CircuitBreakerState, "state" | "openUntil">,
  now: Date = new Date(),
): boolean {
  if (row.state !== "open") return false;
  if (!row.openUntil) return true;
  return row.openUntil.getTime() > now.getTime();
}

export async function getCircuitBreakerStates(
  workspaceId: string,
): Promise<CircuitBreakerState[]> {
  const res = await pool.query(
    "select * from platform_circuit_breakers where workspace_id = $1 order by platform asc",
    [workspaceId],
  );
  const byPlatform = new Map<string, CircuitBreakerState>();
  for (const row of res.rows) {
    const mapped = mapRow(row);
    byPlatform.set(mapped.platform, mapped);
  }
  return PLATFORM_ORDER.map((platform) => {
    const existing = byPlatform.get(platform);
    if (existing) return existing;
    return {
      workspaceId,
      platform,
      state: "closed" as const,
      consecutiveErrors: 0,
      openedAt: null,
      openUntil: null,
      lastError: null,
      lastErrorAt: null,
      updatedAt: null,
    };
  });
}

export async function getOpenCircuitPlatforms(
  workspaceId: string,
  now: Date = new Date(),
): Promise<Set<Platform>> {
  const states = await getCircuitBreakerStates(workspaceId);
  const open = new Set<Platform>();
  for (const state of states) {
    if (isCircuitTripped(state, now)) open.add(state.platform);
  }
  return open;
}

export async function isPlatformCircuitOpen(
  workspaceId: string,
  platform: Platform,
  now: Date = new Date(),
): Promise<boolean> {
  const res = await pool.query(
    "select state, open_until from platform_circuit_breakers where workspace_id = $1 and platform = $2 limit 1",
    [workspaceId, platform],
  );
  if (!res.rows[0]) return false;
  return isCircuitTripped(mapRow(res.rows[0]), now);
}

export async function recordPlatformSuccess(
  workspaceId: string,
  platform: Platform,
  now: Date = new Date(),
): Promise<void> {
  const iso = now.toISOString();
  await pool.query(
    `insert into platform_circuit_breakers
       (workspace_id, platform, state, consecutive_errors, opened_at, open_until, last_error, last_error_at, created_at, updated_at)
     values ($1, $2, 'closed', 0, null, null, null, null, $3, $3)
     on conflict (workspace_id, platform) do update
       set state = 'closed',
           consecutive_errors = 0,
           opened_at = null,
           open_until = null,
           last_error = null,
           last_error_at = null,
           updated_at = $3`,
    [workspaceId, platform, iso],
  );
}

export async function recordPlatformTransientFailure(
  workspaceId: string,
  platform: Platform,
  error: unknown,
  options: {
    now?: Date;
    threshold?: number;
    cooldownMs?: number;
  } = {},
): Promise<CircuitBreakerState> {
  const now = options.now ?? new Date();
  const threshold = Math.max(1, options.threshold ?? CIRCUIT_BREAKER_ERROR_THRESHOLD);
  const cooldownMs = Math.max(1, options.cooldownMs ?? CIRCUIT_BREAKER_COOLDOWN_MS);
  const message = sanitizeScrapeErrorMessage(error);
  const iso = now.toISOString();
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("select pg_advisory_xact_lock(hashtext($1))", [
      `circuit:${workspaceId}:${platform}`,
    ]);
    const existing = await client.query(
      "select * from platform_circuit_breakers where workspace_id = $1 and platform = $2 limit 1",
      [workspaceId, platform],
    );
    const prior = existing.rows[0] ? mapRow(existing.rows[0]) : null;
    const consecutive = (prior?.consecutiveErrors ?? 0) + 1;
    const trip = consecutive >= threshold;
    const openUntil = trip ? new Date(now.getTime() + cooldownMs) : prior?.openUntil ?? null;
    const openedAt = trip ? (prior?.state === "open" && prior.openedAt ? prior.openedAt : now) : null;
    const state: "open" | "closed" = trip ? "open" : "closed";
    await client.query(
      `insert into platform_circuit_breakers
         (workspace_id, platform, state, consecutive_errors, opened_at, open_until, last_error, last_error_at, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $8, $8)
       on conflict (workspace_id, platform) do update
         set state = excluded.state,
             consecutive_errors = excluded.consecutive_errors,
             opened_at = excluded.opened_at,
             open_until = excluded.open_until,
             last_error = excluded.last_error,
             last_error_at = excluded.last_error_at,
             updated_at = excluded.updated_at`,
      [
        workspaceId,
        platform,
        state,
        consecutive,
        openedAt ? openedAt.toISOString() : null,
        openUntil ? openUntil.toISOString() : null,
        message,
        iso,
      ],
    );
    await client.query("commit");
    return {
      workspaceId,
      platform,
      state,
      consecutiveErrors: consecutive,
      openedAt,
      openUntil,
      lastError: message,
      lastErrorAt: now,
      updatedAt: now,
    };
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function resetPlatformCircuit(
  workspaceId: string,
  platform: Platform,
  now: Date = new Date(),
): Promise<void> {
  const iso = now.toISOString();
  await pool.query(
    `insert into platform_circuit_breakers
       (workspace_id, platform, state, consecutive_errors, opened_at, open_until, last_error, last_error_at, created_at, updated_at)
     values ($1, $2, 'closed', 0, null, null, null, null, $3, $3)
     on conflict (workspace_id, platform) do update
       set state = 'closed',
           consecutive_errors = 0,
           opened_at = null,
           open_until = null,
           last_error = null,
           last_error_at = null,
           updated_at = $3`,
    [workspaceId, platform, iso],
  );
}

export function toCircuitBreakerView(
  state: CircuitBreakerState,
  now: Date = new Date(),
): CircuitBreakerView {
  const tripped = isCircuitTripped(state, now);
  return {
    platform: state.platform,
    state: state.state,
    tripped,
    consecutiveErrors: state.consecutiveErrors,
    openedAt: state.openedAt ? state.openedAt.toISOString() : null,
    openUntil: state.openUntil ? state.openUntil.toISOString() : null,
    lastError: state.lastError,
    lastErrorAt: state.lastErrorAt ? state.lastErrorAt.toISOString() : null,
    threshold: CIRCUIT_BREAKER_ERROR_THRESHOLD,
    cooldownMinutes: Math.round(CIRCUIT_BREAKER_COOLDOWN_MS / 60000),
  };
}
