import { pool } from "@/lib/db";
import type { PublicRun } from "@/lib/scraping/types";
import { mapRunRow } from "@/server/scraping/mappers";
import { createRunForWorkspace, getRun, listRuns } from "@/server/scraping/run-service";
import { ToolError } from "./errors";
import {
  isCreatorTrackedInWorkspace,
  loadWorkspaceRuntime,
  resolveCreatorRef,
} from "./shared";

function publicRunSummary(row: PublicRun): Record<string, unknown> {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    status: row.status,
    trigger: row.trigger,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    durationMs: row.durationMs,
    creators: row.creators,
    postsScanned: row.postsScanned,
    postsNew: row.postsNew,
    postsByPlatform: row.postsByPlatform,
    costUsd: row.costUsd,
    reservedUsd: row.reservedUsd,
    contributedCount: row.contributedCount,
    error: row.error,
    note: row.note,
  };
}

export async function openedenStatus(workspaceId: string): Promise<Record<string, unknown>> {
  const runtime = await loadWorkspaceRuntime(workspaceId);
  const [countsRes, lastRunRes] = await Promise.all([
    pool.query<{
      tracked_creators: number;
      creators: number;
      posts: number;
      saved_posts: number;
      lists: number;
      tags: number;
      active_runs: number;
      agent_threads: number;
    }>(
      `select
         (select count(distinct tc.account_id)::int
            from tracking_configs tc
            join creator_platform_accounts a on a.id = tc.account_id
           where tc.workspace_id = $1 and tc.enabled = true and a.enabled = true) as tracked_creators,
         (select count(distinct a.creator_id)::int
            from tracking_configs tc
            join creator_platform_accounts a on a.id = tc.account_id
           where tc.workspace_id = $1) as creators,
         (select count(*)::int from posts where kind <> 'repost') as posts,
         (select count(*)::int from saved_posts where workspace_id = $1) as saved_posts,
         (select count(*)::int from lists where workspace_id = $1) as lists,
         (select count(*)::int from tags where workspace_id = $1) as tags,
         (select count(*)::int
            from scrape_runs
           where workspace_id = $1 and status in ('queued', 'running')) as active_runs,
         (select count(*)::int
            from agent_threads
           where workspace_id = $1 and status not in ('completed', 'failed')) as agent_threads`,
      [workspaceId],
    ),
    pool.query(`select * from scrape_runs where workspace_id = $1 order by coalesce(started_at, created_at) desc, created_at desc limit 1`, [
      workspaceId,
    ]),
  ]);
  const countsRow = countsRes.rows[0];
  const counts = {
    trackedCreators: Number(countsRow?.tracked_creators ?? 0),
    creators: Number(countsRow?.creators ?? 0),
    posts: Number(countsRow?.posts ?? 0),
    savedPosts: Number(countsRow?.saved_posts ?? 0),
    lists: Number(countsRow?.lists ?? 0),
    tags: Number(countsRow?.tags ?? 0),
    activeRuns: Number(countsRow?.active_runs ?? 0),
    activeAgentThreads: Number(countsRow?.agent_threads ?? 0),
  };
  const lastRun = lastRunRes.rows[0] ? publicRunSummary(mapRunRow(lastRunRes.rows[0])) : null;
  return {
    workspace: {
      id: workspaceId,
      name: runtime.workspaceName,
      slug: runtime.workspaceSlug,
    },
    mode: {
      demoMode: runtime.demoMode,
      instanceDemoMode: runtime.instanceDemoMode,
      workspaceDemoMode: runtime.workspaceDemoMode,
      label: runtime.demoMode ? "demo" : "live",
    },
    demoMode: runtime.demoMode,
    counts,
    lastScrape: lastRun,
    lastRun,
    rules: runtime.rules,
  };
}

export interface TriggerScrapeInput {
  scope?: "workspace" | "creator";
  mode?: "workspace" | "creator";
  creator?: string;
  creatorId?: string;
  creatorHandle?: string;
  handle?: string;
  url?: string;
  profileUrl?: string;
  platform?: string;
  note?: string;
}

export async function triggerScrape(
  workspaceId: string,
  userId: string,
  input: TriggerScrapeInput,
): Promise<Record<string, unknown>> {
  const runtime = await loadWorkspaceRuntime(workspaceId);
  const creatorRef = (
    input.creator ??
    input.creatorHandle ??
    input.handle ??
    input.creatorId ??
    input.url ??
    input.profileUrl ??
    ""
  ).trim();
  const scope = input.scope ?? input.mode ?? (creatorRef ? "creator" : "workspace");
  let target: { type: "workspace" | "creator"; creatorId?: string; handle?: string; platform?: string } =
    { type: "workspace" };
  if (scope === "creator" || creatorRef) {
    if (!creatorRef) {
      throw new ToolError("invalid", "creator is required when scope is creator.");
    }
    const resolved = await resolveCreatorRef(creatorRef, { platform: input.platform });
    if (!resolved) throw new ToolError("not-found", "Creator not found.");
    const tracked = await isCreatorTrackedInWorkspace(workspaceId, resolved.creator.id);
    if (!tracked) {
      throw new ToolError("not-found", "Creator is not tracked in this workspace.");
    }
    target = {
      type: "creator",
      creatorId: resolved.creator.id,
      handle: resolved.creator.handle,
      platform: resolved.accounts[0]?.platform,
    };
  }
  const note =
    input.note?.trim().slice(0, 280) ??
    (target.type === "creator" && target.handle
      ? `Targeted creator scrape: @${target.handle}`
      : undefined);
  const run = await createRunForWorkspace({
    workspaceId,
    trigger: "manual",
    requestedBy: userId,
    target,
    note,
  });
  return {
    run,
    queued: true,
    demoMode: runtime.demoMode,
    target,
    mode: runtime.demoMode ? "demo" : "live",
  };
}

export interface GetRunInput {
  runId?: string;
  id?: string;
  limit?: number;
}

export async function getRunForTool(
  workspaceId: string,
  input: GetRunInput,
): Promise<Record<string, unknown>> {
  const runId = (input.runId ?? input.id ?? "").trim();
  if (runId) {
    const run = await getRun(workspaceId, runId);
    if (!run) throw new ToolError("not-found", "Scrape run not found in this workspace.");
    return { run };
  }
  const limit = Math.min(100, Math.max(1, Math.floor(input.limit ?? 10)));
  const runs = await listRuns(workspaceId, limit);
  const latest = runs[0] ?? null;
  return {
    runs,
    latest,
    run: latest,
    count: runs.length,
    limit,
  };
}

