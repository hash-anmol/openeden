import { pool } from "@/lib/db";
import { computeNextRunAt } from "@/lib/scraping/cadence";
import { planScrapeFailure, type RetryDecision } from "@/lib/scraping/error-classify";

export interface ScrapeConfigOutcome {
  configId: string;
  newPosts: number;
  cacheSkip?: boolean;
}

export interface ScrapeTargetFailure {
  configId: string;
  platform: string;
  error: unknown;
}

export interface AppliedFailure {
  configId: string;
  platform: string;
  decision: RetryDecision;
}

interface ConfigScheduleRow {
  id: string;
  cadence: string | null;
  pin_active: boolean;
  consecutive_empty_runs: number;
  retry_count: number;
}

export async function applyScrapeSuccess(input: {
  workspaceId: string;
  outcomes: ScrapeConfigOutcome[];
  finished: Date;
  timezone: string;
  dailyTime: string;
}): Promise<void> {
  if (!input.outcomes.length) return;
  const ids = Array.from(new Set(input.outcomes.map((item) => item.configId).filter(Boolean)));
  if (!ids.length) return;
  const res = await pool.query(
    `select id, cadence, pin_active, consecutive_empty_runs, retry_count
       from tracking_configs
      where workspace_id = $1 and id = any($2::text[])`,
    [input.workspaceId, ids],
  );
  const rows = new Map<string, ConfigScheduleRow>();
  for (const row of res.rows as Record<string, unknown>[]) {
    rows.set(String(row.id), {
      id: String(row.id),
      cadence: row.cadence ? String(row.cadence) : null,
      pin_active: Boolean(row.pin_active),
      consecutive_empty_runs: Number(row.consecutive_empty_runs ?? 0),
      retry_count: Number(row.retry_count ?? 0),
    });
  }
  const iso = input.finished.toISOString();
  for (const outcome of input.outcomes) {
    const row = rows.get(outcome.configId);
    if (!row) continue;
    const nextEmpty = outcome.cacheSkip
      ? row.consecutive_empty_runs
      : outcome.newPosts > 0
        ? 0
        : row.consecutive_empty_runs + 1;
    const nextRunAt = computeNextRunAt({
      cadence: row.cadence ?? "Daily",
      dailyTime: input.dailyTime,
      timezone: input.timezone,
      from: input.finished,
      consecutiveEmptyRuns: nextEmpty,
      pinActive: row.pin_active,
    });
    await pool.query(
      `update tracking_configs
          set last_run_at = $1,
              last_error = null,
              last_error_kind = null,
              last_error_code = null,
              last_error_at = null,
              dead_letter_at = null,
              retry_count = 0,
              consecutive_empty_runs = $2,
              next_run_at = $3,
              updated_at = $1
        where workspace_id = $4 and id = $5`,
      [iso, nextEmpty, nextRunAt.toISOString(), input.workspaceId, outcome.configId],
    );
  }
}

export async function applyScrapeFailure(input: {
  workspaceId: string;
  failures: ScrapeTargetFailure[];
  finished: Date;
  retryLimit?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}): Promise<AppliedFailure[]> {
  if (!input.failures.length) return [];
  const ids = Array.from(new Set(input.failures.map((item) => item.configId).filter(Boolean)));
  if (!ids.length) return [];
  const res = await pool.query(
    `select id, retry_count from tracking_configs
      where workspace_id = $1 and id = any($2::text[])`,
    [input.workspaceId, ids],
  );
  const retryByConfig = new Map<string, number>();
  for (const row of res.rows as Record<string, unknown>[]) {
    retryByConfig.set(String(row.id), Number(row.retry_count ?? 0));
  }
  const iso = input.finished.toISOString();
  const applied: AppliedFailure[] = [];
  for (const failure of input.failures) {
    const priorRetries = retryByConfig.get(failure.configId) ?? 0;
    const decision = planScrapeFailure({
      error: failure.error,
      priorRetries,
      now: input.finished,
      retryLimit: input.retryLimit,
      baseDelayMs: input.baseDelayMs,
      maxDelayMs: input.maxDelayMs,
    });
    retryByConfig.set(failure.configId, decision.attempt);
    if (decision.deadLetter) {
      await pool.query(
        `update tracking_configs
            set last_error = $1,
                last_error_kind = $2,
                last_error_code = $3,
                last_error_at = $4,
                retry_count = $5,
                dead_letter_at = coalesce(dead_letter_at, $4::timestamptz),
                next_run_at = null,
                updated_at = $4
          where workspace_id = $6 and id = $7`,
        [
          decision.message,
          decision.kind,
          decision.code,
          iso,
          decision.attempt,
          input.workspaceId,
          failure.configId,
        ],
      );
    } else {
      await pool.query(
        `update tracking_configs
            set last_error = $1,
                last_error_kind = $2,
                last_error_code = $3,
                last_error_at = $4,
                retry_count = $5,
                dead_letter_at = null,
                next_run_at = $6,
                updated_at = $4
          where workspace_id = $7 and id = $8`,
        [
          decision.message,
          decision.kind,
          decision.code,
          iso,
          decision.attempt,
          decision.nextRetryAt ? decision.nextRetryAt.toISOString() : iso,
          input.workspaceId,
          failure.configId,
        ],
      );
    }
    applied.push({ configId: failure.configId, platform: failure.platform, decision });
  }
  return applied;
}
