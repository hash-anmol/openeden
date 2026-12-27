import type { TagSummary } from "@/lib/tags";

export type ListKind = "creators" | "posts";

export interface ListApiItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  builtin: boolean;
  kind: ListKind;
  postCount: number;
  creatorCount: number;
}

export interface ListCreatorAvatar {
  id: string;
  handle: string;
  name: string;
  avatarUrl: string | null;
}

export interface ListSummaryView extends ListApiItem {
  updatedAt: string;
  createdAt: string;
  creatorAvatars: ListCreatorAvatar[];
}

export interface CreatorOption {
  id: string;
  name: string;
  handle: string;
  type: string;
  bio: string;
  avatarUrl: string | null;
  followers: number | null;
  verified: boolean;
}

export interface ListCreatorView extends CreatorOption {
  addedAt: string;
  postCount: number;
  medianViews: number | null;
  bestMultiple: number | null;
  tags: TagSummary[];
}

export interface ListPostMedia {
  type?: string;
  src: string;
}

export interface ListPostView {
  id: string;
  text: string;
  url: string | null;
  platform: string;
  kind: string;
  postedAt: string;
  addedAt: string;
  views: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  quotes: number | null;
  bookmarks: number | null;
  media: ListPostMedia | null;
  creatorId: string | null;
  creatorName: string;
  handle: string | null;
  avatarUrl: string | null;
  creatorType: string | null;
  verified: boolean;
  followers: number | null;
  medianViews: number | null;
  multiple: number | null;
  percentile: number | null;
  userNote: string | null;
  tags: TagSummary[];
}

export interface ListDetailView extends ListSummaryView {
  creators: ListCreatorView[];
  posts: ListPostView[];
}
