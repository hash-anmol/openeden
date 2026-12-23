import type { Job } from "pg-boss";
import { pool } from "@/lib/db";
import { RAW_RETENTION_DAYS } from "@/lib/scraping/constants";

export interface RawRetentionJob {
  days?: number;
}

export interface RawRetentionResult {
  days: number;
  cutoff: string;
  cleared: number;
}

export function retentionCutoff(days = RAW_RETENTION_DAYS, now: Date = new Date()): Date {
  const safeDays = Number.isFinite(days) && days > 0 ? days : RAW_RETENTION_DAYS;
  return new Date(now.getTime() - safeDays * 86400000);
}

/**
 * Null `posts.raw` for posts older than the retention window while keeping the
 * normalized post row and its appended post_metrics snapshots intact.
 */
export async function purgeStaleRawPayloads(opts?: {
  days?: number;
  now?: Date;
}): Promise<RawRetentionResult> {
  const days = Number.isFinite(opts?.days) && (opts?.days as number) > 0 ? (opts?.days as number) : RAW_RETENTION_DAYS;
  const now = opts?.now ?? new Date();
  const cutoff = retentionCutoff(days, now);
  const res = await pool.query(
    `update posts
        set raw = null
      where raw is not null
        and (posted_at < $1 or first_seen_at < $1)
      returning id`,
    [cutoff.toISOString()],
  );
  return { days, cutoff: cutoff.toISOString(), cleared: res.rows.length };
}

export async function rawRetentionHandler(job: Job<RawRetentionJob>): Promise<void> {
  const days = job.data?.days;
  const result = await purgeStaleRawPayloads({ days });
  console.log(
    `[raw-retention] cleared ${result.cleared} raw payloads older than ${result.days} days (cutoff ${result.cutoff})`,
  );
}
