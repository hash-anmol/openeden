import { pool } from "@/lib/db";
import {
  parseTagFilterTokens,
  resolveTagTokens,
  normalizeTagMatchMode,
  type TagMatchMode,
} from "@/lib/tags";
import { getCachedTranscript, fetchPostTranscript } from "@/server/youtube/transcripts";
import { loadPostTags, loadTagsForPosts, loadTagsForCreators } from "@/server/tags/load";
import { listTags } from "@/server/tags/service";
import { ToolError } from "./errors";
import { resolveCreatorRef, toInt, toIso, toNum } from "./shared";

const POST_FROM = `
  from posts p
  left join lateral (
    select ps0.*
    from post_scores ps0
    where ps0.post_id = p.id
    order by (ps0.metric = 'views') desc, ps0.computed_at desc
    limit 1
  ) ps on true
  left join creator_platform_accounts a on a.id = p.account_id
  left join creators c on c.id = coalesce(p.creator_id, a.creator_id)
`;

const POST_COLUMNS = `
  p.id,
  p.url,
  p.platform,
  p.kind,
  p.text,
  p.title,
  p.thumbnail_url,
  p.duration_seconds,
  p.media_kind,
  p.media,
  p.posted_at,
  p.first_seen_at,
  p.last_seen_at,
  p.origin,
  p.views,
  p.likes,
  p.replies,
  p.reposts,
  p.quotes,
  p.bookmarks,
  p.shares,
  p.saves,
  ps.multiple::float8 as multiple,
  ps.percentile::float8 as percentile,
  coalesce(ps.eligible, false) as eligible,
  ps.metric as score_metric,
  ps.baseline_id,
  c.id as creator_id,
  coalesce(c.name, p.creator_name, '') as creator_name,
  coalesce(c.handle, a.handle, '') as creator_handle,
  c.type as creator_type,
  c.bio as creator_bio,
  c.avatar_url as creator_avatar,
  a.id as account_id,
  a.followers as followers,
  a.verified as verified,
  a.median_views as account_median_views
`;

type Row = Record<string, unknown>;

interface PostQueryRow extends Row {
  id: string;
  url: string | null;
  platform: string;
  kind: string;
  text: string;
  title: string | null;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  media_kind: string | null;
  media: unknown;
  posted_at: Date | string;
  first_seen_at: Date | string;
  last_seen_at: Date | string;
  origin: string;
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
  eligible: boolean;
  score_metric: string | null;
  baseline_id: string | null;
  creator_id: string | null;
  creator_name: string;
  creator_handle: string;
  creator_type: string | null;
  creator_bio: string | null;
  creator_avatar: string | null;
  account_id: string | null;
  followers: number | null;
  verified: boolean | null;
  account_median_views: number | null;
}

class ParamBag {
  values: unknown[] = [];

  add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

export interface SearchPostsInput {
  q?: string;
  scope?: "global" | "creator" | "list" | "saved";
  creator?: string;
  creatorHandle?: string;
  listId?: string;
  list?: string;
  listName?: string;
  platforms?: string | string[];
  kind?: "video" | "short" | "post" | "reply";
  tags?: string | string[];
  tagMode?: string;
  minMultiple?: number;
  minPercentile?: number;
  minFollowers?: number;
  maxFollowers?: number;
  dateRange?:
    | string
    | number
    | { from?: string; to?: string; days?: number };
  sort?: "outlier" | "views" | "likes" | "newest";
  limit?: number;
  offset?: number;
}

export interface ResolvedPostRef {
  id?: string | null;
  postId?: string | null;
  url?: string | null;
}

function hostKey(hostname: string): string {
  return hostname
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/^www\./, "")
    .replace(/^mobile\./, "")
    .replace(/^m\./, "");
}

export interface ParsedPostUrl {
  platform: "x" | "linkedin" | "instagram" | "youtube";
  ids: string[];
}

