import type { Job } from "pg-boss";
import { pool } from "@/lib/db";
import {
  nextDailyRunAt,
  pickDueWorkspaces,
  type SchedulerCandidate,
} from "@/lib/scraping/time";
import { ActiveRunError, BudgetCapError, WorkspaceConcurrencyError } from "@/server/scraping/errors";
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
  errors: string[];
}

interface CandidateRow {
  workspace_id: string;
  timezone: string;
  daily_time: string;
  next_run_at: Date | string | null;
  last_run_at: Date | string | null;
  enabled_configs: number;
  active_runs: number;
}

function toDate(value: Date | string | null): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function loadSchedulerCandidates(workspaceId?: string): Promise<SchedulerCandidate[]> {
  const res = await pool.query(
    `select ws.workspace_id, ws.timezone, ws.daily_time,
            (select min(tc.next_run_at) from tracking_configs tc
              where tc.workspace_id = ws.workspace_id and tc.enabled = true) as next_run_at,
            (select max(tc.last_run_at) from tracking_configs tc
              where tc.workspace_id = ws.workspace_id and tc.enabled = true) as last_run_at,
            (select count(*)::int from tracking_configs tc
              where tc.workspace_id = ws.workspace_id and tc.enabled = true) as enabled_configs,
            (select count(*)::int from scrape_runs sr
              where sr.workspace_id = ws.workspace_id and sr.status in ('queued', 'running')) as active_runs
       from workspace_settings ws
      where ($1::text is null or ws.workspace_id = $1)
      order by ws.workspace_id asc`,
    [workspaceId ?? null],
  );
  const candidates: SchedulerCandidate[] = [];
  for (const row of res.rows as CandidateRow[]) {
    if (Number(row.enabled_configs ?? 0) <= 0) continue;
    candidates.push({
      workspaceId: String(row.workspace_id),
      timezone: String(row.timezone ?? "UTC"),
      dailyTime: String(row.daily_time ?? "06:00"),
      nextRunAt: toDate(row.next_run_at),
      lastRunAt: toDate(row.last_run_at),
      activeRuns: Number(row.active_runs ?? 0),
    });
  }
  return candidates;
}

export async function runScheduler(
  opts: SchedulerRunDeps & { workspaceId?: string } = {},
): Promise<SchedulerRunSummary> {
  const now = opts.now ?? new Date();
  const candidates = await loadSchedulerCandidates(opts.workspaceId);
  const due = pickDueWorkspaces(candidates, now);
  const summary: SchedulerRunSummary = {
    checked: candidates.length,
    due: due.length,
    queued: [],
    skippedBudget: [],
    skippedConflict: [],
    errors: [],
  };

  for (const ws of due) {
    const nextAt = nextDailyRunAt(ws.dailyTime, ws.timezone, now);
    try {
      const run = await createRunForWorkspace(
        { workspaceId: ws.workspaceId, trigger: "scheduled", now },
        { enqueueJob: opts.enqueueJob },
      );
      await pool.query(
        `update tracking_configs
            set next_run_at = $1, last_run_at = $2, last_error = null, updated_at = $2
          where workspace_id = $3 and enabled = true`,
        [nextAt.toISOString(), now.toISOString(), ws.workspaceId],
      );
      summary.queued.push(run.id);
    } catch (err) {
      if (err instanceof BudgetCapError) {
        await pool.query(
          `update tracking_configs
              set next_run_at = $1, last_error = $2, updated_at = $3
            where workspace_id = $4 and enabled = true`,
          [nextAt.toISOString(), err.message, now.toISOString(), ws.workspaceId],
        );
        summary.skippedBudget.push(ws.workspaceId);
        continue;
      }
      if (err instanceof ActiveRunError || err instanceof WorkspaceConcurrencyError) {
        summary.skippedConflict.push(ws.workspaceId);
        continue;
      }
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
      (summary.skippedConflict.length ? ` · busy ${summary.skippedConflict.length}` : ""),
  );
}

// Re-exported for tests / callers that only need the queue message shape.
export type { ScrapeRunQueueMessage };
