import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { NormalizedDatasetItem, Platform } from "@/lib/adapters/types";
import { env } from "@/lib/env";
import { sha256Hex } from "@/lib/crypto";

export interface UpsertResult {
  scanned: number;
  created: number;
  updated: number;
  warnings: number;
  byPlatform: Record<string, { scanned: number; created: number }>;
}

interface AccountRef {
  accountId: string;
  creatorId: string;
  handle: string;
}

function cleanHandle(handle: string): string {
  return (handle || "").trim().replace(/^@+/, "");
}

async function resolveAccount(
  client: PoolClient,
  platform: Platform,
  item: NormalizedDatasetItem,
  now: Date,
): Promise<AccountRef | null> {
  const handle = cleanHandle(item.creator.handle || item.account.handle);
  if (!handle) return null;

  const existing = await client.query(
    "select id, creator_id from creator_platform_accounts where platform = $1 and handle = $2 limit 1",
    [platform, handle],
  );
  if (existing.rows[0]) {
    return {
      accountId: String(existing.rows[0].id),
      creatorId: String(existing.rows[0].creator_id),
      handle,
    };
  }

  let creatorRes = await client.query("select id from creators where handle = $1 limit 1", [handle]);
  if (!creatorRes.rows[0]) {
    const deterministicId = `cr-${platform}-${sha256Hex(handle).slice(0, 10)}`;
    await client.query(
      `insert into creators (id, name, handle, bio, avatar_url, type, origin, created_at, updated_at)
       values ($1, $2, $3, $4, $5, 'Founder', 'local', $6, $6)
       on conflict (handle) do nothing`,
      [
        deterministicId,
        item.creator.name || handle,
        handle,
        item.creator.bio ?? "",
        item.creator.avatarUrl ?? null,
        now.toISOString(),
      ],
    );
    creatorRes = await client.query("select id from creators where handle = $1 limit 1", [handle]);
  }
  const creatorId = creatorRes.rows[0] ? String(creatorRes.rows[0].id) : `cr-${platform}-${sha256Hex(handle).slice(0, 10)}`;

  const deterministicAccountId = `acc-${platform}-${sha256Hex(handle).slice(0, 10)}`;
  await client.query(
    `insert into creator_platform_accounts
       (id, creator_id, platform, platform_user_id, handle, profile_url, followers, posts_count,
        verified, last_scraped_at, created_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $10)
     on conflict (platform, handle) do nothing`,
    [
      deterministicAccountId,
      creatorId,
      platform,
      item.account.platformUserId ?? handle,
      handle,
      item.account.profileUrl ?? item.creator.profileUrl ?? null,
      item.creator.followers ?? item.account.followers ?? 0,
      item.account.postsCount ?? 0,
      Boolean(item.account.verified ?? item.creator.verified),
      now.toISOString(),
    ],
  );
  const accountRes = await client.query(
    "select id, creator_id from creator_platform_accounts where platform = $1 and handle = $2 limit 1",
    [platform, handle],
  );
  if (!accountRes.rows[0]) return null;
  return {
    accountId: String(accountRes.rows[0].id),
    creatorId: String(accountRes.rows[0].creator_id),
    handle,
  };
}

function pickCounters(item: NormalizedDatasetItem) {
  const m = item.metrics;
  const p = item.post;
  return {
    views: m.views ?? p.views ?? null,
    likes: m.likes ?? p.likes ?? null,
    replies: m.replies ?? m.comments ?? p.replies ?? p.comments ?? null,
    reposts: m.reposts ?? p.reposts ?? null,
    quotes: m.quotes ?? p.quotes ?? null,
    bookmarks: m.bookmarks ?? p.bookmarks ?? null,
    shares: m.shares ?? p.shares ?? null,
    saves: m.saves ?? p.saves ?? null,
  };
}

/**
 * Upsert normalized adapter rows into posts + append a post_metrics snapshot.
 * Must run inside a DB transaction (`client` is a connected PoolClient in BEGIN).
 */
