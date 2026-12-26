import { pool } from "@/lib/db";
import {
  ALL_PLATFORMS,
  type DiscoverBaselineInfo,
  type DiscoverCounts,
  type DiscoverData,
  type DiscoverMeta,
  type DiscoverParams,
  type DiscoverPlatform,
  type DiscoverPostDetail,
  type DiscoverPostView,
} from "@/lib/discover/types";
import {
  buildDiscoverSearch,
  parseDiscoverParams,
  resolveOutlierRules,
  type SearchParamsRecord,
} from "@/lib/discover/filters";
import { mediaSummary, snapshotDateLabel } from "@/lib/discover/format";
import { resolveTagTokens, type TagMatchMode } from "@/lib/tags";
import { listTags } from "@/server/tags/service";
import { loadTagsForCreators, loadTagsForPosts } from "@/server/tags/load";
import { DEFAULT_RULES, type OutlierRules } from "@/lib/scoring";

const BASE_FROM = `
  FROM posts p
  LEFT JOIN LATERAL (
    SELECT ps0.*
    FROM post_scores ps0
    WHERE ps0.post_id = p.id
    ORDER BY (ps0.metric = 'views') DESC, ps0.computed_at DESC
    LIMIT 1
  ) ps ON true
  LEFT JOIN creator_platform_accounts a ON a.id = p.account_id
  LEFT JOIN creators c ON c.id = COALESCE(p.creator_id, a.creator_id)
`;

const DETAIL_FROM = `
  ${BASE_FROM}
  LEFT JOIN creator_baselines b ON b.id = ps.baseline_id
`;

const POST_COLUMNS = `
  p.id,
  p.platform_post_id,
  p.url,
  p.platform,
  p.kind,
  p.title,
  p.thumbnail_url,
  p.duration_seconds,
  p.media_kind,
  p.text,
  p.raw->>'subtitle' AS subtitle,
  p.raw->>'excerpt' AS excerpt,
  p.raw->>'author' AS author,
  (p.raw->>'readingTimeMinutes')::int AS reading_time_minutes,
  p.posted_at,
  p.media,
  p.views,
  p.likes,
  p.replies,
  p.reposts,
  p.quotes,
  p.bookmarks,
  p.shares,
  p.saves,
  p.origin,
  ps.multiple::float8 AS multiple,
  ps.percentile::float8 AS percentile,
  COALESCE(ps.eligible, false) AS eligible,
  c.id AS creator_id,
  COALESCE(c.name, p.creator_name, '') AS creator_name,
  COALESCE(c.handle, a.handle, '') AS creator_handle,
  c.avatar_url AS creator_avatar,
  COALESCE(c.type, '') AS creator_type,
  COALESCE(a.followers, 0)::int AS followers,
  COALESCE(a.verified, false) AS verified,
  a.median_views::float8 AS account_median_views
`;

const ORDER_BY: Record<DiscoverParams["sort"], string> = {
  outlier:
    "ps.multiple DESC NULLS LAST, p.views DESC NULLS LAST, p.posted_at DESC, p.id DESC",
  views: "p.views DESC NULLS LAST, p.likes DESC NULLS LAST, p.posted_at DESC, p.id DESC",
  likes: "p.likes DESC NULLS LAST, p.views DESC NULLS LAST, p.posted_at DESC, p.id DESC",
  newest: "p.posted_at DESC, p.id DESC",
};

class ParamBag {
  values: unknown[] = [];

