import { pool } from "@/lib/db";
import { env, isDemoMode } from "@/lib/env";
import { encryptSecret, decryptSecret } from "@/lib/crypto";
import { isSupportedPlatformActor, PLATFORM_ORDER, PLATFORMS, type Platform } from "@/lib/adapters/registry";
import { getApifyClient } from "@/lib/apify/client";
import {
  buildRunPlan,
  mergeActorOverrides,
  normalizeActorOverrides,
  normalizeScrapeCaps,
  type PlanConfigInput,
  type RunPlan,
  type ScrapeCaps,
} from "@/lib/scraping/run-plan";
import type { ScrapeKind } from "@/lib/scraping/types";
import {
  DEFAULT_BUDGET_CAP_USD,
  DEFAULT_CACHE_DEDUP_TTL_HOURS,
  MAX_BUDGET_CAP_USD,
  MIN_BUDGET_CAP_USD,
} from "@/lib/scraping/constants";
import type {
  LibrarySummary,
  PublicConnection,
  TestConnectionResponse,
} from "@/lib/scraping/types";
import { ValidationError, NotFoundError } from "./errors";
import { mapConnectionRow, maskKey, type ConnectionRow } from "./mappers";

export interface WorkspaceSettingsRecord {
  workspaceId: string;
  timezone: string;
  dailyTime: string;
  maxPostsPerRun: number;
  budgetCapUsd: number;
  defaultIncludeReplies: boolean;
  defaultIncludeReposts: boolean;
  demoMode: boolean;
  contributorOptIn: boolean;
  actorChoices: Record<string, { actor?: string; enabled?: boolean }>;
  scrapeCaps: ScrapeCaps;
  dailyBudgetCapUsd: number | null;
  scrapingPaused: boolean;
  scrapingPausedAt: string | null;
  scrapingPauseReason: string | null;
  cacheDedupTtlHours: number;
}

export function validateApifyTokenFormat(token: string): string | null {
  const value = (token || "").trim();
  if (!value) return "Apify token is required";
  if (value.length < 15) return "Apify token looks too short (expected apify_api_…)";
  if (!value.startsWith("apify_api_")) return "Apify token must start with apify_api_";
  return null;
}

