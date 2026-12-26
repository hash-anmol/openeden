import { pool } from "@/lib/db";
import {
  detectPlatformFromInput,
  normalizeCreatorHandle,
  normalizePlatform,
  looksLikeProfileUrl,
} from "@/lib/creators/handle";
import type { Platform } from "@/lib/adapters/registry";
import {
  parseTagFilterTokens,
  resolveTagTokens,
  normalizeTagMatchMode,
  type TagMatchMode,
} from "@/lib/tags";
import { createCreatorForWorkspace } from "@/server/creators/service";
import { createList, addListItem } from "@/server/lists/service";
import { listTags, replaceCreatorTags } from "@/server/tags/service";
import { loadCreatorTags, loadTagsForCreators, loadTagsForPosts } from "@/server/tags/load";
import { ToolError, normalizeToolError } from "./errors";
import {
  loadCreatorAccounts,
  loadWorkspaceRuntime,
  resolveCreatorRef,
  toInt,
  toIso,
  toNum,
  type AccountRow,
  type CreatorRow,
} from "./shared";

class ParamBag {
  values: unknown[] = [];

  add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

export interface ListCreatorsInput {
  q?: string;
  platform?: string;
  tags?: string | string[];
  tagMode?: string;
  minFollowers?: number;
  maxFollowers?: number;
  tracking?: boolean | string;
  trackingStatus?: string;
  tracked?: boolean;
  status?: string;
  sort?: "name" | "followers" | "posts" | "outliers";
  limit?: number;
  offset?: number;
}

function creatorTagCondition(
  bag: ParamBag,
  workspaceId: string,
  ids: string[],
  missing: boolean,
  mode: TagMatchMode,
): string | null {
  if (mode === "all") {
    if (missing || ids.length === 0) return "false";
    const wsParam = bag.add(workspaceId);
    const idsParam = bag.add(ids);
    const countParam = bag.add(ids.length);
    return `c.id in (
      select ct.creator_id
        from creator_tags ct
        join tags t on t.id = ct.tag_id
       where t.workspace_id = ${wsParam}
         and t.id = any(${idsParam}::text[])
       group by ct.creator_id
      having count(distinct ct.tag_id) = ${countParam}
    )`;
  }
  if (ids.length === 0) return "false";
  const wsParam = bag.add(workspaceId);
  const idsParam = bag.add(ids);
  return `exists (
    select 1
      from creator_tags ct
      join tags t on t.id = ct.tag_id
     where ct.creator_id = c.id
       and t.workspace_id = ${wsParam}
       and t.id = any(${idsParam}::text[])
  )`;
}

function trackingFilterSql(tracking: ListCreatorsInput["tracking"], wsParam: string): string | null {
  const existsTracked = `exists (
    select 1
      from tracking_configs tc
      join creator_platform_accounts a1 on a1.id = tc.account_id
     where tc.workspace_id = ${wsParam} and a1.creator_id = c.id
  )`;
  if (tracking === undefined || tracking === null || tracking === true || tracking === "tracked") {
    return existsTracked;
  }
  if (tracking === false || tracking === "untracked") {
    return `not ${existsTracked}`;
  }
  if (tracking === "all") return null;
  if (tracking === "enabled" || tracking === "active") {
    return `exists (
      select 1
        from tracking_configs tc
        join creator_platform_accounts a1 on a1.id = tc.account_id
       where tc.workspace_id = ${wsParam} and a1.creator_id = c.id and tc.enabled = true
    )`;
  }
  if (tracking === "paused" || tracking === "disabled") {
    return `exists (
      select 1
        from tracking_configs tc
        join creator_platform_accounts a1 on a1.id = tc.account_id
       where tc.workspace_id = ${wsParam} and a1.creator_id = c.id and tc.enabled = false
    )`;
  }
  return existsTracked;
}

export async function listCreators(
  workspaceId: string,
  input: ListCreatorsInput,
): Promise<Record<string, unknown>> {
  const bag = new ParamBag();
  const conditions: string[] = [];
  const wsParam = bag.add(workspaceId);
  const trackingFilter =
    input.tracking ??
    input.trackingStatus ??
    input.status ??
    (typeof input.tracked === "boolean" ? input.tracked : undefined);
  const trackingSql = trackingFilterSql(trackingFilter, wsParam);
  if (trackingSql) conditions.push(trackingSql);

  const platform = input.platform ? normalizePlatform(input.platform) : null;
  if (input.platform && !platform) {
    throw new ToolError("invalid", "Platform must be one of x, linkedin, instagram or youtube.");
  }
  if (platform) {
    const platformParam = bag.add(platform);
    conditions.push(
      `exists (select 1 from creator_platform_accounts af where af.creator_id = c.id and af.platform = ${platformParam})`,
    );
  }

  if (
    typeof input.minFollowers === "number" ||
    typeof input.maxFollowers === "number"
  ) {
    const subConditions = ["af.creator_id = c.id"];
    if (typeof input.minFollowers === "number" && Number.isFinite(input.minFollowers)) {
      subConditions.push(`af.followers >= ${bag.add(input.minFollowers)}`);
    }
    if (typeof input.maxFollowers === "number" && Number.isFinite(input.maxFollowers)) {
      subConditions.push(`af.followers <= ${bag.add(input.maxFollowers)}`);
    }
    conditions.push(
      `exists (select 1 from creator_platform_accounts af where ${subConditions.join(" and ")})`,
    );
  }

  if (input.tags !== undefined && input.tags !== null && input.tags !== "") {
    const tokens = parseTagFilterTokens(input.tags);
    if (tokens.length > 0) {
      const allTags = await listTags(workspaceId);
      const resolved = resolveTagTokens(allTags, tokens);
      const tagSql = creatorTagCondition(
        bag,
        workspaceId,
        resolved.ids,
        resolved.missing.length > 0,
        normalizeTagMatchMode(input.tagMode),
      );
      if (tagSql) conditions.push(tagSql);
    }
  }

  const q = (input.q ?? "").trim().toLowerCase();
  for (const token of q.split(/\s+/).filter(Boolean).slice(0, 10)) {
    const param = bag.add(token);
    conditions.push(
      `strpos(lower(concat_ws(' ', c.name, c.handle, c.bio, c.type)), ${param}) > 0`,
    );
  }

  const where = conditions.length ? conditions.join(" and ") : "true";
  const countResult = await pool.query<{ n: number }>(
    `select count(*)::int as n from creators c where ${where}`,
    bag.values,
  );
  const total = Number(countResult.rows[0]?.n ?? 0);

  const limit = Math.min(100, Math.max(1, Math.floor(input.limit ?? 25)));
  const offset = Math.max(0, Math.floor(input.offset ?? 0));
  const limitParam = bag.add(limit);
  const offsetParam = bag.add(offset);
  const sort = input.sort ?? "name";
  const orderBy =
    sort === "followers"
      ? `coalesce((select max(af.followers) from creator_platform_accounts af where af.creator_id = c.id), 0) desc, lower(c.name) asc, c.id asc`
      : sort === "posts"
        ? `(select count(*)::int from posts p where p.creator_id = c.id) desc, lower(c.name) asc, c.id asc`
        : sort === "outliers"
          ? `coalesce((select max(ps.multiple) from posts p join post_scores ps on ps.post_id = p.id where p.creator_id = c.id), 0) desc, lower(c.name) asc, c.id asc`
          : `lower(c.name) asc, c.id asc`;

  const result = await pool.query<CreatorRow & { post_count: number }>(
    `select c.id, c.name, c.handle, c.bio, c.type, c.avatar_url, c.origin, c.profile_snapshot,
            (select count(*)::int from posts p where p.creator_id = c.id) as post_count
       from creators c
      where ${where}
      order by ${orderBy}
      limit ${limitParam} offset ${offsetParam}`,
    bag.values,
  );

  const creatorIds = result.rows.map((row) => row.id);
  if (creatorIds.length === 0) {
    return {
      creators: [],
      total,
      limit,
      offset,
      hasMore: false,
      pagination: { limit, offset, total, hasMore: false },
    };
  }

  const [accountsRes, trackingRes, tagsMap] = await Promise.all([
    pool.query<AccountRow>(
      `select id, creator_id, platform, platform_user_id, handle, profile_url,
              followers, posts_count, verified, location, joined, median_views,
              max_views, last_scraped_at, enabled, frequency, max_posts,
              include_replies, include_reposts, exclude_from_feed, baseline
         from creator_platform_accounts
        where creator_id = any($1::text[])
        order by case when platform = 'x' then 0 else 1 end, enabled desc, created_at asc, id asc`,
      [creatorIds],
    ),
    pool.query<{
      creator_id: string;
      account_id: string;
      enabled: boolean;
      cadence: string;
      max_items: number;
      next_run_at: Date | string | null;
      last_run_at: Date | string | null;
      last_error: string | null;
    }>(
      `select a.creator_id, tc.account_id, tc.enabled, tc.cadence, tc.max_items,
              tc.next_run_at, tc.last_run_at, tc.last_error
         from tracking_configs tc
         join creator_platform_accounts a on a.id = tc.account_id
        where tc.workspace_id = $1 and a.creator_id = any($2::text[])
        order by tc.created_at asc, tc.id asc`,
      [workspaceId, creatorIds],
    ),
    loadTagsForCreators(workspaceId, creatorIds),
  ]);

  const accountsByCreator = new Map<string, AccountRow[]>();
  for (const account of accountsRes.rows) {
    const bucket = accountsByCreator.get(account.creator_id) ?? [];
    bucket.push(account);
    accountsByCreator.set(account.creator_id, bucket);
  }
  const trackingByCreator = new Map<
    string,
    {
      tracked: boolean;
      enabled: boolean;
      frequency: string;
      maxPosts: number;
      nextRunAt: string | null;
      lastRunAt: string | null;
      lastError: string | null;
    }
  >();
  for (const tracking of trackingRes.rows) {
    if (!trackingByCreator.has(tracking.creator_id)) {
      trackingByCreator.set(tracking.creator_id, {
        tracked: true,
        enabled: Boolean(tracking.enabled),
        frequency: tracking.cadence,
        maxPosts: Number(tracking.max_items ?? 200),
        nextRunAt: toIso(tracking.next_run_at),
        lastRunAt: toIso(tracking.last_run_at),
        lastError: tracking.last_error ?? null,
      });
    }
  }

  const creators = result.rows.map((row) => {
    const accounts = accountsByCreator.get(row.id) ?? [];
    const primary = accounts.find((account) => account.enabled) ?? accounts[0];
    return {
      id: row.id,
      name: row.name,
      handle: row.handle,
      type: row.type ?? "",
      bio: row.bio ?? "",
      avatarUrl: row.avatar_url ?? null,
      origin: row.origin ?? "local",
      platform: primary?.platform ?? null,
      accountId: primary?.id ?? null,
      followers: primary ? Number(primary.followers ?? 0) : 0,
      verified: Boolean(primary?.verified),
      medianViews: primary?.median_views ?? null,
      maxViews: primary?.max_views ?? null,
      postCount: Number(row.post_count ?? 0),
      tags: tagsMap.get(row.id) ?? [],
      accounts: accounts.map((account) => ({
        id: account.id,
        platform: account.platform,
        handle: account.handle,
        profileUrl: account.profile_url ?? null,
        followers: Number(account.followers ?? 0),
        verified: Boolean(account.verified),
        enabled: Boolean(account.enabled),
        medianViews: account.median_views ?? null,
        maxViews: account.max_views ?? null,
        lastScrapedAt: toIso(account.last_scraped_at),
        frequency: account.frequency,
        maxPosts: Number(account.max_posts ?? 200),
      })),
      tracking: trackingByCreator.get(row.id) ?? {
        tracked: false,
        enabled: false,
        frequency: "Daily",
        maxPosts: 200,
        nextRunAt: null,
        lastRunAt: null,
        lastError: null,
      },
    };
  });

  const hasMore = offset + creators.length < total;
  return {
    creators,
    total,
    limit,
    offset,
    hasMore,
    pagination: { limit, offset, total, hasMore },
  };
}

export interface AnalyzeCreatorInput {
  creator?: string;
  creatorId?: string;
  handle?: string;
  id?: string;
  url?: string;
  profileUrl?: string;
  platform?: string;
  days?: number;
}

function median(values: number[]): number | null {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) return (sorted[mid - 1] + sorted[mid]) / 2;
  return sorted[mid];
}

