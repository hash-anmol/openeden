import { pool } from "@/lib/db";
import { getAdapter } from "@/lib/adapters";
import type { NormalizedDatasetItem } from "@/lib/adapters/types";
import { computeAccountSince } from "@/lib/scraping/watermark";
import { YOUTUBE_FREE_RSS_BACKFILL_LIMIT } from "@/lib/scraping/constants";
import { resolveYouTubeChannelId } from "@/lib/youtube/channel-id";
import {
  fetchYouTubeChannelStats,
  fetchYouTubeVideoStats,
  type YouTubeChannelStats,
  type YouTubeVideoStats,
} from "@/lib/youtube/data-api";
import {
  fetchYouTubeChannelRss,
  youtubeRssEntryToRaw,
  type YouTubeRssEntry,
} from "@/lib/youtube/rss";
import { getYouTubeRuntimeConfig } from "./settings";

export interface YouTubeTier1Target {
  accountId: string;
  handle: string;
  name?: string | null;
  bio?: string | null;
  avatarUrl?: string | null;
  followers?: number | null;
  since?: Date;
  seenVideoIds?: Iterable<string>;
}

export interface YouTubeTier1Result {
  items: NormalizedDatasetItem[];
  entries: number;
  resolvedChannels: number;
  usedYouTubeApi: boolean;
  warnings: string[];
  errors: string[];
}

export interface YouTubeTier1Deps {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  now?: Date;
}

interface AccountRow {
  id: string;
  platformUserId: string | null;
  profileUrl: string | null;
  raw: unknown;
  newestPostAt: Date | null;
  lastScrapedAt: Date | null;
}

function toDateOrNull(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

async function loadAccounts(accountIds: string[]): Promise<Map<string, AccountRow>> {
  const unique = Array.from(new Set(accountIds.filter(Boolean)));
  const map = new Map<string, AccountRow>();
  if (!unique.length) return map;
  const res = await pool.query(
    `select a.id, a.platform_user_id, a.profile_url, a.raw,
            a.newest_post_at, a.last_scraped_at,
            (select max(p.posted_at) from posts p where p.account_id = a.id) as max_posted_at
       from creator_platform_accounts a
      where a.id = any($1::text[])`,
    [unique],
  );
  for (const row of res.rows) {
    map.set(String(row.id), {
      id: String(row.id),
      platformUserId: row.platform_user_id ? String(row.platform_user_id) : null,
      profileUrl: row.profile_url ? String(row.profile_url) : null,
      raw: row.raw,
      newestPostAt: toDateOrNull(row.newest_post_at) ?? toDateOrNull(row.max_posted_at),
      lastScrapedAt: toDateOrNull(row.last_scraped_at),
    });
  }
  return map;
}

async function loadSeenVideoIds(accountIds: string[]): Promise<Map<string, Set<string>>> {
  const unique = Array.from(new Set(accountIds.filter(Boolean)));
  const map = new Map<string, Set<string>>();
  if (!unique.length) return map;
  const res = await pool.query(
    `select account_id, platform_post_id
       from posts
      where platform = 'youtube' and account_id = any($1::text[])`,
    [unique],
  );
  for (const row of res.rows) {
    if (!row.account_id || !row.platform_post_id) continue;
    const key = String(row.account_id);
    const set = map.get(key) ?? new Set<string>();
    set.add(String(row.platform_post_id));
    map.set(key, set);
  }
  return map;
}

function applyVideoStats(
  raw: Record<string, unknown>,
  stats: YouTubeVideoStats,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...raw };
  if (stats.title) next.title = stats.title;
  if (stats.description) next.description = stats.description;
  if (stats.publishedAt) {
    next.publishedAt = stats.publishedAt;
    next.date = stats.publishedAt;
  }
  if (stats.views !== null) next.viewCount = stats.views;
  if (stats.likes !== null) next.likeCount = stats.likes;
  if (stats.comments !== null) {
    next.commentCount = stats.comments;
    next.comments = stats.comments;
  }
  if (stats.durationSeconds !== null) next.durationSeconds = stats.durationSeconds;
  if (stats.thumbnailUrl) next.thumbnailUrl = stats.thumbnailUrl;
  return next;
}

function applyChannelStats(
  raw: Record<string, unknown>,
  stats: YouTubeChannelStats,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...raw };
  if (stats.title) next.channelName = stats.title;
  if (stats.subscribers !== null) next.channelSubscribers = stats.subscribers;
  if (stats.thumbnailUrl) next.channelAvatar = stats.thumbnailUrl;
  const about =
    next.aboutChannelInfo &&
    typeof next.aboutChannelInfo === "object" &&
    !Array.isArray(next.aboutChannelInfo)
      ? { ...(next.aboutChannelInfo as Record<string, unknown>) }
      : {};
  if (stats.title) about.channelName = stats.title;
  if (stats.subscribers !== null) about.numberOfSubscribers = stats.subscribers;
  next.aboutChannelInfo = about;
  return next;
}

