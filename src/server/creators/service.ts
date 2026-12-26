import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db, pool } from "@/lib/db";
import { isDemoMode } from "@/lib/env";
import {
  creatorPlatformAccounts,
  creators,
  listCreators,
  lists,
  postScores,
  posts,
  providerConnections,
  scrapeRuns,
  trackingConfigs,
  workspaceSettings,
  DEFAULT_CREATOR_TYPES,
} from "@/db/schema";
import { getPlatformActor, PLATFORMS, type Platform } from "@/lib/adapters/registry";
import { normalizeCreatorHandle, normalizePlatform, creatorProfileUrl } from "@/lib/creators/handle";
import { parseSubstackInput, substackFeedUrlForHandle } from "@/lib/substack/url";
import {
  resolveSubstackFeed,
  type ResolveSubstackFeedResult,
} from "@/lib/substack/feed";
import {
  createMetadataState,
  mergeMetadataState,
  readMetadataState,
  type MetadataState,
} from "@/lib/creators/metadata-state";
import {
  fetchYouTubeChannelMetadata,
  resolveYouTubeMetadataUrl,
  type YouTubeChannelMetadata,
  type YouTubeMetadataFetchResult,
} from "@/lib/creators/youtube-metadata";
import { nextRunAtForCadence } from "@/lib/scraping/cadence";
import { DEFAULT_CACHE_DEDUP_TTL_HOURS } from "@/lib/scraping/constants";
import {
  findFreshCachedBackfillTargets,
  recordCachedSkipRun,
} from "@/server/scraping/cache-dedup";
import {
  autoScrapeQueuedMessage,
  enqueueOrMergeTargetRun,
  type CreateRunDeps,
} from "@/server/scraping/run-service";
import {
  normalizeBaseline,
  normalizeFrequency,
  normalizeMaxPosts,
  normalizeTrackingPatch,
  type TrackingPatch,
} from "@/lib/creators/tracking";
import {
  computeDirectoryStats,
  filterAndSortDirectoryCreators,
  mergeCreatorTypes,
} from "@/lib/creators/directory";
import {
  listWorkspaceTagsWithUsage,
  loadCreatorTags,
  loadTagsForCreators,
  loadTagsForPosts,
} from "@/server/tags/load";
import type {
  CreatorProfileData,
  CreatorsDirectoryData,
  DirectoryCreator,
  ListSummary,
  ProfileAccount,
  ProfileCreator,
  ProfileListSummary,
  ProfilePost,
  ProfileStats,
} from "@/lib/creators/types";

export class CreatorServiceError extends Error {
  status: number;
  code: string;
  existingHandle?: string;
  details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    extra?: { existingHandle?: string; details?: Record<string, unknown> },
  ) {
    super(message);
    this.name = "CreatorServiceError";
    this.status = status;
    this.code = code;
    this.existingHandle = extra?.existingHandle;
    this.details = extra?.details;
  }
}

export interface CreatorListFilters {
  q?: string | null;
  type?: string | null;
  sort?: string | null;
  dir?: string | null;
  tags?: string | string[] | null;
  tagMode?: string | null;
}

type DirectoryQueryRow = {
  [key: string]: unknown;
  id: string;
  name: string;
  handle: string;
  bio: string;
  type: string;
  avatarUrl: string | null;
  accountId: string;
  platform: string;
  accountHandle: string;
  profileUrl: string | null;
  followers: number;
  verified: boolean;
  location: string | null;
  joined: string | null;
  medianViews: number | null;
  maxViews: number | null;
  enabled: boolean;
  frequency: string;
  maxPosts: number;
  includeReplies: boolean;
  includeReposts: boolean;
  excludeFromFeed: boolean;
  baseline: string;
  lastScrapedAt: Date | string | null;
  raw: unknown;
  configId: string | null;
  nextRunAt: Date | string | null;
  lastRunAt: Date | string | null;
  lastError: string | null;
  pinActive: boolean | null;
  lastErrorKind: string | null;
  deadLetterAt: Date | string | null;
  retryCount: number | null;
  consecutiveEmptyRuns: number | null;
  postsTracked: number;
  replies: number;
  breakouts: number;
  bestMultiple: number | string | null;
};

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function toNumberOrNull(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export async function loadDirectoryCreators(
  workspaceId: string,
  breakoutX: number,
): Promise<DirectoryCreator[]> {
  const result = await db.execute<DirectoryQueryRow>(sql`
    select
      c.id as "id",
      c.name as "name",
      c.handle as "handle",
      c.bio as "bio",
      c.type as "type",
      c.avatar_url as "avatarUrl",
      a.id as "accountId",
      a.platform as "platform",
      a.handle as "accountHandle",
      a.profile_url as "profileUrl",
      a.followers as "followers",
      a.verified as "verified",
      a.location as "location",
      a.joined as "joined",
      a.median_views as "medianViews",
      a.max_views as "maxViews",
      a.enabled as "enabled",
      a.frequency as "frequency",
      a.max_posts as "maxPosts",
      a.include_replies as "includeReplies",
      a.include_reposts as "includeReposts",
      a.exclude_from_feed as "excludeFromFeed",
      a.baseline as "baseline",
      a.last_scraped_at as "lastScrapedAt",
      a.raw as "raw",
      tc.id as "configId",
      tc.next_run_at as "nextRunAt",
      tc.last_run_at as "lastRunAt",
      tc.last_error as "lastError",
      tc.pin_active as "pinActive",
      tc.last_error_kind as "lastErrorKind",
      tc.dead_letter_at as "deadLetterAt",
      tc.retry_count as "retryCount",
      tc.consecutive_empty_runs as "consecutiveEmptyRuns",
      coalesce(pc.total, 0)::int as "postsTracked",
      coalesce(pc.replies, 0)::int as "replies",
      coalesce(bs.breakouts, 0)::int as "breakouts",
      bs."bestMultiple"
    from creators c
    join lateral (
      select cpa.*
      from creator_platform_accounts cpa
      where cpa.creator_id = c.id
      order by (cpa.platform = 'x') desc, cpa.enabled desc, cpa.created_at asc, cpa.id asc
      limit 1
    ) a on true
    left join lateral (
      select tc2.id, tc2.next_run_at, tc2.last_error, tc2.last_run_at,
             tc2.pin_active, tc2.last_error_kind, tc2.dead_letter_at, tc2.retry_count,
             tc2.consecutive_empty_runs
      from tracking_configs tc2
      where tc2.workspace_id = ${workspaceId} and tc2.account_id = a.id
      order by tc2.created_at asc, tc2.id asc
      limit 1
    ) tc on true
    left join lateral (
      select
        count(*)::int as total,
        count(*) filter (where p.kind = 'reply')::int as replies
      from posts p
      where p.creator_id = c.id
    ) pc on true
    left join lateral (
      select
        count(*) filter (
          where p.kind <> 'reply' and ps.multiple is not null and ps.multiple >= ${breakoutX}
        )::int as breakouts,
        max(ps.multiple)::float8 as "bestMultiple"
      from posts p
      left join post_scores ps on ps.post_id = p.id
      where p.creator_id = c.id
    ) bs on true
    where c.origin <> 'library'
      and exists (
        select 1 from tracking_configs tc
        where tc.workspace_id = ${workspaceId}
          and tc.account_id = a.id
      )
    order by c.name asc
  `);
  const mapped = result.rows.map((row) => {
    const lastScrapedAt = toIso(row.lastScrapedAt);
    const postsTracked = Number(row.postsTracked ?? 0);
    const platform = (normalizePlatform(row.platform) ?? "x") as Platform;
    const metadata = readMetadataState(row.raw, platform);
    return {
      id: row.id,
      accountId: row.accountId,
      name: row.name,
      handle: row.handle,
      accountHandle: row.accountHandle,
      platform,
      bio: row.bio ?? "",
      avatarUrl: row.avatarUrl ?? null,
      type: row.type,
      verified: Boolean(row.verified),
      profileUrl: row.profileUrl ?? null,
      followers: Number(row.followers ?? 0),
      postsTracked,
      replies: Number(row.replies ?? 0),
      medianViews: toNumberOrNull(row.medianViews),
      maxViews: toNumberOrNull(row.maxViews),
      breakouts: Number(row.breakouts ?? 0),
      bestMultiple: toNumberOrNull(row.bestMultiple),
      lastScrapedAt,
      location: row.location ?? null,
      joined: row.joined ?? null,
      pending: lastScrapedAt === null && postsTracked === 0,
      configId: row.configId ? String(row.configId) : null,
      lastRunAt: toIso(row.lastRunAt),
      unscraped: row.lastRunAt === null || row.lastRunAt === undefined,
      nextRunAt: toIso(row.nextRunAt),
      lastError: row.lastError ?? null,
      pinActive: Boolean(row.pinActive),
      lastErrorKind: row.lastErrorKind ?? null,
      deadLetterAt: toIso(row.deadLetterAt),
      retryCount: Number(row.retryCount ?? 0),
      consecutiveEmptyRuns: Number(row.consecutiveEmptyRuns ?? 0),
      metadataStatus: metadata.status,
      metadataPending: metadata.pending,
      metadataError: metadata.error,
      metadataCheckedAt: metadata.checkedAt,
      enabled: Boolean(row.enabled),
      frequency: row.frequency,
      maxPosts: Number(row.maxPosts ?? 200),
      includeReplies: Boolean(row.includeReplies),
      includeReposts: Boolean(row.includeReposts),
      excludeFromFeed: Boolean(row.excludeFromFeed),
      baseline: row.baseline,
      tags: [] as DirectoryCreator["tags"],
    };
  });
  const tagMap = await loadTagsForCreators(workspaceId, mapped.map((row) => row.id));
  for (const row of mapped) {
    row.tags = tagMap.get(row.id) ?? [];
  }
  return mapped;
}

export async function loadWorkspaceLists(workspaceId: string): Promise<ListSummary[]> {
  const rows = await db
    .select({
      id: lists.id,
      name: lists.name,
      description: lists.description,
      builtin: lists.builtin,
      kind: lists.kind,
      creatorCount: sql<number>`(select count(*)::int from list_creators where list_id = ${lists.id})`,
      postCount: sql<number>`(select count(*)::int from list_posts where list_id = ${lists.id})`,
    })
    .from(lists)
    .where(eq(lists.workspaceId, workspaceId))
    .orderBy(asc(lists.name));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    builtin: r.builtin,
    kind: r.kind,
    creatorCount: Number(r.creatorCount ?? 0),
    postCount: Number(r.postCount ?? 0),
  }));
}