export async function upsertNormalizedItems(
  client: PoolClient,
  params: {
    workspaceId: string;
    runId: string;
    items: NormalizedDatasetItem[];
    now: Date;
  },
): Promise<UpsertResult> {
  const { runId, items, now } = params;
  const result: UpsertResult = { scanned: 0, created: 0, updated: 0, warnings: 0, byPlatform: {} };
  const touchedAccounts = new Map<string, { followers: number | null }>();

  for (const item of items) {
    const platform = item.post.platform;
    const platformPostId = item.post.platformPostId;
    if (!platformPostId) continue;
    result.warnings += item.warnings?.length ?? 0;

    const account = await resolveAccount(client, platform, item, now);
    const counters = pickCounters(item);
    const postedAt = new Date(item.post.postedAt);
    const safePostedAt = Number.isNaN(postedAt.getTime()) ? now : postedAt;
    const mediaJson = item.post.media === undefined || item.post.media === null ? null : JSON.stringify(item.post.media);
    const rawJson = item.post.raw === undefined || item.post.raw === null ? null : JSON.stringify(item.post.raw);

    const existing = await client.query(
      "select id from posts where platform = $1 and platform_post_id = $2 limit 1",
      [platform, platformPostId],
    );

    let postId: string;
    let isNew = false;

    if (existing.rows[0]) {
      postId = String(existing.rows[0].id);
      await client.query(
        `update posts
            set url = coalesce($1, url),
                kind = $2,
                text = case when $3 <> '' then $3 else text end,
                media = coalesce($4::jsonb, media),
                views = coalesce($5, views),
                likes = coalesce($6, likes),
                replies = coalesce($7, replies),
                reposts = coalesce($8, reposts),
                quotes = coalesce($9, quotes),
                bookmarks = coalesce($10, bookmarks),
                shares = coalesce($11, shares),
                saves = coalesce($12, saves),
                last_seen_at = $13,
                raw = coalesce($14::jsonb, raw)
          where id = $15`,
        [
          item.post.url ?? null,
          item.post.kind ?? "post",
          item.post.text ?? "",
          mediaJson,
          counters.views,
          counters.likes,
          counters.replies,
          counters.reposts,
          counters.quotes,
          counters.bookmarks,
          counters.shares,
          counters.saves,
          now.toISOString(),
          rawJson,
          postId,
        ],
      );
      result.updated += 1;
    } else {
      isNew = true;
      postId = `p-${randomUUID()}`;
      await client.query(
        `insert into posts
           (id, creator_id, account_id, platform, platform_post_id, url, kind, creator_name, text,
            language, media, posted_at, first_seen_at, last_seen_at, views, likes, replies,
            reposts, quotes, bookmarks, shares, saves, raw, origin, collected_by_instance_id, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $13,
                 $14, $15, $16, $17, $18, $19, $20, $21, $22::jsonb, 'local', $23, $13)`,
        [
          postId,
          account?.creatorId ?? null,
          account?.accountId ?? null,
          platform,
          platformPostId,
          item.post.url ?? null,
          item.post.kind ?? "post",
          item.creator.name ?? account?.handle ?? null,
          item.post.text ?? "",
          item.post.language ?? null,
          mediaJson,
          safePostedAt.toISOString(),
          now.toISOString(),
          counters.views,
          counters.likes,
          counters.replies,
          counters.reposts,
          counters.quotes,
          counters.bookmarks,
          counters.shares,
          counters.saves,
          rawJson,
          env.OPENEDEN_INSTANCE_ID,
        ],
      );
      result.created += 1;
    }

    await client.query(
      `insert into post_metrics
         (id, post_id, captured_at, views, likes, replies, reposts, quotes, bookmarks, shares, saves, source, scrape_run_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'scrape', $12)`,
      [
        `pm-${randomUUID()}`,
        postId,
        now.toISOString(),
        counters.views,
        counters.likes,
        counters.replies,
        counters.reposts,
        counters.quotes,
        counters.bookmarks,
        counters.shares,
        counters.saves,
        runId,
      ],
    );

    if (account) {
      const followers = item.creator.followers ?? item.account.followers ?? null;
      const existingTouch = touchedAccounts.get(account.accountId);
      if (!existingTouch || (followers !== null && existingTouch.followers === null)) {
        touchedAccounts.set(account.accountId, { followers });
      }
    }

    result.scanned += 1;
    const bucket = result.byPlatform[platform] ?? { scanned: 0, created: 0 };
    bucket.scanned += 1;
    if (isNew) bucket.created += 1;
    result.byPlatform[platform] = bucket;
  }

  for (const [accountId, meta] of touchedAccounts) {
    await client.query(
      `update creator_platform_accounts
          set last_scraped_at = $1,
              followers = case when $2::int is not null and $2::int > 0 then $2::int else followers end,
              updated_at = $1
        where id = $3`,
      [now.toISOString(), meta.followers === null ? null : Math.round(meta.followers), accountId],
    );
  }

  return result;
}
