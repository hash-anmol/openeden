import { pool } from "@/lib/db";
import { getAdapter } from "@/lib/adapters";
import type { NormalizedDatasetItem } from "@/lib/adapters/types";
import { substackArticleToRaw } from "@/lib/adapters/substack";
import { canonicalizePostUrl } from "@/lib/scraping/canonical-url";
import { SUBSTACK_FREE_RSS_BACKFILL_LIMIT } from "@/lib/scraping/constants";
import {
  buildDemoSubstackFeed,
  type SubstackArticle,
} from "@/lib/substack/rss";
import {
  fetchSubstackFeed,
  resolveSubstackFeed,
  type SubstackFetchOptions,
} from "@/lib/substack/feed";
import { parseSubstackInput } from "@/lib/substack/url";

export interface SubstackIngestTarget {
  accountId: string;
  handle: string;
  name?: string | null;
  profileUrl?: string | null;
  maxItems?: number;
}

export interface SubstackIngestDeps {
  demo?: boolean;
  now?: Date;
  fetchImpl?: typeof fetch;
  lookup?: (hostname: string) => Promise<string[]>;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

export interface SubstackTargetIngestResult {
  ok: boolean;
  accountId: string;
  handle: string;
  items: NormalizedDatasetItem[];
  entries: number;
  skippedDuplicates: number;
  notModified: boolean;
  warnings: string[];
  errors: string[];
}

interface SubstackAccountRow {
  id: string;
  handle: string;
  profileUrl: string | null;
  feedUrl: string | null;
  feedEtag: string | null;
  feedLastModified: string | null;
  newestPostAt: Date | null;
  lastScrapedAt: Date | null;
  raw: unknown;
}

function toDateOrNull(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

async function loadAccount(accountId: string): Promise<SubstackAccountRow | null> {
  const res = await pool.query(
    `select id, handle, profile_url, feed_url, feed_etag, feed_last_modified,
            newest_post_at, last_scraped_at, raw
       from creator_platform_accounts
      where id = $1 and platform = 'substack'
      limit 1`,
    [accountId],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: String(row.id),
    handle: String(row.handle ?? ""),
    profileUrl: row.profile_url ? String(row.profile_url) : null,
    feedUrl: row.feed_url ? String(row.feed_url) : null,
    feedEtag: row.feed_etag ? String(row.feed_etag) : null,
    feedLastModified: row.feed_last_modified ? String(row.feed_last_modified) : null,
    newestPostAt: toDateOrNull(row.newest_post_at),
    lastScrapedAt: toDateOrNull(row.last_scraped_at),
    raw: row.raw,
  };
}

async function loadNewestPostAt(accountId: string): Promise<Date | null> {
  const res = await pool.query(
    "select max(posted_at) as newest from posts where platform = 'substack' and account_id = $1",
    [accountId],
  );
  return toDateOrNull(res.rows[0]?.newest);
}

async function loadSeenPosts(): Promise<{
  ids: Set<string>;
  urls: Set<string>;
}> {
  const res = await pool.query(
    "select platform_post_id, url from posts where platform = 'substack'",
  );
  const ids = new Set<string>();
  const urls = new Set<string>();
  for (const row of res.rows) {
    if (row.platform_post_id) ids.add(String(row.platform_post_id));
    const canonical = canonicalizePostUrl(row.url ? String(row.url) : null);
    if (canonical) urls.add(canonical);
  }
  return { ids, urls };
}

async function updateFeedState(input: {
  accountId: string;
  feedUrl: string | null;
  etag: string | null;
  lastModified: string | null;
  now: Date;
}): Promise<void> {
  await pool.query(
    `update creator_platform_accounts
        set feed_url = coalesce($2, feed_url),
            feed_etag = $3,
            feed_last_modified = $4,
            last_scraped_at = $5,
            updated_at = $5
      where id = $1 and platform = 'substack'`,
    [
      input.accountId,
      input.feedUrl,
      input.etag,
      input.lastModified,
      input.now.toISOString(),
    ],
  );
}

function fetchOptions(deps: SubstackIngestDeps): SubstackFetchOptions {
  return {
    fetchImpl: deps.fetchImpl,
    lookup: deps.lookup,
    timeoutMs: deps.timeoutMs,
    maxBytes: deps.maxBytes,
    maxRedirects: deps.maxRedirects,
  };
}

export async function ingestSubstackTarget(
  target: SubstackIngestTarget,
  deps: SubstackIngestDeps = {},
): Promise<SubstackTargetIngestResult> {
  const now = deps.now ?? new Date();
  const warnings: string[] = [];
  const errors: string[] = [];
  const empty = (ok: boolean, extra: Partial<SubstackTargetIngestResult> = {}): SubstackTargetIngestResult => ({
    ok,
    accountId: target.accountId,
    handle: target.handle,
    items: [],
    entries: 0,
    skippedDuplicates: 0,
    notModified: false,
    warnings,
    errors,
    ...extra,
  });

  const account = await loadAccount(target.accountId);
  if (!account) {
    errors.push(`Substack account for @${target.handle.replace(/^@+/, "")} was not found.`);
    return empty(false);
  }
  const handle = (target.handle || account.handle).trim().replace(/^@+/, "").toLowerCase();
  const parsedInput = parseSubstackInput(
    target.profileUrl || account.profileUrl || handle,
  );
  if (!parsedInput.ok) {
    errors.push(parsedInput.error);
    return empty(false);
  }

  let feedUrl = account.feedUrl ?? parsedInput.target.feedUrl ?? null;
  let resolvedProfileUrl = target.profileUrl || account.profileUrl || parsedInput.target.profileUrl;

  if (!feedUrl && !deps.demo) {
    const resolved = await resolveSubstackFeed(
      target.profileUrl || account.profileUrl || handle,
      fetchOptions(deps),
    );
    if (!resolved.ok) {
      errors.push(resolved.error);
      return empty(false);
    }
    feedUrl = resolved.feedUrl;
    resolvedProfileUrl = resolved.profileUrl || resolvedProfileUrl;
  }

  let feedTitle = target.name || handle;
  let entries: SubstackArticle[] = [];
  let effectiveFeedUrl = feedUrl;
  let etag = account.feedEtag;
  let lastModified = account.feedLastModified;
  let notModified = false;

  if (deps.demo) {
    const demoFeed = buildDemoSubstackFeed({
      handle,
      name: target.name,
      now,
    });
    feedTitle = demoFeed.title || feedTitle;
    entries = demoFeed.articles;
    effectiveFeedUrl = feedUrl ?? demoFeed.articles[0]?.feedUrl ?? null;
  } else {
    if (!feedUrl) {
      errors.push(`No Substack RSS feed URL is stored for @${handle}.`);
      return empty(false);
    }
    const fetched = await fetchSubstackFeed({
      feedUrl,
      etag: account.feedEtag,
      lastModified: account.feedLastModified,
      ...fetchOptions(deps),
    });
    if (!fetched.ok) {
      errors.push(fetched.error);
      return empty(false);
    }
    effectiveFeedUrl = fetched.finalUrl || feedUrl;
    etag = fetched.etag;
    lastModified = fetched.lastModified;
    if (fetched.notModified) {
      notModified = true;
      await updateFeedState({
        accountId: account.id,
        feedUrl: effectiveFeedUrl,
        etag,
        lastModified,
        now,
      }).catch(() => undefined);
      return empty(true, { notModified: true });
    }
    feedTitle = fetched.title || feedTitle;
    entries = fetched.entries;
  }

  const newestStoredAt = account.newestPostAt ?? (await loadNewestPostAt(account.id));
  const seen = await loadSeenPosts();
  const maxItems = Math.max(
    1,
    Math.min(
      SUBSTACK_FREE_RSS_BACKFILL_LIMIT,
      Math.floor(target.maxItems && target.maxItems > 0 ? target.maxItems : SUBSTACK_FREE_RSS_BACKFILL_LIMIT),
    ),
  );
  const ordered = [...entries].sort(
    (a, b) => new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime(),
  );

  let skippedDuplicates = 0;
  const adapter = getAdapter("substack");
  const items: NormalizedDatasetItem[] = [];

  for (const article of ordered) {
    if (items.length >= maxItems) break;
    const canonicalUrl = canonicalizePostUrl(article.url);
    if (seen.ids.has(article.guid) || (canonicalUrl && seen.urls.has(canonicalUrl))) {
      skippedDuplicates += 1;
      continue;
    }
    const postedAt = new Date(article.postedAt);
    if (
      newestStoredAt &&
      !Number.isNaN(postedAt.getTime()) &&
      postedAt.getTime() < newestStoredAt.getTime()
    ) {
      skippedDuplicates += 1;
      continue;
    }
    const raw = substackArticleToRaw(article, {
      handle,
      publicationName: feedTitle,
      feedUrl: effectiveFeedUrl,
      siteUrl: resolvedProfileUrl,
    });
    const normalized = adapter.normalizeDatasetItem(raw, {
      platform: "substack",
      actor: adapter.metadata.actor,
      workspaceId: "",
      asOf: now,
    });
    if (!normalized) {
      warnings.push(`Could not normalize Substack article ${article.guid || article.url}`);
      continue;
    }
    seen.ids.add(normalized.post.platformPostId);
    if (canonicalUrl) seen.urls.add(canonicalUrl);
    items.push(normalized);
  }

  if (!deps.demo) {
    await updateFeedState({
      accountId: account.id,
      feedUrl: effectiveFeedUrl,
      etag,
      lastModified,
      now,
    }).catch(() => undefined);
  } else if (effectiveFeedUrl && !account.feedUrl) {
    await pool
      .query(
        `update creator_platform_accounts
            set feed_url = $2, last_scraped_at = $3, updated_at = $3
          where id = $1 and platform = 'substack'`,
        [account.id, effectiveFeedUrl, now.toISOString()],
      )
      .catch(() => undefined);
  } else {
    await pool
      .query(
        `update creator_platform_accounts
            set last_scraped_at = $2, updated_at = $2
          where id = $1 and platform = 'substack'`,
        [account.id, now.toISOString()],
      )
      .catch(() => undefined);
  }

  return {
    ok: true,
    accountId: account.id,
    handle,
    items,
    entries: entries.length,
    skippedDuplicates,
    notModified,
    warnings,
    errors,
  };
}