function cleanIds(values: Array<string | null | undefined>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const trimmed = value?.trim();
    if (!trimmed || trimmed.length > 256) continue;
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function parsePostUrl(raw: string): ParsedPostUrl | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = hostKey(url.hostname);
  const segments = url.pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });

  if (host === "x.com" || host === "twitter.com") {
    const statusIndex = segments.findIndex(
      (segment) => segment.toLowerCase() === "status" || segment.toLowerCase() === "statuses",
    );
    const ids = statusIndex >= 0 ? cleanIds([segments[statusIndex + 1]]) : [];
    return ids.length ? { platform: "x", ids } : null;
  }

  if (host === "youtu.be") {
    const ids = cleanIds([segments[0]]);
    return ids.length ? { platform: "youtube", ids } : null;
  }

  if (host === "youtube.com" || host === "studio.youtube.com") {
    const ids: Array<string | null | undefined> = [url.searchParams.get("v")];
    const first = (segments[0] ?? "").toLowerCase();
    if (["shorts", "live", "embed", "v", "watch"].includes(first) && segments[1]) {
      ids.push(segments[1]);
    }
    const cleaned = cleanIds(ids);
    return cleaned.length ? { platform: "youtube", ids: cleaned } : null;
  }

  if (host === "linkedin.com") {
    const ids: Array<string | null | undefined> = [];
    const urnMatch = url.pathname.match(/urn:li:(?:activity|share):(\d+)/i);
    if (urnMatch?.[0]) ids.push(urnMatch[0]);
    if (urnMatch?.[1]) ids.push(urnMatch[1]);
    const updateMatch = url.pathname.match(
      /\/(?:feed\/update|posts)\/(?:urn:li:(?:activity|share):)?([^/]+)/i,
    );
    if (updateMatch?.[1]) ids.push(updateMatch[1]);
    const cleaned = cleanIds(ids);
    return cleaned.length ? { platform: "linkedin", ids: cleaned } : null;
  }

  if (host === "instagram.com") {
    const markerIndex = segments.findIndex((segment) =>
      ["p", "reel", "reels", "tv"].includes(segment.toLowerCase()),
    );
    const ids = markerIndex >= 0 ? cleanIds([segments[markerIndex + 1]]) : [];
    return ids.length ? { platform: "instagram", ids } : null;
  }

  return null;
}

export function canonicalUrlKey(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    let host = hostKey(url.hostname);
    if (!host) return null;
    if (host === "twitter.com") host = "x.com";
    const pathname = url.pathname.replace(/\/+$/, "");
    return `${host}${pathname}`.toLowerCase();
  } catch {
    return null;
  }
}

async function queryOnePost(sql: string, values: unknown[]): Promise<PostQueryRow | null> {
  const result = await pool.query<PostQueryRow>(sql, values);
  return result.rows[0] ?? null;
}

export async function findPostByRef(ref: ResolvedPostRef): Promise<PostQueryRow | null> {
  const id = (ref.id ?? ref.postId ?? "").trim();
  if (id) {
    const found = await queryOnePost(
      `select ${POST_COLUMNS} ${POST_FROM} where p.id = $1 limit 1`,
      [id],
    );
    if (found) return found;
  }

  const rawUrl = (ref.url ?? "").trim();
  if (!rawUrl) return null;
  const key = canonicalUrlKey(rawUrl);
  const parsed = parsePostUrl(rawUrl);
  const bag = new ParamBag();
  const conditions: string[] = [];
  if (key) {
    const keyParam = bag.add(key);
    conditions.push(
      `rtrim(split_part(regexp_replace(lower(coalesce(p.url, '')), '^https?://(www\\.|mobile\\.|m\\.)?', ''), '?', 1), '/') = ${keyParam}`,
    );
  }
  if (parsed) {
    const platformParam = bag.add(parsed.platform);
    const idsParam = bag.add(parsed.ids);
    conditions.push(`(p.platform = ${platformParam} and p.platform_post_id = any(${idsParam}::text[]))`);
  }
  if (conditions.length === 0) return null;
  return queryOnePost(
    `select ${POST_COLUMNS} ${POST_FROM} where ${conditions.join(" or ")} limit 1`,
    bag.values,
  );
}

function mapPost(
  row: PostQueryRow,
  tags: unknown[],
  creatorTags: unknown[],
  saved: boolean,
): Row {
  return {
    id: row.id,
    url: row.url ?? null,
    platform: row.platform,
    kind: row.kind,
    text: row.text ?? "",
    title: row.title ?? null,
    thumbnailUrl: row.thumbnail_url ?? null,
    durationSeconds: toInt(row.duration_seconds),
    mediaKind: row.media_kind ?? null,
    media: row.media ?? null,
    postedAt: toIso(row.posted_at),
    firstSeenAt: toIso(row.first_seen_at),
    lastSeenAt: toIso(row.last_seen_at),
    origin: row.origin ?? "local",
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
    eligible: Boolean(row.eligible),
    metric: row.score_metric ?? null,
    saved,
    tags,
    creator: {
      id: row.creator_id ?? null,
      name: row.creator_name || row.creator_handle || "Unknown creator",
      handle: row.creator_handle || "unknown",
      type: row.creator_type ?? "",
      bio: row.creator_bio ?? "",
      avatarUrl: row.creator_avatar ?? null,
      followers: toInt(row.followers) ?? 0,
      verified: Boolean(row.verified),
      medianViews: toInt(row.account_median_views),
      tags: creatorTags,
    },
  };
}

