import type { Job } from "pg-boss";

export interface RawRetentionJob {
  days?: number;
}

export async function rawRetentionHandler(job: Job<RawRetentionJob>): Promise<void> {
  console.log(`[raw-retention] received days=${job.data?.days ?? 30}`);
}