export async function loadMemberships(workspaceId: string): Promise<Record<string, string[]>> {
  const rows = await db
    .select({ listId: listCreators.listId, creatorId: listCreators.creatorId })
    .from(listCreators)
    .innerJoin(lists, eq(lists.id, listCreators.listId))
    .where(eq(lists.workspaceId, workspaceId));
  const map: Record<string, string[]> = {};
  for (const row of rows) {
    (map[row.creatorId] ??= []).push(row.listId);
  }
  return map;
}

export interface WorkspaceCreatorSettings {
  outlierRules?: { breakoutX?: number } | null;
  creatorTypes?: string[] | null;
  defaultIncludeReplies?: boolean;
  defaultIncludeReposts?: boolean;
  demoMode?: boolean | null;
}

export async function getCreatorsDirectoryData(
  workspaceId: string,
  settings: WorkspaceCreatorSettings,
  filters?: CreatorListFilters,
): Promise<CreatorsDirectoryData> {
  const breakoutX = settings.outlierRules?.breakoutX ?? 5;
  const rows = await loadDirectoryCreators(workspaceId, breakoutX);
  const hasFilters =
    filters !== undefined &&
    [filters.q, filters.type, filters.tags, filters.sort, filters.dir].some(
      (value) => value !== undefined && value !== null && value !== "",
    );
  const visibleRows = hasFilters ? filterAndSortDirectoryCreators(rows, filters) : rows;
  const [allLists, memberships, workspaceTags] = await Promise.all([
    loadWorkspaceLists(workspaceId),
    loadMemberships(workspaceId),
    listWorkspaceTagsWithUsage(workspaceId),
  ]);
  return {
    creators: visibleRows,
    stats: computeDirectoryStats(rows),
    creatorTypes: mergeCreatorTypes(settings.creatorTypes, rows),
    lists: allLists,
    memberships,
    breakoutX,
    defaults: {
      includeReplies: settings.defaultIncludeReplies ?? true,
      includeReposts: settings.defaultIncludeReposts ?? false,
    },
    demoMode: Boolean(settings.demoMode),
    tags: workspaceTags,
  };
}

export async function getFilteredDirectoryCreators(
  workspaceId: string,
  breakoutX: number,
  filters?: CreatorListFilters,
): Promise<DirectoryCreator[]> {
  const rows = await loadDirectoryCreators(workspaceId, breakoutX);
  return filterAndSortDirectoryCreators(rows, filters);
}