function parsePlatforms(value: string | string[] | undefined): string[] | null {
  if (value === undefined) return null;
  const raw = Array.isArray(value) ? value.join(",") : value;
  const allowed = new Set(["x", "linkedin", "instagram", "youtube"]);
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const key = part.trim().toLowerCase();
    if (!key || !allowed.has(key) || out.includes(key)) continue;
    out.push(key);
  }
  return out;
}

function parseDateRange(value: SearchPostsInput["dateRange"]): { since: Date | null; until: Date | null } {
  if (value === undefined || value === null) return { since: null, until: null };
  const now = Date.now();
  const parseIso = (raw: string | undefined): Date | null => {
    if (!raw) return null;
    const date = new Date(raw);
    return Number.isFinite(date.getTime()) ? date : null;
  };
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return { since: null, until: null };
    return { since: new Date(now - value * 86_400_000), until: new Date(now) };
  }
  if (typeof value === "object") {
    const until = parseIso(value.to);
    let since = parseIso(value.from);
    if (!since && typeof value.days === "number" && Number.isFinite(value.days) && value.days > 0) {
      since = new Date(now - value.days * 86_400_000);
    }
    return { since, until };
  }
  const text = value.trim().toLowerCase();
  if (!text || ["all", "any"].includes(text)) return { since: null, until: null };
  const cleanedText = text.replace(/^(?:last|past)[_\s-]*/i, "").replace(/[\s-]+/g, "");
  const duration = /^(\d+)(h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|month|months|y|yr|yrs|year|years)$/i.exec(
    cleanedText,
  );
  if (duration) {
    const amount = Number(duration[1]);
    if (!Number.isFinite(amount) || amount <= 0) return { since: null, until: null };
    const unit = duration[2].toLowerCase();
    const mult = unit.startsWith("h")
      ? 3_600_000
      : unit.startsWith("d")
        ? 86_400_000
        : unit.startsWith("w")
          ? 7 * 86_400_000
          : unit.startsWith("mo")
            ? 30 * 86_400_000
            : 365 * 86_400_000;
    return { since: new Date(now - amount * mult), until: new Date(now) };
  }
  if (/^\d+$/.test(cleanedText)) {
    const days = Number(cleanedText);
    if (days > 0) return { since: new Date(now - days * 86_400_000), until: new Date(now) };
  }
  const isoSingle = parseIso(text);
  if (isoSingle) return { since: isoSingle, until: null };
  return { since: null, until: null };
}

function kindCondition(kind: SearchPostsInput["kind"]): string | null {
  if (!kind) return "p.kind not in ('reply', 'repost')";
  if (kind === "video") {
    return "(coalesce(p.media_kind, '') = 'video' or p.kind = 'video' or lower(coalesce(p.media->>'type', '')) in ('video', 'reel', 'shorts')) and p.kind <> 'repost'";
  }
  if (kind === "short") {
    return "(coalesce(p.media_kind, '') = 'short' or p.kind = 'reel' or lower(coalesce(p.media->>'type', '')) in ('short', 'shorts')) and p.kind <> 'repost'";
  }
  if (kind === "reply") return "p.kind = 'reply'";
  return "p.kind not in ('reply', 'repost', 'reel') and coalesce(p.media_kind, '') not in ('video', 'short') and lower(coalesce(p.media->>'type', '')) not in ('video', 'reel', 'shorts', 'short')";
}

function tagFilterCondition(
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
    return `p.id in (
      select pt.post_id
        from post_tags pt
        join tags t on t.id = pt.tag_id
       where t.workspace_id = ${wsParam}
         and t.id = any(${idsParam}::text[])
       group by pt.post_id
      having count(distinct pt.tag_id) = ${countParam}
    )`;
  }
  if (ids.length === 0) return "false";
  const wsParam = bag.add(workspaceId);
  const idsParam = bag.add(ids);
  return `exists (
    select 1
      from post_tags pt
      join tags t on t.id = pt.tag_id
     where pt.post_id = p.id
       and t.workspace_id = ${wsParam}
       and t.id = any(${idsParam}::text[])
  )`;
}

