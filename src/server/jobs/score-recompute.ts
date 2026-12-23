import type { Job } from "pg-boss";
import { recomputeWorkspaceScores } from "@/lib/scoring-db";

export interface ScoreRecomputeJob {
  workspaceId?: string;
}

export async function scoreRecomputeHandler(job: Job<ScoreRecomputeJob>): Promise<void> {
  const summary = await recomputeWorkspaceScores(job.data?.workspaceId);
  console.log(`[score-recompute] ${summary.posts} posts, ${summary.baselines} baselines`);
}
