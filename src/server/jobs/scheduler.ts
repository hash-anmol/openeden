import type { Job } from "pg-boss";
import { pool } from "@/lib/db";
import { isDemoMode } from "@/lib/env";
import { type Platform } from "@/lib/adapters/registry";
import { isPlatformOn, mergeActorOverrides } from "@/lib/scraping/run-plan";
import { nextRunAtForCadence } from "@/lib/scraping/cadence";
import {
  isWorkspaceDue,
  pickDueWorkspaces,
  type SchedulerCandidate,
} from "@/lib/scraping/time";
import {
  ActiveRunError,
  BudgetCapError,
  ScrapingPausedError,
  WorkspaceConcurrencyError,
} from "@/server/scraping/errors";
import { isCircuitTripped } from "@/server/scraping/circuit-breaker";
import {
  createRunForWorkspace,
  type CreateRunDeps,
  type ScrapeRunQueueMessage,
} from "@/server/scraping/run-service";

export interface SchedulerJob {
  workspaceId?: string;
}

export interface SchedulerRunDeps {
  now?: Date;
  enqueueJob?: CreateRunDeps["enqueueJob"];
}

export interface SchedulerRunSummary {
  checked: number;
  due: number;
  queued: string[];
  skippedBudget: string[];
  skippedConflict: string[];
  skippedPaused: string[];
  errors: string[];
}

interface WorkspaceRow {
  workspace_id: string;
  timezone: string | null;
  daily_time: string | null;
  scraping_paused: boolean | null;
  demo_mode: boolean | null;
  actor_choices: unknown;
  connection_status: string | null;
  actor_config: unknown;
  active_runs: number;
}

interface DueConfigRow {
  id: string;
  workspace_id: string;
  platform: string;
  account_id: string | null;
  cadence: string | null;
  next_run_at: Date | string | null;
  last_run_at: Date | string | null;
  pin_active: boolean | null;
  dead_letter_at: Date | string | null;
}