async function resolveListScope(
  workspaceId: string,
  input: SearchPostsInput,
): Promise<{ id: string; kind: string }> {
  const listRef = (input.listId ?? input.list ?? input.listName ?? "").trim();
  if (!listRef) {
    throw new ToolError("invalid", "listId is required when scope is list.");
  }
  const result = await pool.query<{ id: string; kind: string }>(
    `select id, kind
       from lists
      where workspace_id = $1
        and (id = $2 or lower(name) = lower($3))
      limit 1`,
    [workspaceId, listRef, listRef],
  );
  const row = result.rows[0];
  if (!row) throw new ToolError("not-found", "List not found in this workspace.");
  return row;
}

export async function searchPosts(workspaceId: string, input: SearchPostsInput): Promise<Row> {
  const scope = input.scope ?? "global";
  const bag = new ParamBag();
  const conditions: string[] = [];

  const kindSql = kindCondition(input.kind);
  if (kindSql) conditions.push(kindSql);

  const platforms = parsePlatforms(input.platforms);
  if (platforms !== null) {
    if (platforms.length === 0) {
      conditions.push("false");
    } else {
      const platformParam = bag.add(platforms);
      conditions.push(`p.platform = any(${platformParam}::text[])`);
    }
  }

  let scopeRef: Record<string, unknown> | null = null;
  if (scope === "saved") {
    const wsParam = bag.add(workspaceId);
    conditions.push(
      `exists (select 1 from saved_posts sp where sp.workspace_id = ${wsParam} and sp.post_id = p.id)`,
    );
    scopeRef = { saved: true };
  } else if (scope === "creator") {
    const creatorRef = (input.creator ?? input.creatorHandle ?? "").trim();
    if (!creatorRef) {
      throw new ToolError("invalid", "creator is required when scope is creator.");
    }
    const resolved = await resolveCreatorRef(creatorRef);
    if (!resolved) throw new ToolError("not-found", "Creator not found.");
    const creatorParam = bag.add(resolved.creator.id);
    conditions.push(
      `(c.id = ${creatorParam} or a.creator_id = ${creatorParam})`,
    );
    scopeRef = { creatorId: resolved.creator.id, handle: resolved.creator.handle };
  } else if (scope === "list") {
    const list = await resolveListScope(workspaceId, input);
    const listParam = bag.add(list.id);
    if (list.kind === "creators") {
      conditions.push(
        `(c.id in (select lc.creator_id from list_creators lc where lc.list_id = ${listParam})
          or a.creator_id in (select lc.creator_id from list_creators lc where lc.list_id = ${listParam}))`,
      );
    } else {
      conditions.push(
        `p.id in (select lp.post_id from list_posts lp where lp.list_id = ${listParam})`,
      );
    }
    scopeRef = { listId: list.id, listKind: list.kind };
  }

  if (input.tags !== undefined && input.tags !== null && input.tags !== "") {
    const tokens = parseTagFilterTokens(input.tags);
    if (tokens.length > 0) {
      const allTags = await listTags(workspaceId);
      const resolvedTokens = resolveTagTokens(allTags, tokens);
      const tagSql = tagFilterCondition(
        bag,
        workspaceId,
        resolvedTokens.ids,
        resolvedTokens.missing.length > 0,
        normalizeTagMatchMode(input.tagMode),
      );
      if (tagSql) conditions.push(tagSql);
    }
  }

  const q = (input.q ?? "").trim().toLowerCase();
  for (const token of q.split(/\s+/).filter(Boolean).slice(0, 12)) {
    const tokenParam = bag.add(token);
    conditions.push(
      `strpos(lower(concat_ws(' ', p.title, p.text, coalesce(c.name, p.creator_name, ''), coalesce(c.handle, a.handle, ''), coalesce(c.type, ''), coalesce(c.bio, ''))), ${tokenParam}) > 0`,
    );
  }

  if (typeof input.minMultiple === "number" && Number.isFinite(input.minMultiple)) {
    const param = bag.add(input.minMultiple);
    conditions.push(`ps.multiple is not null and ps.multiple >= ${param}`);
  }
  if (typeof input.minPercentile === "number" && Number.isFinite(input.minPercentile)) {
    const normalized = input.minPercentile > 1 ? input.minPercentile / 100 : input.minPercentile;
    const param = bag.add(Math.min(1, Math.max(0, normalized)));
    conditions.push(`ps.percentile is not null and ps.percentile >= ${param}`);
  }
  if (typeof input.minFollowers === "number" && Number.isFinite(input.minFollowers)) {
    const param = bag.add(input.minFollowers);
    conditions.push(`coalesce(a.followers, 0) >= ${param}`);
  }
  if (typeof input.maxFollowers === "number" && Number.isFinite(input.maxFollowers)) {
    const param = bag.add(input.maxFollowers);
    conditions.push(`coalesce(a.followers, 0) <= ${param}`);
  }

  const dateRange = parseDateRange(input.dateRange);
  if (dateRange.since) {
    const param = bag.add(dateRange.since.toISOString());
    conditions.push(`p.posted_at >= ${param}`);
  }
  if (dateRange.until) {
    const param = bag.add(dateRange.until.toISOString());
    conditions.push(`p.posted_at <= ${param}`);
  }

  const where = conditions.length ? conditions.join(" and ") : "true";
  const countResult = await pool.query<{ n: number }>(
    `select count(*)::int as n ${POST_FROM} where ${where}`,
    bag.values,
  );
  const total = Number(countResult.rows[0]?.n ?? 0);

  const limit = Math.min(100, Math.max(1, Math.floor(input.limit ?? 20)));
  const offset = Math.max(0, Math.floor(input.offset ?? 0));
  const limitParam = bag.add(limit);
  const offsetParam = bag.add(offset);
  const orderBy: Record<NonNullable<SearchPostsInput["sort"]>, string> = {
    outlier:
      "ps.multiple desc nulls last, p.views desc nulls last, p.posted_at desc, p.id desc",
    views: "p.views desc nulls last, p.likes desc nulls last, p.posted_at desc, p.id desc",
    likes: "p.likes desc nulls last, p.views desc nulls last, p.posted_at desc, p.id desc",
    newest: "p.posted_at desc, p.id desc",
  };
  const sort = input.sort ?? "outlier";
  const dataResult = await pool.query<PostQueryRow>(
    `select ${POST_COLUMNS} ${POST_FROM}
      where ${where}
      order by ${orderBy[sort] ?? orderBy.outlier}
      limit ${limitParam} offset ${offsetParam}`,
    bag.values,
  );

  const postIds = dataResult.rows.map((row) => row.id);
  const creatorIds = dataResult.rows
    .map((row) => row.creator_id)
    .filter((id): id is string => Boolean(id));
  const [postTagsMap, creatorTagsMap, savedRes] = await Promise.all([
    loadTagsForPosts(workspaceId, postIds),
    loadTagsForCreators(workspaceId, creatorIds),
    postIds.length
      ? pool.query<{ post_id: string }>(
          `select post_id from saved_posts where workspace_id = $1 and post_id = any($2::text[])`,
          [workspaceId, postIds],
        )
      : Promise.resolve({ rows: [] }),
  ]);
  const savedSet = new Set(savedRes.rows.map((row) => row.post_id));
  const posts = dataResult.rows.map((row) =>
    mapPost(
      row,
      postTagsMap.get(row.id) ?? [],
      row.creator_id ? creatorTagsMap.get(row.creator_id) ?? [] : [],
      savedSet.has(row.id),
    ),
  );
  return {
    scope,
    scopeRef,
    posts,
    total,
    limit,
    offset,
    hasMore: offset + posts.length < total,
    pagination: { limit, offset, total, hasMore: offset + posts.length < total },
  };
}