export interface ResolvedCreator {
  creator: typeof creators.$inferSelect;
  account: typeof creatorPlatformAccounts.$inferSelect;
  accounts: (typeof creatorPlatformAccounts.$inferSelect)[];
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export async function resolveCreatorByHandle(rawHandle: string): Promise<ResolvedCreator | null> {
  const key = safeDecode(rawHandle).trim().replace(/^@+/, "").toLowerCase();
  if (!key) return null;

  let creator: typeof creators.$inferSelect | undefined;
  const direct = await db
    .select()
    .from(creators)
    .where(sql`lower(${creators.handle}) = ${key}`)
    .limit(1);
  creator = direct[0];

  if (!creator) {
    const accountMatches = await db
      .select({ creatorId: creatorPlatformAccounts.creatorId })
      .from(creatorPlatformAccounts)
      .where(sql`lower(${creatorPlatformAccounts.handle}) = ${key}`)
      .orderBy(
        sql`case when ${creatorPlatformAccounts.platform} = 'x' then 0 else 1 end`,
        asc(creatorPlatformAccounts.createdAt),
        asc(creatorPlatformAccounts.id),
      )
      .limit(1);
    if (accountMatches[0]) {
      const found = await db
        .select()
        .from(creators)
        .where(eq(creators.id, accountMatches[0].creatorId))
        .limit(1);
      creator = found[0];
    }
  }
  if (!creator) return null;

  const accounts = await db
    .select()
    .from(creatorPlatformAccounts)
    .where(eq(creatorPlatformAccounts.creatorId, creator.id))
    .orderBy(
      sql`case when ${creatorPlatformAccounts.platform} = 'x' then 0 else 1 end`,
      desc(creatorPlatformAccounts.enabled),
      asc(creatorPlatformAccounts.createdAt),
      asc(creatorPlatformAccounts.id),
    );
  if (!accounts.length) return null;
  return { creator, account: accounts[0], accounts };
}

function mapProfileAccount(
  account: typeof creatorPlatformAccounts.$inferSelect,
  pending: boolean,
  tracking?: {
    nextRunAt: Date | null;
    lastError: string | null;
    pinActive?: boolean;
    lastErrorKind?: string | null;
    deadLetterAt?: Date | null;
    retryCount?: number;
    consecutiveEmptyRuns?: number;
  } | null,
): ProfileAccount {
  const platform = (normalizePlatform(account.platform) ?? "x") as Platform;
  const metadata = readMetadataState(account.raw, platform);
  return {
    id: account.id,
    platform,
    handle: account.handle,
    profileUrl: account.profileUrl ?? creatorProfileUrl(platform, account.handle),
    followers: Number(account.followers ?? 0),
    verified: Boolean(account.verified),
    location: account.location ?? null,
    joined: account.joined ?? null,
    medianViews: account.medianViews ?? null,
    maxViews: account.maxViews ?? null,
    postsCount: Number(account.postsCount ?? 0),
    lastScrapedAt: toIso(account.lastScrapedAt),
    pending,
    nextRunAt: tracking?.nextRunAt ? toIso(tracking.nextRunAt) : null,
    lastError: tracking?.lastError ?? null,
    pinActive: Boolean(tracking?.pinActive),
    lastErrorKind: tracking?.lastErrorKind ?? null,
    deadLetterAt: tracking?.deadLetterAt ? toIso(tracking.deadLetterAt) : null,
    retryCount: tracking?.retryCount ?? 0,
    consecutiveEmptyRuns: tracking?.consecutiveEmptyRuns ?? 0,
    metadataStatus: metadata.status,
    metadataPending: metadata.pending,
    metadataError: metadata.error,
    metadataCheckedAt: metadata.checkedAt,
    enabled: account.enabled,
    frequency: account.frequency,
    maxPosts: Number(account.maxPosts ?? 200),
    includeReplies: account.includeReplies,
    includeReposts: account.includeReposts,
    excludeFromFeed: account.excludeFromFeed,
    baseline: account.baseline,
  };
}

function mapProfileCreator(
  creator: typeof creators.$inferSelect,
  tags: ProfileCreator["tags"] = [],
): ProfileCreator {
  return {
    id: creator.id,
    name: creator.name,
    handle: creator.handle,
    bio: creator.bio ?? "",
    type: creator.type,
    avatarUrl: creator.avatarUrl ?? null,
    origin: creator.origin,
    tags,
  };
}

export async function getCreatorProfile(
  rawHandle: string,
  workspaceId: string,
  settings: WorkspaceCreatorSettings,
): Promise<CreatorProfileData | null> {
  const resolved = await resolveCreatorByHandle(rawHandle);
  if (!resolved) return null;
  const { creator, account, accounts } = resolved;
  const breakoutX = settings.outlierRules?.breakoutX ?? 5;

  const postRows = await db
    .select({
      id: posts.id,
      platform: posts.platform,
      platformPostId: posts.platformPostId,
      title: posts.title,
      thumbnailUrl: posts.thumbnailUrl,
      durationSeconds: posts.durationSeconds,
      mediaKind: posts.mediaKind,
      text: posts.text,
      url: posts.url,
      kind: posts.kind,
      postedAt: posts.postedAt,
      views: posts.views,
      likes: posts.likes,
      replies: posts.replies,
      reposts: posts.reposts,
      quotes: posts.quotes,
      bookmarks: posts.bookmarks,
      media: posts.media,
      multiple: postScores.multiple,
      percentile: postScores.percentile,
      metric: postScores.metric,
    })
    .from(posts)
    .leftJoin(postScores, eq(postScores.postId, posts.id))
    .where(eq(posts.creatorId, creator.id))
    .orderBy(desc(posts.postedAt));

  const byPost = new Map<string, ProfilePost>();
  for (const row of postRows) {
    const multiple = toNumberOrNull(row.multiple);
    const existing = byPost.get(row.id);
    if (existing) {
      if (multiple !== null && (existing.multiple === null || multiple > existing.multiple)) {
        existing.multiple = multiple;
        existing.percentile = toNumberOrNull(row.percentile);
        existing.metric = row.metric ?? null;
      }
      continue;
    }
    byPost.set(row.id, {
      id: row.id,
      platform: row.platform ?? null,
      platformPostId: row.platformPostId ?? null,
      title: row.title ?? null,
      thumbnailUrl: row.thumbnailUrl ?? null,
      durationSeconds: row.durationSeconds ?? null,
      mediaKind: row.mediaKind ?? null,
      text: row.text ?? "",
      url: row.url ?? null,
      kind: row.kind,
      postedAt: toIso(row.postedAt) ?? new Date(0).toISOString(),
      views: row.views ?? null,
      likes: row.likes ?? null,
      replies: row.replies ?? null,
      reposts: row.reposts ?? null,
      quotes: row.quotes ?? null,
      bookmarks: row.bookmarks ?? null,
      media: row.media ?? null,
      multiple,
      percentile: toNumberOrNull(row.percentile),
      metric: row.metric ?? null,
      tags: [],
    });
  }
  const postDtos = [...byPost.values()].sort(
    (a, b) => new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime(),
  );
  const [creatorTags, postTagMap] = await Promise.all([
    loadCreatorTags(workspaceId, creator.id),
    loadTagsForPosts(workspaceId, postDtos.map((post) => post.id)),
  ]);
  for (const post of postDtos) {
    post.tags = postTagMap.get(post.id) ?? [];
  }

  const postsTracked = postDtos.length;
  const replies = postDtos.filter((p) => p.kind === "reply").length;
  const topLevel = Math.max(0, postsTracked - replies);
  const breakouts = postDtos.filter(
    (p) => p.kind !== "reply" && p.multiple !== null && p.multiple >= breakoutX,
  ).length;
  const bestMultiple = postDtos.reduce<number | null>((best, p) => {
    if (p.multiple === null) return best;
    if (best === null || p.multiple > best) return p.multiple;
    return best;
  }, null);
  const lastScrapedAt = toIso(account.lastScrapedAt);
  const pending = lastScrapedAt === null && postsTracked === 0;

  const stats: ProfileStats = {
    postsTracked,
    replies,
    topLevel,
    breakouts,
    breakoutPct: topLevel > 0 ? Math.round((breakouts / topLevel) * 100) : 0,
    bestMultiple,
    medianViews: account.medianViews ?? null,
    maxViews: account.maxViews ?? null,
    followers: Number(account.followers ?? 0),
    pending,
  };

  const [allLists, memberships] = await Promise.all([
    loadWorkspaceLists(workspaceId),
    db
      .select({ listId: listCreators.listId })
      .from(listCreators)
      .innerJoin(lists, eq(lists.id, listCreators.listId))
      .where(and(eq(lists.workspaceId, workspaceId), eq(listCreators.creatorId, creator.id))),
  ]);
  const memberIds = new Set(memberships.map((m) => m.listId));
  const profileLists: ProfileListSummary[] = allLists
    .filter((l) => l.kind !== "posts")
    .map((l) => ({ ...l, includesCreator: memberIds.has(l.id) }));

  const [latestRun] = await db
    .select({ startedAt: sql<Date | null>`max(${scrapeRuns.startedAt})` })
    .from(scrapeRuns)
    .where(eq(scrapeRuns.workspaceId, workspaceId));

  const trackingRows = await db
    .select({
      accountId: trackingConfigs.accountId,
      nextRunAt: trackingConfigs.nextRunAt,
      lastError: trackingConfigs.lastError,
      pinActive: trackingConfigs.pinActive,
      lastErrorKind: trackingConfigs.lastErrorKind,
      deadLetterAt: trackingConfigs.deadLetterAt,
      retryCount: trackingConfigs.retryCount,
      consecutiveEmptyRuns: trackingConfigs.consecutiveEmptyRuns,
    })
    .from(trackingConfigs)
    .where(eq(trackingConfigs.workspaceId, workspaceId));
  const trackingByAccount = new Map(
    trackingRows
      .filter((row) => Boolean(row.accountId))
      .map((row) => [
        String(row.accountId),
        {
          nextRunAt: row.nextRunAt ?? null,
          lastError: row.lastError ?? null,
          pinActive: row.pinActive,
          lastErrorKind: row.lastErrorKind ?? null,
          deadLetterAt: row.deadLetterAt ?? null,
          retryCount: row.retryCount,
          consecutiveEmptyRuns: row.consecutiveEmptyRuns,
        },
      ]),
  );

  const asOf = toIso(latestRun?.startedAt) ?? lastScrapedAt;

  return {
    creator: mapProfileCreator(creator, creatorTags),
    account: mapProfileAccount(account, pending, trackingByAccount.get(account.id)),
    accounts: accounts.map((a) => mapProfileAccount(a, pending, trackingByAccount.get(a.id))),
    posts: postDtos,
    lists: profileLists,
    stats,
    asOf,
  };
}

export function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { code?: string; cause?: { code?: string } };
  return record.code === "23505" || record.cause?.code === "23505";
}