interface CircuitRow {
  workspace_id: string;
  platform: string;
  state: string | null;
  open_until: Date | string | null;
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

interface LoadedSchedulerState {
  workspaces: WorkspaceRow[];
  dueConfigs: DueConfigRow[];
  openCircuits: Map<string, Set<string>>;
}

async function loadSchedulerState(
  workspaceId: string | undefined,
  now: Date,
): Promise<LoadedSchedulerState> {
  const [wsRes, configRes, circuitRes] = await Promise.all([
    pool.query(
      `select ws.workspace_id, ws.timezone, ws.daily_time, ws.scraping_paused, ws.demo_mode,
              ws.actor_choices, pc.status as connection_status, pc.actor_config,
              (select count(*)::int from scrape_runs sr
                where sr.workspace_id = ws.workspace_id and sr.status in ('queued', 'running')) as active_runs
         from workspace_settings ws
         left join lateral (
           select status, actor_config
             from provider_connections
            where workspace_id = ws.workspace_id and provider = 'apify'
            order by priority asc, created_at asc, id asc
            limit 1
         ) pc on true
        where ($1::text is null or ws.workspace_id = $1)
        order by ws.workspace_id asc`,
      [workspaceId ?? null],
    ),
    pool.query(
      `select tc.id, tc.workspace_id, tc.platform, tc.account_id, tc.cadence,
              tc.next_run_at, tc.last_run_at, tc.pin_active, tc.dead_letter_at,
              a.enabled as account_enabled
         from tracking_configs tc
         left join creator_platform_accounts a on a.id = tc.account_id
        where tc.enabled = true
          and (a.id is null or a.enabled = true)
          and tc.dead_letter_at is null
          and tc.next_run_at is not null
          and tc.next_run_at <= $2::timestamptz
          and ($1::text is null or tc.workspace_id = $1)
        order by tc.workspace_id asc, tc.next_run_at asc, tc.created_at asc, tc.id asc`,
      [workspaceId ?? null, now.toISOString()],
    ),
    pool.query(
      `select workspace_id, platform, state, open_until
         from platform_circuit_breakers
        where ($1::text is null or workspace_id = $1)`,
      [workspaceId ?? null],
    ),
  ]);

  const openCircuits = new Map<string, Set<string>>();
  for (const row of circuitRes.rows as CircuitRow[]) {
    const openUntil = toDate(row.open_until);
    if (isCircuitTripped({ state: row.state === "open" ? "open" : "closed", openUntil }, now)) {
      const wsKey = String(row.workspace_id);
      const set = openCircuits.get(wsKey) ?? new Set<string>();
      set.add(String(row.platform).toLowerCase());
      openCircuits.set(wsKey, set);
    }
  }

  return {
    workspaces: wsRes.rows as WorkspaceRow[],
    dueConfigs: configRes.rows as DueConfigRow[],
    openCircuits,
  };
}

export async function loadSchedulerCandidates(
  workspaceId?: string,
  now: Date = new Date(),
): Promise<SchedulerCandidate[]> {
  const state = await loadSchedulerState(workspaceId, now);
  const configsByWorkspace = new Map<string, DueConfigRow[]>();
  for (const row of state.dueConfigs) {
    const key = String(row.workspace_id);
    const list = configsByWorkspace.get(key) ?? [];
    list.push(row);
    configsByWorkspace.set(key, list);
  }
  const candidates: SchedulerCandidate[] = [];
  for (const ws of state.workspaces) {
    const workspaceIdValue = String(ws.workspace_id);
    const timezone = String(ws.timezone ?? "UTC");
    const dailyTime = String(ws.daily_time ?? "06:00");
    const activeRuns = Number(ws.active_runs ?? 0);
    const overrides = mergeActorOverrides(
      ws.actor_config as Record<string, { actor?: string; enabled?: boolean }> | null,
      ws.actor_choices as Record<string, { actor?: string; enabled?: boolean }> | null,
    );
    const open = state.openCircuits.get(workspaceIdValue) ?? new Set<string>();
    const configs = (configsByWorkspace.get(workspaceIdValue) ?? []).filter((config) => {
      const platform = String(config.platform).toLowerCase() as Platform;
      if (!isPlatformOn(platform, overrides)) return false;
      if (open.has(platform)) return false;
      const nextAt = toDate(config.next_run_at);
      const lastAt = toDate(config.last_run_at);
      if (!nextAt || nextAt.getTime() > now.getTime()) return false;
      if (lastAt && lastAt.getTime() >= nextAt.getTime()) return false;
      return true;
    });
    if (!configs.length) continue;
    candidates.push({
      workspaceId: workspaceIdValue,
      timezone,
      dailyTime,
      nextRunAt: new Date(now.getTime()),
      lastRunAt: null,
      activeRuns,
      dueConfigIds: configs.map((config) => String(config.id)),
    });
  }
  return candidates;
}

export async function runScheduler(
  opts: SchedulerRunDeps & { workspaceId?: string } = {},
): Promise<SchedulerRunSummary> {
  const now = opts.now ?? new Date();
  const state = await loadSchedulerState(opts.workspaceId, now);
  const configsByWorkspace = new Map<string, DueConfigRow[]>();
  for (const row of state.dueConfigs) {
    const key = String(row.workspace_id);
    const list = configsByWorkspace.get(key) ?? [];
    list.push(row);
    configsByWorkspace.set(key, list);
  }

  const workspaceMeta = new Map<string, WorkspaceRow>();
  for (const ws of state.workspaces) workspaceMeta.set(String(ws.workspace_id), ws);
  const configsById = new Map<string, DueConfigRow>();
  for (const config of state.dueConfigs) configsById.set(String(config.id), config);

  const candidates: SchedulerCandidate[] = [];
  const skippedPaused: string[] = [];
  let checked = 0;

  for (const ws of state.workspaces) {
    checked += 1;
    const workspaceIdValue = String(ws.workspace_id);
    const timezone = String(ws.timezone ?? "UTC");
    const dailyTime = String(ws.daily_time ?? "06:00");
    const activeRuns = Number(ws.active_runs ?? 0);
    const paused = Boolean(ws.scraping_paused);
    const demoWorkspace =
      Boolean(ws.demo_mode) || isDemoMode() || ws.connection_status === "demo";
    if (paused && !demoWorkspace) {
      skippedPaused.push(workspaceIdValue);
      continue;
    }
    const overrides = mergeActorOverrides(
      ws.actor_config as Record<string, { actor?: string; enabled?: boolean }> | null,
      ws.actor_choices as Record<string, { actor?: string; enabled?: boolean }> | null,
    );
    const open = state.openCircuits.get(workspaceIdValue) ?? new Set<string>();
    const dueConfigs = (configsByWorkspace.get(workspaceIdValue) ?? []).filter((config) => {
      const platform = String(config.platform).toLowerCase() as Platform;
      if (!isPlatformOn(platform, overrides)) return false;
      if (open.has(platform)) return false;
      if (config.dead_letter_at) return false;
      return true;
    });
    if (!dueConfigs.length) continue;
    const candidate: SchedulerCandidate = {
      workspaceId: workspaceIdValue,
      timezone,
      dailyTime,
      nextRunAt: new Date(now.getTime()),
      lastRunAt: null,
      activeRuns,
      dueConfigIds: dueConfigs.map((config) => String(config.id)),
    };
    if (!isWorkspaceDue(candidate, now)) continue;
    candidates.push(candidate);
  }

  const due = pickDueWorkspaces(candidates, now);
  const summary: SchedulerRunSummary = {
    checked,
    due: due.length,
    queued: [],
    skippedBudget: [],
    skippedConflict: [],
    skippedPaused,
    errors: [],
  };

  const updateConfigsNextRun = async (
    workspaceId: string,
    configIds: string[],
    extra?: { lastError?: string; nowIso: string; timezone: string; dailyTime: string },
  ): Promise<void> => {
    for (const configId of configIds) {
      const config = configsById.get(configId);
      if (!config) continue;
      const nextAt = nextRunAtForCadence(
        config.cadence ?? "Daily",
        extra?.dailyTime ?? "06:00",
        extra?.timezone ?? "UTC",
        now,
      );
      if (extra?.lastError !== undefined) {
        await pool.query(
          `update tracking_configs
              set next_run_at = $1, last_error = $2, updated_at = $3
            where workspace_id = $4 and id = $5`,
          [nextAt.toISOString(), extra.lastError, extra.nowIso, workspaceId, configId],
        );
      } else {
        await pool.query(
          `update tracking_configs
              set next_run_at = $1, updated_at = $2
            where workspace_id = $3 and id = $4`,
          [nextAt.toISOString(), extra?.nowIso ?? now.toISOString(), workspaceId, configId],
        );
      }
    }
  };

  for (const ws of due) {
    const dueConfigIds = ws.dueConfigIds ?? [];
    const meta = workspaceMeta.get(ws.workspaceId);
    try {
      const run = await createRunForWorkspace(
        {
          workspaceId: ws.workspaceId,
          trigger: "scheduled",
          now,
          dueOnly: true,
          targetConfigIds: dueConfigIds.length ? dueConfigIds : undefined,
        },
        { enqueueJob: opts.enqueueJob },
      );
      if (dueConfigIds.length) {
        await updateConfigsNextRun(ws.workspaceId, dueConfigIds, {
          nowIso: now.toISOString(),
          timezone: ws.timezone,
          dailyTime: ws.dailyTime,
        });
      }
      summary.queued.push(run.id);
    } catch (err) {
      if (err instanceof BudgetCapError) {
        if (dueConfigIds.length) {
          await updateConfigsNextRun(ws.workspaceId, dueConfigIds, {
            lastError: err.message,
            nowIso: now.toISOString(),
            timezone: ws.timezone,
            dailyTime: ws.dailyTime,
          });
        }
        summary.skippedBudget.push(ws.workspaceId);
        continue;
      }
      if (err instanceof ScrapingPausedError) {
        if (!summary.skippedPaused.includes(ws.workspaceId)) {
          summary.skippedPaused.push(ws.workspaceId);
        }
        continue;
      }
      if (err instanceof ActiveRunError || err instanceof WorkspaceConcurrencyError) {
        summary.skippedConflict.push(ws.workspaceId);
        continue;
      }
      void meta;
      const message = err instanceof Error ? err.message : "Scheduler error";
      summary.errors.push(`${ws.workspaceId}: ${message}`);
    }
  }
  return summary;
}

export async function schedulerHandler(job: Job<SchedulerJob>): Promise<void> {
  const summary = await runScheduler({ workspaceId: job.data?.workspaceId });
  console.log(
    `[scheduler] tick · checked ${summary.checked} · due ${summary.due} · queued ${summary.queued.length}` +
      (summary.queued.length ? ` (${summary.queued.join(", ")})` : "") +
      (summary.skippedBudget.length ? ` · budget-skipped ${summary.skippedBudget.length}` : "") +
      (summary.skippedPaused.length ? ` · paused ${summary.skippedPaused.length}` : "") +
      (summary.skippedConflict.length ? ` · busy ${summary.skippedConflict.length}` : ""),
  );
}

// Re-exported for tests / callers that only need the queue message shape.
export type { ScrapeRunQueueMessage };
