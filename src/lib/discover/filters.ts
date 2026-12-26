import {
  categorizePost,
  DEFAULT_RULES,
  type OutlierRules,
} from "@/lib/scoring";
import {
  formatInt,
  formatRatio,
  mediaSummary,
  percentileLabel,
} from "@/lib/discover/format";
import { isYouTubeShort } from "@/lib/youtube/video";
import {
  itemMatchesTagTokens,
  normalizeTagMatchMode,
  parseTagFilterTokens,
} from "@/lib/tags";
import {
  ALL_PLATFORMS,
  DEFAULT_DISCOVER_PARAMS,
  DISCOVER_MAX_LIMIT,
  DISCOVER_PAGE_SIZE,
  type DiscoverBaselineInfo,
  type DiscoverCategory,
  type DiscoverFormat,
  type DiscoverLayout,
  type DiscoverParams,
  type DiscoverPlatform,
  type DiscoverSort,
} from "@/lib/discover/types";

export type SearchParamsRecord = Record<string, string | string[] | undefined>;

export const CATEGORY_LABELS: Record<DiscoverCategory, string> = {
  all: "posts",
  breakouts: "breakouts",
  hidden: "hidden gems",
  viral: "viral posts",
  greats: "all-time greats",
  saved: "saved posts",
};

export const FORMAT_LABELS: Record<DiscoverFormat, string> = {
  all: "All posts",
  media: "With media",
  video: "Videos only",
  text: "Text only",
  reel: "Shorts only",
};

export const FORMAT_CHIP_LABELS: Record<DiscoverFormat, string> = {
  all: "Posts",
  media: "With media",
  video: "Videos",
  text: "Text only",
  reel: "Shorts",
};

export interface FollowersRange {
  id: string;
  label: string;
  min: number | null;
  max: number | null;
}

/** Audience-size bucket presets shared by the filter popover and tests. */
export const FOLLOWERS_RANGES: readonly FollowersRange[] = [
  { id: "under-10k", label: "<10K", min: null, max: 9_999 },
  { id: "10k-50k", label: "10K\u201350K", min: 10_000, max: 49_999 },
  { id: "50k-250k", label: "50K\u2013250K", min: 50_000, max: 249_999 },
  { id: "250k-plus", label: "250K+", min: 250_000, max: null },
];

export const SORT_LABELS: Record<DiscoverSort, string> = {
  outlier: "Outlier score",
  views: "Views",
  likes: "Likes",
  newest: "Newest",
};

export const PLATFORM_LABELS: Record<DiscoverPlatform, string> = {
  x: "X (Twitter)",
  linkedin: "LinkedIn",
  instagram: "Instagram",
  youtube: "YouTube",
  substack: "Substack",
};

export const CATEGORY_OPTIONS: { key: DiscoverCategory; label: string }[] = [
  { key: "breakouts", label: "Breakouts" },
  { key: "hidden", label: "Hidden gems" },
  { key: "viral", label: "Viral now" },
  { key: "greats", label: "All-time greats" },
  { key: "saved", label: "Saved" },
];

const CATEGORY_VALUES = new Set<DiscoverCategory>([
  "all",
  "breakouts",
  "hidden",
  "viral",
  "greats",
  "saved",
]);
const FORMAT_VALUES = new Set<DiscoverFormat>(["all", "media", "video", "text", "reel"]);
const SORT_VALUES = new Set<DiscoverSort>(["outlier", "views", "likes", "newest"]);
const LAYOUT_VALUES = new Set<DiscoverLayout>(["masonry", "list", "packaging"]);

const ALIAS_CATEGORY: Record<string, DiscoverCategory> = {
  all: "all",
  breakouts: "breakouts",
  hidden: "hidden",
  viral: "viral",
  greats: "greats",
  saved: "saved",
};

function readString(input: SearchParamsRecord, key: string): string | undefined {
  const raw = input[key];
  if (raw === undefined) return undefined;
  return Array.isArray(raw) ? raw[0] : raw;
}

