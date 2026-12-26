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

interface TouchedAccountMeta {
  followers: number | null;
  postsCount: number | null;
  verified: boolean;
  platformUserId: string | null;
  avatarUrl: string | null;
  name: string | null;
  bio: string | null;
  profileUrl: string | null;
  handle: string;
}

function cleanMetadataText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function cleanMetadataNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return n;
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
    `select id, creator_id, handle from creator_platform_accounts
      where platform = $1 and lower(handle) = lower($2)
      order by created_at asc, id asc
      limit 1`,
    [platform, handle],
  );
  if (existing.rows[0]) {
    return {
      accountId: String(existing.rows[0].id),
      creatorId: String(existing.rows[0].creator_id),
      handle: cleanHandle(String(existing.rows[0].handle ?? handle)),
    };
  }

  let creatorRes = await client.query(
    "select id from creators where lower(handle) = lower($1) order by created_at asc, id asc limit 1",
    [handle],
  );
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
    `select id, creator_id, handle from creator_platform_accounts
      where platform = $1 and lower(handle) = lower($2)
      order by created_at asc, id asc
      limit 1`,
    [platform, handle],
  );
  if (!accountRes.rows[0]) return null;
  return {
    accountId: String(accountRes.rows[0].id),
    creatorId: String(accountRes.rows[0].creator_id),
    handle: cleanHandle(String(accountRes.rows[0].handle ?? handle)),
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
  const touchedAccounts = new Map<string, TouchedAccountMeta>();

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
    const title = cleanMetadataText(item.post.title);
    const thumbnailUrl = cleanMetadataText(item.post.thumbnailUrl);
    const durationSeconds = cleanMetadataNumber(item.post.durationSeconds);
    const allowedMediaKinds = new Set(["video", "short", "image", "carousel", "text"]);
    const mediaKind =
      typeof item.post.mediaKind === "string" && allowedMediaKinds.has(item.post.mediaKind)
        ? item.post.mediaKind
        : null;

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
                raw = coalesce($14::jsonb, raw),
                title = coalesce($16, title),
                thumbnail_url = coalesce($17, thumbnail_url),
                duration_seconds = coalesce($18, duration_seconds),
                media_kind = coalesce($19, media_kind)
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
          title,
          thumbnailUrl,
          durationSeconds,
          mediaKind,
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
            reposts, quotes, bookmarks, shares, saves, raw, origin, collected_by_instance_id,
            title, thumbnail_url, duration_seconds, media_kind, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $13,
                 $14, $15, $16, $17, $18, $19, $20, $21, $22::jsonb, 'local', $23,
                 $24, $25, $26, $27, $13)`,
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
          title,
          thumbnailUrl,
          durationSeconds,
          mediaKind,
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
      const current: TouchedAccountMeta = touchedAccounts.get(account.accountId) ?? {
        followers: null,
        postsCount: null,
        verified: false,
        platformUserId: null,
        avatarUrl: null,
        name: null,
        bio: null,
        profileUrl: null,
        handle: account.handle,
      };
      const followers = cleanMetadataNumber(item.creator.followers ?? item.account.followers);
      if (
        followers !== null &&
        (current.followers === null || followers > current.followers)
      ) {
        current.followers = Math.max(0, Math.round(followers));
      }
      const postsCount = cleanMetadataNumber(item.account.postsCount);
      if (postsCount !== null && postsCount > 0 && (current.postsCount === null || postsCount > current.postsCount)) {
        current.postsCount = Math.round(postsCount);
      }
      if (item.account.verified === true || item.creator.verified === true) {
        current.verified = true;
      }
      const platformUserId = cleanMetadataText(item.account.platformUserId);
      if (
        platformUserId &&
        (!current.platformUserId ||
          current.platformUserId.toLowerCase() === current.handle.toLowerCase())
      ) {
        current.platformUserId = platformUserId;
      }
      const name = cleanMetadataText(item.creator.name);
      if (name) current.name = name;
      const bio = cleanMetadataText(item.creator.bio);
      if (bio) current.bio = bio;
      const avatarUrl = cleanMetadataText(item.creator.avatarUrl);
      if (avatarUrl) current.avatarUrl = avatarUrl;
      const profileUrl =
        cleanMetadataText(item.account.profileUrl) ?? cleanMetadataText(item.creator.profileUrl);
      if (profileUrl && !current.profileUrl) current.profileUrl = profileUrl;
      touchedAccounts.set(account.accountId, current);
    }

    result.scanned += 1;
    const bucket = result.byPlatform[platform] ?? { scanned: 0, created: 0 };
    bucket.scanned += 1;
    if (isNew) bucket.created += 1;
    result.byPlatform[platform] = bucket;
  }

  for (const [accountId, meta] of touchedAccounts) {
    const nowIso = now.toISOString();
    await client.query(
      `update creator_platform_accounts
          set last_scraped_at = $1,
              followers = case when $2::int is not null and $2::int > 0 then $2::int else followers end,
              posts_count = case when $3::int is not null and $3::int > 0 then $3::int else posts_count end,
              verified = verified or $4::boolean,
              platform_user_id = case
                when btrim(coalesce($5, '')) <> ''
                 and (
                   platform_user_id is null
                   or btrim(platform_user_id) = ''
                   or lower(btrim(platform_user_id)) = lower(handle)
                   or lower(btrim(platform_user_id)) = lower($6)
                 )
                then $5
                else platform_user_id
              end,
              profile_url = case
                when (profile_url is null or btrim(profile_url) = '')
                 and btrim(coalesce($7, '')) <> ''
                then $7
                else profile_url
              end,
              updated_at = $1
        where id = $8`,
      [
        nowIso,
        meta.followers,
        meta.postsCount,
        meta.verified,
        meta.platformUserId,
        meta.handle,
        meta.profileUrl,
        accountId,
      ],
    );
    await client.query(
      `update creators c
          set avatar_url = case
                when btrim(coalesce($2, '')) <> '' then $2
                else c.avatar_url
              end,
              name = case
                when btrim(coalesce($3, '')) <> ''
                 and (
                   btrim(coalesce(c.name, '')) = ''
                   or lower(btrim(c.name)) = lower(c.handle)
                   or lower(btrim(c.name)) = lower($4)
                 )
                then $3
                else c.name
              end,
              bio = case
                when btrim(coalesce($5, '')) <> ''
                 and (c.bio is null or btrim(c.bio) = '')
                then $5
                else c.bio
              end,
              updated_at = $1
        where c.id = (select creator_id from creator_platform_accounts where id = $6)`,
      [nowIso, meta.avatarUrl, meta.name, meta.handle, meta.bio, accountId],
    );
  }

  return result;
}
