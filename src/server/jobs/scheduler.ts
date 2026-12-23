import type { Job } from "pg-boss";

export interface SchedulerJob {
  workspaceId?: string;
}

export async function schedulerHandler(job: Job<SchedulerJob>): Promise<void> {
  console.log(`[scheduler] tick ${job.id ?? "manual"}`);
}
