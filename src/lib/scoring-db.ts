import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { creatorBaselines, creatorPlatformAccounts, postScores, posts, workspaceSettings } from "@/db/schema";
import {
  baselineKindForPost,
  computeBaseline,
  DEFAULT_RULES,
  percentRank,
  primaryMetric,
  type OutlierRules,
} from "@/lib/scoring";

export { baselineKindForPost };

export interface FeedPostRow {
  id: string;
  accountId: string | null;
  platform: string;
  kind: string;
  views: number | null;
  likes: number | null;
  replies: number | null;
  comments?: number | null;
  postedAt: Date;
  media: unknown;
  origin: string;
  mediaKind?: string | null;
  url?: string | null;
  title?: string | null;
  scoreMetric?: string | null;
}

function isRepostPost(post: Pick<FeedPostRow, "kind">): boolean {
  return (post.kind ?? "").trim().toLowerCase() === "repost";
}

export interface BaselineRecord {
  id: string;
  median: number;
  eligible: boolean;
}

export interface ComputedScore {
  postId: string;
  metric: string;
  baselineId: string | null;
  multiple: number | null;
  percentile: number | null;
  eligible: boolean;
}

export interface ScoreComputation {
  rules: OutlierRules;
  baselines: Map<string, BaselineRecord>;
  scores: ComputedScore[];
  accountMedians: Map<string, { medianViews: number | null; maxViews: number | null; medianLikes: number | null }>;
}

export type BaselineMediaCluster = "video" | "image";

export function postIsVideoMedia(
  post: Pick<FeedPostRow, "kind" | "media">,
): boolean {
  if ((post.kind ?? "").toLowerCase() === "reel") return true;
  const media = post.media;
  if (!media || typeof media !== "object") return false;
  const hasVideoType = (value: unknown): boolean => {
    if (!value || typeof value !== "object") return false;
    const record = value as Record<string, unknown>;
    if (record.type === "video") return true;
    if (Array.isArray(record.items)) {
      return record.items.some((item) => {
        if (!item || typeof item !== "object") return false;
        return (item as Record<string, unknown>).type === "video";
      });
    }
    return false;
  };
  if (Array.isArray(media)) return media.some(hasVideoType);
  return hasVideoType(media);
}

export function baselineMediaCluster(
  post: Pick<FeedPostRow, "kind" | "media">,
): BaselineMediaCluster {
  return postIsVideoMedia(post) ? "video" : "image";
}

/**
 * Baseline group key segment for a post. Returns null for reposts on
 * LinkedIn/X so they never distort creator original-post baselines.
 * Video and image/static posts get separate baselines.
 */
export function baselineGroupKind(
  post: Pick<FeedPostRow, "platform" | "kind" | "media"> &
    Partial<Pick<FeedPostRow, "mediaKind" | "url" | "title">>,
): string | null {
  const platform = (post.platform ?? "").toLowerCase();
  const kind = (post.kind ?? "post").toLowerCase();
  if (kind === "repost") return null;
  if (platform === "youtube") {
    return baselineKindForPost({
      platform: post.platform,
      kind: post.kind,
      media: post.media,
      mediaKind: post.mediaKind,
      url: post.url,
      title: post.title,
    });
  }
  return `${kind}:${baselineMediaCluster(post)}`;
}

interface BaselineGroup {
  accountId: string;
  kind: string;
  rows: FeedPostRow[];
}

function groupPostsForBaselines(allPosts: FeedPostRow[]): Map<string, BaselineGroup> {
  const groups = new Map<string, BaselineGroup>();
  for (const p of allPosts) {
    if (!p.accountId) continue;
    const groupKind = baselineGroupKind(p);
    if (!groupKind) continue;
    const key = `${p.accountId}:${groupKind}`;
    const existing = groups.get(key);
    if (existing) {
      existing.rows.push(p);
    } else {
      groups.set(key, {
        accountId: p.accountId,
        kind: groupKind,
        rows: [p],
      });
    }
  }
  return groups;
}

