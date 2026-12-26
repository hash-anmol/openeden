import type { Job } from "pg-boss";
import { pool } from "@/lib/db";
import {
  isWorkspaceDue,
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

interface WorkspaceCandidateRow {
  workspace_id: string;
  timezone: string;
  daily_time: string;
  active_runs: number;
}

function toDate(value: Date | string | null): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function loadSchedulerCandidates(
  workspaceId?: string,
  now: Date = new Date(),
): Promise<SchedulerCandidate[]> {
  const wsRes = await pool.query(
    `select ws.workspace_id, ws.timezone, ws.daily_time,
            (select count(*)::int from scrape_runs sr
              where sr.workspace_id = ws.workspace_id and sr.status in ('queued', 'running')) as active_runs
       from workspace_settings ws
      where ($1::text is null or ws.workspace_id = $1)
      order by ws.workspace_id asc`,
    [workspaceId ?? null],
  );
  const configRes = await pool.query(
    `select tc.id, tc.workspace_id, tc.next_run_at, tc.last_run_at
       from tracking_configs tc
       left join creator_platform_accounts a on a.id = tc.account_id
      where tc.enabled = true and (a.id is null or a.enabled = true)
        and ($1::text is null or tc.workspace_id = $1)
      order by tc.workspace_id asc, tc.created_at asc, tc.id asc`,
    [workspaceId ?? null],
  );
  const configsByWorkspace = new Map<
    string,
    { id: string; nextRunAt: Date | null; lastRunAt: Date | null }[]
  >();
  for (const row of configRes.rows as {
    id: string;
    workspace_id: string;
    next_run_at: Date | string | null;
    last_run_at: Date | string | null;
  }[]) {
    const key = String(row.workspace_id);
    const list = configsByWorkspace.get(key) ?? [];
    list.push({
      id: String(row.id),
      nextRunAt: toDate(row.next_run_at),
      lastRunAt: toDate(row.last_run_at),
    });
    configsByWorkspace.set(key, list);
  }

  const candidates: SchedulerCandidate[] = [];
  for (const row of wsRes.rows as WorkspaceCandidateRow[]) {
    const workspaceIdValue = String(row.workspace_id);
    const timezone = String(row.timezone ?? "UTC");
    const dailyTime = String(row.daily_time ?? "06:00");
    const activeRuns = Number(row.active_runs ?? 0);
    const configs = configsByWorkspace.get(workspaceIdValue) ?? [];
    if (!configs.length) continue;

    const dueConfigIds = configs
      .filter((config) =>
        isWorkspaceDue(
          {
            workspaceId: workspaceIdValue,
            timezone,
            dailyTime,
            nextRunAt: config.nextRunAt,
            lastRunAt: config.lastRunAt,
            activeRuns: 0,
          },
          now,
        ),
      )
      .map((config) => config.id);

    if (dueConfigIds.length) {
      candidates.push({
        workspaceId: workspaceIdValue,
        timezone,
        dailyTime,
        nextRunAt: new Date(now.getTime()),
        lastRunAt: null,
        activeRuns,
        dueConfigIds,
      });
      continue;
    }

    const nextTimes = configs
      .map((config) => config.nextRunAt?.getTime() ?? null)
      .filter((value): value is number => value !== null);
    const lastTimes = configs
      .map((config) => config.lastRunAt?.getTime() ?? null)
      .filter((value): value is number => value !== null);
    candidates.push({
      workspaceId: workspaceIdValue,
      timezone,
      dailyTime,
      nextRunAt: nextTimes.length ? new Date(Math.min(...nextTimes)) : null,
      lastRunAt: lastTimes.length ? new Date(Math.max(...lastTimes)) : null,
      activeRuns,
    });
  }
  return candidates;
}

export async function runScheduler(
  opts: SchedulerRunDeps & { workspaceId?: string } = {},
): Promise<SchedulerRunSummary> {
  const now = opts.now ?? new Date();
  const candidates = await loadSchedulerCandidates(opts.workspaceId, now);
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
    const dueConfigIds = ws.dueConfigIds ?? [];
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
        await pool.query(
          `update tracking_configs
              set next_run_at = $1, updated_at = $2
            where workspace_id = $3 and id = any($4::text[])`,
          [nextAt.toISOString(), now.toISOString(), ws.workspaceId, dueConfigIds],
        );
      }
      summary.queued.push(run.id);
    } catch (err) {
      if (err instanceof BudgetCapError) {
        if (dueConfigIds.length) {
          await pool.query(
            `update tracking_configs
                set next_run_at = $1, last_error = $2, updated_at = $3
              where workspace_id = $4 and id = any($5::text[])`,
            [
              nextAt.toISOString(),
              err.message,
              now.toISOString(),
              ws.workspaceId,
              dueConfigIds,
            ],
          );
        }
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
