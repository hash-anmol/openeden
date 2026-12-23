import type { Job } from "pg-boss";

export interface LibrarySyncJob {
  workspaceId: string;
  source?: string;
}

export async function librarySyncHandler(job: Job<LibrarySyncJob>): Promise<void> {
  console.log(`[library-sync] received for ${job.data?.workspaceId ?? "all"}`);
}
