export type Platform = "x" | "linkedin" | "instagram" | "youtube";

export interface PlatformInfo {
  key: Platform;
  name: string;
  short: string;
  icon: string;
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
    icon: "x",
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
    icon: "linkedin",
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
    icon: "instagram",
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
    icon: "youtube",
    actor: "streamers/youtube-channel-scraper",
    fallback: "apidojo/youtube-scraper",
    price: "$1.00",
    unit: "1,000 videos",
    note: "Pay per result · channel uploads, Shorts, views; likes on fallback actor",
    handleHint: "@handle or youtube.com/@handle",
  },
};

export function platformDisplayName(platform: string): string {
  const normalized = platform.trim().toLowerCase() as Platform;
  const known = PLATFORMS[normalized];
  if (known) return known.name;
  const fallback = platform.trim();
  if (!fallback) return "Unknown";
  return fallback.charAt(0).toUpperCase() + fallback.slice(1);
}

export interface LibraryCreatorSample {
  id: string;
  platform: Platform;
  name: string;
  handle: string;
  followers: number;
  posts: number;
  contributors: number;
  updated: string;
}

export const DEFAULT_LIBRARY_CREATORS = [
  { id: "lib-1", platform: "linkedin", name: "Maya Chen", handle: "maya-chen-gtm", followers: 28400, posts: 312, contributors: 12, updated: "2h ago" },
  { id: "lib-2", platform: "instagram", name: "Lena Ortiz", handle: "lena.codes", followers: 41200, posts: 486, contributors: 8, updated: "5h ago" },
  { id: "lib-3", platform: "youtube", name: "Sam Whitfield", handle: "SystemsWithSam", followers: 19800, posts: 142, contributors: 5, updated: "1d ago" },
  { id: "lib-4", platform: "x", name: "Ops Daily", handle: "opsdaily", followers: 12600, posts: 1204, contributors: 21, updated: "3h ago" },
  { id: "lib-5", platform: "linkedin", name: "Priya Nair", handle: "priya-nair-ai", followers: 9800, posts: 97, contributors: 4, updated: "6h ago" },
  { id: "lib-6", platform: "instagram", name: "Marco Silva", handle: "marco.builds", followers: 7350, posts: 203, contributors: 3, updated: "2d ago" },
] as const;

export function getPlatformActor(
  platform: string,
  overrides?: Record<string, { actor?: string; enabled?: boolean } | string> | null,
): string {
  const key = platform as Platform;
  const override = overrides?.[platform];
  if (typeof override === "string") return override;
  if (override && typeof override === "object" && override.actor) return override.actor;
  return PLATFORMS[key]?.actor ?? "altimis/scweet";
}

export function isPlatformEnabled(
  platform: string,
  overrides?: Record<string, { actor?: string; enabled?: boolean } | string> | null,
): boolean {
  const override = overrides?.[platform];
  if (override && typeof override === "object" && override.enabled === false) return false;
  return true;
}

export * from "./types";