function toBoolean(raw: string | undefined): boolean {
  if (!raw) return false;
  return ["1", "true", "on", "yes"].includes(raw.trim().toLowerCase());
}

function parsePositiveNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

function parsePositiveInt(raw: string | undefined): number | null {
  const value = parsePositiveNumber(raw);
  if (value === null) return null;
  return Math.max(1, Math.floor(value));
}

function parseLimit(raw: string | undefined): number {
  if (raw === undefined) return DISCOVER_PAGE_SIZE;
  const value = Number(raw);
  if (!Number.isFinite(value)) return DISCOVER_PAGE_SIZE;
  return Math.min(DISCOVER_MAX_LIMIT, Math.max(DISCOVER_PAGE_SIZE, Math.floor(value)));
}

export function normalizePlatforms(raw: string | string[] | undefined): DiscoverPlatform[] {
  if (raw === undefined) return [...ALL_PLATFORMS];
  const text = Array.isArray(raw) ? raw.join(",") : raw;
  const requested = new Set(
    text
      .split(",")
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean),
  );
  return ALL_PLATFORMS.filter((platform) => requested.has(platform));
}

export function parseDiscoverParams(input: SearchParamsRecord = {}): DiscoverParams {
  const rawCategory = readString(input, "category") ?? readString(input, "filter");
  const category = rawCategory
    ? ALIAS_CATEGORY[rawCategory.trim().toLowerCase()] ?? "all"
    : "all";

  const rawFormat = readString(input, "format") ?? readString(input, "media");
  const rawFormatKey = (rawFormat ?? "").trim().toLowerCase();
  const formatAlias: Record<string, DiscoverFormat> = {
    short: "reel",
    shorts: "reel",
    reels: "reel",
    videos: "video",
    video: "video",
    text: "text",
    texts: "text",
    media: "media",
    all: "all",
  };
  const format = rawFormat
    ? FORMAT_VALUES.has(rawFormatKey as DiscoverFormat)
      ? (rawFormatKey as DiscoverFormat)
      : formatAlias[rawFormatKey] ?? "all"
    : "all";

  const rawSort = readString(input, "sort");
  const sort = rawSort
    ? SORT_VALUES.has(rawSort.trim().toLowerCase() as DiscoverSort)
      ? (rawSort.trim().toLowerCase() as DiscoverSort)
      : "outlier"
    : "outlier";

  const rawLayout = readString(input, "layout");
  const layout = rawLayout
    ? LAYOUT_VALUES.has(rawLayout.trim().toLowerCase() as DiscoverLayout)
      ? (rawLayout.trim().toLowerCase() as DiscoverLayout)
      : "masonry"
    : "masonry";

  const qRaw = readString(input, "q") ?? "";
  const q = qRaw.trim().slice(0, 200);

  const followersMinRaw = parsePositiveInt(
    readString(input, "minFollowers") ?? readString(input, "followersMin"),
  );
  const followersMaxRaw = parsePositiveInt(
    readString(input, "maxFollowers") ?? readString(input, "followersMax"),
  );
  const pctTopRaw = parsePositiveNumber(readString(input, "pctTop"));
  const pctTop =
    pctTopRaw !== null && pctTopRaw <= 100 ? pctTopRaw : null;
  const withinDays = parsePositiveInt(readString(input, "withinDays"));
  const minOutlier = parsePositiveNumber(readString(input, "minOutlier"));
  const postRaw = readString(input, "post");
  const post = postRaw && postRaw.trim() ? postRaw.trim().slice(0, 128) : null;
  const tagsRaw = input.tags ?? input.tag;
  const tags = parseTagFilterTokens(tagsRaw);
  const tagMode = normalizeTagMatchMode(
    readString(input, "tagMode") ??
      readString(input, "tagMatch") ??
      readString(input, "tagMatchMode") ??
      readString(input, "match"),
  );

  const included = readString(input, "replies") ?? readString(input, "includeReplies");

  return {
    q,
    category: CATEGORY_VALUES.has(category) ? category : "all",
    format,
    includeReplies: toBoolean(included),
    platforms: normalizePlatforms(input.platforms),
    followersMin: followersMinRaw,
    followersMax: followersMaxRaw,
    minOutlier,
    pctTop,
    withinDays,
    sort,
    layout,
    limit: parseLimit(readString(input, "limit")),
    post,
    tags,
    tagMode,
  };
}

