import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { creatorBaselines, creatorPlatformAccounts, postScores, posts, workspaceSettings } from "@/db/schema";
import {
  computeBaseline,
  DEFAULT_RULES,
  percentRank,
  primaryMetric,
  type OutlierRules,
} from "@/lib/scoring";

interface PostRow {
  id: string;
  accountId: string | null;
  platform: string;
  kind: string;
  views: number | null;
  likes: number | null;
  replies: number | null;
  postedAt: Date;
  media: unknown;
  origin: string;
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

  const allPosts: PostRow[] = await db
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
    })
    .from(posts);

  const cohortValues = new Map<string, number[]>();
  for (const p of allPosts) {
    const { metric, value } = primaryMetric(p);
    if (value === null) continue;
    const key = `${p.platform}:${metric}`;
    const arr = cohortValues.get(key) ?? [];
    arr.push(value);
    cohortValues.set(key, arr);
  }
  for (const arr of cohortValues.values()) arr.sort((a, b) => a - b);

  const baselineGroups = new Map<string, PostRow[]>();
  for (const p of allPosts) {
    if (!p.accountId) continue;
    const key = `${p.accountId}:${p.kind}`;
    const arr = baselineGroups.get(key) ?? [];
    arr.push(p);
    baselineGroups.set(key, arr);
  }

  const baselinesByKey = new Map<string, { id: string; median: number; eligible: boolean }>();
  for (const [key, rows] of baselineGroups) {
    const [accountId, kind] = key.split(":");
    const { metric } = primaryMetric(rows[0]);
    const stats = computeBaseline(rows, rules, asOf);
    const baselineId = `bl:${accountId}:${kind}:${metric}`;
    await db
      .insert(creatorBaselines)
      .values({
        id: baselineId,
        accountId,
        kind,
        metric,
        sampleSize: stats.sampleSize,
        nonNullSamples: stats.nonNullSamples,
        median: stats.median,
        p90: stats.p90,
        p95: stats.p95,
        p99: stats.p99,
        windowDays: 30,
        methodVersion: "v1",
        computedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [creatorBaselines.accountId, creatorBaselines.kind, creatorBaselines.metric],
        set: {
          sampleSize: stats.sampleSize,
          nonNullSamples: stats.nonNullSamples,
          median: stats.median,
          p90: stats.p90,
          p95: stats.p95,
          p99: stats.p99,
          computedAt: new Date(),
        },
      });
    baselinesByKey.set(key, { id: baselineId, median: stats.median, eligible: stats.eligible });
  }

  const accountStats = new Map<string, { views: number[]; likes: number[] }>();
  for (const p of allPosts) {
    if (!p.accountId) continue;
    const s = accountStats.get(p.accountId) ?? { views: [], likes: [] };
    if (p.views !== null) s.views.push(p.views);
    if (p.likes !== null) s.likes.push(p.likes);
    accountStats.set(p.accountId, s);
  }
  for (const [accountId, s] of accountStats) {
    const sortedViews = [...s.views].sort((a, b) => a - b);
    const sortedLikes = [...s.likes].sort((a, b) => a - b);
    await db
      .update(creatorPlatformAccounts)
      .set({
        medianViews: sortedViews.length ? Math.round(medianOf(sortedViews)) : null,
        maxViews: sortedViews.length ? sortedViews[sortedViews.length - 1] : null,
        medianLikes: sortedLikes.length ? Math.round(medianOf(sortedLikes)) : null,
        updatedAt: new Date(),
      })
      .where(eq(creatorPlatformAccounts.id, accountId));
  }

  for (const p of allPosts) {
    const { metric, value } = primaryMetric(p);
    const baseline = p.accountId ? baselinesByKey.get(`${p.accountId}:${p.kind}`) : undefined;
    const multiple =
      value !== null && baseline?.eligible && baseline.median > 0
        ? value / baseline.median
        : null;
    const cohort = cohortValues.get(`${p.platform}:${metric}`) ?? [];
    const percentile = value !== null && cohort.length > 1 ? percentRank(cohort, value) : null;
    await db
      .insert(postScores)
      .values({
        id: `score:${p.id}:${metric}`,
        postId: p.id,
        metric,
        baselineId: baseline?.id ?? null,
        multiple: multiple === null ? null : multiple.toFixed(4),
        percentile: percentile === null ? null : percentile.toFixed(6),
        eligible: multiple !== null,
        computedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [postScores.postId, postScores.metric],
        set: {
          baselineId: baseline?.id ?? null,
          multiple: multiple === null ? null : multiple.toFixed(4),
          percentile: percentile === null ? null : percentile.toFixed(6),
          eligible: multiple !== null,
          computedAt: new Date(),
        },
      });
  }

  return {
    posts: allPosts.length,
    baselines: baselinesByKey.size,
    asOf: asOf.toISOString(),
  };
}

function medianOf(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
