import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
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

  constructor(status: number, code: string, message: string, extra?: { existingHandle?: string }) {
    super(message);
    this.name = "CreatorServiceError";
    this.status = status;
    this.code = code;
    this.existingHandle = extra?.existingHandle;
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
    return {
      id: row.id,
      accountId: row.accountId,
      name: row.name,
      handle: row.handle,
      accountHandle: row.accountHandle,
      platform: (normalizePlatform(row.platform) ?? "x") as Platform,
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
): ProfileAccount {
  const platform = (normalizePlatform(account.platform) ?? "x") as Platform;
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

  const asOf = toIso(latestRun?.startedAt) ?? lastScrapedAt;

  return {
    creator: mapProfileCreator(creator, creatorTags),
    account: mapProfileAccount(account, pending),
    accounts: accounts.map((a) => mapProfileAccount(a, pending)),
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
}

export interface CreatorWriteResult {
  creator: typeof creators.$inferSelect;
  account: typeof creatorPlatformAccounts.$inferSelect;
}

export async function createCreatorForWorkspace(
  params: CreateCreatorParams,
): Promise<CreatorWriteResult> {
  const platform = normalizePlatform(params.platform ?? "x");
  if (!platform) {
    throw new CreatorServiceError(
      400,
      "INVALID_PLATFORM",
      "Choose a supported platform: X, LinkedIn, Instagram or YouTube.",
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
  const displayName = (params.name ?? "").trim().slice(0, 120) || parsed.handle;

  const [connection] = await db
    .select({ id: providerConnections.id, actorConfig: providerConnections.actorConfig })
    .from(providerConnections)
    .where(eq(providerConnections.workspaceId, params.workspaceId))
    .limit(1);
  const connectionId = connection?.id ?? null;
  const actor = getPlatformActor(platform, connection?.actorConfig ?? null);

  try {
    return await db.transaction(async (tx) => {
      const duplicate = await findDuplicateCreator(platform, parsed.handleKey);
      if (duplicate) throw duplicateError(parsed.handle, duplicate);

      const now = new Date();
      const creatorId = `cr-${randomUUID()}`;
      const accountId = `cpa-${randomUUID()}`;
      const [creatorRow] = await tx
        .insert(creators)
        .values({
          id: creatorId,
          name: displayName,
          handle: parsed.handle,
          bio: "",
          avatarUrl: null,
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
          platformUserId: parsed.handle,
          handle: parsed.handle,
          profileUrl: parsed.profileUrl,
          followers: 0,
          postsCount: 0,
          verified: false,
          location: null,
          joined: null,
          medianViews: null,
          maxViews: null,
          medianLikes: null,
          lastScrapedAt: null,
          enabled: track,
          frequency,
          maxPosts,
          includeReplies,
          includeReposts,
          excludeFromFeed,
          baseline,
          raw: null,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      await tx.insert(trackingConfigs).values({
        id: `tc-${randomUUID()}`,
        workspaceId: params.workspaceId,
        accountId,
        connectionId,
        platform,
        targetHandle: parsed.handle,
        enabled: track,
        cadence: frequency,
        actor,
        input: { handle: parsed.handle },
        maxItems: maxPosts,
        nextRunAt: null,
        createdAt: now,
        updatedAt: now,
      });
      return { creator: creatorRow, account: accountRow };
    });
  } catch (error) {
    if (error instanceof CreatorServiceError) throw error;
    if (isUniqueViolation(error)) {
      const existing = await findDuplicateCreator(platform, parsed.handleKey);
      if (existing) throw duplicateError(parsed.handle, existing);
      throw new CreatorServiceError(
        409,
        "DUPLICATE",
        `@${parsed.handle} is already tracked.`,
        { existingHandle: parsed.handle },
      );
    }
    throw error;
  }
}

export type UpdateCreatorParams = {
  enabled?: unknown;
  frequency?: unknown;
  maxPosts?: unknown;
  includeReplies?: unknown;
  includeReposts?: unknown;
  excludeFromFeed?: unknown;
  baseline?: unknown;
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

    if (existingConfig) {
      await tx
        .update(trackingConfigs)
        .set({ enabled, cadence, maxItems, updatedAt: now })
        .where(eq(trackingConfigs.id, existingConfig.id));
    } else {
      await tx.insert(trackingConfigs).values({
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
        nextRunAt: null,
        createdAt: now,
        updatedAt: now,
      });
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
    return { creator: updatedCreator, account: updatedAccount };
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
