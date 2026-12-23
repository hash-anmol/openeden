import type { Job } from "pg-boss";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { workspaceSettings } from "@/db/schema";
import { runLibraryOutbox } from "@/server/library/outbox";

export interface LibraryOutboxJob {
  workspaceId: string;
  contributorId?: string;
}

async function runForWorkspace(workspaceId: string): Promise<void> {
  const summary = await runLibraryOutbox({ workspaceId });
  console.log(
    `[library-outbox] workspace=${workspaceId} skipped=${summary.skipped ?? "no"} enqueued=${summary.enqueued} batches=${summary.batches} sent=${summary.sent} failed=${summary.failed}`,
  );
}

export async function libraryOutboxHandler(job: Job<LibraryOutboxJob>): Promise<void> {
  const workspaceId = job.data?.workspaceId;
  if (workspaceId) {
    await runForWorkspace(workspaceId);
    return;
  }
  const optedIn = await db
    .select({ workspaceId: workspaceSettings.workspaceId })
    .from(workspaceSettings)
    .where(eq(workspaceSettings.contributorOptIn, true));
  for (const row of optedIn) {
    await runForWorkspace(row.workspaceId);
  }
}