/** Pure computation layer shared by DB recompute and unit tests. */
export function computeScoresForPosts(allPosts: FeedPostRow[], rules: OutlierRules, asOf: Date): ScoreComputation {
  const cohortValues = new Map<string, number[]>();
  for (const p of allPosts) {
    if (isRepostPost(p)) continue;
    const { metric, value } = primaryMetric(p);
    if (value === null) continue;
    const key = `${p.platform}:${metric}`;
    const arr = cohortValues.get(key) ?? [];
    arr.push(value);
    cohortValues.set(key, arr);
  }
  for (const arr of cohortValues.values()) arr.sort((a, b) => a - b);

  const baselineGroups = groupPostsForBaselines(allPosts);
  const baselines = new Map<string, BaselineRecord>();
  for (const [key, group] of baselineGroups) {
    const { metric } = primaryMetric(group.rows[0]);
    const stats = computeBaseline(group.rows, rules, asOf);
    const baselineId = `bl:${group.accountId}:${group.kind}:${metric}`;
    baselines.set(key, { id: baselineId, median: stats.median, eligible: stats.eligible });
    // stats are returned by caller via recompute (we keep only baseline info here)
    void stats;
  }

  const accountStats = new Map<string, { views: number[]; likes: number[] }>();
  for (const p of allPosts) {
    if (!p.accountId || isRepostPost(p)) continue;
    const s = accountStats.get(p.accountId) ?? { views: [], likes: [] };
    if (p.views !== null) s.views.push(p.views);
    if (p.likes !== null) s.likes.push(p.likes);
    accountStats.set(p.accountId, s);
  }
  const accountMedians = new Map<string, { medianViews: number | null; maxViews: number | null; medianLikes: number | null }>();
  for (const [accountId, s] of accountStats) {
    const sortedViews = [...s.views].sort((a, b) => a - b);
    const sortedLikes = [...s.likes].sort((a, b) => a - b);
    accountMedians.set(accountId, {
      medianViews: sortedViews.length ? Math.round(medianOf(sortedViews)) : null,
      maxViews: sortedViews.length ? sortedViews[sortedViews.length - 1] : null,
      medianLikes: sortedLikes.length ? Math.round(medianOf(sortedLikes)) : null,
    });
  }

  const scores: ComputedScore[] = [];
  for (const p of allPosts) {
    const { metric, value } = primaryMetric(p);
    const repost = isRepostPost(p);
    const groupKind = baselineGroupKind(p);
    const baseline =
      !repost && p.accountId && groupKind
        ? baselines.get(`${p.accountId}:${groupKind}`)
        : undefined;
    const multiple =
      !repost && value !== null && baseline?.eligible && baseline.median > 0
        ? value / baseline.median
        : null;
    const cohort = repost ? [] : cohortValues.get(`${p.platform}:${metric}`) ?? [];
    const percentile =
      !repost && value !== null && cohort.length > 1 ? percentRank(cohort, value) : null;
    scores.push({
      postId: p.id,
      metric,
      baselineId: !repost ? baseline?.id ?? null : null,
      multiple,
      percentile,
      eligible: multiple !== null,
    });
  }
  return { rules, baselines, scores, accountMedians };
}

