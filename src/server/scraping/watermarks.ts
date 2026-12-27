import { pool } from "@/lib/db";
import { computeAccountSince } from "@/lib/scraping/watermark";

export interface AccountWatermarkState {
  accountId: string;
  newestPostAt: Date | null;
  newestPostId: string | null;
  lastScrapedAt: Date | null;
  hasPosts: boolean;
  since: Date | undefined;
  seenPostIds: Set<string>;
}

function asDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

export async function loadAccountWatermarks(
  accountIds: string[],
): Promise<Map<string, AccountWatermarkState>> {
  const unique = Array.from(new Set((accountIds ?? []).filter(Boolean)));
  const map = new Map<string, AccountWatermarkState>();
  if (!unique.length) return map;

  const [accountsRes, postsRes] = await Promise.all([
    pool.query(
      `select a.id,
              a.newest_post_at,
              a.newest_post_id,
              a.last_scraped_at,
              (select max(p.posted_at) from posts p where p.account_id = a.id) as max_posted_at,
              (select p.id from posts p where p.account_id = a.id order by p.posted_at desc, p.id desc limit 1) as max_posted_id,
              exists(select 1 from posts p where p.account_id = a.id) as has_posts
         from creator_platform_accounts a
        where a.id = any($1::text[])`,
      [unique],
    ),
    pool.query(
      `select account_id, platform_post_id
         from posts
        where account_id = any($1::text[])`,
      [unique],
    ),
  ]);

  const seenByAccount = new Map<string, Set<string>>();
  for (const row of postsRes.rows) {
    if (!row.account_id || !row.platform_post_id) continue;
    const key = String(row.account_id);
    let set = seenByAccount.get(key);
    if (!set) {
      set = new Set<string>();
      seenByAccount.set(key, set);
    }
    set.add(String(row.platform_post_id));
  }

  for (const row of accountsRes.rows) {
    const accountId = String(row.id);
    const storedNewestAt = asDate(row.newest_post_at);
    const maxPostedAt = asDate(row.max_posted_at);
    const newestPostAt = storedNewestAt ?? maxPostedAt;
    const storedNewestId = row.newest_post_id ? String(row.newest_post_id) : null;
    const newestPostId = storedNewestId ?? (row.max_posted_id ? String(row.max_posted_id) : null);
    const lastScrapedAt = asDate(row.last_scraped_at);
    const hasPosts = Boolean(row.has_posts);
    const seenPostIds = seenByAccount.get(accountId) ?? new Set<string>();
    if (!storedNewestAt && newestPostAt) {
      await pool
        .query(
          `update creator_platform_accounts
              set newest_post_at = coalesce(newest_post_at, $2::timestamptz),
                  newest_post_id = coalesce(newest_post_id, $3)
            where id = $1`,
          [accountId, newestPostAt.toISOString(), newestPostId],
        )
        .catch(() => undefined);
    }
    map.set(accountId, {
      accountId,
      newestPostAt,
      newestPostId,
      lastScrapedAt,
      hasPosts,
      since: computeAccountSince({ newestPostAt, lastScrapedAt, hasPosts }),
      seenPostIds,
    });
  }
  return map;
}