export async function analyzeCreator(
  workspaceId: string,
  input: AnalyzeCreatorInput,
): Promise<Record<string, unknown>> {
  const ref = (
    input.creator ??
    input.creatorId ??
    input.handle ??
    input.id ??
    input.url ??
    input.profileUrl ??
    ""
  ).trim();
  if (!ref) throw new ToolError("invalid", "Provide a creator handle, id or profile URL.");
  const resolved = await resolveCreatorRef(ref, { platform: input.platform });
  if (!resolved) throw new ToolError("not-found", "Creator not found.");

  const runtime = await loadWorkspaceRuntime(workspaceId);
  const accountIds = resolved.accounts.map((account) => account.id);
  const [postRows, baselineRows, creatorTags] = await Promise.all([
    pool.query<{
      id: string;
      url: string | null;
      platform: string;
      kind: string;
      text: string;
      title: string | null;
      thumbnail_url: string | null;
      duration_seconds: number | null;
      media_kind: string | null;
      posted_at: Date | string;
      views: number | null;
      likes: number | null;
      replies: number | null;
      reposts: number | null;
      quotes: number | null;
      bookmarks: number | null;
      shares: number | null;
      saves: number | null;
      multiple: number | null;
      percentile: number | null;
      metric: string | null;
      eligible: boolean | null;
    }>(
      `select p.id, p.url, p.platform, p.kind, p.text, p.title, p.thumbnail_url,
              p.duration_seconds, p.media_kind, p.posted_at, p.views, p.likes,
              p.replies, p.reposts, p.quotes, p.bookmarks, p.shares, p.saves,
              ps.multiple::float8 as multiple, ps.percentile::float8 as percentile,
              ps.metric, ps.eligible
         from posts p
         left join lateral (
           select ps0.*
             from post_scores ps0
            where ps0.post_id = p.id
            order by (ps0.metric = 'views') desc, ps0.computed_at desc
            limit 1
         ) ps on true
        where (p.creator_id = $1 or p.account_id = any($2::text[]))
          and p.kind <> 'repost'
        order by ps.multiple desc nulls last, p.views desc nulls last, p.posted_at desc
        limit 1000`,
      [resolved.creator.id, accountIds],
    ),
    pool.query<{
      id: string;
      account_id: string;
      metric: string;
      median: number | null;
      sample_size: number | null;
      non_null_samples: number | null;
      window_days: number | null;
      method_version: string | null;
      computed_at: Date | string | null;
    }>(
      `select distinct on (account_id, metric)
              id, account_id, metric, median::float8 as median, sample_size,
              non_null_samples, window_days, method_version, computed_at
         from creator_baselines
        where account_id = any($1::text[])
        order by account_id, metric, computed_at desc`,
      [accountIds],
    ),
    loadCreatorTags(workspaceId, resolved.creator.id),
  ]);

  const now = Date.now();
  const cutoff = input.days && input.days > 0 ? now - input.days * 86_400_000 : null;
  const posts = cutoff
    ? postRows.rows.filter((row) => new Date(row.posted_at).getTime() >= cutoff)
    : postRows.rows;

  const viewsList = posts
    .map((row) => toInt(row.views))
    .filter((value): value is number => value !== null);
  const multipleList = posts
    .map((row) => toNum(row.multiple))
    .filter((value): value is number => value !== null);
  const breakouts = multipleList.filter((value) => value >= runtime.rules.breakoutX).length;
  const replies = posts.filter((row) => row.kind === "reply").length;
  const topOutlierRows = [...posts]
    .sort((a, b) => {
      const am = toNum(a.multiple);
      const bm = toNum(b.multiple);
      if (am !== null && bm !== null && am !== bm) return bm - am;
      if (am !== null && bm === null) return -1;
      if (am === null && bm !== null) return 1;
      return (toInt(b.views) ?? 0) - (toInt(a.views) ?? 0);
    })
    .slice(0, 5);
  const topOutlierTagMap = await loadTagsForPosts(
    workspaceId,
    topOutlierRows.map((row) => row.id),
  );

  const postedTimes = posts
    .map((row) => new Date(row.posted_at).getTime())
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);
  const firstPostAt = postedTimes.length ? new Date(postedTimes[0]).toISOString() : null;
  const lastPostAt = postedTimes.length
    ? new Date(postedTimes[postedTimes.length - 1]).toISOString()
    : null;
  const spanDays =
    postedTimes.length >= 2
      ? Math.max(1, (postedTimes[postedTimes.length - 1] - postedTimes[0]) / 86_400_000)
      : posts.length > 0
        ? 1
        : 0;
  const recent30 = posts.filter(
    (row) => new Date(row.posted_at).getTime() >= now - 30 * 86_400_000,
  ).length;

  const formatMap = new Map<
    string,
    { platform: string; kind: string; mediaKind: string | null; count: number; multiples: number[]; views: number[] }
  >();
  for (const row of posts) {
    const mediaKind = row.media_kind ?? null;
    const key = `${row.platform}:${row.kind}:${mediaKind ?? "none"}`;
    const entry =
      formatMap.get(key) ??
      {
        platform: row.platform,
        kind: row.kind,
        mediaKind,
        count: 0,
        multiples: [],
        views: [],
      };
    entry.count += 1;
    const multipleValue = toNum(row.multiple);
    if (multipleValue !== null) entry.multiples.push(multipleValue);
    const viewValue = toInt(row.views);
    if (viewValue !== null) entry.views.push(viewValue);
    formatMap.set(key, entry);
  }
  const bestFormats = [...formatMap.values()]
    .map((entry) => ({
      platform: entry.platform,
      kind: entry.kind,
      mediaKind: entry.mediaKind,
      count: entry.count,
      bestMultiple: entry.multiples.length ? Math.max(...entry.multiples) : null,
      avgMultiple: entry.multiples.length
        ? entry.multiples.reduce((sum, value) => sum + value, 0) / entry.multiples.length
        : null,
      medianViews: median(entry.views),
    }))
    .sort((a, b) => {
      const am = a.bestMultiple ?? -1;
      const bm = b.bestMultiple ?? -1;
      if (am !== bm) return bm - am;
      return b.count - a.count;
    })
    .slice(0, 10);

  const baselineByAccount = new Map(resolved.accounts.map((account) => [account.id, account]));
  const baselines = baselineRows.rows.map((row) => {
    const account = baselineByAccount.get(row.account_id);
    return {
      id: row.id,
      accountId: row.account_id,
      platform: account?.platform ?? null,
      handle: account?.handle ?? null,
      metric: row.metric,
      median: toNum(row.median),
      sampleSize: toInt(row.sample_size),
      nonNullSamples: toInt(row.non_null_samples),
      windowDays: toInt(row.window_days),
      methodVersion: row.method_version ?? null,
      computedAt: toIso(row.computed_at),
    };
  });
  const viewBaselines = baselines.filter((baseline) => baseline.metric === "views");
  const primaryAccount = resolved.accounts.find((account) => account.platform === "x") ?? resolved.accounts[0];
  const baseline =
    viewBaselines.find((entry) => entry.accountId === primaryAccount?.id) ??
    viewBaselines[0] ??
    baselines[0] ??
    null;

  const accounts = resolved.accounts.map((account) => ({
    id: account.id,
    platform: account.platform,
    handle: account.handle,
    profileUrl: account.profile_url ?? null,
    followers: Number(account.followers ?? 0),
    verified: Boolean(account.verified),
    enabled: Boolean(account.enabled),
    medianViews: account.median_views ?? null,
    maxViews: account.max_views ?? null,
    lastScrapedAt: toIso(account.last_scraped_at),
    frequency: account.frequency,
    maxPosts: Number(account.max_posts ?? 200),
  }));

  const stats = {
    postsTracked: posts.length,
    replies,
    topLevel: posts.length - replies,
    breakouts,
    breakoutRate: posts.length ? breakouts / posts.length : 0,
    breakoutThresholdX: runtime.rules.breakoutX,
    bestMultiple: multipleList.length ? Math.max(...multipleList) : null,
    medianMultiple: median(multipleList),
    medianViews: median(viewsList),
    maxViews: viewsList.length ? Math.max(...viewsList) : null,
    totalViews: viewsList.reduce((sum, value) => sum + value, 0),
  };

  return {
    creator: {
      id: resolved.creator.id,
      name: resolved.creator.name,
      handle: resolved.creator.handle,
      type: resolved.creator.type ?? "",
      bio: resolved.creator.bio ?? "",
      avatarUrl: resolved.creator.avatar_url ?? null,
      origin: resolved.creator.origin ?? "local",
      tags: creatorTags,
    },
    accounts,
    tags: creatorTags,
    baseline,
    baselines,
    stats,
    postingCadence: {
      firstPostAt,
      lastPostAt,
      postsPerDay: spanDays > 0 ? posts.length / spanDays : 0,
      postsPerWeek: spanDays > 0 ? (posts.length / spanDays) * 7 : 0,
      postsLast30Days: recent30,
      postsLast30DaysPerWeek: recent30 / (30 / 7),
      periodDays: input.days && input.days > 0 ? input.days : null,
    },
    bestFormats,
    topOutliers: topOutlierRows.map((row) => ({
      id: row.id,
      url: row.url ?? null,
      platform: row.platform,
      kind: row.kind,
      title: row.title ?? null,
      text: row.text ?? "",
      postedAt: toIso(row.posted_at),
      views: toInt(row.views),
      likes: toInt(row.likes),
      replies: toInt(row.replies),
      reposts: toInt(row.reposts),
      quotes: toInt(row.quotes),
      bookmarks: toInt(row.bookmarks),
      shares: toInt(row.shares),
      saves: toInt(row.saves),
      multiple: toNum(row.multiple),
      percentile: toNum(row.percentile),
      metric: row.metric ?? null,
      eligible: Boolean(row.eligible),
      tags: topOutlierTagMap.get(row.id) ?? [],
    })),
  };
}