function parseOptionalNumeric(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function mapSettingsRow(row: Record<string, unknown>): WorkspaceSettingsRecord {
  const rawTtl = Number(row.cache_dedup_ttl_hours);
  return {
    workspaceId: String(row.workspace_id),
    timezone: String(row.timezone ?? "UTC"),
    dailyTime: String(row.daily_time ?? "06:00"),
    maxPostsPerRun: Number(row.max_posts_per_run ?? 200),
    budgetCapUsd: Number(row.budget_cap_usd ?? DEFAULT_BUDGET_CAP_USD),
    defaultIncludeReplies: Boolean(row.default_include_replies),
    defaultIncludeReposts: Boolean(row.default_include_reposts),
    demoMode: Boolean(row.demo_mode),
    contributorOptIn: Boolean(row.contributor_opt_in),
    actorChoices: normalizeActorOverrides(row.actor_choices),
    scrapeCaps: normalizeScrapeCaps(row.scrape_caps),
    dailyBudgetCapUsd: parseOptionalNumeric(row.daily_budget_cap_usd),
    scrapingPaused: Boolean(row.scraping_paused),
    scrapingPausedAt: row.scraping_paused_at
      ? new Date(String(row.scraping_paused_at)).toISOString()
      : null,
    scrapingPauseReason: row.scraping_pause_reason ? String(row.scraping_pause_reason) : null,
    cacheDedupTtlHours: Number.isFinite(rawTtl)
      ? Math.max(0, Math.min(720, Math.floor(rawTtl)))
      : DEFAULT_CACHE_DEDUP_TTL_HOURS,
  };
}

export async function getWorkspaceSettingsRecord(
  workspaceId: string,
): Promise<WorkspaceSettingsRecord | null> {
  const res = await pool.query("select * from workspace_settings where workspace_id = $1 limit 1", [
    workspaceId,
  ]);
  const row = res.rows[0];
  if (!row) return null;
  return mapSettingsRow(row);
}

export async function ensureConnection(workspaceId: string): Promise<{
  connection: ConnectionRow;
  settings: WorkspaceSettingsRecord;
}> {
  const settings = await getWorkspaceSettingsRecord(workspaceId);
  if (!settings) throw new NotFoundError("Workspace settings not found");

  let res = await pool.query(
    `select * from provider_connections
      where workspace_id = $1 and provider = 'apify'
      order by priority asc, created_at asc, id asc
      limit 1`,
    [workspaceId],
  );
  if (!res.rows[0]) {
    const demo = settings.demoMode || isDemoMode();
    await pool.query(
      `insert into provider_connections
         (id, workspace_id, provider, label, status, last4, key_version, budget_cap_usd, actor_config, tested_at, created_at, updated_at)
       values ($1, $2, 'apify', 'Apify', $3, null, 1, $4, $5::jsonb, null, now(), now())
       on conflict (id) do nothing`,
      [
        `conn-${workspaceId}-apify`,
        workspaceId,
        demo ? "demo" : "connected",
        (settings.budgetCapUsd ?? DEFAULT_BUDGET_CAP_USD).toFixed(4),
        JSON.stringify(settings.actorChoices ?? {}),
      ],
    );
    res = await pool.query(
      `select * from provider_connections
        where workspace_id = $1 and provider = 'apify'
        order by priority asc, created_at asc, id asc
        limit 1`,
      [workspaceId],
    );
  }
  if (!res.rows[0]) throw new Error("Could not load provider connection");
  return { connection: mapConnectionRow(res.rows[0]), settings };
}

export function toPublicConnection(conn: ConnectionRow): PublicConnection {
  return {
    id: conn.id,
    provider: conn.provider,
    label: conn.label,
    status: conn.status,
    last4: conn.last4,
    maskedKey: maskKey(conn.last4),
    hasKey: Boolean(conn.secretCiphertext),
    budgetCapUsd: conn.budgetCapUsd,
    testedAt: conn.testedAt,
    actorConfig: normalizeActorOverrides(conn.actorConfig),
    updatedAt: conn.updatedAt,
  };
}

export async function getPublicConnection(workspaceId: string): Promise<PublicConnection> {
  const { connection } = await ensureConnection(workspaceId);
  return toPublicConnection(connection);
}

export async function getResolvedActorConfig(
  workspaceId: string,
): Promise<Record<string, { actor?: string; enabled?: boolean }>> {
  const { connection, settings } = await ensureConnection(workspaceId);
  return mergeActorOverrides(connection.actorConfig, settings.actorChoices);
}

export async function loadPlanConfigs(workspaceId: string): Promise<PlanConfigInput[]> {
  const res = await pool.query(
    `select tc.id as config_id, tc.account_id, tc.platform, tc.target_handle, tc.max_items, tc.enabled,
            tc.last_run_at, tc.next_run_at,
            a.creator_id, a.handle as account_handle, a.followers, a.median_views,
            a.enabled as account_enabled, a.include_reposts, a.profile_url,
            c.name as creator_name, c.bio, c.avatar_url
       from tracking_configs tc
       left join creator_platform_accounts a on a.id = tc.account_id
       left join creators c on c.id = a.creator_id
      where tc.workspace_id = $1
      order by tc.created_at asc, tc.id asc`,
    [workspaceId],
  );
  return res.rows.map((row) => {
    const hasAccount = Boolean(row.account_handle);
    const accountEnabled =
      row.account_enabled === null || row.account_enabled === undefined
        ? true
        : Boolean(row.account_enabled);
    return {
      configId: String(row.config_id),
      accountId: hasAccount ? String(row.account_id) : "",
      creatorId: row.creator_id ? String(row.creator_id) : null,
      platform: String(row.platform),
      handle: String(row.account_handle ?? row.target_handle ?? ""),
      name: String(row.creator_name ?? row.account_handle ?? ""),
      bio: row.bio ? String(row.bio) : null,
      avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
      followers: Number(row.followers ?? 0),
      medianViews: row.median_views === null || row.median_views === undefined ? null : Number(row.median_views),
      maxItems: Number(row.max_items ?? 200),
      enabled: Boolean(row.enabled) && accountEnabled && Boolean(row.account_id),
      includeReposts: Boolean(row.include_reposts),
      profileUrl: row.profile_url ? String(row.profile_url) : null,
      lastRunAt: row.last_run_at ? new Date(String(row.last_run_at)) : null,
      nextRunAt: row.next_run_at ? new Date(String(row.next_run_at)) : null,
    };
  });
}

export async function buildWorkspaceRunPlan(
  workspaceId: string,
  scope: {
    targetConfigIds?: string[] | null;
    dueOnly?: boolean | null;
    platforms?: string[] | null;
    scrapeKind?: ScrapeKind | null;
    now?: Date;
  } = {},
): Promise<{
  plan: RunPlan;
  settings: WorkspaceSettingsRecord;
  connection: ConnectionRow;
  overrides: Record<string, { actor?: string; enabled?: boolean }>;
}> {
  const { connection, settings } = await ensureConnection(workspaceId);
  const configs = await loadPlanConfigs(workspaceId);
  const overrides = mergeActorOverrides(connection.actorConfig, settings.actorChoices);
  const plan = buildRunPlan({
    configs,
    overrides,
    defaultMaxItems: settings.maxPostsPerRun,
    targetConfigIds: scope.targetConfigIds ?? undefined,
    dueOnly: scope.dueOnly ?? undefined,
    platforms: scope.platforms ?? undefined,
    scrapeKind: scope.scrapeKind ?? undefined,
    now: scope.now,
    caps: settings.scrapeCaps,
  });
  return { plan, settings, connection, overrides };
}

function validateBudgetCapValue(value: number): number {
  if (!Number.isFinite(value)) throw new ValidationError("Budget cap must be a number");
  if (value < MIN_BUDGET_CAP_USD || value > MAX_BUDGET_CAP_USD) {
    throw new ValidationError(
      `Budget cap must be between $${MIN_BUDGET_CAP_USD} and $${MAX_BUDGET_CAP_USD}.`,
    );
  }
  return Math.round(value * 100) / 100;
}

export async function updateConnectionSettings(input: {
  workspaceId: string;
  token?: string;
  budgetCapUsd?: number;
  label?: string;
}): Promise<PublicConnection> {
  const { connection, settings } = await ensureConnection(input.workspaceId);
  const hasToken = typeof input.token === "string" && input.token.trim().length > 0;
  const hasCap = typeof input.budgetCapUsd === "number";
  if (!hasToken && !hasCap && !input.label) {
    throw new ValidationError("Provide a token, budget cap or label to update.");
  }

  let tokenValue: string | null = null;
  if (hasToken) {
    const trimmed = (input.token as string).trim();
    const formatError = validateApifyTokenFormat(trimmed);
    if (formatError) throw new ValidationError(formatError);
    const demoToken =
      trimmed.startsWith("apify_api_demo_") || settings.demoMode || isDemoMode() || connection.status === "demo";
    if (!demoToken) {
      const result = await getApifyClient({ demoMode: false, token: trimmed }).testConnection(trimmed);
      if (!result.ok) {
        throw new ValidationError(result.error ?? "Apify rejected the token");
      }
    }
    tokenValue = trimmed;
  }

  const cap = hasCap ? validateBudgetCapValue(input.budgetCapUsd as number) : null;
  const nextBudget = cap ?? connection.budgetCapUsd;
  const nextLabel = input.label?.trim() || connection.label;
  const now = new Date();

  let ciphertext = connection.secretCiphertext;
  let keyVersion = connection.keyVersion;
  let last4 = connection.last4;
  let status = connection.status;
  let testedAt = connection.testedAt;

  if (tokenValue) {
    const encrypted = encryptSecret(tokenValue, {
      workspaceId: input.workspaceId,
      connectionId: connection.id,
      provider: connection.provider,
      masterKey: env.OPENEDEN_MASTER_KEY,
    });
    ciphertext = encrypted.ciphertext;
    keyVersion = encrypted.keyVersion;
    last4 = encrypted.last4;
    const demo = tokenValue.startsWith("apify_api_demo_") || settings.demoMode || isDemoMode();
    status = demo ? "demo" : "connected";
    testedAt = now.toISOString();
  }

  await pool.query(
    `update provider_connections
        set secret_ciphertext = $1,
            key_version = $2,
            last4 = $3,
            status = $4,
            tested_at = $5,
            budget_cap_usd = $6,
            label = $7,
            enabled = true,
            cooldown_until = null,
            last_error = null,
            last_error_at = null,
            updated_at = now()
      where id = $8 and workspace_id = $9`,
    [
      ciphertext,
      keyVersion,
      last4,
      status,
      testedAt,
      nextBudget.toFixed(4),
      nextLabel,
      connection.id,
      input.workspaceId,
    ],
  );
  if (cap !== null) {
    await pool.query(
      "update workspace_settings set budget_cap_usd = $1, updated_at = now() where workspace_id = $2",
      [cap.toFixed(4), input.workspaceId],
    );
  }
  const updated = await pool.query("select * from provider_connections where id = $1", [connection.id]);
  return toPublicConnection(mapConnectionRow(updated.rows[0]));
}

export interface ActorConfigPatch {
  platform?: string;
  actor?: string;
  enabled?: boolean;
  actorConfig?: Record<string, { actor?: string; enabled?: boolean }>;
}

export async function updateActorConfig(
  workspaceId: string,
  patch: ActorConfigPatch,
): Promise<Record<string, { actor?: string; enabled?: boolean }>> {
  const { connection, settings } = await ensureConnection(workspaceId);
  const merged = mergeActorOverrides(connection.actorConfig, settings.actorChoices);
  const entries: [string, { actor?: string; enabled?: boolean }][] = [];

  if (patch.platform) {
    const entry: { actor?: string; enabled?: boolean } = {};
    if (patch.actor !== undefined) entry.actor = patch.actor;
    if (patch.enabled !== undefined) entry.enabled = patch.enabled;
    entries.push([patch.platform.toLowerCase(), entry]);
  }
  if (patch.actorConfig) {
    for (const [key, value] of Object.entries(normalizeActorOverrides(patch.actorConfig))) {
      entries.push([key, value]);
    }
  }
  if (!entries.length) throw new ValidationError("No actor configuration fields provided.");

  for (const [platformKey, entry] of entries) {
    if (!PLATFORM_ORDER.includes(platformKey as Platform)) {
      throw new ValidationError(`Unknown platform: ${platformKey}`);
    }
    const platform = platformKey as Platform;
    const meta = PLATFORMS[platform];
    const next = { ...merged[platform], ...entry };
    if (next.actor !== undefined) {
      if (!isSupportedPlatformActor(platform, next.actor)) {
        throw new ValidationError(
          `Actor for ${meta.name} must be ${meta.actor} (primary) or ${meta.fallback} (fallback), or a supported value actor.`,
        );
      }
    }
    if (next.enabled !== undefined && typeof next.enabled !== "boolean") {
      throw new ValidationError("Platform enabled must be a boolean.");
    }
    merged[platform] = next;
  }

  const json = JSON.stringify(merged);
  await pool.query(
    "update provider_connections set actor_config = $1::jsonb, updated_at = now() where id = $2",
    [json, connection.id],
  );
  await pool.query(
    "update workspace_settings set actor_choices = $1::jsonb, updated_at = now() where workspace_id = $2",
    [json, workspaceId],
  );
  return merged;
}

export async function getLibrarySummary(
  workspaceId: string,
  settings?: WorkspaceSettingsRecord | null,
): Promise<LibrarySummary> {
  const s = settings ?? (await getWorkspaceSettingsRecord(workspaceId));
  if (!s) throw new NotFoundError("Workspace settings not found");
  const countsRes = await pool.query(
    `select
       count(*) filter (where status = 'pending')::int as pending,
       count(*) filter (where status = 'sent')::int as sent,
       count(*) filter (where status = 'failed')::int as failed,
       max(sent_at) as last_sent_at
     from library_contributions
     where workspace_id = $1`,
    [workspaceId],
  );
  const syncRes = await pool.query(
    "select max(updated_at) as last_sync_at from library_sync_state where workspace_id = $1",
    [workspaceId],
  );
  const row = countsRes.rows[0] ?? {};
  const candidates = [row.last_sent_at, syncRes.rows[0]?.last_sync_at]
    .filter(Boolean)
    .map((v) => new Date(String(v)))
    .filter((d) => !Number.isNaN(d.getTime()))
    .sort((a, b) => b.getTime() - a.getTime());
  return {
    contributorOptIn: s.contributorOptIn,
    pending: Number(row.pending ?? 0),
    sent: Number(row.sent ?? 0),
    failed: Number(row.failed ?? 0),
    lastSyncAt: candidates[0] ? candidates[0].toISOString() : null,
  };
}

export async function updateLibraryOptIn(
  workspaceId: string,
  contributorOptIn: boolean,
): Promise<LibrarySummary> {
  const res = await pool.query(
    "update workspace_settings set contributor_opt_in = $1, updated_at = now() where workspace_id = $2 returning contributor_opt_in",
    [contributorOptIn, workspaceId],
  );
  if (!res.rows[0]) throw new NotFoundError("Workspace settings not found");
  return getLibrarySummary(workspaceId);
}

export async function testApifyConnection(input: {
  workspaceId: string;
  token?: string;
}): Promise<TestConnectionResponse> {
  const { connection, settings } = await ensureConnection(input.workspaceId);
  const inputToken = input.token?.trim();
  let token = inputToken || "";
  let usedStored = false;

  if (!token) {
    usedStored = true;
    const demoWorkspace = settings.demoMode || isDemoMode() || connection.status === "demo";
    if (connection.secretCiphertext) {
      try {
        token = decryptSecret(connection.secretCiphertext, {
          workspaceId: input.workspaceId,
          connectionId: connection.id,
          provider: connection.provider,
          masterKey: env.OPENEDEN_MASTER_KEY,
        });
      } catch {
        await pool.query(
          "update provider_connections set status = 'invalid', updated_at = now() where id = $1",
          [connection.id],
        );
        return {
          ok: false,
          error: "Stored Apify key could not be decrypted. Replace the key.",
          demo: false,
          last4: connection.last4,
        };
      }
    } else if (demoWorkspace) {
      token = "apify_api_demo_local";
    } else {
      return {
        ok: false,
        error: "No Apify key connected yet. Replace key to connect.",
        demo: false,
        last4: connection.last4,
      };
    }
  }

  const demoMode =
    isDemoMode() || settings.demoMode || connection.status === "demo" || token.startsWith("apify_api_demo_");
  const result = await getApifyClient({ demoMode, token }).testConnection(token);
  const last4 = token.length >= 4 ? token.slice(-4) : connection.last4;
  const now = new Date();

  if (usedStored) {
    const nextStatus = result.ok
      ? demoMode || connection.status === "demo"
        ? "demo"
        : connection.status === "cooldown" ||
            connection.status === "exhausted" ||
            connection.status === "disabled" ||
            connection.status === "active"
          ? "active"
          : "connected"
      : connection.status === "demo"
        ? "demo"
        : "invalid";
    await pool.query(
      `update provider_connections
          set status = $1,
              tested_at = $2,
              enabled = true,
              cooldown_until = null,
              last_error = case when $4 then null else last_error end,
              last_error_at = case when $4 then null else last_error_at end,
              updated_at = now()
        where id = $3`,
      [nextStatus, result.ok ? now.toISOString() : connection.testedAt, connection.id, result.ok],
    );
  }

  return {
    ok: result.ok,
    username: result.username,
    plan: result.plan,
    error: result.error,
    demo: demoMode,
    last4: inputToken ? last4 : connection.last4 ?? last4,
    testedAt: usedStored && result.ok ? now.toISOString() : undefined,
  };
}