export interface DuplicateCreator {
  handle: string;
  platform: Platform | null;
  origin: string;
}

export async function findDuplicateCreator(
  platform: Platform,
  handleKey: string,
): Promise<DuplicateCreator | null> {
  const normalizedKey = handleKey.trim().replace(/^@+/, "").toLowerCase();
  const direct = await db
    .select({ handle: creators.handle, origin: creators.origin })
    .from(creators)
    .where(sql`lower(${creators.handle}) = ${normalizedKey}`)
    .limit(1);
  if (direct[0]) {
    return { handle: direct[0].handle, platform: null, origin: direct[0].origin };
  }
  const account = await db
    .select({
      handle: creators.handle,
      origin: creators.origin,
      platform: creatorPlatformAccounts.platform,
    })
    .from(creatorPlatformAccounts)
    .innerJoin(creators, eq(creators.id, creatorPlatformAccounts.creatorId))
    .where(
      and(
        eq(creatorPlatformAccounts.platform, platform),
        sql`lower(${creatorPlatformAccounts.handle}) = ${normalizedKey}`,
      ),
    )
    .limit(1);
  if (account[0]) {
    return {
      handle: account[0].handle,
      platform: (normalizePlatform(account[0].platform) ?? platform) as Platform,
      origin: account[0].origin,
    };
  }
  return null;
}

function duplicateError(handle: string, existing: DuplicateCreator): CreatorServiceError {
  const where = existing.platform ? ` on ${PLATFORMS[existing.platform].name}` : "";
  return new CreatorServiceError(
    409,
    "DUPLICATE",
    `@${handle} is already tracked${where}. Open the existing profile at /creators/${existing.handle}.`,
    { existingHandle: existing.handle },
  );
}

export interface CreateCreatorParams {
  workspaceId: string;
  platform?: string | null;
  handle?: string | null;
  profileUrl?: string | null;
  name?: string | null;
  type?: string | null;
  track?: boolean | null;
  frequency?: string | null;
  maxPosts?: number | string | null;
  includeReplies?: boolean | null;
  includeReposts?: boolean | null;
  excludeFromFeed?: boolean | null;
  baseline?: string | null;
  creatorTypes?: string[] | null;
  defaultIncludeReplies?: boolean | null;
  defaultIncludeReposts?: boolean | null;
  syncMetadata?: boolean | null;
  autoScrape?: boolean | null;
  pinActive?: boolean | null;
  requestedBy?: string | null;
  metadataFetcher?: (url: string) => Promise<YouTubeMetadataFetchResult>;
  substackDiscovery?: (rawInput: string) => Promise<ResolveSubstackFeedResult>;
}

export interface AutoScrapeOutcome {
  queued: boolean;
  runId?: string;
  runStatus?: string;
  batchCount?: number;
  startsInSeconds?: number;
  merged?: boolean;
  scheduled?: boolean;
  cached?: boolean;
  nextRunAt?: string | null;
  demoMode?: boolean;
  error?: string;
  message?: string;
}

export interface CreateCreatorDeps extends CreateRunDeps {
  now?: Date;
}

export interface CreatorWriteResult {
  creator: typeof creators.$inferSelect;
  account: typeof creatorPlatformAccounts.$inferSelect & { pinActive?: boolean };
  trackingConfigId?: string;
  trackingConfig?: typeof trackingConfigs.$inferSelect | null;
  autoScrape?: AutoScrapeOutcome;
}

