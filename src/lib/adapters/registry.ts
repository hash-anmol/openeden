export type Platform = "x" | "linkedin" | "instagram" | "youtube";

export interface PlatformInfo {
  key: Platform;
  name: string;
  short: string;
  actor: string;
  fallback: string;
  price: string;
  unit: string;
  note: string;
  handleHint: string;
}

export const PLATFORM_ORDER: Platform[] = ["x", "linkedin", "instagram", "youtube"];

export const PLATFORMS: Record<Platform, PlatformInfo> = {
  x: {
    key: "x",
    name: "X (Twitter)",
    short: "X",
    actor: "altimis/scweet",
    fallback: "xquik/x-tweet-scraper",
    price: "$0.30",
    unit: "1,000 results",
    note: "Pay per result + $0.006 start · posts, replies, quotes, views & media",
    handleHint: "@handle or x.com/handle",
  },
  linkedin: {
    key: "linkedin",
    name: "LinkedIn",
    short: "LinkedIn",
    actor: "harvestapi/linkedin-profile-posts",
    fallback: "supreme_coder/linkedin-post",
    price: "$2.00",
    unit: "1,000 posts",
    note: "Pay per result · profiles & company pages; reactions/comments extra $0.002 each",
    handleHint: "linkedin.com/in/… or company URL",
  },
  instagram: {
    key: "instagram",
    name: "Instagram",
    short: "Instagram",
    actor: "sones/instagram-posts-scraper-lowcost",
    fallback: "apify/instagram-post-scraper",
    price: "$0.30",
    unit: "1,000 posts",
    note: "Pay per result + $0.005 start · no login; views, likes, comments, media",
    handleHint: "@handle or instagram.com/handle",
  },
  youtube: {
    key: "youtube",
    name: "YouTube",
    short: "YouTube",
    actor: "streamers/youtube-channel-scraper",
    fallback: "apidojo/youtube-scraper",
    price: "$1.00",
    unit: "1,000 videos",
    note: "Pay per result · channel uploads, Shorts, views; likes on fallback actor",
    handleHint: "@handle or youtube.com/@handle",
  },
};

export interface NormalizedCreator {
  handle: string;
  name: string;
  bio?: string;
  avatarUrl?: string | null;
  followers?: number | null;
  profileUrl?: string | null;
}

export interface NormalizedAccount {
  platform: Platform;
  handle: string;
  platformUserId?: string | null;
  followers?: number | null;
  postsCount?: number | null;
  raw?: Record<string, unknown>;
}

export interface NormalizedPost {
  platform: Platform;
  platformPostId: string;
  url?: string | null;
  kind: "post" | "repost" | "reply" | "quote" | "reel";
  text: string;
  media?: unknown;
  postedAt: string;
  views?: number | null;
  likes?: number | null;
  replies?: number | null;
  reposts?: number | null;
  quotes?: number | null;
  bookmarks?: number | null;
  shares?: number | null;
  saves?: number | null;
  raw?: Record<string, unknown>;
}

export interface NormalizedDatasetItem {
  creator: NormalizedCreator;
  account: NormalizedAccount;
  post: NormalizedPost;
  warnings: string[];
}

export interface AdapterContext {
  platform: Platform;
  actor: string;
  workspaceId: string;
  asOf?: Date;
}

export interface PlatformAdapter {
  readonly platform: Platform;
  readonly metadata: PlatformInfo;
  buildInput(targets: string[], maxItems: number, since?: Date): Record<string, unknown>;
  normalizeDatasetItem(
    raw: Record<string, unknown>,
    context: AdapterContext,
  ): NormalizedDatasetItem | null;
}

export const DEFAULT_LIBRARY_CREATORS = [
  { id: "lib-1", platform: "linkedin", name: "Maya Chen", handle: "maya-chen-gtm", followers: 28400, posts: 312, contributors: 12, updated: "2h ago" },
  { id: "lib-2", platform: "instagram", name: "Lena Ortiz", handle: "lena.codes", followers: 41200, posts: 486, contributors: 8, updated: "5h ago" },
  { id: "lib-3", platform: "youtube", name: "Sam Whitfield", handle: "SystemsWithSam", followers: 19800, posts: 142, contributors: 5, updated: "1d ago" },
  { id: "lib-4", platform: "x", name: "Ops Daily", handle: "opsdaily", followers: 12600, posts: 1204, contributors: 21, updated: "3h ago" },
  { id: "lib-5", platform: "linkedin", name: "Priya Nair", handle: "priya-nair-ai", followers: 9800, posts: 97, contributors: 4, updated: "6h ago" },
  { id: "lib-6", platform: "instagram", name: "Marco Silva", handle: "marco.builds", followers: 7350, posts: 203, contributors: 3, updated: "2d ago" },
] as const;

export function getPlatformActor(platform: string, overrides?: Record<string, string>): string {
  const key = platform as Platform;
  return overrides?.[platform] ?? PLATFORMS[key]?.actor ?? "altimis/scweet";
}
