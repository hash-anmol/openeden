import type { OutlierRules } from "@/lib/scoring";
import type { TagMatchMode, TagSummary, TagView } from "@/lib/tags";

export type DiscoverCategory =
  | "all"
  | "breakouts"
  | "hidden"
  | "viral"
  | "greats"
  | "saved";

export type DiscoverFormat = "all" | "media" | "video" | "text" | "reel";

export type DiscoverSort = "outlier" | "views" | "likes" | "newest";

export type DiscoverLayout = "masonry" | "list" | "packaging";

export type DiscoverPlatform = "x" | "linkedin" | "instagram" | "youtube" | "substack";

export const ALL_PLATFORMS: readonly DiscoverPlatform[] = [
  "x",
  "linkedin",
  "instagram",
  "youtube",
  "substack",
];

export interface DiscoverParams {
  q: string;
  category: DiscoverCategory;
  format: DiscoverFormat;
  includeReplies: boolean;
  platforms: DiscoverPlatform[];
  followersMin: number | null;
  followersMax: number | null;
  minOutlier: number | null;
  pctTop: number | null;
  withinDays: number | null;
  sort: DiscoverSort;
  layout: DiscoverLayout;
  limit: number;
  post: string | null;
  tags: string[];
  tagMode: TagMatchMode;
}

export const DISCOVER_PAGE_SIZE = 36;
export const DISCOVER_MAX_LIMIT = 720;

export const DEFAULT_DISCOVER_PARAMS: DiscoverParams = {
  q: "",
  category: "all",
  format: "all",
  includeReplies: false,
  platforms: [...ALL_PLATFORMS],
  followersMin: null,
  followersMax: null,
  minOutlier: null,
  pctTop: null,
  withinDays: null,
  sort: "outlier",
  layout: "masonry",
  limit: DISCOVER_PAGE_SIZE,
  post: null,
  tags: [],
  tagMode: "any",
};

export interface DiscoverMediaItem {
  type?: string;
  src: string;
  url?: string | null;
  thumbnailUrl?: string | null;
}

export interface DiscoverMedia {
  type?: string;
  src: string;
  url?: string | null;
  thumbnailUrl?: string | null;
  items?: DiscoverMediaItem[];
  variant?: string;
  pageCount?: number;
}

export interface DiscoverCreator {
  id: string | null;
  name: string;
  handle: string;
  avatarUrl: string | null;
  type: string;
  followers: number;
  verified: boolean;
  medianViews: number | null;
  tags: TagSummary[];
}

export interface DiscoverPostView {
  id: string;
  platformPostId: string | null;
  url: string | null;
  platform: string;
  kind: string;
  title: string | null;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
  mediaKind: string | null;
  text: string;
  subtitle?: string | null;
  excerpt?: string | null;
  author?: string | null;
  readingTimeMinutes?: number | null;
  postedAt: string;
  media: DiscoverMedia | null;
  views: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  quotes: number | null;
  bookmarks: number | null;
  shares: number | null;
  saves: number | null;
  multiple: number | null;
  percentile: number | null;
  eligible: boolean;
  saved: boolean;
  userNote?: string | null;
  tags: TagSummary[];
  creator: DiscoverCreator;
}

export interface DiscoverBaselineInfo {
  median: number | null;
  sampleSize: number | null;
  nonNullSamples: number | null;
  windowDays: number | null;
  methodVersion: string | null;
  metric: string | null;
}

export interface DiscoverPostDetail extends DiscoverPostView {
  origin: string;
  baseline: DiscoverBaselineInfo | null;
  readerText?: string | null;
}

export interface DiscoverCounts {
  all: number;
  breakouts: number;
  hidden: number;
  viral: number;
  greats: number;
  saved: number;
  platforms: Record<DiscoverPlatform, number>;
}

export interface DiscoverMeta {
  asOfISO: string;
  snapshotISO: string;
  snapshotLabel: string;
  trackedCreators: number;
  totalPosts: number;
  breakoutX: number;
  rules: OutlierRules;
}

export interface DiscoverData {
  params: DiscoverParams;
  posts: DiscoverPostView[];
  total: number;
  hasMore: boolean;
  counts: DiscoverCounts;
  savedPostIds: string[];
  detail: DiscoverPostDetail | null;
  meta: DiscoverMeta;
  tags: TagView[];
}

export interface DiscoverListOption {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  kind: "creators" | "posts";
  postCount: number;
}