function samePlatforms(a: DiscoverPlatform[], b: readonly DiscoverPlatform[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((platform) => set.has(platform));
}

export function buildDiscoverSearch(params: DiscoverParams): string {
  const search = new URLSearchParams();
  if (params.q) search.set("q", params.q);
  if (params.category !== "all") search.set("category", params.category);
  if (params.format !== "all") search.set("format", params.format);
  if (params.includeReplies) search.set("replies", "1");
  if (!samePlatforms(params.platforms, ALL_PLATFORMS)) {
    search.set("platforms", params.platforms.join(","));
  }
  if (params.followersMin !== null) search.set("followersMin", String(params.followersMin));
  if (params.followersMax !== null) search.set("followersMax", String(params.followersMax));
  if (params.minOutlier !== null) search.set("minOutlier", String(params.minOutlier));
  if (params.pctTop !== null) search.set("pctTop", String(params.pctTop));
  if (params.withinDays !== null) search.set("withinDays", String(params.withinDays));
  if (params.sort !== "outlier") search.set("sort", params.sort);
  if (params.layout !== "masonry") search.set("layout", params.layout);
  if (params.limit !== DEFAULT_DISCOVER_PARAMS.limit) {
    search.set("limit", String(params.limit));
  }
  if (params.post) search.set("post", params.post);
  if (params.tags.length > 0) search.set("tags", params.tags.join(","));
  if (params.tagMode !== "any") search.set("tagMode", params.tagMode);
  const text = search.toString();
  return text ? `?${text}` : "";
}

export function countActiveFilters(params: DiscoverParams): number {
  let count = 0;
  if (params.format !== "all") count += 1;
  if (params.includeReplies) count += 1;
  if (!samePlatforms(params.platforms, ALL_PLATFORMS)) count += 1;
  if (params.followersMin !== null) count += 1;
  if (params.followersMax !== null) count += 1;
  if (params.minOutlier !== null) count += 1;
  if (params.pctTop !== null) count += 1;
  if (params.withinDays !== null) count += 1;
  if (params.tags.length > 0) count += 1;
  return count;
}

export function resolveOutlierRules(raw: unknown): OutlierRules {
  const rules: OutlierRules = { ...DEFAULT_RULES };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return rules;
  const record = raw as Record<string, unknown>;
  const positive = (key: keyof OutlierRules, { min = 0, max = Number.POSITIVE_INFINITY } = {}) => {
    const value = record[key];
    if (typeof value !== "number" || !Number.isFinite(value)) return;
    if (value < min || value > max) return;
    rules[key] = value;
  };
  positive("breakoutX", { min: 1 });
  positive("hiddenGemX", { min: 1 });
  positive("hiddenFollowers", { min: 1 });
  positive("viralDays", { min: 1 });
  positive("viralX", { min: 1 });
  positive("allTimePercentile", { min: 0.000001, max: 1 });
  positive("minBaselinePosts", { min: 0 });
  positive("minSamples", { min: 0 });
  return rules;
}

export interface CategoryFlags {
  breakout: boolean;
  hiddenGem: boolean;
  viralNow: boolean;
  allTimeGreat: boolean;
}

export function categoryFlagsForPost(
  post: {
    multiple: number | null | undefined;
    percentile: number | null | undefined;
    followers: number | null | undefined;
    postedAt: string | Date;
  },
  rules: OutlierRules,
  asOf: Date,
): CategoryFlags {
  const multiple =
    post.multiple === null || post.multiple === undefined || !Number.isFinite(post.multiple)
      ? null
      : post.multiple;
  const percentile =
    post.percentile === null ||
    post.percentile === undefined ||
    !Number.isFinite(post.percentile)
      ? null
      : post.percentile;
  const flags = categorizePost({
    multiple,
    followers: post.followers ?? 0,
    percentile,
    postedAt: post.postedAt,
    asOf,
    rules,
  });
  return {
    breakout: flags.breakout,
    hiddenGem: flags.hiddenGem,
    viralNow: flags.viralNow,
    allTimeGreat: flags.allTimeGreat,
  };
}

export interface DiscoverFilterablePost {
  id: string;
  platform: string;
  kind: string;
  text: string;
  title?: string | null;
  creatorName: string;
  creatorHandle: string;
  creatorType: string;
  creatorBio: string;
  followers: number | null;
  views: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  quotes: number | null;
  bookmarks: number | null;
  shares?: number | null;
  saves?: number | null;
  media: unknown;
  mediaKind?: string | null;
  postedAt: string | Date;
  multiple: number | null;
  percentile: number | null;
  saved: boolean;
  url?: string | null;
  accountId?: string | null;
  tags?: Array<{ id: string; name: string; slug: string }>;
  creatorTags?: string[];
}

export function matchesSearchTokens(
  post: Pick<
    DiscoverFilterablePost,
    "text" | "title" | "creatorName" | "creatorHandle" | "creatorType" | "creatorBio"
  >,
  query: string,
): boolean {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return true;
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const haystack = [
    post.title ?? "",
    post.text,
    post.creatorName,
    post.creatorHandle,
    post.creatorType,
    post.creatorBio,
  ]
    .join(" ")
    .toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

export function isShortFormPost(post: {
  platform?: string | null;
  kind?: string | null;
  media?: unknown;
  url?: string | null;
  mediaKind?: string | null;
  title?: string | null;
}): boolean {
  const kind = (post.kind ?? "").trim().toLowerCase();
  if (kind === "reel" || kind === "short" || kind === "shorts") return true;
  if ((post.platform ?? "").trim().toLowerCase() === "youtube") {
    return isYouTubeShort({
      kind: post.kind,
      url: post.url,
      mediaKind: post.mediaKind,
      title: post.title,
    });
  }
  return false;
}

export function matchesPostFormat(
  post: Pick<DiscoverFilterablePost, "media"> &
    Partial<Pick<DiscoverFilterablePost, "platform" | "kind" | "title" | "url" | "mediaKind">>,
  format: DiscoverFormat,
): boolean {
  const media = mediaSummary(post.media);
  if (format === "all") return true;
  if (format === "media") return media !== null;
  if (format === "video") return media?.type === "video" && !isShortFormPost(post);
  if (format === "reel") {
    return isShortFormPost(post) || (media?.type === "video" && post.kind === "reel");
  }
  return media === null && !isShortFormPost(post);
}

export function matchesDiscoverCategory(
  category: DiscoverCategory,
  flags: CategoryFlags,
  saved: boolean,
): boolean {
  switch (category) {
    case "all":
      return true;
    case "breakouts":
      return flags.breakout;
    case "hidden":
      return flags.hiddenGem;
    case "viral":
      return flags.viralNow;
    case "greats":
      return flags.allTimeGreat;
    case "saved":
      return saved;
  }
}

export function matchesTopPercentile(
  percentile: number | null,
  pctTop: number | null,
): boolean {
  if (pctTop === null) return true;
  if (percentile === null) return false;
  const threshold = 1 - pctTop / 100;
  return percentile >= threshold - 1e-9;
}

export function passesDiscoverFilters(
  post: DiscoverFilterablePost,
  params: DiscoverParams,
  rules: OutlierRules,
  asOf: Date,
): boolean {
  if (post.kind === "repost") return false;
  if (post.kind === "reply" && !params.includeReplies) return false;
  if (!params.platforms.includes(post.platform as DiscoverPlatform)) return false;
  if (!matchesPostFormat(post, params.format)) return false;
  if (!matchesSearchTokens(post, params.q)) return false;
  if (!itemMatchesTagTokens(post.tags, params.tags, params.tagMode)) return false;

  const flags = categoryFlagsForPost(
    {
      multiple: post.multiple,
      percentile: post.percentile,
      followers: post.followers,
      postedAt: post.postedAt,
    },
    rules,
    asOf,
  );
  if (!matchesDiscoverCategory(params.category, flags, post.saved)) return false;

  const followers = post.followers ?? 0;
  if (params.followersMin !== null && followers < params.followersMin) return false;
  if (params.followersMax !== null && followers > params.followersMax) return false;
  if (params.minOutlier !== null) {
    if (post.multiple === null || post.multiple < params.minOutlier) return false;
  }
  if (!matchesTopPercentile(post.percentile, params.pctTop)) return false;
  if (params.withinDays !== null) {
    const posted = new Date(post.postedAt).getTime();
    const days = (asOf.getTime() - posted) / 86_400_000;
    if (!(days >= 0 && days <= params.withinDays)) return false;
  }
  return true;
}

export interface MasonryEstimable {
  text: string;
  media: unknown;
  kind: string;
}

export function estimateCardHeight(post: MasonryEstimable): number {
  const hasMedia = mediaSummary(post.media) !== null;
  const lines = Math.min(hasMedia ? 5 : 8, Math.ceil((post.text || "").length / 38));
  return 118 + lines * 21 + (hasMedia ? 250 : 0) + (post.kind === "reply" ? 22 : 0);
}

export function distributeMasonry<T extends MasonryEstimable>(
  posts: T[],
  columnCount = 4,
): T[][] {
  const count = Math.max(1, Math.floor(columnCount));
  const columns: T[][] = Array.from({ length: count }, () => []);
  const heights = new Array<number>(count).fill(0);
  for (const post of posts) {
    let shortest = 0;
    for (let i = 1; i < count; i += 1) {
      if (heights[i] < heights[shortest]) shortest = i;
    }
    columns[shortest].push(post);
    heights[shortest] += estimateCardHeight(post);
  }
  return columns;
}

export interface OutlierMathSummary {
  headline: string;
  formula: string;
  detail: string;
}

export function buildOutlierMath(input: {
  views?: number | null;
  value?: number | null;
  metricLabel?: string;
  multiple: number | null;
  baseline: DiscoverBaselineInfo | null;
  percentile: number | null;
  totalPosts: number;
  fallbackMedian?: number | null;
}): OutlierMathSummary {
  const metricLabel = input.metricLabel?.trim() || "views";
  const value = input.value !== undefined ? input.value : (input.views ?? null);
  const { multiple, baseline, percentile, totalPosts } = input;
  const median = baseline?.median ?? input.fallbackMedian ?? null;
  const pct = percentileLabel(percentile);
  const pctTail = pct ? ` ${pct} of all ${formatInt(totalPosts)} posts by ${metricLabel}.` : "";
  if (value === null) {
    return {
      headline: "—",
      formula:
        metricLabel === "views"
          ? "No view count captured for this post."
          : `No ${metricLabel} count captured for this post.`,
      detail: pct ? `Percentile:${pctTail.trim()}` : "",
    };
  }
  if (multiple === null || median === null || median <= 0) {
    return {
      headline: "—",
      formula: "No eligible creator baseline yet.",
      detail: `A baseline needs at least 20 posts and 5 non-null samples with a positive median.${pctTail}`,
    };
  }
  const sampleSize = baseline?.sampleSize ?? null;
  const nonNullSamples = baseline?.nonNullSamples ?? null;
  const windowDays = baseline?.windowDays ?? null;
  const methodVersion = baseline?.methodVersion ?? "v1";
  const baselineBits: string[] = [];
  if (sampleSize !== null) baselineBits.push(`sample size ${formatInt(sampleSize)} posts`);
  if (nonNullSamples !== null) baselineBits.push(`${formatInt(nonNullSamples)} non-null samples`);
  if (windowDays !== null) baselineBits.push(`${windowDays}-day window`);
  if (methodVersion) baselineBits.push(methodVersion);
  return {
    headline: formatRatio(multiple),
    formula: `${formatInt(value)} ${metricLabel} ÷ ${formatInt(median)} creator median = ${formatRatio(multiple)}`,
    detail: `Baseline: ${baselineBits.join(" · ")}.${pctTail}`,
  };
}