export interface AddCreatorEntry {
  input?: string;
  handle?: string;
  profileUrl?: string;
  url?: string;
  platform?: string;
  name?: string;
  tags?: string[];
  tagNames?: string[];
}

export interface AddCreatorsInput {
  creators?: Array<string | AddCreatorEntry>;
  profiles?: string[];
  handles?: string[];
  urls?: string[];
  creatorUrls?: string[];
  profileUrls?: string[];
  handle?: string;
  profileUrl?: string;
  url?: string;
  platform?: string;
  name?: string;
  tags?: string[];
  tagNames?: string[];
  listId?: string;
  listName?: string;
  track?: boolean;
  syncMetadata?: boolean;
  preview?: boolean;
}

function cleanTagNames(...sources: Array<string[] | undefined>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const list of sources) {
    for (const raw of list ?? []) {
      if (typeof raw !== "string") continue;
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out.slice(0, 100);
}

async function findExistingCreatorAccount(
  platform: string,
  handle: string,
): Promise<{ creatorId: string; handle: string } | null> {
  const result = await pool.query<{ creator_id: string; handle: string }>(
    `select creator_id, handle
       from creator_platform_accounts
      where platform = $1 and lower(handle) = lower($2)
      limit 1`,
    [platform, handle],
  );
  const row = result.rows[0];
  return row ? { creatorId: row.creator_id, handle: row.handle } : null;
}

export async function addCreators(
  workspaceId: string,
  input: AddCreatorsInput,
): Promise<Record<string, unknown>> {
  const preview = Boolean(input.preview);
  const runtime = await loadWorkspaceRuntime(workspaceId);
  const entries: AddCreatorEntry[] = [];
  for (const item of input.creators ?? []) {
    if (typeof item === "string") entries.push({ input: item });
    else if (item && typeof item === "object") entries.push(item);
  }
  for (const profile of input.profiles ?? []) entries.push({ profileUrl: profile });
  for (const profile of input.urls ?? []) entries.push({ profileUrl: profile });
  for (const profile of input.creatorUrls ?? []) entries.push({ profileUrl: profile });
  for (const profile of input.profileUrls ?? []) entries.push({ profileUrl: profile });
  for (const handle of input.handles ?? []) entries.push({ handle });
  if (input.handle || input.profileUrl || input.url) {
    entries.push({
      input: input.handle ?? input.profileUrl ?? input.url,
      handle: input.handle,
      profileUrl: input.profileUrl ?? input.url,
      platform: input.platform,
      name: input.name,
      tags: input.tags,
    });
  }
  if (entries.length === 0) {
    throw new ToolError("invalid", "Provide at least one creator URL or handle.");
  }
  if (entries.length > 50) {
    throw new ToolError("invalid", "Add 50 creators or fewer per call.");
  }

  const defaultTags = cleanTagNames(input.tags, input.tagNames);
  const defaultPlatform = input.platform ? normalizePlatform(input.platform) : null;
  if (input.platform && !defaultPlatform) {
    throw new ToolError("invalid", "Platform must be one of x, linkedin, instagram or youtube.");
  }

  let targetList: { id: string; name: string; created: boolean } | null = null;
  if (input.listId) {
    const found = await pool.query<{ id: string; name: string; kind: string }>(
      `select id, name, kind from lists where workspace_id = $1 and id = $2 limit 1`,
      [workspaceId, input.listId],
    );
    const row = found.rows[0];
    if (!row) throw new ToolError("not-found", "List not found in this workspace.");
    if (row.kind !== "creators") {
      throw new ToolError("invalid", "Creators can only be added to creator lists.");
    }
    targetList = { id: row.id, name: row.name, created: false };
  } else if (input.listName) {
    const listName = input.listName.trim();
    if (!listName) throw new ToolError("invalid", "List name cannot be empty.");
    const found = await pool.query<{ id: string; name: string; kind: string }>(
      `select id, name, kind from lists
        where workspace_id = $1 and lower(name) = lower($2)
        limit 1`,
      [workspaceId, listName],
    );
    if (found.rows[0]) {
      if (found.rows[0].kind !== "creators") {
        throw new ToolError("invalid", "Creators can only be added to creator lists.");
      }
      targetList = { id: found.rows[0].id, name: found.rows[0].name, created: false };
    } else if (!preview) {
      const createdList = await createList(workspaceId, {
        name: listName,
        kind: "creators",
      });
      targetList = { id: createdList.id, name: createdList.name, created: true };
    } else {
      targetList = { id: "", name: listName, created: true };
    }
  }

  const results: Record<string, unknown>[] = [];
  let created = 0;
  let skipped = 0;
  let wouldCreate = 0;
  let written = 0;
  let listAdded = 0;

  for (const entry of entries) {
    const raw =
      (entry.profileUrl ?? entry.url ?? entry.handle ?? entry.input ?? "").trim();
    const entryTags = cleanTagNames(defaultTags, entry.tags, entry.tagNames);
    if (!raw) {
      skipped += 1;
      results.push({
        input: raw,
        status: "invalid",
        error: "Enter a creator handle or profile URL.",
        tags: entryTags,
      });
      continue;
    }
    const requestedPlatform = entry.platform
      ? normalizePlatform(entry.platform)
      : input.platform
        ? defaultPlatform
        : null;
    if (entry.platform && !requestedPlatform) {
      skipped += 1;
      results.push({
        input: raw,
        status: "invalid",
        error: "Platform must be one of x, linkedin, instagram or youtube.",
        tags: entryTags,
      });
      continue;
    }
    let platform: Platform | null = requestedPlatform;
    if (!platform) {
      const detected = detectPlatformFromInput(raw);
      if (detected) platform = detected;
      else if (looksLikeProfileUrl(raw)) {
        skipped += 1;
        results.push({
          input: raw,
          status: "invalid",
          error: "Unsupported creator profile URL.",
          tags: entryTags,
        });
        continue;
      } else {
        platform = "x";
      }
    }
    const parsed = normalizeCreatorHandle(platform, raw);
    if (!parsed.ok) {
      skipped += 1;
      results.push({
        input: raw,
        platform,
        status: "invalid",
        error: parsed.error,
        tags: entryTags,
      });
      continue;
    }

    const existing = await findExistingCreatorAccount(platform, parsed.handle);
    if (existing) {
      skipped += 1;
      results.push({
        input: raw,
        platform,
        handle: parsed.handle,
        profileUrl: parsed.profileUrl,
        creatorId: existing.creatorId,
        status: "exists",
        tags: entryTags,
      });
      if (!preview && targetList && targetList.id) {
        try {
          const added = await addListItem(workspaceId, targetList.id, {
            creatorId: existing.creatorId,
          });
          if (added.ok) listAdded += 1;
        } catch {
          // Duplicate/existing creator list membership is best-effort.
        }
      }
      continue;
    }

    if (preview) {
      wouldCreate += 1;
      results.push({
        input: raw,
        platform,
        handle: parsed.handle,
        profileUrl: parsed.profileUrl,
        name: entry.name ?? null,
        status: "would-create",
        tags: entryTags,
      });
      continue;
    }

    try {
      const write = await createCreatorForWorkspace({
        workspaceId,
        platform,
        profileUrl: looksLikeProfileUrl(raw) ? raw : undefined,
        handle: looksLikeProfileUrl(raw) ? undefined : parsed.handle,
        name: entry.name ?? undefined,
        type: "",
        track: input.track ?? true,
        syncMetadata: runtime.demoMode ? false : Boolean(input.syncMetadata ?? false),
      });
      let tagResult: unknown[] = [];
      if (entryTags.length > 0) {
        const tagged = await replaceCreatorTags(workspaceId, write.creator.handle, {
          tagNames: entryTags,
        });
        tagResult = tagged.tags;
      }
      created += 1;
      written += 1;
      results.push({
        input: raw,
        platform,
        handle: write.creator.handle,
        profileUrl: write.account.profileUrl ?? parsed.profileUrl,
        creatorId: write.creator.id,
        accountId: write.account.id,
        name: write.creator.name,
        status: "created",
        tags: entryTags,
        appliedTags: tagResult,
      });
      if (targetList?.id) {
        try {
          await addListItem(workspaceId, targetList.id, { creatorId: write.creator.id });
          listAdded += 1;
        } catch {
          // Creator is created; list membership failure is reported by list result below.
        }
      }
    } catch (error) {
      const normalized = normalizeToolError(error);
      if (normalized.status === "conflict") {
        skipped += 1;
        results.push({
          input: raw,
          platform,
          handle: parsed.handle,
          profileUrl: parsed.profileUrl,
          status: "exists",
          error: normalized.message,
          tags: entryTags,
        });
      } else {
        skipped += 1;
        results.push({
          input: raw,
          platform,
          handle: parsed.handle,
          profileUrl: parsed.profileUrl,
          status: "error",
          error: normalized.message,
          tags: entryTags,
        });
      }
    }
  }

  return {
    preview,
    dryRun: preview,
    results,
    created: preview ? 0 : created,
    written: preview ? 0 : written,
    wouldCreate: preview ? wouldCreate : created,
    skipped,
    errors: results.filter((result) => result.status === "invalid" || result.status === "error").length,
    list: targetList
      ? {
          id: targetList.id || null,
          name: targetList.name,
          created: targetList.created,
          addedCount: preview ? 0 : listAdded,
        }
      : null,
    demoMode: runtime.demoMode,
  };
}

export { loadCreatorAccounts };