export async function recomputeWorkspaceScores(workspaceId?: string, opts?: { asOf?: Date }) {
  const asOf = opts?.asOf ?? new Date();
  let rules: OutlierRules = DEFAULT_RULES;
  if (workspaceId) {
    const [settings] = await db
      .select({ outlierRules: workspaceSettings.outlierRules })
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, workspaceId))
      .limit(1);
    if (settings?.outlierRules) rules = { ...DEFAULT_RULES, ...settings.outlierRules };
  }

  const allPosts: FeedPostRow[] = await db
    .select({
      id: posts.id,
      accountId: posts.accountId,
      platform: posts.platform,
      kind: posts.kind,
      views: posts.views,
      likes: posts.likes,
      replies: posts.replies,
      postedAt: posts.postedAt,
      media: posts.media,
      origin: posts.origin,
      mediaKind: posts.mediaKind,
      url: posts.url,
      title: posts.title,
    })
    .from(posts);

  // Baselines first (needs full per-post stats for p90 etc.)
  const baselineGroups = groupPostsForBaselines(allPosts);
  const baselineRows: (typeof creatorBaselines.$inferInsert)[] = [];
  for (const group of baselineGroups.values()) {
    const { metric } = primaryMetric(group.rows[0]);
    const stats = computeBaseline(group.rows, rules, asOf);
    baselineRows.push({
      id: `bl:${group.accountId}:${group.kind}:${metric}`,
      accountId: group.accountId,
      kind: group.kind,
      metric,
      sampleSize: stats.sampleSize,
      nonNullSamples: stats.nonNullSamples,
      median: stats.median,
      p90: stats.p90,
      p95: stats.p95,
      p99: stats.p99,
      windowDays: 30,
      methodVersion: "v1",
      computedAt: asOf,
    });
  }
  const now = new Date();
  for (let i = 0; i < baselineRows.length; i += 200) {
    const chunk = baselineRows.slice(i, i + 200);
    await db
      .insert(creatorBaselines)
      .values(chunk)
      .onConflictDoUpdate({
        target: [creatorBaselines.accountId, creatorBaselines.kind, creatorBaselines.metric],
        set: {
          sampleSize: sqlExcluded("sample_size"),
          nonNullSamples: sqlExcludedInt("non_null_samples"),
          median: sqlExcludedDouble("median"),
          p90: sqlExcludedDouble("p90"),
          p95: sqlExcludedDouble("p95"),
          p99: sqlExcludedDouble("p99"),
          computedAt: now,
        },
      });
  }

  const computed = computeScoresForPosts(allPosts, rules, asOf);

  const accountUpdates = [...computed.accountMedians.entries()];
  for (let i = 0; i < accountUpdates.length; i += 100) {
    await Promise.all(
      accountUpdates.slice(i, i + 100).map(([accountId, s]) =>
        db
          .update(creatorPlatformAccounts)
          .set({
            medianViews: s.medianViews,
            maxViews: s.maxViews,
            medianLikes: s.medianLikes,
            updatedAt: now,
          })
          .where(eq(creatorPlatformAccounts.id, accountId)),
      ),
    );
  }

  const scoreRows: (typeof postScores.$inferInsert)[] = computed.scores.map((s) => ({
    id: `score:${s.postId}:${s.metric}`,
    postId: s.postId,
    metric: s.metric,
    baselineId: s.baselineId,
    multiple: s.multiple === null ? null : s.multiple.toFixed(4),
    percentile: s.percentile === null ? null : s.percentile.toFixed(6),
    eligible: s.eligible,
    computedAt: now,
  }));
  for (let i = 0; i < scoreRows.length; i += 250) {
    const chunk = scoreRows.slice(i, i + 250);
    await db
      .insert(postScores)
      .values(chunk)
      .onConflictDoUpdate({
        target: [postScores.postId, postScores.metric],
        set: {
          baselineId: sqlExcludedText("baseline_id"),
          multiple: sqlExcludedNumeric("multiple"),
          percentile: sqlExcludedNumeric("percentile"),
          eligible: sqlExcludedBool("eligible"),
          computedAt: now,
        },
      });
  }

  return {
    posts: allPosts.length,
    baselines: baselineRows.length,
    asOf: asOf.toISOString(),
  };
}

function medianOf(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

import { sql } from "drizzle-orm";
function sqlExcluded(col: string) {
  return sql.raw(`excluded.${col}`);
}
function sqlExcludedInt(col: string) {
  return sql.raw(`excluded.${col}`);
}
function sqlExcludedDouble(col: string) {
  return sql.raw(`excluded.${col}`);
}
function sqlExcludedText(col: string) {
  return sql.raw(`excluded.${col}`);
}
function sqlExcludedNumeric(col: string) {
  return sql.raw(`excluded.${col}`);
}
function sqlExcludedBool(col: string) {
  return sql.raw(`excluded.${col}`);
}
