import type { Job } from "pg-boss";

export interface LibraryOutboxJob {
  workspaceId: string;
  contributorId?: string;
}

export async function libraryOutboxHandler(job: Job<LibraryOutboxJob>): Promise<void> {
  console.log(`[library-outbox] received for ${job.data?.workspaceId ?? "all"}`);
}
