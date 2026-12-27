import type { Platform } from "@/lib/adapters/registry";
import type { TagSummary, TagView } from "@/lib/tags";

export type CreatorPlatform = Platform;

export interface TrackingState {
  enabled: boolean;
  frequency: string;
  maxPosts: number;
  includeReplies: boolean;
  includeReposts: boolean;
  excludeFromFeed: boolean;
  baseline: string;
}

export interface DirectoryCreator extends TrackingState {
  id: string;
  accountId: string;
  name: string;
  handle: string;
  accountHandle: string;
  platform: CreatorPlatform;
  bio: string;
  avatarUrl: string | null;
  type: string;
  verified: boolean;
  profileUrl: string | null;
  followers: number;
  postsTracked: number;
  replies: number;
  medianViews: number | null;
  maxViews: number | null;
  breakouts: number;
  bestMultiple: number | null;
  lastScrapedAt: string | null;
  location: string | null;
  joined: string | null;
  pending: boolean;
  configId?: string | null;
  lastRunAt?: string | null;
  unscraped?: boolean;
  nextRunAt?: string | null;
  lastError?: string | null;
  metadataStatus?: "synced" | "pending" | "none";
  metadataPending?: boolean;
  metadataError?: string | null;
  metadataCheckedAt?: string | null;
  pinActive?: boolean;
  lastErrorKind?: string | null;
  deadLetterAt?: string | null;
  retryCount?: number;
  consecutiveEmptyRuns?: number;
  tags: TagSummary[];
}

export interface DirectoryStats {
  tracked: number;
  creators: number;
  pending: number;
  postsTotal: number;
  replies: number;
  topLevel: number;
  breakouts: number;
  breakoutPct: number;
  lastScrapeAt: string | null;
  scrapedCreators: number;
  allX: boolean;
}

export interface ListSummary {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  kind: string;
  creatorCount: number;
  postCount: number;
}

export interface ProfileListSummary extends ListSummary {
  includesCreator: boolean;
}

export interface ProfilePost {
  id: string;
  platform?: string | null;
  platformPostId?: string | null;
  text: string;
  title: string | null;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
  mediaKind: string | null;
  url: string | null;
  kind: string;
  postedAt: string;
  views: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  quotes: number | null;
  bookmarks: number | null;
  media: unknown;
  multiple: number | null;
  percentile: number | null;
  metric: string | null;
  tags: TagSummary[];
}

export interface ProfileCreator {
  id: string;
  name: string;
  handle: string;
  bio: string;
  type: string;
  avatarUrl: string | null;
  origin: string;
  tags: TagSummary[];
}

export interface ProfileAccount extends TrackingState {
  id: string;
  platform: CreatorPlatform;
  handle: string;
  profileUrl: string | null;
  followers: number;
  verified: boolean;
  location: string | null;
  joined: string | null;
  medianViews: number | null;
  maxViews: number | null;
  postsCount: number;
  lastScrapedAt: string | null;
  pending: boolean;
  configId?: string | null;
  lastRunAt?: string | null;
  unscraped?: boolean;
  nextRunAt?: string | null;
  lastError?: string | null;
  metadataStatus?: "synced" | "pending" | "none";
  metadataPending?: boolean;
  metadataError?: string | null;
  metadataCheckedAt?: string | null;
  pinActive?: boolean;
  lastErrorKind?: string | null;
  deadLetterAt?: string | null;
  retryCount?: number;
  consecutiveEmptyRuns?: number;
}

export interface ProfileStats {
  postsTracked: number;
  replies: number;
  topLevel: number;
  breakouts: number;
  breakoutPct: number;
  bestMultiple: number | null;
  medianViews: number | null;
  maxViews: number | null;
  followers: number;
  pending: boolean;
}

export interface CreatorProfileData {
  creator: ProfileCreator;
  account: ProfileAccount;
  accounts: ProfileAccount[];
  posts: ProfilePost[];
  lists: ProfileListSummary[];
  stats: ProfileStats;
  asOf: string | null;
}

export interface CreatorsDirectoryData {
  creators: DirectoryCreator[];
  stats: DirectoryStats;
  creatorTypes: string[];
  lists: ListSummary[];
  memberships: Record<string, string[]>;
  breakoutX: number;
  defaults: { includeReplies: boolean; includeReposts: boolean };
  demoMode?: boolean;
  tags: TagView[];
}
