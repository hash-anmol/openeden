import { isYouTubeShort } from "@/lib/youtube/video";

export type Platform = "x" | "linkedin" | "instagram" | "youtube" | "substack";

export interface OutlierRules {
  breakoutX: number;
  hiddenGemX: number;
  hiddenFollowers: number;
  viralDays: number;
  viralX: number;
  allTimePercentile: number;
  minBaselinePosts: number;
  minSamples: number;
}

export const DEFAULT_RULES: OutlierRules = {
  breakoutX: 5,
  hiddenGemX: 3,
  hiddenFollowers: 10000,
  viralDays: 14,
  viralX: 3,
  allTimePercentile: 0.99,
  minBaselinePosts: 20,
  minSamples: 5,
};

export interface MetricInput {
  platform: string;
  kind?: string | null;
  media?: unknown;
  views?: number | null;
  likes?: number | null;
  replies?: number | null;
  comments?: number | null;
  quoted?: unknown;
}

export interface BaselinePost extends MetricInput {
  postedAt: Date | string;
}

export interface BaselineResult {
  sampleSize: number;
  nonNullSamples: number;
  median: number;
  p90: number | null;
  p95: number | null;
  p99: number | null;
  eligible: boolean;
}

export interface CategoryFlags {
  breakout: boolean;
  hiddenGem: boolean;
  viralNow: boolean;
  allTimeGreat: boolean;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function quantile(sorted: number[], q: number): number | null {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function primaryMetric(post: MetricInput): { metric: string; value: number | null } {
  const platform = (post.platform || "").toLowerCase();
  if (platform === "x" || platform === "twitter") {
    if (post.views !== null && post.views !== undefined) return { metric: "views", value: post.views };
    if (post.likes !== null && post.likes !== undefined) return { metric: "likes", value: post.likes };
    return { metric: "views", value: null };
  }
  if (platform === "linkedin") {
    const comments = post.comments ?? post.replies;
    if ((post.likes !== null && post.likes !== undefined) || (comments !== null && comments !== undefined)) {
      return { metric: "engagement", value: (post.likes ?? 0) + (comments ?? 0) };
    }
    return { metric: "engagement", value: null };
  }
  if (platform === "instagram") {
    const isReel =
      post.kind === "reel" ||
      (typeof post.media === "object" && post.media !== null &&
        (post.media as Record<string, unknown>).type === "video");
    if (isReel && post.views !== null && post.views !== undefined) {
      return { metric: "views", value: post.views };
    }
    if (post.likes !== null && post.likes !== undefined) return { metric: "likes", value: post.likes };
    if (post.views !== null && post.views !== undefined) return { metric: "views", value: post.views };
    return { metric: "likes", value: null };
  }
  if (platform === "youtube") {
    if (post.views !== null && post.views !== undefined) return { metric: "views", value: post.views };
    return { metric: "views", value: null };
  }
  if (platform === "substack") {
    return { metric: "views", value: null };
  }
  return { metric: "views", value: post.views ?? post.likes ?? null };
}

export function baselineMetricLabel(
  post: Pick<MetricInput, "platform" | "kind" | "media">,
): string {
  const platform = (post.platform || "").toLowerCase();
  if (platform === "linkedin") return "likes + comments";
  if (platform === "instagram") {
    const mediaRecord =
      typeof post.media === "object" && post.media !== null
        ? (post.media as Record<string, unknown>)
        : null;
    const mediaType = mediaRecord?.type;
    const variant = mediaRecord?.variant;
    const isReel = post.kind === "reel" || mediaType === "video" || variant === "reel";
    return isReel ? "views" : "likes";
  }
  return "views";
}

export const outlierMetricLabel = baselineMetricLabel;
export const metricLabelForPost = baselineMetricLabel;

export function selectBaselinePosts(
  posts: BaselinePost[],
  asOf: Date = new Date(),
  recentWindowDays = 7,
): BaselinePost[] {
  const recentCutoff = asOf.getTime() - recentWindowDays * 86400000;
  const ordered = [...posts].sort(
    (a, b) => new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime(),
  );
  const last30 = ordered.slice(0, 30);
  const seen = new Set(last30);
  const recent = ordered.filter(
    (p) => new Date(p.postedAt).getTime() >= recentCutoff && !seen.has(p),
  );
  return [...last30, ...recent];
}

export function computeBaseline(
  posts: BaselinePost[],
  rules: OutlierRules = DEFAULT_RULES,
  asOf: Date = new Date(),
): BaselineResult {
  const selected = selectBaselinePosts(posts, asOf);
  const values = selected
    .map((p) => primaryMetric(p).value)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const sorted = [...values].sort((a, b) => a - b);
  const med = median(values);
  return {
    sampleSize: selected.length,
    nonNullSamples: values.length,
    median: med,
    p90: quantile(sorted, 0.9),
    p95: quantile(sorted, 0.95),
    p99: quantile(sorted, 0.99),
    eligible:
      selected.length >= rules.minBaselinePosts &&
      values.length >= rules.minSamples &&
      med > 0,
  };
}

export function percentRank(sortedAsc: number[], value: number): number {
  if (sortedAsc.length <= 1) return 0;
  let lo = 0;
  let hi = sortedAsc.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sortedAsc[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo / (sortedAsc.length - 1);
}

/**
 * Baseline cohort key for a post. YouTube long-form videos and Shorts are
 * scored against separate creator medians so one format can never distort
 * the other's outlier multiple. Other platforms keep their existing kind
 * grouping; reposts are excluded by callers.
 */
export function baselineKindForPost(
  post: MetricInput & {
    mediaKind?: string | null;
    url?: string | null;
    title?: string | null;
  },
): string {
  const platform = (post.platform ?? "").trim().toLowerCase();
  if (platform === "youtube") {
    return isYouTubeShort({
      kind: post.kind,
      mediaKind: post.mediaKind,
      url: post.url,
      title: post.title,
    })
      ? "reel"
      : "video";
  }
  const kind = (post.kind ?? "").trim().toLowerCase();
  return kind || "post";
}

export function computeMultiple(value: number | null, baseline: BaselineResult): number | null {
  if (value === null || !baseline.eligible || baseline.median <= 0) return null;
  return value / baseline.median;
}

export function categorizePost(args: {
  multiple: number | null;
  followers: number;
  percentile: number | null;
  postedAt: Date | string;
  asOf?: Date;
  rules?: OutlierRules;
}): CategoryFlags {
  const rules = args.rules ?? DEFAULT_RULES;
  const asOf = args.asOf ?? new Date();
  const multiple = args.multiple ?? 0;
  const days = (asOf.getTime() - new Date(args.postedAt).getTime()) / 86400000;
  return {
    breakout: multiple >= rules.breakoutX,
    hiddenGem: multiple >= rules.hiddenGemX && args.followers < rules.hiddenFollowers,
    viralNow: days >= 0 && days <= rules.viralDays && multiple >= rules.viralX,
    allTimeGreat:
      args.percentile !== null &&
      args.percentile >= rules.allTimePercentile,
  };
}

export function topPercentileLabel(percentile: number | null): string | null {
  if (percentile === null) return null;
  const topPct = Math.max(0.01, (1 - percentile) * 100);
  if (topPct <= 0.1) return "Top 0.1%";
  if (topPct <= 1) return "Top 1%";
  if (topPct <= 3) return "Top 3%";
  return null;
}

export function formatMultiple(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (value >= 10) return Math.round(value).toLocaleString("en-US") + "×";
  return (Math.round(value * 100) / 100).toString() + "×";
}
