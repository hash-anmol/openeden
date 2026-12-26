import type { TagColor, TagSource } from "./palette";

export interface TagSummary {
  id: string;
  name: string;
  slug: string;
  color: TagColor;
  source: TagSource;
}

export interface TagView extends TagSummary {
  createdAt: string;
  creatorCount: number;
  postCount: number;
}

export type TagMatchMode = "any" | "all";

export interface TagSelection {
  id?: string;
  name: string;
  slug?: string;
  color?: TagColor;
  source?: TagSource;
}