export interface GetPostInput {
  id?: string;
  postId?: string;
  url?: string;
  post?: string;
  postUrl?: string;
  link?: string;
  fetchTranscript?: boolean;
}

function publicTranscript(
  record: {
    postId: string;
    source: string;
    language: string;
    fullText: string;
    segments: unknown;
    fetchedAt: string;
    costUsd: number;
    error: string | null;
  },
  extra: { cached: boolean; demo?: boolean },
): Row {
  return {
    postId: record.postId,
    source: record.source,
    language: record.language,
    fullText: record.fullText,
    text: record.fullText,
    segments: record.segments,
    fetchedAt: record.fetchedAt,
    costUsd: record.costUsd,
    error: record.error,
    cached: extra.cached,
    demo: Boolean(extra.demo),
  };
}

async function loadBaseline(row: PostQueryRow): Promise<Row | null> {
  let result;
  if (row.baseline_id) {
    result = await pool.query(
      `select id, account_id, kind, metric, sample_size, non_null_samples,
              median::float8 as median, p90::float8 as p90, p95::float8 as p95,
              p99::float8 as p99, window_days, method_version, computed_at
         from creator_baselines
        where id = $1
        limit 1`,
      [row.baseline_id],
    );
  } else if (row.account_id) {
    result = await pool.query(
      `select id, account_id, kind, metric, sample_size, non_null_samples,
              median::float8 as median, p90::float8 as p90, p95::float8 as p95,
              p99::float8 as p99, window_days, method_version, computed_at
         from creator_baselines
        where account_id = $1 and metric = 'views'
        order by computed_at desc
        limit 1`,
      [row.account_id],
    );
  } else {
    return null;
  }
  const baseline = result.rows[0];
  if (!baseline) return null;
  return {
    id: String(baseline.id),
    accountId: String(baseline.account_id),
    kind: String(baseline.kind ?? "post"),
    metric: String(baseline.metric ?? "views"),
    sampleSize: toInt(baseline.sample_size),
    nonNullSamples: toInt(baseline.non_null_samples),
    median: toNum(baseline.median),
    p90: toNum(baseline.p90),
    p95: toNum(baseline.p95),
    p99: toNum(baseline.p99),
    windowDays: toInt(baseline.window_days),
    methodVersion: baseline.method_version ? String(baseline.method_version) : null,
    computedAt: toIso(baseline.computed_at),
  };
}

