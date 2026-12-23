import type { Job } from "pg-boss";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { workspaceSettings } from "@/db/schema";
import { runLibrarySync } from "@/server/library/sync";

export interface LibrarySyncJob {
  workspaceId: string;
  source?: string;
}

async function runForWorkspace(workspaceId: string): Promise<void> {
  const summary = await runLibrarySync({ workspaceId });
  console.log(
    `[library-sync] workspace=${workspaceId} skipped=${summary.skipped ?? "no"} pulled=${summary.pulled} pages=${summary.pages} cursor=${summary.cursor} postsCreated=${summary.applied.postsCreated} postsUpdated=${summary.applied.postsUpdated}`,
  );
}

export async function librarySyncHandler(job: Job<LibrarySyncJob>): Promise<void> {
  const workspaceId = job.data?.workspaceId;
  try {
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
  } catch (err) {
    console.error(
      `[library-sync] failed workspace=${workspaceId ?? "all"}:`,
      err instanceof Error ? err.message : "unknown error",
    );
    throw err;
  }
}
