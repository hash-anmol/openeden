import type { Platform, PlatformInfo } from "./registry";

export type { Platform, PlatformInfo };

export interface NormalizedMetrics {
  views: number | null;
  likes: number | null;
  replies: number | null;
  comments: number | null;
  reposts: number | null;
  quotes: number | null;
  bookmarks: number | null;
  shares: number | null;
  saves: number | null;
}

export interface ActorSpec {
  slug: string;
  label: string;
  priceNote: string;
  price: string;
  unit: string;
  costNotes?: string[];
}

export interface NormalizedCreator {
  handle: string;
  name: string;
  bio?: string;
  avatarUrl?: string | null;
  followers?: number | null;
  profileUrl?: string | null;
  location?: string | null;
  joined?: string | null;
  verified?: boolean;
}

export interface NormalizedAccount {
  platform: Platform;
  handle: string;
  platformUserId?: string | null;
  profileUrl?: string | null;
  followers?: number | null;
  postsCount?: number | null;
  verified?: boolean;
  raw?: Record<string, unknown>;
}

export interface NormalizedMediaItem {
  type: "image" | "video";
  src: string;
  url?: string;
  thumbnailUrl?: string;
}

export interface NormalizedMedia {
  type: "image" | "video" | "carousel";
  src: string;
  url?: string | null;
  thumbnailUrl?: string | null;
  items: NormalizedMediaItem[];
  variant?: "document" | "article" | "reel";
  pageCount?: number;
}

export type NormalizedMediaKind = "video" | "short" | "image" | "carousel" | "text";

export interface NormalizedPost {
  platform: Platform;
  platformPostId: string;
  url?: string | null;
  kind: "post" | "repost" | "reply" | "quote" | "reel";
  text: string;
  media?: NormalizedMedia | null;
  title?: string | null;
  thumbnailUrl?: string | null;
  durationSeconds?: number | null;
  mediaKind?: NormalizedMediaKind | null;
  postedAt: string;
  views?: number | null;
  likes?: number | null;
  replies?: number | null;
  comments?: number | null;
  reposts?: number | null;
  quotes?: number | null;
  bookmarks?: number | null;
  shares?: number | null;
  saves?: number | null;
  language?: string | null;
  raw?: Record<string, unknown>;
}

export interface NormalizedDatasetItem {
  creator: NormalizedCreator;
  account: NormalizedAccount;
  post: NormalizedPost;
  metrics: NormalizedMetrics;
  warnings: string[];
}

export interface AdapterContext {
  platform: Platform;
  actor: string;
  workspaceId: string;
  asOf?: Date;
}

export interface BuildInputOptions {
  includeReposts?: boolean;
  includeReplies?: boolean;
}

export interface PlatformAdapter {
  readonly platform: Platform;
  readonly metadata: PlatformInfo;
  readonly actors: { primary: ActorSpec; fallback: ActorSpec };
  buildInput(
    targets: string[],
    maxItems: number,
    since?: Date,
    actor?: string,
    options?: BuildInputOptions,
  ): Record<string, unknown>;
  normalizeDatasetItem(raw: Record<string, unknown>, context: AdapterContext): NormalizedDatasetItem | null;
}
