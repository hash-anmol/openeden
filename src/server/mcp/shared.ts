import { pool } from "@/lib/db";
import { isDemoMode } from "@/lib/env";
import {
  detectPlatformFromInput,
  looksLikeProfileUrl,
  normalizeCreatorHandle,
  normalizePlatform,
} from "@/lib/creators/handle";
import { DEFAULT_RULES, type OutlierRules } from "@/lib/scoring";
import { mergeOutlierRules } from "@/server/settings/rules";

export interface WorkspaceRuntime {
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  workspaceDemoMode: boolean;
  instanceDemoMode: boolean;
  demoMode: boolean;
  rules: OutlierRules;
  settingsFound: boolean;
}

export async function loadWorkspaceRuntime(workspaceId: string): Promise<WorkspaceRuntime> {
  const result = await pool.query<{
    name: string | null;
    slug: string | null;
    demo_mode: boolean | null;
    outlier_rules: unknown;
  }>(
    `select w.name, w.slug, ws.demo_mode, ws.outlier_rules
       from workspaces w
       left join workspace_settings ws on ws.workspace_id = w.id
      where w.id = $1
      limit 1`,
    [workspaceId],
  );
  const row = result.rows[0];
  const workspaceDemoMode = Boolean(row?.demo_mode);
  const instanceDemoMode = isDemoMode();
  return {
    workspaceId,
    workspaceName: row?.name ?? workspaceId,
    workspaceSlug: row?.slug ?? workspaceId,
    workspaceDemoMode,
    instanceDemoMode,
    demoMode: workspaceDemoMode || instanceDemoMode,
    rules: mergeOutlierRules(row?.outlier_rules ?? DEFAULT_RULES),
    settingsFound: Boolean(row && row.demo_mode !== null),
  };
}

export function toIso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function toNum(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

export function toInt(value: unknown): number | null {
  const num = toNum(value);
  return num === null ? null : Math.round(num);
}

export interface CreatorRow {
  id: string;
  name: string;
  handle: string;
  bio: string;
  type: string;
  avatar_url: string | null;
  origin: string;
  profile_snapshot: unknown;
}

export interface AccountRow {
  id: string;
  creator_id: string;
  platform: string;
  platform_user_id: string | null;
  handle: string;
  profile_url: string | null;
  followers: number;
  posts_count: number;
  verified: boolean;
  location: string | null;
  joined: string | null;
  median_views: number | null;
  max_views: number | null;
  last_scraped_at: Date | string | null;
  enabled: boolean;
  frequency: string;
  max_posts: number;
  include_replies: boolean;
  include_reposts: boolean;
  exclude_from_feed: boolean;
  baseline: string;
}

export interface ResolvedCreator {
  creator: CreatorRow;
  accounts: AccountRow[];
}

export async function loadCreatorAccounts(creatorId: string): Promise<AccountRow[]> {
  const result = await pool.query<AccountRow>(
    `select id, creator_id, platform, platform_user_id, handle, profile_url,
            followers, posts_count, verified, location, joined, median_views,
            max_views, last_scraped_at, enabled, frequency, max_posts,
            include_replies, include_reposts, exclude_from_feed, baseline
       from creator_platform_accounts
      where creator_id = $1
      order by case when platform = 'x' then 0 else 1 end, enabled desc, created_at asc, id asc`,
    [creatorId],
  );
  return result.rows;
}

export async function resolveCreatorRef(
  ref: string,
  options: { platform?: string | null } = {},
): Promise<ResolvedCreator | null> {
  const raw = ref.trim();
  if (!raw) return null;

  const byId = await pool.query<CreatorRow>(
    `select id, name, handle, bio, type, avatar_url, origin, profile_snapshot
       from creators
      where id = $1
      limit 1`,
    [raw],
  );
  let creator = byId.rows[0];

  if (!creator) {
    let platformHint = normalizePlatform(options.platform);
    let candidate = raw.replace(/^@+/, "").trim().toLowerCase();
    if (looksLikeProfileUrl(raw)) {
      platformHint = platformHint ?? detectPlatformFromInput(raw);
      if (platformHint) {
        const parsed = normalizeCreatorHandle(platformHint, raw);
        if (parsed.ok) candidate = parsed.handle;
      }
    }
    if (candidate) {
      const handleMatch = await pool.query<CreatorRow>(
        `select id, name, handle, bio, type, avatar_url, origin, profile_snapshot
           from creators
          where lower(handle) = $1
          limit 1`,
        [candidate],
      );
      creator = handleMatch.rows[0];
      if (!creator) {
        const accountMatch = await pool.query<{ creator_id: string }>(
          `select creator_id
             from creator_platform_accounts
            where lower(handle) = $1
              and ($2::text is null or platform = $2)
            order by case when platform = 'x' then 0 else 1 end, created_at asc, id asc
            limit 1`,
          [candidate, platformHint],
        );
        if (accountMatch.rows[0]) {
          const found = await pool.query<CreatorRow>(
            `select id, name, handle, bio, type, avatar_url, origin, profile_snapshot
               from creators
              where id = $1
              limit 1`,
            [accountMatch.rows[0].creator_id],
          );
          creator = found.rows[0];
        }
      }
    }
  }

  if (!creator) return null;
  const accounts = await loadCreatorAccounts(creator.id);
  if (!accounts.length) return null;
  return { creator, accounts };
}

export async function isCreatorTrackedInWorkspace(
  workspaceId: string,
  creatorId: string,
): Promise<boolean> {
  const result = await pool.query(
    `select 1
       from tracking_configs tc
       join creator_platform_accounts a on a.id = tc.account_id
      where tc.workspace_id = $1 and a.creator_id = $2
      limit 1`,
    [workspaceId, creatorId],
  );
  return (result.rowCount ?? 0) > 0;
}