export async function getPostDetail(
  workspaceId: string,
  input: GetPostInput,
  scopes: string[],
): Promise<Row> {
  const row = await findPostByRef({
    id: input.id ?? input.postId,
    url: input.url ?? input.postUrl ?? input.link ?? input.post,
  });
  if (!row) throw new ToolError("not-found", "Post not found.");

  const [postTags, creatorTags, savedResult, metricsResult, baseline] = await Promise.all([
    loadPostTags(workspaceId, row.id),
    row.creator_id ? loadTagsForCreators(workspaceId, [row.creator_id]) : Promise.resolve(new Map()),
    pool.query<{ post_id: string }>(
      `select post_id from saved_posts where workspace_id = $1 and post_id = $2 limit 1`,
      [workspaceId, row.id],
    ),
    pool.query<{
      id: string;
      captured_at: Date | string;
      views: number | null;
      likes: number | null;
      replies: number | null;
      reposts: number | null;
      quotes: number | null;
      bookmarks: number | null;
      shares: number | null;
      saves: number | null;
      source: string;
      scrape_run_id: string | null;
    }>(
      `select id, captured_at, views, likes, replies, reposts, quotes,
              bookmarks, shares, saves, source, scrape_run_id
         from post_metrics
        where post_id = $1
        order by captured_at asc, id asc
        limit 200`,
      [row.id],
    ),
    loadBaseline(row),
  ]);

  let transcript: Row | null = null;
  const cached = await getCachedTranscript(row.id);
  if (cached) {
    transcript = publicTranscript(cached, { cached: true });
  }
  if (input.fetchTranscript) {
    if (!scopes.includes("transcripts")) {
      throw new ToolError("forbidden", "The 'transcripts' scope is required to fetch transcripts.");
    }
    const fetched = await fetchPostTranscript({ workspaceId, postId: row.id });
    transcript = publicTranscript(fetched.transcript, {
      cached: fetched.cached,
      demo: fetched.demo,
    });
  }

  const metricsHistory = metricsResult.rows.map((metric) => ({
    id: metric.id,
    capturedAt: toIso(metric.captured_at),
    views: toInt(metric.views),
    likes: toInt(metric.likes),
    replies: toInt(metric.replies),
    reposts: toInt(metric.reposts),
    quotes: toInt(metric.quotes),
    bookmarks: toInt(metric.bookmarks),
    shares: toInt(metric.shares),
    saves: toInt(metric.saves),
    source: metric.source,
    scrapeRunId: metric.scrape_run_id ?? null,
  }));

  const multiple = toNum(row.multiple);
  const baselineMedian = baseline ? (baseline.median as number | null) : null;
  const outlierMath = {
    metric: row.score_metric ?? (baseline?.metric as string | null) ?? "views",
    multiple,
    percentile: toNum(row.percentile),
    eligible: Boolean(row.eligible),
    views: toInt(row.views),
    likes: toInt(row.likes),
    replies: toInt(row.replies),
    reposts: toInt(row.reposts),
    quotes: toInt(row.quotes),
    bookmarks: toInt(row.bookmarks),
    shares: toInt(row.shares),
    saves: toInt(row.saves),
    baselineId: (baseline?.id as string | null) ?? row.baseline_id ?? null,
    baselineMedian,
    baselineSampleSize: (baseline?.sampleSize as number | null) ?? null,
    baselineWindowDays: (baseline?.windowDays as number | null) ?? null,
    baselineMethodVersion: (baseline?.methodVersion as string | null) ?? null,
    baselineComputedAt: (baseline?.computedAt as string | null) ?? null,
    explanation:
      multiple !== null && baselineMedian
        ? `${toInt(row.views) ?? 0} views ÷ ${baselineMedian} baseline median (${row.score_metric ?? "views"}) = ${multiple}x`
        : null,
  };

  const saved = (savedResult.rowCount ?? 0) > 0;
  const creatorTagsList = row.creator_id ? creatorTags.get(row.creator_id) ?? [] : [];
  const post = {
    ...mapPost(row, postTags, creatorTagsList, saved),
    outlierMath,
    baseline,
    metricsHistory,
    transcript,
  };
  return {
    post,
    outlierMath,
    baseline,
    metricsHistory,
    transcript,
    saved,
  };
}