  add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

const SHORT_FORM_SQL = `(p.kind = 'reel' OR p.media_kind = 'short' OR (p.platform = 'youtube' AND (COALESCE(p.url, '') ILIKE '%/shorts/%' OR lower(COALESCE(p.title, '')) LIKE '%#shorts%')))`;

function formatCondition(format: DiscoverParams["format"]): string | null {
  if (format === "media") return "(p.media IS NOT NULL AND p.media::text <> 'null')";
  if (format === "video") {
    return `(p.media IS NOT NULL AND p.media->>'type' = 'video' AND NOT ${SHORT_FORM_SQL})`;
  }
  if (format === "reel") return SHORT_FORM_SQL;
  if (format === "text") {
    return `(p.media IS NULL OR p.media::text = 'null') AND NOT ${SHORT_FORM_SQL}`;
  }
  return null;
}

function platformCondition(bag: ParamBag, platforms: DiscoverPlatform[]): string {
  if (platforms.length === 0) return "false";
  const placeholders = platforms.map((platform) => bag.add(platform)).join(", ");
  return `p.platform IN (${placeholders})`;
}

function baseConditions(
  bag: ParamBag,
  params: DiscoverParams,
  includePlatform: boolean,
): string[] {
  const conditions = ["p.kind <> 'repost'"];
  if (!params.includeReplies) conditions.push("p.kind <> 'reply'");
  conditions.push("COALESCE(a.exclude_from_feed, false) = false");
  const format = formatCondition(params.format);
  if (format) conditions.push(format);
  if (includePlatform) conditions.push(platformCondition(bag, params.platforms));
  return conditions;
}

interface StatsRow {
  all_count: number;
  breakouts: number;
  hidden: number;
  viral: number;
  greats: number;
  tracked_creators: number;
  total_posts: number;
  snapshot_at: Date | string | null;
}

interface FacetRow {
  platform: string;
  n: number;
}

interface PostRow {
  id: string;
  platform_post_id: string | null;
  url: string | null;
  platform: string;
  kind: string;
  title: string | null;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  media_kind: string | null;
  text: string;
  subtitle: string | null;
  excerpt: string | null;
  author: string | null;
  reading_time_minutes: number | null;
  posted_at: Date | string;
  media: unknown;
  views: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  quotes: number | null;
  bookmarks: number | null;
  shares: number | null;
  saves: number | null;
  origin: string;
  multiple: number | null;
  percentile: number | null;
  eligible: boolean;
  creator_id: string | null;
  creator_name: string;
  creator_handle: string;
  creator_avatar: string | null;
  creator_type: string;
  followers: number;
  verified: boolean;
  account_median_views: number | null;
  total_matches?: number;
}

interface DetailRow extends PostRow {
  baseline_median: number | null;
  sample_size: number | null;
  non_null_samples: number | null;
  window_days: number | null;
  method_version: string | null;
  baseline_metric: string | null;
  reader_text: string | null;
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

function toInt(value: unknown): number | null {
  const num = toNumber(value);
  return num === null ? null : Math.round(num);
}

function mapPostRow(row: PostRow, savedSet: Set<string>): DiscoverPostView {
  const postedAt =
    row.posted_at instanceof Date ? row.posted_at.toISOString() : String(row.posted_at);
  const handle = row.creator_handle || "unknown";
  return {
    id: row.id,
    platformPostId: row.platform_post_id ?? null,
    url: row.url ?? null,
    platform: row.platform,
    kind: row.kind,
    title: row.title ?? null,
    thumbnailUrl: row.thumbnail_url ?? null,
    durationSeconds: toInt(row.duration_seconds),
    mediaKind: row.media_kind ?? null,
    text: row.text ?? "",
    subtitle: row.subtitle ?? null,
    excerpt: row.excerpt ?? null,
    author: row.author ?? null,
    readingTimeMinutes: toInt(row.reading_time_minutes),
    postedAt,
    media: mediaSummary(row.media),
    views: toInt(row.views),
    likes: toInt(row.likes),
    replies: toInt(row.replies),
    reposts: toInt(row.reposts),
    quotes: toInt(row.quotes),
    bookmarks: toInt(row.bookmarks),
    shares: toInt(row.shares),
    saves: toInt(row.saves),
    multiple: toNumber(row.multiple),
    percentile: toNumber(row.percentile),
    eligible: Boolean(row.eligible),
    saved: savedSet.has(row.id),
    userNote: null,
    tags: [],
    creator: {
      id: row.creator_id ?? null,
      name: row.creator_name || row.creator_handle || "Unknown creator",
      handle,
      avatarUrl: row.creator_avatar ?? null,
      type: row.creator_type ?? "",
      followers: toInt(row.followers) ?? 0,
      verified: Boolean(row.verified),
      medianViews: toInt(row.account_median_views),
      tags: [],
    },
  };
}

function mapDetailRow(row: DetailRow, savedSet: Set<string>): DiscoverPostDetail {
  const post = mapPostRow(row, savedSet);
  const hasBaseline =
    row.baseline_median !== null ||
    row.sample_size !== null ||
    row.baseline_metric !== null;
  const baseline: DiscoverBaselineInfo | null = hasBaseline
    ? {
        median: toNumber(row.baseline_median),
        sampleSize: toInt(row.sample_size),
        nonNullSamples: toInt(row.non_null_samples),
        windowDays: toInt(row.window_days),
        methodVersion: row.method_version ?? null,
        metric: row.baseline_metric ?? null,
      }
    : null;
  return {
    ...post,
    origin: row.origin ?? "local",
    baseline,
    readerText: row.reader_text ?? null,
  };
}

interface DiscoverTagFilter {
  ids: string[];
  missing: boolean;
  mode: TagMatchMode;
}

function tagFilterCondition(
  bag: ParamBag,
  workspaceId: string,
  tagFilter: DiscoverTagFilter | null | undefined,
): string | null {
  if (!tagFilter) return null;
  if (tagFilter.mode === "all") {
    if (tagFilter.missing || tagFilter.ids.length === 0) return "false";
    const wsParam = bag.add(workspaceId);
    const idsParam = bag.add(tagFilter.ids);
    const countParam = bag.add(tagFilter.ids.length);
    return `p.id IN (
      SELECT pt.post_id
        FROM post_tags pt
        JOIN tags t ON t.id = pt.tag_id
       WHERE t.workspace_id = ${wsParam}
         AND t.id = ANY(${idsParam}::text[])
       GROUP BY pt.post_id
      HAVING count(DISTINCT pt.tag_id) = ${countParam}
    )`;
  }
  if (tagFilter.ids.length === 0) return "false";
  const wsParam = bag.add(workspaceId);
  const idsParam = bag.add(tagFilter.ids);
  return `EXISTS (
    SELECT 1
      FROM post_tags pt
      JOIN tags t ON t.id = pt.tag_id
     WHERE pt.post_id = p.id
       AND t.workspace_id = ${wsParam}
       AND t.id = ANY(${idsParam}::text[])
  )`;
}

function buildFilterConditions(
  bag: ParamBag,
  workspaceId: string,
  params: DiscoverParams,
  rules: OutlierRules,
  asOf: Date,
  tagFilter?: DiscoverTagFilter | null,
): string[] {
  const conditions = baseConditions(bag, params, true);
  const tagCondition = tagFilterCondition(bag, workspaceId, tagFilter);
  if (tagCondition) conditions.push(tagCondition);

  for (const token of params.q.trim().toLowerCase().split(/\s+/).filter(Boolean)) {
    const tokenParam = bag.add(token);
    conditions.push(
      `strpos(lower(concat_ws(' ', COALESCE(p.title, ''), p.text, COALESCE(c.name, p.creator_name, ''), COALESCE(c.handle, a.handle, ''), COALESCE(c.type, ''), COALESCE(c.bio, ''))), ${tokenParam}) > 0`,
    );
  }

  switch (params.category) {
    case "saved": {
      const wsParam = bag.add(workspaceId);
      conditions.push(
        `EXISTS (SELECT 1 FROM saved_posts sp WHERE sp.workspace_id = ${wsParam} AND sp.post_id = p.id)`,
      );
      break;
    }
    case "breakouts": {
      const threshold = bag.add(rules.breakoutX);
      conditions.push(`ps.multiple IS NOT NULL AND ps.multiple >= ${threshold}`);
      break;
    }
    case "hidden": {
      const threshold = bag.add(rules.hiddenGemX);
      const ceiling = bag.add(rules.hiddenFollowers);
      conditions.push(
        `ps.multiple IS NOT NULL AND ps.multiple >= ${threshold} AND COALESCE(a.followers, 0) < ${ceiling}`,
      );
      break;
    }
    case "viral": {
      const threshold = bag.add(rules.viralX);
      const cutoff = bag.add(new Date(asOf.getTime() - rules.viralDays * 86_400_000).toISOString());
      const asOfParam = bag.add(asOf.toISOString());
      conditions.push(
        `ps.multiple IS NOT NULL AND ps.multiple >= ${threshold} AND p.posted_at >= ${cutoff} AND p.posted_at <= ${asOfParam}`,
      );
      break;
    }
    case "greats": {
      const threshold = bag.add(rules.allTimePercentile);
      conditions.push(`ps.percentile IS NOT NULL AND ps.percentile >= ${threshold}`);
      break;
    }
    default:
      break;
  }

  if (params.followersMin !== null) {
    const value = bag.add(params.followersMin);
    conditions.push(`COALESCE(a.followers, 0) >= ${value}`);
  }
  if (params.followersMax !== null) {
    const value = bag.add(params.followersMax);
    conditions.push(`COALESCE(a.followers, 0) <= ${value}`);
  }
  if (params.minOutlier !== null) {
    const value = bag.add(params.minOutlier);
    conditions.push(`ps.multiple IS NOT NULL AND ps.multiple >= ${value}`);
  }
  if (params.pctTop !== null) {
    const threshold = bag.add(1 - params.pctTop / 100);
    conditions.push(`ps.percentile IS NOT NULL AND ps.percentile >= ${threshold}`);
  }
  if (params.withinDays !== null) {
    const cutoff = bag.add(
      new Date(asOf.getTime() - params.withinDays * 86_400_000).toISOString(),
    );
    const asOfParam = bag.add(asOf.toISOString());
    conditions.push(`p.posted_at >= ${cutoff} AND p.posted_at <= ${asOfParam}`);
  }
  return conditions;
}

interface SavedPostNoteRow {
  postId: string;
  userNote: string | null;
}

async function fetchSavedPostRows(workspaceId: string): Promise<SavedPostNoteRow[]> {
  const result = await pool.query<{ post_id: string; user_note: string | null }>(
    `SELECT post_id, user_note FROM saved_posts WHERE workspace_id = $1 ORDER BY created_at DESC`,
    [workspaceId],
  );
  return result.rows.map((row) => ({
    postId: row.post_id,
    userNote: row.user_note ?? null,
  }));
}

async function fetchStats(
  workspaceId: string,
  params: DiscoverParams,
  rules: OutlierRules,
  asOf: Date,
  tagFilter?: DiscoverTagFilter | null,
): Promise<StatsRow> {
  const bag = new ParamBag();
  const conditions = baseConditions(bag, params, true);
  const tagCondition = tagFilterCondition(bag, workspaceId, tagFilter);
  if (tagCondition) conditions.push(tagCondition);
  const breakout = bag.add(rules.breakoutX);
  const hiddenGem = bag.add(rules.hiddenGemX);
  const hiddenFollowers = bag.add(rules.hiddenFollowers);
  const viralX = bag.add(rules.viralX);
  const viralCutoff = bag.add(
    new Date(asOf.getTime() - rules.viralDays * 86_400_000).toISOString(),
  );
  const asOfParam = bag.add(asOf.toISOString());
  const allTimePct = bag.add(rules.allTimePercentile);

  const result = await pool.query<StatsRow>(
    `SELECT
      count(*)::int AS all_count,
      count(*) FILTER (
        WHERE ps.multiple IS NOT NULL AND ps.multiple >= ${breakout}
      )::int AS breakouts,
      count(*) FILTER (
        WHERE ps.multiple IS NOT NULL AND ps.multiple >= ${hiddenGem}
          AND COALESCE(a.followers, 0) < ${hiddenFollowers}
      )::int AS hidden,
      count(*) FILTER (
        WHERE ps.multiple IS NOT NULL AND ps.multiple >= ${viralX}
          AND p.posted_at >= ${viralCutoff} AND p.posted_at <= ${asOfParam}
      )::int AS viral,
      count(*) FILTER (
        WHERE ps.percentile IS NOT NULL AND ps.percentile >= ${allTimePct}
      )::int AS greats,
      (SELECT count(*)::int FROM creator_platform_accounts cpa WHERE cpa.enabled = true) AS tracked_creators,
      (SELECT count(*)::int FROM posts p2 WHERE p2.kind <> 'repost') AS total_posts,
      (SELECT max(cpa2.last_scraped_at) FROM creator_platform_accounts cpa2 WHERE cpa2.platform = 'x') AS snapshot_at
    ${BASE_FROM}
    WHERE ${conditions.join(" AND ")}`,
    bag.values,
  );
  return (
    result.rows[0] ?? {
      all_count: 0,
      breakouts: 0,
      hidden: 0,
      viral: 0,
      greats: 0,
      tracked_creators: 0,
      total_posts: 0,
      snapshot_at: null,
    }
  );
}

async function fetchPlatformFacets(
  workspaceId: string,
  params: DiscoverParams,
  tagFilter?: DiscoverTagFilter | null,
): Promise<Record<DiscoverPlatform, number>> {
  const bag = new ParamBag();
  const conditions = ["p.kind <> 'repost'"];
  if (!params.includeReplies) conditions.push("p.kind <> 'reply'");
  conditions.push("COALESCE(a.exclude_from_feed, false) = false");
  const format = formatCondition(params.format);
  if (format) conditions.push(format);
  const tagCondition = tagFilterCondition(bag, workspaceId, tagFilter);
  if (tagCondition) conditions.push(tagCondition);

  const result = await pool.query<FacetRow>(
    `SELECT p.platform, count(*)::int AS n
     FROM posts p
     LEFT JOIN creator_platform_accounts a ON a.id = p.account_id
     WHERE ${conditions.join(" AND ")}
     GROUP BY p.platform`,
    bag.values,
  );
  const facets: Record<DiscoverPlatform, number> = {
    x: 0,
    linkedin: 0,
    instagram: 0,
    youtube: 0,
    substack: 0,
  };
  for (const row of result.rows) {
    if ((ALL_PLATFORMS as readonly string[]).includes(row.platform)) {
      facets[row.platform as DiscoverPlatform] = row.n;
    }
  }
  return facets;
}

async function fetchFilteredPosts(
  workspaceId: string,
  params: DiscoverParams,
  rules: OutlierRules,
  asOf: Date,
  tagFilter?: DiscoverTagFilter | null,
): Promise<{ rows: PostRow[] }> {
  const bag = new ParamBag();
  const conditions = buildFilterConditions(bag, workspaceId, params, rules, asOf, tagFilter);
  const limit = bag.add(params.limit + 1);
  const result = await pool.query<PostRow>(
    `SELECT ${POST_COLUMNS}, count(*) OVER() AS total_matches
     ${BASE_FROM}
     WHERE ${conditions.join(" AND ")}
     ORDER BY ${ORDER_BY[params.sort]}
     LIMIT ${limit}`,
    bag.values,
  );
  return { rows: result.rows };
}

async function fetchPostDetail(postId: string): Promise<DetailRow | null> {
  const result = await pool.query<DetailRow>(
    `SELECT
      ${POST_COLUMNS},
      b.median::float8 AS baseline_median,
      b.sample_size,
      b.non_null_samples,
      b.window_days,
      b.method_version,
      b.metric AS baseline_metric,
      p.raw->>'readerText' AS reader_text
     ${DETAIL_FROM}
     WHERE p.id = $1
     LIMIT 1`,
    [postId],
  );
  return result.rows[0] ?? null;
}

export interface DiscoverSettingsLike {
  outlierRules?: unknown;
}

export async function getDiscoverPageData(
  workspaceId: string,
  settings: DiscoverSettingsLike,
  searchParams: SearchParamsRecord,
  opts?: { asOf?: Date },
): Promise<DiscoverData> {
  const params = parseDiscoverParams(searchParams);
  const rules: OutlierRules = resolveOutlierRules(settings?.outlierRules ?? DEFAULT_RULES);
  const asOf = opts?.asOf ?? new Date();
  const allTags = await listTags(workspaceId);
  const resolvedTokens = resolveTagTokens(allTags, params.tags);
  const tagFilter: DiscoverTagFilter | null =
    params.tags.length > 0
      ? {
          ids: resolvedTokens.ids,
          missing: resolvedTokens.missing.length > 0,
          mode: params.tagMode,
        }
      : null;

  const [savedRows, stats, platformFacets, filtered, detailRow] = await Promise.all([
    fetchSavedPostRows(workspaceId),
    fetchStats(workspaceId, params, rules, asOf, tagFilter),
    fetchPlatformFacets(workspaceId, params, tagFilter),
    fetchFilteredPosts(workspaceId, params, rules, asOf, tagFilter),
    params.post ? fetchPostDetail(params.post) : Promise.resolve(null),
  ]);

  const savedPostIds = savedRows.map((row) => row.postId);
  const savedNoteMap = new Map(savedRows.map((row) => [row.postId, row.userNote]));
  const savedSet = new Set(savedPostIds);
  const rawRows = filtered.rows;
  const hasMore = rawRows.length > params.limit;
  const pageRows = hasMore ? rawRows.slice(0, params.limit) : rawRows;
  const total = rawRows.length > 0 ? Number(rawRows[0].total_matches ?? rawRows.length) : 0;
  const postIds = pageRows.map((row) => row.id);
  if (detailRow && !postIds.includes(detailRow.id)) postIds.push(detailRow.id);
  const creatorIds = pageRows
    .map((row) => row.creator_id)
    .concat(detailRow?.creator_id ? [detailRow.creator_id] : [])
    .filter((id): id is string => Boolean(id));
  const [postTagsMap, creatorTagsMap] = await Promise.all([
    loadTagsForPosts(workspaceId, postIds),
    loadTagsForCreators(workspaceId, creatorIds),
  ]);
  const attachTags = <T extends DiscoverPostView>(post: T): T => ({
    ...post,
    userNote: savedNoteMap.get(post.id) ?? null,
    tags: postTagsMap.get(post.id) ?? [],
    creator: {
      ...post.creator,
      tags: post.creator.id ? creatorTagsMap.get(post.creator.id) ?? [] : [],
    },
  });
  const posts = pageRows.map((row) => attachTags(mapPostRow(row, savedSet)));
  const mappedDetail = detailRow ? attachTags(mapDetailRow(detailRow, savedSet)) : null;

  const snapshotRaw = stats.snapshot_at;
  const snapshotISO =
    snapshotRaw instanceof Date
      ? snapshotRaw.toISOString()
      : snapshotRaw
        ? new Date(snapshotRaw).toISOString()
        : asOf.toISOString();

  const counts: DiscoverCounts = {
    all: Number(stats.all_count ?? 0),
    breakouts: Number(stats.breakouts ?? 0),
    hidden: Number(stats.hidden ?? 0),
    viral: Number(stats.viral ?? 0),
    greats: Number(stats.greats ?? 0),
    saved: savedPostIds.length,
    platforms: platformFacets,
  };

  const meta: DiscoverMeta = {
    asOfISO: asOf.toISOString(),
    snapshotISO,
    snapshotLabel: snapshotDateLabel(snapshotISO),
    trackedCreators: Number(stats.tracked_creators ?? 0),
    totalPosts: Number(stats.total_posts ?? 0),
    breakoutX: rules.breakoutX,
    rules,
  };

  return {
    params,
    posts,
    total,
    hasMore,
    counts,
    savedPostIds,
    detail: mappedDetail,
    meta,
    tags: allTags,
  };
}

/** Pure helper used by tests and debugging: serialized URL for a page's params. */
export function discoverUrl(params: DiscoverParams): string {
  return `/discover${buildDiscoverSearch(params)}`;
}
