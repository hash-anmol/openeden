export type Platform = "x" | "linkedin" | "instagram" | "youtube" | "substack";

export interface PlatformActorOption {
  slug: string;
  label: string;
  role: "primary" | "fallback" | "value";
  price: string;
  unit: string;
  note: string;
  estimate?: boolean;
}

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
  actorOptions: PlatformActorOption[];
}

export const PLATFORM_ORDER: Platform[] = ["x", "linkedin", "instagram", "youtube", "substack"];

export function isFreePlatform(platform: string): boolean {
  return platform.trim().toLowerCase() === "substack";
}

// Active no-cookie actors used by the adapters: altimis/scweet,
// xquik/x-tweet-scraper, harvestapi/linkedin-profile-posts,
// rowfinch/linkedin-posts-scraper, sones/instagram-posts-scraper-lowcost,
// privatebyte/instagram-scraper and apidojo/instagram-scraper all need their
// pricing and server-side pagination early-stop behavior live-verified once a
// real Apify key is active. Pricing below is an estimate to re-verify live;
// never spend Apify credits in CI/tests.
export const PLATFORM_ACTOR_OPTIONS: Record<Platform, PlatformActorOption[]> = {
  x: [
    {
      slug: "altimis/scweet",
      label: "Recommended",
      role: "primary",
      price: "$0.30",
      unit: "1,000 results",
      note: "Pay per result + $0.006 start · posts, replies, quotes, views & media",
    },
    {
      slug: "xquik/x-tweet-scraper",
      label: "Fallback / value",
      role: "fallback",
      price: "$0.15 (est.)",
      unit: "1,000 tweets",
      note: "Estimated ~$0.15/1,000 tweets plus Apify compute — re-verify live pricing; no cookies; posts, replies, quotes & media.",
      estimate: true,
    },
  ],
  linkedin: [
    {
      slug: "harvestapi/linkedin-profile-posts",
      label: "Recommended (Tier 1)",
      role: "primary",
      price: "$2.00",
      unit: "1,000 posts",
      note: "Pay per result · profiles, schools, showcases & company pages; reactions/comments extra $0.002 each (disabled by default).",
    },
    {
      slug: "rowfinch/linkedin-posts-scraper",
      label: "Cheaper · no cookies",
      role: "value",
      price: "$1.00 (est.)",
      unit: "1,000 posts",
      note: "Estimated ~$1.00/1,000 posts ($0.80 on higher Apify plans) — re-verify live pricing. No cookies/login; profiles & company pages, date cutoff, reposts/quotes; 50-post company feed limit.",
      estimate: true,
    },
    {
      slug: "supreme_coder/linkedin-post",
      label: "Fallback",
      role: "fallback",
      price: "$2.00",
      unit: "1,000 posts",
      note: "Pay per result · same normalized fields; switch if the primary or value actor is rate-limited.",
    },
  ],
  instagram: [
    {
      slug: "sones/instagram-posts-scraper-lowcost",
      label: "Recommended",
      role: "primary",
      price: "$0.30",
      unit: "1,000 posts",
      note: "Pay per result + $0.005 start · no login; views, likes, comments, media",
    },
    {
      slug: "privatebyte/instagram-scraper",
      label: "Cheaper · no cookies",
      role: "value",
      price: "$0.45 (est.)",
      unit: "1,000 results",
      note: "Estimated ~$0.45/1,000 saved results all-in (platform usage included) — re-verify live pricing. No login cookies; profiles up to 12 recent posts/reels each.",
      estimate: true,
    },
    {
      slug: "apidojo/instagram-scraper",
      label: "No-cookie alternative",
      role: "value",
      price: "$0.50 (est.)",
      unit: "1,000 posts",
      note: "Estimated ~$0.50/1,000 posts — re-verify live pricing. Profile URLs, date filter (`until`) and Reels.",
      estimate: true,
    },
    {
      slug: "apify/instagram-post-scraper",
      label: "Fallback",
      role: "fallback",
      price: "$2.30",
      unit: "1,000 posts",
      note: "Pay per result (~$2.30/1,000 posts on BRONZE); switch if the primary or value actor is rate-limited.",
    },
  ],
  youtube: [
    {
      slug: "streamers/youtube-channel-scraper",
      label: "Recommended",
      role: "primary",
      price: "$1.00",
      unit: "1,000 videos",
      note: "Pay per result · channel uploads, Shorts, views; likes on fallback actor",
    },
    {
      slug: "apidojo/youtube-scraper",
      label: "Fallback",
      role: "fallback",
      price: "$0.50",
      unit: "1,000 videos",
      note: "Flat per-video price (~$0.50/1,000 videos); likes via metadata; switch if the primary is rate-limited or you prefer this actor.",
    },
  ],
  substack: [
    {
      slug: "rss",
      label: "Free RSS",
      role: "primary",
      price: "$0",
      unit: "Apify cost",
      note: "Free public Substack RSS feed · $0 Apify cost · no API key required",
    },
  ],
};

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
    actorOptions: PLATFORM_ACTOR_OPTIONS.x,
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
    actorOptions: PLATFORM_ACTOR_OPTIONS.linkedin,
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
    actorOptions: PLATFORM_ACTOR_OPTIONS.instagram,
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
    actorOptions: PLATFORM_ACTOR_OPTIONS.youtube,
  },
  substack: {
    key: "substack",
    name: "Substack",
    short: "Substack",
    icon: "substack",
    actor: "rss",
    fallback: "rss",
    price: "$0",
    unit: "Apify cost",
    note: "Free public RSS feed · no API key required · $0 Apify cost · long-form newsletters",
    handleHint: "publication.substack.com, substack.com/@handle or custom newsletter URL",
    actorOptions: PLATFORM_ACTOR_OPTIONS.substack,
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

export function getPlatformActorOptions(platform: Platform): PlatformActorOption[] {
  return PLATFORM_ACTOR_OPTIONS[platform] ?? [];
}

export function getPlatformActorOption(
  platform: Platform,
  actor: string | null | undefined,
): PlatformActorOption | undefined {
  const slug = (actor ?? "").trim();
  if (!slug) return undefined;
  return getPlatformActorOptions(platform).find((option) => option.slug === slug);
}

export function isSupportedPlatformActor(platform: Platform, actor: string | null | undefined): boolean {
  return Boolean(getPlatformActorOption(platform, actor));
}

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
