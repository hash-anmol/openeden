import { itemMatchesTagTokens, normalizeTagMatchMode } from "@/lib/tags";
import type { DirectoryCreator, DirectoryStats } from "./types";

export type DirectorySortKey =
  | "outlier"
  | "followers"
  | "posts"
  | "median"
  | "breakouts"
  | "name";

export const DIRECTORY_SORT_LABELS: Record<DirectorySortKey, string> = {
  outlier: "Best outlier",
  followers: "Followers",
  posts: "Posts scraped",
  median: "Median views",
  breakouts: "Breakouts",
  name: "Name A–Z",
};

export function normalizeDirectorySort(sort?: string | null): DirectorySortKey {
  const key = (sort ?? "").trim().toLowerCase();
  if (key === "name" || key === "creator") return "name";
  if (key === "followers" || key === "followers_count") return "followers";
  if (key === "posts" || key === "post" || key === "postsscraped" || key === "posts_scraped")
    return "posts";
  if (key === "median" || key === "medianviews" || key === "median_views") return "median";
  if (key === "breakouts" || key === "breakout" || key === "outliers" || key === "outlier_count")
    return "breakouts";
  return "outlier";
}

export function defaultSortDir(key: DirectorySortKey): "asc" | "desc" {
  return key === "name" ? "asc" : "desc";
}

export function sortDirectoryCreators(
  creators: DirectoryCreator[],
  sortKey: DirectorySortKey,
  dir: "asc" | "desc",
): DirectoryCreator[] {
  const sign = dir === "asc" ? 1 : -1;
  const valueFor = (c: DirectoryCreator): number | string => {
    switch (sortKey) {
      case "name":
        return c.name.toLowerCase();
      case "followers":
        return c.followers;
      case "posts":
        return c.postsTracked;
      case "median":
        return c.medianViews ?? -1;
      case "breakouts":
        return c.breakouts;
      case "outlier":
      default:
        return c.bestMultiple ?? -1;
    }
  };
  return [...creators].sort((a, b) => {
    let cmp: number;
    if (sortKey === "name") {
      cmp = String(valueFor(a)).localeCompare(String(valueFor(b)));
    } else {
      cmp = (valueFor(a) as number) - (valueFor(b) as number);
    }
    if (cmp !== 0) return cmp * sign;
    return a.name.localeCompare(b.name) || a.handle.localeCompare(b.handle);
  });
}

export interface DirectoryFilterOptions {
  q?: string | null;
  type?: string | null;
  sort?: string | null;
  dir?: string | null;
  tags?: string | string[] | null;
  tagMode?: string | null;
}

function parseFilterTokens(raw: string | string[] | null | undefined): string[] {
  if (!raw) return [];
  const text = Array.isArray(raw) ? raw.join(",") : raw;
  const tokens: string[] = [];
  const seen = new Set<string>();
  for (const part of text.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tokens.push(trimmed);
  }
  return tokens;
}

export function filterAndSortDirectoryCreators(
  creators: DirectoryCreator[],
  opts?: DirectoryFilterOptions,
): DirectoryCreator[] {
  const q = (opts?.q ?? "").trim().toLowerCase();
  const typeFilter = (opts?.type ?? "").trim().toLowerCase();
  const tagTokens = parseFilterTokens(opts?.tags);
  const tagMode = normalizeTagMatchMode(opts?.tagMode ?? undefined);
  let rows = creators;
  if (typeFilter && typeFilter !== "all") {
    rows = rows.filter((c) => c.type.toLowerCase() === typeFilter);
  }
  if (tagTokens.length > 0) {
    rows = rows.filter((c) => itemMatchesTagTokens(c.tags, tagTokens, tagMode));
  }
  if (q) {
    rows = rows.filter((c) => {
      const tagText = (c.tags ?? []).map((tag) => tag.name).join(" ");
      const hay = [c.name, c.handle, c.accountHandle, c.bio, c.type, tagText]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }
  const sortKey = normalizeDirectorySort(opts?.sort);
  const dirParam = (opts?.dir ?? "").trim().toLowerCase();
  const dir: "asc" | "desc" =
    dirParam === "asc" || dirParam === "desc" ? dirParam : defaultSortDir(sortKey);
  return sortDirectoryCreators(rows, sortKey, dir);
}

export function mergeCreatorTypes(base: string[] | null | undefined, creators: DirectoryCreator[]): string[] {
  const fallback = ["GTM Engineer", "Founder", "Content & Creative", "AI & Automation"];
  const result: string[] = [];
  const seen = new Set<string>();
  const push = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    result.push(trimmed);
  };
  for (const type of base && base.length ? base : fallback) push(type);
  for (const creator of creators) {
    push(creator.type);
    for (const tag of creator.tags ?? []) push(tag.name);
  }
  return result;
}

export function computeDirectoryStats(rows: DirectoryCreator[]): DirectoryStats {
  const tracked = rows.filter((r) => r.enabled).length;
  const pending = rows.filter((r) => r.pending).length;
  const postsTotal = rows.reduce((sum, r) => sum + r.postsTracked, 0);
  const replies = rows.reduce((sum, r) => sum + r.replies, 0);
  const topLevel = Math.max(0, postsTotal - replies);
  const breakouts = rows.reduce((sum, r) => sum + r.breakouts, 0);
  const breakoutPct = topLevel > 0 ? Math.round((breakouts / topLevel) * 100) : 0;
  let last: Date | null = null;
  let scrapedCreators = 0;
  for (const row of rows) {
    if (!row.lastScrapedAt) continue;
    const d = new Date(row.lastScrapedAt);
    if (Number.isNaN(d.getTime())) continue;
    scrapedCreators++;
    if (!last || d > last) last = d;
  }
  return {
    tracked,
    creators: rows.length,
    pending,
    postsTotal,
    replies,
    topLevel,
    breakouts,
    breakoutPct,
    lastScrapeAt: last ? last.toISOString() : null,
    scrapedCreators,
    allX: rows.every((r) => r.platform === "x"),
  };
}