export async function fetchYouTubeTier1Items(input: {
  workspaceId: string;
  targets: YouTubeTier1Target[];
  deps?: YouTubeTier1Deps;
}): Promise<YouTubeTier1Result> {
  const deps = input.deps ?? {};
  const runtime = await getYouTubeRuntimeConfig(input.workspaceId);
  const accountIds = input.targets.map((target) => target.accountId);
  const [accounts, seenVideoIdsByAccount] = await Promise.all([
    loadAccounts(accountIds),
    loadSeenVideoIds(accountIds),
  ]);
  const warnings: string[] = [];
  const errors: string[] = [];
  const collected: {
    entry: YouTubeRssEntry;
    target: YouTubeTier1Target;
    channelId: string;
    raw: Record<string, unknown>;
  }[] = [];
  let resolvedChannels = 0;

  for (const target of input.targets) {
    const account = accounts.get(target.accountId);
    const channelId = account
      ? resolveYouTubeChannelId({
          platformUserId: account.platformUserId,
          profileUrl: account.profileUrl,
          raw: account.raw,
          handle: target.handle,
        })
      : null;
    if (!channelId) {
      errors.push(
        `YouTube channel id for @${target.handle.replace(/^@+/, "")} is not available yet; refresh creator metadata first.`,
      );
      continue;
    }
    resolvedChannels += 1;
    const rss = await fetchYouTubeChannelRss({
      channelId,
      fetchImpl: deps.fetchImpl,
      timeoutMs: deps.timeoutMs,
      maxBytes: deps.maxBytes,
    });
    for (const rssError of rss.errors) {
      errors.push(`@${target.handle}: ${rssError.feed} feed: ${rssError.error}`);
    }
    if (!rss.ok) {
      if (!rss.errors.length && rss.error) errors.push(`@${target.handle}: ${rss.error}`);
      continue;
    }
    const seenVideoIds = new Set<string>(seenVideoIdsByAccount.get(target.accountId) ?? []);
    if (target.seenVideoIds) {
      for (const id of target.seenVideoIds) seenVideoIds.add(String(id));
    }
    const since =
      target.since ??
      computeAccountSince({
        newestPostAt: account?.newestPostAt,
        lastScrapedAt: account?.lastScrapedAt,
        hasPosts: seenVideoIds.size > 0,
      });
    for (const entry of rss.entries.slice(0, YOUTUBE_FREE_RSS_BACKFILL_LIMIT)) {
      if (seenVideoIds.has(entry.videoId)) continue;
      if (since) {
        const published = new Date(entry.publishedAt);
        if (!Number.isNaN(published.getTime()) && published.getTime() < since.getTime()) continue;
      }
      const raw = youtubeRssEntryToRaw(entry, {
        handle: target.handle,
        name: target.name ?? target.handle,
        channelId,
        channelUrl: `https://www.youtube.com/channel/${channelId}`,
        avatarUrl: target.avatarUrl ?? null,
        description: target.bio ?? null,
        subscribers: target.followers ?? null,
      });
      collected.push({ entry, target, channelId, raw });
    }
  }

  let usedYouTubeApi = false;
  if (runtime.apiKey && collected.length > 0) {
    usedYouTubeApi = true;
    const videoStats = await fetchYouTubeVideoStats({
      videoIds: collected.map((item) => item.entry.videoId),
      apiKey: runtime.apiKey,
      fetchImpl: deps.fetchImpl,
    });
    for (const error of videoStats.errors) errors.push(error);
    const channelIds = Array.from(new Set(collected.map((item) => item.channelId)));
    const channelStats = await fetchYouTubeChannelStats({
      channelIds,
      apiKey: runtime.apiKey,
      fetchImpl: deps.fetchImpl,
    });
    for (const error of channelStats.errors) errors.push(error);
    for (const item of collected) {
      const stats = videoStats.items[item.entry.videoId];
      if (stats) item.raw = applyVideoStats(item.raw, stats);
      const channelStat = channelStats.items[item.channelId];
      if (channelStat) item.raw = applyChannelStats(item.raw, channelStat);
    }
  } else if (runtime.apiKey && collected.length === 0) {
    usedYouTubeApi = true;
  }

  const adapter = getAdapter("youtube");
  const asOf = deps.now ?? new Date();
  const items: NormalizedDatasetItem[] = [];
  for (const item of collected) {
    try {
      const normalized = adapter.normalizeDatasetItem(item.raw, {
        platform: "youtube",
        actor: adapter.metadata.actor,
        workspaceId: input.workspaceId,
        asOf,
      });
      if (!normalized) {
        warnings.push(`Could not normalize YouTube video ${item.entry.videoId}`);
        continue;
      }
      for (const warning of normalized.warnings) warnings.push(warning);
      items.push(normalized);
    } catch {
      warnings.push(`Could not normalize YouTube video ${item.entry.videoId}`);
    }
  }

  return {
    items,
    entries: collected.length,
    resolvedChannels,
    usedYouTubeApi,
    warnings,
    errors,
  };
}