export interface GetTranscriptInput {
  id?: string;
  postId?: string;
  url?: string;
  post?: string;
  postUrl?: string;
  refresh?: boolean;
}

export async function getTranscriptForPost(
  workspaceId: string,
  input: GetTranscriptInput,
): Promise<Row> {
  const row = await findPostByRef({
    id: input.id ?? input.postId,
    url: input.url ?? input.postUrl ?? input.post,
  });
  if (!row) throw new ToolError("not-found", "Post not found.");
  if (row.platform !== "youtube") {
    throw new ToolError("invalid", "Transcripts are only available for YouTube posts.");
  }
  if (!input.refresh) {
    const cached = await getCachedTranscript(row.id);
    if (cached && cached.fullText.trim()) {
      return {
        ...publicTranscript(cached, { cached: true }),
        postId: row.id,
        title: row.title ?? null,
        url: row.url ?? null,
      };
    }
  }
  const fetched = await fetchPostTranscript({ workspaceId, postId: row.id });
  return {
    ...publicTranscript(fetched.transcript, {
      cached: fetched.cached,
      demo: fetched.demo,
    }),
    postId: row.id,
    title: row.title ?? null,
    url: row.url ?? null,
  };
}

export interface StudyTopTitlesInput {
  platform?: string;
  minMultiple?: number;
  limit?: number;
}