export async function createCreatorForWorkspace(
  params: CreateCreatorParams,
  deps: CreateCreatorDeps = {},
): Promise<CreatorWriteResult> {
  const platform = normalizePlatform(params.platform ?? "x");
  if (!platform) {
    throw new CreatorServiceError(
      400,
      "INVALID_PLATFORM",
      "Choose a supported platform: X, LinkedIn, Instagram, YouTube or Substack.",
    );
  }
  const rawInput = (params.profileUrl ?? "").trim() || (params.handle ?? "").trim();
  if (!rawInput) {
    throw new CreatorServiceError(400, "INVALID_HANDLE", "Enter a handle or profile URL.");
  }
  const parsed = normalizeCreatorHandle(platform, rawInput);
  if (!parsed.ok) {
    throw new CreatorServiceError(400, "INVALID_HANDLE", parsed.error);
  }

  const [settings] = await db
    .select()
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, params.workspaceId))
    .limit(1);

  const allowedTypes =
    params.creatorTypes && params.creatorTypes.length
      ? params.creatorTypes
      : settings?.creatorTypes && settings.creatorTypes.length
        ? settings.creatorTypes
        : DEFAULT_CREATOR_TYPES;

  const rawType = params.type;
  const requestedType = (rawType ?? "").trim();
  const explicitEmptyType = rawType !== undefined && rawType !== null && requestedType === "";
  if (requestedType && !allowedTypes.includes(requestedType)) {
    throw new CreatorServiceError(400, "INVALID_TYPE", "Choose a valid creator type.");
  }
  const creatorType = explicitEmptyType
    ? ""
    : requestedType || allowedTypes[0] || DEFAULT_CREATOR_TYPES[0];

  const track = params.track ?? true;
  const frequency =
    params.frequency === null || params.frequency === undefined || params.frequency === ""
      ? "Daily"
      : normalizeFrequency(params.frequency);
  if (!frequency) {
    throw new CreatorServiceError(400, "INVALID_PATCH", "Choose a valid frequency: Daily, Every 12h or Weekly.");
  }
  const maxPosts =
    params.maxPosts === null || params.maxPosts === undefined || params.maxPosts === ""
      ? 200
      : normalizeMaxPosts(params.maxPosts);
  if (maxPosts === null) {
    throw new CreatorServiceError(400, "INVALID_PATCH", "Max posts per run must be a whole number between 10 and 5,000.");
  }
  const baseline =
    params.baseline === null || params.baseline === undefined || params.baseline === ""
      ? "all"
      : normalizeBaseline(params.baseline);
  if (!baseline) {
    throw new CreatorServiceError(400, "INVALID_PATCH", "Baseline must be all scraped posts or the last 30 posts.");
  }

  const includeReplies =
    params.includeReplies ?? params.defaultIncludeReplies ?? settings?.defaultIncludeReplies ?? true;
  const includeReposts =
    params.includeReposts ?? params.defaultIncludeReposts ?? settings?.defaultIncludeReposts ?? false;
  const excludeFromFeed = params.excludeFromFeed ?? false;
  const demoMode = Boolean(settings?.demoMode) || isDemoMode();

  const earlyDuplicate = await findDuplicateCreator(platform, parsed.handleKey);
  if (earlyDuplicate) throw duplicateError(parsed.handle, earlyDuplicate);

  const now = deps.now ?? new Date();
  const checkedAt = now.toISOString();
  let youTubeMetadata: YouTubeChannelMetadata | null = null;
  let metadataState: MetadataState | null = null;

  if (platform === "youtube") {
    const shouldFetch = params.syncMetadata ?? true;
    if (!shouldFetch) {
      metadataState = createMetadataState({ status: "pending", checkedAt, retryable: true });
    } else if (demoMode && !params.metadataFetcher) {
      metadataState = createMetadataState({
        status: "pending",
        error: "Demo Mode: skipped external profile metadata lookup.",
        code: "DEMO",
        checkedAt,
        retryable: true,
      });
    } else {
      const target =
        resolveYouTubeMetadataUrl(rawInput) ?? resolveYouTubeMetadataUrl(parsed.profileUrl);
      if (!target) {
        metadataState = createMetadataState({
          status: "pending",
          error: "Could not determine a YouTube channel page URL.",
          code: "INVALID_URL",
          checkedAt,
          retryable: true,
        });
      } else {
        try {
          const fetched = params.metadataFetcher
            ? await params.metadataFetcher(target)
            : await fetchYouTubeChannelMetadata(target, {
                fallbackHandle: parsed.handle,
                requestedUrl: target,
              });
          if (fetched.ok) {
            youTubeMetadata = fetched.metadata;
            metadataState = createMetadataState({
              status: "synced",
              checkedAt,
              handle: fetched.metadata.handle,
              channelId: fetched.metadata.channelId,
              retryable: false,
            });
          } else {
            metadataState = createMetadataState({
              status: "pending",
              error: fetched.error,
              code: fetched.code,
              checkedAt,
              retryable: fetched.retryable,
            });
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : "Profile metadata lookup failed.";
          metadataState = createMetadataState({
            status: "pending",
            error: `Profile metadata lookup failed: ${message}`,
            code: "UNKNOWN",
            checkedAt,
            retryable: true,
          });
        }
      }
    }
  }

  let resolvedHandle = parsed.handle;
  let resolvedProfileUrl =
    platform === "youtube"
      ? resolveYouTubeMetadataUrl(rawInput) ?? parsed.profileUrl
      : parsed.profileUrl;
  let substackFeedUrl: string | null = null;
  let substackPublicationName: string | null = null;
  if (platform === "substack") {
    const parsedSubstack = parseSubstackInput(rawInput);
    if (!parsedSubstack.ok) {
      throw new CreatorServiceError(400, "INVALID_HANDLE", parsedSubstack.error);
    }
    substackFeedUrl = parsedSubstack.target.feedUrl;
    resolvedProfileUrl = parsedSubstack.target.profileUrl;
    if (!substackFeedUrl) {
      if (demoMode && !params.substackDiscovery) {
        substackFeedUrl =
          parsedSubstack.target.kind === "profile"
            ? substackFeedUrlForHandle(parsedSubstack.target.handle)
            : `${parsedSubstack.target.profileUrl}/feed`;
      } else {
        const resolved = params.substackDiscovery
          ? await params.substackDiscovery(rawInput)
          : await resolveSubstackFeed(rawInput);
        if (!resolved.ok) {
          throw new CreatorServiceError(400, "INVALID_HANDLE", resolved.error);
        }
        substackFeedUrl = resolved.feedUrl;
        resolvedProfileUrl = resolved.profileUrl || resolvedProfileUrl;
        substackPublicationName = resolved.publicationName ?? null;
      }
    }
  }
  if (platform === "youtube" && youTubeMetadata) {
    const canonical = youTubeMetadata.handle
      ? normalizeCreatorHandle("youtube", youTubeMetadata.handle)
      : null;
    if (canonical?.ok) {
      if (canonical.handle !== parsed.handle) {
        const dup = await findDuplicateCreator("youtube", canonical.handleKey);
        if (dup) throw duplicateError(canonical.handle, dup);
      }
      resolvedHandle = canonical.handle;
    }
    if (youTubeMetadata.canonicalUrl) {
      resolvedProfileUrl = youTubeMetadata.canonicalUrl;
    } else if (canonical?.ok) {
      resolvedProfileUrl = creatorProfileUrl("youtube", canonical.handle);
    }
  }

  const explicitName = (params.name ?? "").trim().slice(0, 120);
  const metadataName = (youTubeMetadata?.name ?? "").trim().slice(0, 120);
  const displayName =
    explicitName || metadataName || (substackPublicationName ?? "").trim() || resolvedHandle;
  const bio = (youTubeMetadata?.bio ?? "").trim();
  const avatarUrl = youTubeMetadata?.avatarUrl ?? null;
  const platformUserId =
    platform === "substack"
      ? substackFeedUrl ?? resolvedHandle
      : youTubeMetadata?.channelId ?? resolvedHandle;
  const followers = youTubeMetadata?.subscriberCount ?? 0;
  const verified = youTubeMetadata?.verified ?? false;
  const raw =
    platform === "youtube" && metadataState
      ? mergeMetadataState(null, metadataState)
      : platform === "substack"
        ? { feedUrl: substackFeedUrl }
        : null;
  const autoScrapeRequested = params.autoScrape !== false;
  const autoScrapeEnabled = autoScrapeRequested && track;
  const scheduledNextRunAt = nextRunAtForCadence(
    frequency,
    settings?.dailyTime ?? "06:00",
    settings?.timezone ?? "UTC",
    now,
  );
  const autoPaused = autoScrapeEnabled && Boolean(settings?.scrapingPaused) && !demoMode;
  const nextRunAt = autoScrapeEnabled && !autoPaused ? now : track ? scheduledNextRunAt : null;

  const [connection] = await db
    .select({ id: providerConnections.id, actorConfig: providerConnections.actorConfig })
    .from(providerConnections)
    .where(eq(providerConnections.workspaceId, params.workspaceId))
    .orderBy(providerConnections.priority, providerConnections.createdAt, providerConnections.id)
    .limit(1);
  const connectionId = connection?.id ?? null;
  const actor = getPlatformActor(platform, connection?.actorConfig ?? null);

  let created: CreatorWriteResult;
  try {
    created = await db.transaction(async (tx) => {
      const duplicate = await findDuplicateCreator(platform, resolvedHandle);
      if (duplicate) throw duplicateError(resolvedHandle, duplicate);

      const creatorId = `cr-${randomUUID()}`;
      const accountId = `cpa-${randomUUID()}`;
      const trackingConfigId = `tc-${randomUUID()}`;
      const [creatorRow] = await tx
        .insert(creators)
        .values({
          id: creatorId,
          name: displayName,
          handle: resolvedHandle,
          bio,
          avatarUrl,
          type: creatorType,
          origin: "local",
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      const [accountRow] = await tx
        .insert(creatorPlatformAccounts)
        .values({
          id: accountId,
          creatorId,
          platform,
          platformUserId,
          handle: resolvedHandle,
          profileUrl: resolvedProfileUrl,
          followers,
          postsCount: 0,
          verified,
          location: null,
          joined: null,
          medianViews: null,
          maxViews: null,
          medianLikes: null,
          lastScrapedAt: null,
          feedUrl: platform === "substack" ? substackFeedUrl : null,
          feedEtag: null,
          feedLastModified: null,
          enabled: track,
          frequency,
          maxPosts,
          includeReplies,
          includeReposts,
          excludeFromFeed,
          baseline,
          raw,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      await tx.insert(trackingConfigs).values({
        id: trackingConfigId,
        workspaceId: params.workspaceId,
        accountId,
        connectionId,
        platform,
        targetHandle: resolvedHandle,
        enabled: track,
        cadence: frequency,
        actor,
        input: { handle: resolvedHandle },
        maxItems: maxPosts,
        pinActive: Boolean(params.pinActive),
        nextRunAt,
        createdAt: now,
        updatedAt: now,
      });
      return { creator: creatorRow, account: accountRow, trackingConfigId };
    });
  } catch (error) {
    if (error instanceof CreatorServiceError) throw error;
    if (isUniqueViolation(error)) {
      const existing = await findDuplicateCreator(platform, resolvedHandle);
      if (existing) throw duplicateError(resolvedHandle, existing);
      throw new CreatorServiceError(
        409,
        "DUPLICATE",
        `@${resolvedHandle} is already tracked.`,
        { existingHandle: resolvedHandle },
      );
    }
    throw error;
  }

  const trackingConfigId = created.trackingConfigId!;
  let autoScrape: AutoScrapeOutcome;
  if (!autoScrapeRequested) {
    autoScrape = {
      queued: false,
      scheduled: track,
      nextRunAt: nextRunAt ? nextRunAt.toISOString() : null,
      demoMode,
      message: track
        ? "Creator added · scheduled for the next daily run (no immediate scrape)."
        : "Creator added paused (tracking off).",
    };
  } else if (!track) {
    autoScrape = {
      queued: false,
      scheduled: false,
      nextRunAt: null,
      demoMode,
      message: "Creator added paused · enable tracking to scrape.",
    };
  } else if (autoPaused) {
    autoScrape = {
      queued: false,
      scheduled: true,
      nextRunAt: scheduledNextRunAt.toISOString(),
      demoMode,
      message: "All scraping is paused — creator saved; no immediate scrape queued.",
    };
  } else {
    let cachedHit = null;
    const cacheTtlHours = settings?.cacheDedupTtlHours ?? DEFAULT_CACHE_DEDUP_TTL_HOURS;
    try {
      if (platform !== "substack") {
        const hits = await findFreshCachedBackfillTargets({
          workspaceId: params.workspaceId,
          targets: [
            {
              configId: trackingConfigId,
              accountId: created.account.id,
              platform,
              handle: resolvedHandle,
              targetHandle: resolvedHandle,
              accountHandle: created.account.handle,
            },
          ],
          ttlHours: cacheTtlHours,
          now,
        });
        cachedHit = hits.get(trackingConfigId) ?? null;
      }
    } catch {
      cachedHit = null;
    }
    if (cachedHit) {
      let skipRunId: string | undefined;
      try {
        const skipRun = await recordCachedSkipRun({
          workspaceId: params.workspaceId,
          trigger: "auto",
          connectionId,
          hits: [cachedHit],
          ttlHours: cacheTtlHours,
          now,
          platforms: [platform],
          targetConfigIds: [trackingConfigId],
        });
        skipRunId = skipRun.id;
      } catch {
        skipRunId = undefined;
      }
      await pool
        .query(
          `update tracking_configs
              set last_run_at = $1,
                  next_run_at = $2,
                  last_error = null,
                  last_error_kind = null,
                  last_error_code = null,
                  last_error_at = null,
                  updated_at = $1
            where id = $3 and workspace_id = $4`,
          [now.toISOString(), scheduledNextRunAt.toISOString(), trackingConfigId, params.workspaceId],
        )
        .catch(() => undefined);
      autoScrape = {
        queued: false,
        scheduled: true,
        cached: true,
        runId: skipRunId,
        nextRunAt: scheduledNextRunAt.toISOString(),
        demoMode,
        message: `Skipped paid backfill — ${cachedHit.cachedCount} fresh cached post${
          cachedHit.cachedCount === 1 ? "" : "s"
        } for @${resolvedHandle} within ${cacheTtlHours}h TTL (${cachedHit.scope} cache).`,
      };
    } else {
      try {
        const queued = await enqueueOrMergeTargetRun(
          {
            workspaceId: params.workspaceId,
            trigger: "auto",
            requestedBy: params.requestedBy ?? undefined,
            targetConfigIds: [trackingConfigId],
            platforms: [platform],
            scrapeKind: "backfill",
            debounceSeconds: 60,
            platformKey: platform,
            now,
          },
          { enqueueJob: deps.enqueueJob, updateJob: deps.updateJob },
        );
        autoScrape = {
          queued: true,
          runId: queued.run.id,
          runStatus: queued.run.status,
          batchCount: queued.batchCount,
          startsInSeconds: queued.startsInSeconds ?? 60,
          merged: queued.merged,
          demoMode,
          message: autoScrapeQueuedMessage(
            queued.batchCount,
            queued.startsInSeconds ?? 60,
            demoMode,
          ),
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Could not queue scrape";
        await pool
          .query(
            "update tracking_configs set last_error = $1, updated_at = now() where id = $2 and workspace_id = $3",
            [message.slice(0, 500), trackingConfigId, params.workspaceId],
          )
          .catch(() => undefined);
        autoScrape = {
          queued: false,
          error: message,
          demoMode,
          message: `Creator added · could not queue immediate scrape: ${message}`,
        };
      }
    }
  }

  return {
    ...created,
    account: { ...created.account, pinActive: Boolean(params.pinActive) },
    autoScrape,
  };
}

export type UpdateCreatorParams = {
  enabled?: unknown;
  frequency?: unknown;
  maxPosts?: unknown;
  includeReplies?: unknown;
  includeReposts?: unknown;
  excludeFromFeed?: unknown;
  baseline?: unknown;
  pinActive?: unknown;
  type?: unknown;
};

export async function updateCreatorTracking(
  workspaceId: string,
  rawHandle: string,
  input: UpdateCreatorParams,
  opts?: { creatorTypes?: string[] | null },
): Promise<CreatorWriteResult> {
  const inputRecord = input as Record<string, unknown>;
  const hasType = inputRecord.type !== undefined;
  const rawTracking: Record<string, unknown> = {};
  for (const key of [
    "enabled",
    "frequency",
    "maxPosts",
    "includeReplies",
    "includeReposts",
    "excludeFromFeed",
    "baseline",
    "pinActive",
  ]) {
    if (inputRecord[key] !== undefined) rawTracking[key] = inputRecord[key];
  }

  let patch: TrackingPatch = {};
  if (Object.keys(rawTracking).length > 0) {
    const normalized = normalizeTrackingPatch(rawTracking);
    if (!normalized.ok) {
      throw new CreatorServiceError(400, "INVALID_PATCH", normalized.error);
    }
    patch = normalized.patch;
  }

  let newType: string | null = null;
  if (hasType) {
    if (typeof inputRecord.type !== "string" || !inputRecord.type.trim()) {
      throw new CreatorServiceError(400, "INVALID_TYPE", "Choose a valid creator type.");
    }
    const [settings] = await db
      .select({ creatorTypes: workspaceSettings.creatorTypes })
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, workspaceId))
      .limit(1);
    const allowedTypes =
      opts?.creatorTypes && opts.creatorTypes.length
        ? opts.creatorTypes
        : settings?.creatorTypes && settings.creatorTypes.length
          ? settings.creatorTypes
          : DEFAULT_CREATOR_TYPES;
    const trimmed = inputRecord.type.trim();
    if (!allowedTypes.includes(trimmed)) {
      throw new CreatorServiceError(400, "INVALID_TYPE", "Choose a valid creator type.");
    }
    newType = trimmed;
  }

  if (Object.keys(patch).length === 0 && newType === null) {
    throw new CreatorServiceError(400, "INVALID_PATCH", "No changes provided.");
  }

  const resolved = await resolveCreatorByHandle(rawHandle);
  if (!resolved) {
    throw new CreatorServiceError(
      404,
      "NOT_FOUND",
      `Creator @${safeDecode(rawHandle).replace(/^@+/, "")} was not found.`,
    );
  }
  const { creator, account } = resolved;
  const [scheduleSettings] = await db
    .select({ timezone: workspaceSettings.timezone, dailyTime: workspaceSettings.dailyTime })
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, workspaceId))
    .limit(1);

  return db.transaction(async (tx) => {
    const now = new Date();
    const accountUpdates: Partial<typeof creatorPlatformAccounts.$inferInsert> = {};
    if (patch.enabled !== undefined) accountUpdates.enabled = patch.enabled;
    if (patch.frequency !== undefined) accountUpdates.frequency = patch.frequency;
    if (patch.maxPosts !== undefined) accountUpdates.maxPosts = patch.maxPosts;
    if (patch.includeReplies !== undefined) accountUpdates.includeReplies = patch.includeReplies;
    if (patch.includeReposts !== undefined) accountUpdates.includeReposts = patch.includeReposts;
    if (patch.excludeFromFeed !== undefined) accountUpdates.excludeFromFeed = patch.excludeFromFeed;
    if (patch.baseline !== undefined) accountUpdates.baseline = patch.baseline;

    let updatedAccount = account;
    if (Object.keys(accountUpdates).length > 0) {
      accountUpdates.updatedAt = now;
      const [row] = await tx
        .update(creatorPlatformAccounts)
        .set(accountUpdates)
        .where(eq(creatorPlatformAccounts.id, account.id))
        .returning();
      updatedAccount = row;
    }

    const [existingConfig] = await tx
      .select()
      .from(trackingConfigs)
      .where(
        and(
          eq(trackingConfigs.workspaceId, workspaceId),
          eq(trackingConfigs.accountId, account.id),
        ),
      )
      .limit(1);

    const [connection] = await tx
      .select({ id: providerConnections.id, actorConfig: providerConnections.actorConfig })
      .from(providerConnections)
      .where(eq(providerConnections.workspaceId, workspaceId))
      .limit(1);

    const platform = (normalizePlatform(account.platform) ?? "x") as Platform;
    const enabled = patch.enabled ?? updatedAccount.enabled;
    const cadence = patch.frequency ?? updatedAccount.frequency;
    const maxItems = patch.maxPosts ?? updatedAccount.maxPosts;

    const nextRunAt = nextRunAtForCadence(
      cadence,
      scheduleSettings?.dailyTime ?? "06:00",
      scheduleSettings?.timezone ?? "UTC",
      now,
    );
    const shouldRecomputeNextRun =
      enabled &&
      (!existingConfig ||
        existingConfig.nextRunAt === null ||
        !existingConfig.enabled ||
        patch.frequency !== undefined);
    let savedConfig: typeof trackingConfigs.$inferSelect | null = null;
    if (existingConfig) {
      const [row] = await tx
        .update(trackingConfigs)
        .set({
          enabled,
          cadence,
          maxItems,
          ...(patch.pinActive !== undefined ? { pinActive: patch.pinActive } : {}),
          ...(shouldRecomputeNextRun ? { nextRunAt } : {}),
          updatedAt: now,
        })
        .where(eq(trackingConfigs.id, existingConfig.id))
        .returning();
      savedConfig = row ?? null;
    } else {
      const [row] = await tx
        .insert(trackingConfigs)
        .values({
          id: `tc-${randomUUID()}`,
          workspaceId,
          accountId: account.id,
          connectionId: connection?.id ?? null,
          platform,
          targetHandle: account.handle,
          enabled,
          cadence,
          actor: getPlatformActor(platform, connection?.actorConfig ?? null),
          input: { handle: account.handle },
          maxItems,
          pinActive: patch.pinActive ?? false,
          nextRunAt: enabled ? nextRunAt : null,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      savedConfig = row ?? null;
    }

    let updatedCreator = creator;
    if (newType !== null) {
      const [row] = await tx
        .update(creators)
        .set({ type: newType, updatedAt: now })
        .where(eq(creators.id, creator.id))
        .returning();
      updatedCreator = row;
    }
    return {
      creator: updatedCreator,
      account: { ...updatedAccount, pinActive: Boolean(savedConfig?.pinActive) },
      trackingConfigId: savedConfig?.id,
      trackingConfig: savedConfig,
    };
  });
}

export interface RetryDeadLetterResult {
  account: typeof creatorPlatformAccounts.$inferSelect;
  nextRunAt: string | null;
  cleared: boolean;
}

export async function retryCreatorDeadLetter(
  workspaceId: string,
  rawHandle: string,
  mode: "retry" | "clear" = "retry",
): Promise<RetryDeadLetterResult> {
  const resolved = await resolveCreatorByHandle(rawHandle);
  if (!resolved) {
    throw new CreatorServiceError(
      404,
      "NOT_FOUND",
      `Creator @${safeDecode(rawHandle).replace(/^@+/, "")} was not found.`,
    );
  }
  const { account } = resolved;
  const [config] = await db
    .select()
    .from(trackingConfigs)
    .where(
      and(
        eq(trackingConfigs.workspaceId, workspaceId),
        eq(trackingConfigs.accountId, account.id),
      ),
    )
    .limit(1);
  if (!config) {
    throw new CreatorServiceError(404, "NOT_FOUND", "Tracking config not found for this creator.");
  }
  const [scheduleSettings] = await db
    .select({ timezone: workspaceSettings.timezone, dailyTime: workspaceSettings.dailyTime })
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, workspaceId))
    .limit(1);
  const now = new Date();
  const nextRunAt =
    mode === "retry"
      ? now
      : nextRunAtForCadence(
          config.cadence,
          scheduleSettings?.dailyTime ?? "06:00",
          scheduleSettings?.timezone ?? "UTC",
          now,
        );
  const cleared = Boolean(config.deadLetterAt || config.lastError || config.lastErrorKind);
  await db
    .update(trackingConfigs)
    .set({
      lastError: null,
      lastErrorKind: null,
      lastErrorCode: null,
      lastErrorAt: null,
      retryCount: 0,
      consecutiveEmptyRuns: 0,
      deadLetterAt: null,
      nextRunAt: config.enabled ? nextRunAt : null,
      updatedAt: now,
    })
    .where(eq(trackingConfigs.id, config.id));
  const [updatedAccount] = await db
    .update(creatorPlatformAccounts)
    .set({ updatedAt: now })
    .where(eq(creatorPlatformAccounts.id, account.id))
    .returning();
  return {
    account: updatedAccount ?? account,
    nextRunAt: config.enabled ? nextRunAt.toISOString() : null,
    cleared,
  };
}

export interface SyncCreatorMetadataResult {
  creator: typeof creators.$inferSelect;
  account: typeof creatorPlatformAccounts.$inferSelect;
  metadata: {
    status: "synced";
    checkedAt: string;
    channelId: string | null;
    handle: string | null;
    name: string | null;
    avatarUrl: string | null;
    bio: string | null;
    subscriberCount: number | null;
    verified: boolean;
  };
}

export async function syncCreatorMetadata(
  rawHandle: string,
  options?: { metadataFetcher?: (url: string) => Promise<YouTubeMetadataFetchResult> },
): Promise<SyncCreatorMetadataResult> {
  const resolved = await resolveCreatorByHandle(rawHandle);
  if (!resolved) {
    throw new CreatorServiceError(
      404,
      "NOT_FOUND",
      `Creator @${safeDecode(rawHandle).replace(/^@+/, "")} was not found.`,
    );
  }
  const { creator, account } = resolved;
  const platform = (normalizePlatform(account.platform) ?? "x") as Platform;
  if (platform !== "youtube") {
    throw new CreatorServiceError(
      422,
      "METADATA_UNSUPPORTED",
      `Profile sync is not available for ${PLATFORMS[platform]?.name ?? platform} yet.`,
    );
  }

  const now = new Date();
  const checkedAt = now.toISOString();
  const target =
    resolveYouTubeMetadataUrl(account.profileUrl ?? "") ??
    resolveYouTubeMetadataUrl(account.platformUserId ?? "") ??
    resolveYouTubeMetadataUrl(account.handle);

  let failure: { error: string; code: string; retryable: boolean } | null = null;
  let metadata: YouTubeChannelMetadata | null = null;
  if (!target) {
    failure = {
      error: "Could not determine a YouTube channel page URL.",
      code: "INVALID_URL",
      retryable: true,
    };
  } else {
    try {
      const fetched = options?.metadataFetcher
        ? await options.metadataFetcher(target)
        : await fetchYouTubeChannelMetadata(target, {
            fallbackHandle: account.handle,
            requestedUrl: target,
          });
      if (fetched.ok) metadata = fetched.metadata;
      else failure = { error: fetched.error, code: fetched.code, retryable: fetched.retryable };
    } catch (error) {
      failure = {
        error: `Profile metadata lookup failed: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
        code: "UNKNOWN",
        retryable: true,
      };
    }
  }

  if (!metadata) {
    const state = createMetadataState({
      status: "pending",
      error: failure?.error ?? "Profile metadata lookup failed.",
      code: failure?.code ?? "UNKNOWN",
      checkedAt,
      retryable: failure?.retryable ?? true,
    });
    const [failedAccount] = await db
      .update(creatorPlatformAccounts)
      .set({
        raw: mergeMetadataState(account.raw, state),
        updatedAt: now,
      })
      .where(eq(creatorPlatformAccounts.id, account.id))
      .returning();
    throw new CreatorServiceError(
      502,
      "METADATA_FETCH_FAILED",
      failure?.error ?? "Profile metadata lookup failed.",
      { details: { creator, account: failedAccount ?? account } },
    );
  }

  const state = createMetadataState({
    status: "synced",
    checkedAt,
    handle: metadata.handle,
    channelId: metadata.channelId,
    retryable: false,
  });

  return db.transaction(async (tx) => {
    let nextHandle = creator.handle;
    const canonical = metadata.handle
      ? normalizeCreatorHandle("youtube", metadata.handle)
      : null;
    if (canonical?.ok && canonical.handle !== creator.handle) {
      const duplicate = await findDuplicateCreator("youtube", canonical.handleKey);
      if (!duplicate || duplicate.handle.toLowerCase() === creator.handle.toLowerCase()) {
        nextHandle = canonical.handle;
      }
    }
    const nextProfileUrl =
      metadata.canonicalUrl ??
      account.profileUrl ??
      creatorProfileUrl("youtube", nextHandle);

    const currentName = (creator.name ?? "").trim();
    const replaceName =
      !currentName ||
      currentName.toLowerCase() === creator.handle.toLowerCase() ||
      currentName.toLowerCase() === account.handle.toLowerCase() ||
      currentName.toLowerCase() === nextHandle.toLowerCase();
    const metadataName = (metadata.name ?? "").trim().slice(0, 120);
    const nextName = replaceName && metadataName ? metadataName : creator.name;
    const nextBio =
      (!(creator.bio ?? "").trim() && metadata.bio?.trim()) ? metadata.bio.trim() : creator.bio;
    const nextAvatar = metadata.avatarUrl?.trim() ? metadata.avatarUrl.trim() : creator.avatarUrl;

    const [updatedCreator] = await tx
      .update(creators)
      .set({
        name: nextName,
        handle: nextHandle,
        bio: nextBio,
        avatarUrl: nextAvatar,
        updatedAt: now,
      })
      .where(eq(creators.id, creator.id))
      .returning();

    const nextPlatformUserId =
      metadata.channelId ??
      (account.platformUserId?.trim() &&
      account.platformUserId.trim().toLowerCase() !== account.handle.toLowerCase()
        ? account.platformUserId
        : nextHandle);
    const [updatedAccount] = await tx
      .update(creatorPlatformAccounts)
      .set({
        platformUserId: nextPlatformUserId,
        handle: nextHandle,
        profileUrl: nextProfileUrl,
        followers:
          metadata.subscriberCount !== null && metadata.subscriberCount > 0
            ? metadata.subscriberCount
            : account.followers,
        verified: Boolean(account.verified || metadata.verified),
        raw: mergeMetadataState(account.raw, state),
        updatedAt: now,
      })
      .where(eq(creatorPlatformAccounts.id, account.id))
      .returning();
    if (nextHandle !== account.handle) {
      await tx
        .update(trackingConfigs)
        .set({ targetHandle: nextHandle, updatedAt: now })
        .where(eq(trackingConfigs.accountId, account.id));
    }

    return {
      creator: updatedCreator,
      account: updatedAccount,
      metadata: {
        status: "synced" as const,
        checkedAt,
        channelId: metadata.channelId,
        handle: metadata.handle,
        name: metadata.name,
        avatarUrl: metadata.avatarUrl,
        bio: metadata.bio,
        subscriberCount: metadata.subscriberCount,
        verified: metadata.verified,
      },
    };
  });
}

export async function addCreatorToList(
  workspaceId: string,
  rawHandle: string,
  listId: string,
): Promise<{ added: boolean; listId: string; creatorId: string; creatorHandle: string }> {
  const resolved = await resolveCreatorByHandle(rawHandle);
  if (!resolved) {
    throw new CreatorServiceError(404, "NOT_FOUND", "Creator not found.");
  }
  const [list] = await db
    .select({ id: lists.id, kind: lists.kind, workspaceId: lists.workspaceId })
    .from(lists)
    .where(and(eq(lists.id, listId), eq(lists.workspaceId, workspaceId)))
    .limit(1);
  if (!list) {
    throw new CreatorServiceError(404, "LIST_NOT_FOUND", "List not found in this workspace.");
  }
  if (list.kind === "posts") {
    throw new CreatorServiceError(400, "INVALID_LIST", "Creators can only be added to creator lists.");
  }
  const added = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(listCreators)
      .values({ listId, creatorId: resolved.creator.id, addedAt: new Date() })
      .onConflictDoNothing()
      .returning({ listId: listCreators.listId });
    if (inserted.length > 0) {
      await tx.update(lists).set({ updatedAt: new Date() }).where(eq(lists.id, listId));
    }
    return inserted.length > 0;
  });
  return {
    added,
    listId,
    creatorId: resolved.creator.id,
    creatorHandle: resolved.creator.handle,
  };
}

export async function removeCreatorFromList(
  workspaceId: string,
  rawHandle: string,
  listId: string,
): Promise<{ removed: boolean; listId: string; creatorId: string }> {
  const resolved = await resolveCreatorByHandle(rawHandle);
  if (!resolved) {
    throw new CreatorServiceError(404, "NOT_FOUND", "Creator not found.");
  }
  const [list] = await db
    .select({ id: lists.id })
    .from(lists)
    .where(and(eq(lists.id, listId), eq(lists.workspaceId, workspaceId)))
    .limit(1);
  if (!list) {
    throw new CreatorServiceError(404, "LIST_NOT_FOUND", "List not found in this workspace.");
  }
  const removed = await db.transaction(async (tx) => {
    const deleted = await tx
      .delete(listCreators)
      .where(and(eq(listCreators.listId, listId), eq(listCreators.creatorId, resolved.creator.id)))
      .returning({ listId: listCreators.listId });
    if (deleted.length > 0) {
      await tx.update(lists).set({ updatedAt: new Date() }).where(eq(lists.id, listId));
    }
    return deleted.length > 0;
  });
  return { removed, listId, creatorId: resolved.creator.id };
}

export async function getCreatorListsForWorkspace(
  workspaceId: string,
  rawHandle: string,
): Promise<ProfileListSummary[]> {
  const resolved = await resolveCreatorByHandle(rawHandle);
  if (!resolved) {
    throw new CreatorServiceError(404, "NOT_FOUND", "Creator not found.");
  }
  const [allLists, memberships] = await Promise.all([
    loadWorkspaceLists(workspaceId),
    db
      .select({ listId: listCreators.listId })
      .from(listCreators)
      .innerJoin(lists, eq(lists.id, listCreators.listId))
      .where(
        and(eq(lists.workspaceId, workspaceId), eq(listCreators.creatorId, resolved.creator.id)),
      ),
  ]);
  const memberIds = new Set(memberships.map((m) => m.listId));
  return allLists
    .filter((l) => l.kind !== "posts")
    .map((l) => ({ ...l, includesCreator: memberIds.has(l.id) }));
}
