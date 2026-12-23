import type { Job } from "pg-boss";

export interface ScrapeRunJob {
  workspaceId: string;
  configId?: string;
  runId: string;
  requestedBy?: string;
  dryRun?: boolean;
}

export async function scrapeRunHandler(job: Job<ScrapeRunJob>): Promise<void> {
  const data = job.data;
  if (!data?.runId) throw new Error("Scrape run job missing runId");
  console.log(`[scrape-processor] received ${data.runId} for ${data.workspaceId}`);
}