const TOOL_NAMES = [
  "ChatGPT",
  "Claude Code",
  "Claude",
  "Cursor",
  "Codex",
  "Copilot",
  "Gemini",
  "Perplexity",
  "Notion",
  "Apollo",
  "Clay",
  "Instantly",
  "HubSpot",
  "Salesforce",
  "Zapier",
  "Make",
  "n8n",
  "Figma",
  "Linear",
  "Slack",
  "Airtable",
  "Supabase",
  "Vercel",
  "Apify",
  "OpenAI",
  "Anthropic",
  "GitHub",
  "LinkedIn",
  "YouTube",
  "Instagram",
  "Excel",
  "Google Sheets",
  "Gmail",
  "Outlook",
  "Stripe",
  "Shopify",
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const TOOL_REGEX = new RegExp(
  `\\b(?:${[...TOOL_NAMES].sort((a, b) => b.length - a.length).map(escapeRegex).join("|")})\\b`,
  "gi",
);
const DURATION_REGEX =
  /\b(?:(?:last|next|past|in|within|over|after|before)\s+)?\d+(?:\.\d+)?\s*(?:days?|weeks?|months?|years?|hours?|hrs?|minutes?|mins?|yrs?|wks?)\b/gi;
const TIME_WORD_REGEX =
  /\b(?:today|yesterday|tomorrow|this\s+(?:week|month|quarter|year)|last\s+(?:week|month|quarter|year)|next\s+(?:week|month|quarter|year)|q[1-4](?:\s+\d{4})?|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b/gi;
const NUMBER_REGEX = /(?:\$|₹|€|£)?\b\d[\d,]*(?:\.\d+)?\s?(?:%|x|X|k|K|m|M|b|B)?\b/g;

function uniqueMatches(text: string, regex: RegExp): string[] {
  const found = text.match(regex) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of found) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function buildTitleSkeleton(title: string): {
  skeleton: string;
  slots: string[];
  numbers: string[];
  tools: string[];
  timeframes: string[];
} {
  const numbers = uniqueMatches(title, NUMBER_REGEX);
  const tools = uniqueMatches(title, TOOL_REGEX);
  const timeframes = [
    ...uniqueMatches(title, DURATION_REGEX),
    ...uniqueMatches(title, TIME_WORD_REGEX),
  ];
  let skeleton = title
    .replace(DURATION_REGEX, "[Timeframe]")
    .replace(TIME_WORD_REGEX, "[Timeframe]")
    .replace(TOOL_REGEX, "[Tool]")
    .replace(NUMBER_REGEX, "[Number]")
    .replace(/\s+/g, " ")
    .trim();
  if (!skeleton) skeleton = "[Topic]";
  const slotMatches = skeleton.match(/\[(?:Number|Tool|Timeframe)\]/g) ?? [];
  const slots = [...new Set(slotMatches)];
  return { skeleton, slots, numbers, tools, timeframes };
}

export async function studyTopTitles(
  workspaceId: string,
  input: StudyTopTitlesInput,
): Promise<Row> {
  void workspaceId;
  const platform = input.platform ?? "all";
  const bag = new ParamBag();
  const conditions = ["trim(coalesce(p.title, '')) <> ''", "p.kind <> 'repost'"];
  if (platform === "youtube") {
    conditions.push("p.platform = 'youtube'");
  } else if (platform === "article" || platform === "articles") {
    conditions.push("p.platform <> 'youtube'");
  } else if (platform !== "all" && platform !== "") {
    const platformParam = bag.add(platform.toLowerCase());
    conditions.push(`p.platform = ${platformParam}`);
  }
  if (typeof input.minMultiple === "number" && Number.isFinite(input.minMultiple)) {
    const param = bag.add(input.minMultiple);
    conditions.push(`ps.multiple is not null and ps.multiple >= ${param}`);
  }
  const limit = Math.min(50, Math.max(1, Math.floor(input.limit ?? 10)));
  const limitParam = bag.add(limit);
  const result = await pool.query<Row>(
    `select p.id, p.title, p.url, p.platform, p.kind, p.posted_at,
            p.views, p.likes, p.replies, p.reposts,
            ps.multiple::float8 as multiple, ps.percentile::float8 as percentile,
            coalesce(c.id, null) as creator_id,
            coalesce(c.name, p.creator_name, '') as creator_name,
            coalesce(c.handle, a.handle, '') as creator_handle
       ${POST_FROM}
      where ${conditions.join(" and ")}
      order by ps.multiple desc nulls last, p.views desc nulls last, p.posted_at desc, p.id desc
      limit ${limitParam}`,
    bag.values,
  );

  const titles = result.rows.map((row) => {
    const title = String(row.title ?? "").trim();
    const built = buildTitleSkeleton(title);
    const creatorName = String(row.creator_name ?? "").trim() || String(row.creator_handle ?? "").trim() || "Unknown creator";
    const views = toInt(row.views);
    const multiple = toNum(row.multiple);
    const doNotReuse: string[] = [
      `Do not reuse the exact title "${title}" verbatim.`,
      `Do not reuse ${creatorName}'s ${String(row.platform ?? "")} performance (${views ?? "unknown"} views, ${multiple ?? "unknown"}x outlier) as if it were your own result.`,
    ];
    if (built.numbers.length) {
      doNotReuse.push(
        `Do not reuse the source's specific figures (${built.numbers.join(", ")}) without verifying them yourself.`,
      );
    }
    if (built.tools.length) {
      doNotReuse.push(
        `Do not claim ${built.tools.join(", ")} produced this result without verifying it yourself.`,
      );
    }
    if (built.timeframes.length) {
      doNotReuse.push(
        `Do not reuse the source's timeframe (${built.timeframes.join(", ")}) as a claim about your own process.`,
      );
    }
    return {
      postId: String(row.id),
      title,
      verbatimTitle: title,
      skeleton: built.skeleton,
      slots: built.slots,
      platform: String(row.platform ?? ""),
      source: {
        postId: String(row.id),
        url: row.url ?? null,
        platform: String(row.platform ?? ""),
        creatorId: row.creator_id ?? null,
        creatorName,
        creatorHandle: row.creator_handle ?? null,
        postedAt: toIso(row.posted_at),
        views,
        likes: toInt(row.likes),
        replies: toInt(row.replies),
        reposts: toInt(row.reposts),
        multiple,
        percentile: toNum(row.percentile),
      },
      doNotReuse,
    };
  });

  const doNotReuse = [
    "Treat every skeleton as a structural pattern only; replace entities, numbers and timeframes with your own verified facts.",
    "Never copy source claims, figures, creator names or tool claims as your own without verification.",
    ...titles.flatMap((item) => item.doNotReuse).slice(0, 30),
  ];
  return {
    platform,
    count: titles.length,
    titles,
    doNotReuse,
  };
}
