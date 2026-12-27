import { and, asc, eq, sql } from "drizzle-orm";
import { db, pool } from "@/lib/db";
import { env, isDemoMode } from "@/lib/env";
import { decryptSecret, encryptSecret, maskSecret } from "@/lib/crypto";
import { getApifyClient } from "@/lib/apify/client";
import { PLATFORM_ORDER, PLATFORMS, type Platform } from "@/lib/adapters/registry";
import {
  isPlatformOn,
  mergeActorOverrides,
  normalizeActorOverrides,
  normalizeScrapeCaps,
  resolvePlatformActor,
  type ActorOverrides,
} from "@/lib/scraping/run-plan";
import { nextDailyRunAt } from "@/lib/scraping/time";
import { getScrapingGuardrails } from "@/server/scraping/guardrails";
import { listPublicApifyAccounts } from "@/server/scraping/apify-accounts";
import { budgetWindow } from "@/lib/scraping/budget-math";
import { recomputeWorkspaceScores } from "@/lib/scoring-db";
import { listWorkspaceTagsWithUsage } from "@/server/tags/load";
import {
  providerConnections,
  workspaceSettings,
  workspaces,
} from "@/db/schema";
import {
  APP_VERSION,
  DEFAULT_CREATOR_TYPES,
  DEFAULT_OUTLIER_RULES,
  mergeOutlierRules,
  readCreatorTypes,
  SettingsValidationError,
  shouldUseDemoApify,
  validateActorConfigPatch,
  validateApifyTokenFormat,
  validateBudgetCap,
  validateCacheDedupTtlHours,
  validateCreatorTypes,
  validateDailyBudgetCap,
  validateScrapingPauseReason,
  validateDailyTime,
  validateMaxPostsPerRun,
  validateOutlierRulesPatch,
  validateRunFrequency,
  validateTimezone,
  validateWorkspaceName,
  type ActorConfigPatchInput,
} from "./rules";
import type { OutlierRules } from "@/lib/scoring";
import { getPublicYouTubeSettings } from "@/server/youtube/settings";
import type {
  ApifyTestResponse,
  ActorOverrideMap,
  LastRunSummary,
  LibrarySettingsView,
  PublicSettingsConnection,
  SettingsPlatformView,
  SettingsSnapshot,
  SettingsView,
} from "./types";

type WorkspaceSettingsRow = typeof workspaceSettings.$inferSelect;
type ProviderConnectionRow = typeof providerConnections.$inferSelect;

export interface EnsureSettingsResult {
  settings: WorkspaceSettingsRow;
  connection: ProviderConnectionRow;
}

function normalizeOverrides(
  ...sources: (Record<string, unknown> | null | undefined)[]
): ActorOverrideMap {
  return mergeActorOverrides(...(sources as (ActorOverrides | null | undefined)[]));
}

export async function ensureWorkspaceConnection(workspaceId: string): Promise<EnsureSettingsResult> {
  let [settings] = await db
    .select()
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, workspaceId))
    .limit(1);
  if (!settings) {
    await db
      .insert(workspaceSettings)
      .values({
        workspaceId,
        outlierRules: DEFAULT_OUTLIER_RULES,
        creatorTypes: DEFAULT_CREATOR_TYPES,
      })
      .onConflictDoNothing();
    [settings] = await db
      .select()
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, workspaceId))
      .limit(1);
  }
  if (!settings) throw new Error("Workspace settings not found");

  let [connection] = await db
    .select()
    .from(providerConnections)
    .where(
      and(eq(providerConnections.workspaceId, workspaceId), eq(providerConnections.provider, "apify")),
    )
    .orderBy(asc(providerConnections.priority), asc(providerConnections.createdAt), asc(providerConnections.id))
    .limit(1);
  if (!connection) {
    const demo = settings.demoMode || isDemoMode();
    await db
      .insert(providerConnections)
      .values({
        id: `conn-${workspaceId}-apify`,
        workspaceId,
        provider: "apify",
        label: "Apify",
        status: demo ? "demo" : "connected",
        last4: null,
        keyVersion: 1,
        budgetCapUsd: settings.budgetCapUsd ?? "5",
        actorConfig: normalizeActorOverrides(settings.actorChoices),
      })
      .onConflictDoNothing();
    [connection] = await db
      .select()
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.workspaceId, workspaceId),
          eq(providerConnections.provider, "apify"),
        ),
      )
      .orderBy(asc(providerConnections.priority), asc(providerConnections.createdAt), asc(providerConnections.id))
      .limit(1);
  }
  if (!connection) throw new Error("Could not load provider connection");
  return { settings, connection };
}

export function toPublicConnection(row: ProviderConnectionRow): PublicSettingsConnection {
  return {
    id: row.id,
    provider: row.provider,
    label: row.label,
    status: row.status,
    last4: row.last4,
    maskedKey: maskSecret(row.last4),
    hasKey: Boolean(row.secretCiphertext),
    budgetCapUsd: Number(row.budgetCapUsd ?? 5),
    testedAt: row.testedAt ? row.testedAt.toISOString() : null,
    actorConfig: normalizeActorOverrides(row.actorConfig),
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
  };
}

function buildSettingsView(row: WorkspaceSettingsRow, capUsd?: number): SettingsView {
  return {
    dailyTime: row.dailyTime,
    timezone: row.timezone,
    maxPostsPerRun: row.maxPostsPerRun,
    runFrequency: "daily",
    includeReplies: row.defaultIncludeReplies,
    includeReposts: row.defaultIncludeReposts,
    budgetCapUsd: capUsd ?? Number(row.budgetCapUsd),
    outlierRules: mergeOutlierRules(row.outlierRules),
    creatorTypes: readCreatorTypes(row.creatorTypes),
    contributorOptIn: row.contributorOptIn,
    demoMode: row.demoMode,
    scrapeCaps: normalizeScrapeCaps(row.scrapeCaps),
    dailyBudgetCapUsd:
      row.dailyBudgetCapUsd === null || row.dailyBudgetCapUsd === undefined
        ? null
        : Number(row.dailyBudgetCapUsd),
    scrapingPaused: row.scrapingPaused,
    scrapingPausedAt: row.scrapingPausedAt ? row.scrapingPausedAt.toISOString() : null,
    scrapingPauseReason: row.scrapingPauseReason ?? null,
    cacheDedupTtlHours: row.cacheDedupTtlHours,
  };
}

export interface SettingsSnapshotInput {
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  onboardingComplete: boolean;
  user: { name: string; email: string; role: string };
}

export async function getSettingsSnapshot(input: SettingsSnapshotInput): Promise<SettingsSnapshot> {
  const now = new Date();
  const { settings: settingsRow, connection: connectionRow } = await ensureWorkspaceConnection(
    input.workspaceId,
  );
  const overrides = normalizeOverrides(connectionRow.actorConfig, settingsRow.actorChoices);
  const capUsd = Number(connectionRow.budgetCapUsd);
  const { start, end } = budgetWindow(now);

  const [
    accountRows,
    postRows,
    trackedRes,
    nextRunRes,
    lastRunRes,
    usageRes,
    library,
    youtube,
    guardrails,
    accounts,
    tags,
  ] = await Promise.all([
    pool.query(
      "select platform, count(*)::int as n from creator_platform_accounts group by platform",
    ),
    pool.query("select platform, count(*)::int as n from posts group by platform"),
    pool.query(
      `select count(*)::int as n
         from tracking_configs tc
         left join creator_platform_accounts a on a.id = tc.account_id
        where tc.workspace_id = $1 and tc.enabled = true and (a.id is null or a.enabled = true)`,
      [input.workspaceId],
    ),
    pool.query(
      `select min(next_run_at) as next_run_at
         from tracking_configs
        where workspace_id = $1 and enabled = true and next_run_at is not null`,
      [input.workspaceId],
    ),
    pool.query(
      `select id, status, trigger, started_at, finished_at, creators, posts_scanned, posts_new,
              posts_by_platform, cost_usd, contributed_count, error, note
         from scrape_runs
        where workspace_id = $1
        order by coalesce(started_at, created_at) desc, created_at desc
        limit 1`,
      [input.workspaceId],
    ),
    pool.query(
      `select coalesce(sum(amount_usd), 0)::float8 as used
         from usage_events
        where workspace_id = $1 and created_at >= $2 and created_at < $3`,
      [input.workspaceId, start.toISOString(), end.toISOString()],
    ),
    getLibrarySettings(input.workspaceId, settingsRow.contributorOptIn),
    getPublicYouTubeSettings(input.workspaceId),
    getScrapingGuardrails(input.workspaceId, now),
    listPublicApifyAccounts(input.workspaceId, { now }),
    listWorkspaceTagsWithUsage(input.workspaceId),
  ]);

  const accountsByPlatform = new Map<string, number>();
  for (const row of accountRows.rows as { platform: string; n: number }[]) {
    accountsByPlatform.set(String(row.platform), Number(row.n ?? 0));
  }
  const postsByPlatform = new Map<string, number>();
  for (const row of postRows.rows as { platform: string; n: number }[]) {
    postsByPlatform.set(String(row.platform), Number(row.n ?? 0));
  }

  let trackedCreators = Number(trackedRes.rows[0]?.n ?? 0);
  if (trackedCreators === 0) {
    const fallback = await pool.query(
      "select count(*)::int as n from creator_platform_accounts where enabled = true",
    );
    trackedCreators = Number(fallback.rows[0]?.n ?? 0);
  }

  const nextRunRow = nextRunRes.rows[0]?.next_run_at;
  const nextRunAt = nextRunRow
    ? new Date(String(nextRunRow))
    : nextDailyRunAt(settingsRow.dailyTime, settingsRow.timezone, now);

  const platforms: SettingsPlatformView[] = PLATFORM_ORDER.map((platform) => {
    const meta = PLATFORMS[platform];
    const actor = resolvePlatformActor(platform, overrides);
    return {
      key: platform,
      name: meta.name,
      short: meta.short,
      icon: meta.icon,
      actor,
      primaryActor: meta.actor,
      fallbackActor: meta.fallback,
      actorOptions: meta.actorOptions,
      enabled: isPlatformOn(platform, overrides),
      price: meta.price,
      unit: meta.unit,
      note: meta.note,
      handleHint: meta.handleHint,
      creators: accountsByPlatform.get(platform) ?? 0,
      posts: postsByPlatform.get(platform) ?? 0,
    };
  });

  const lastRun = mapLastRun(lastRunRes.rows[0]);
  const spendUsd = Math.round(Number(usageRes.rows[0]?.used ?? 0) * 1_000_000) / 1_000_000;
  const percent = capUsd > 0 ? Math.min(100, (spendUsd / capUsd) * 100) : 0;

  return {
    fetchedAt: now.toISOString(),
    instanceDemoMode: isDemoMode(),
    user: input.user,
    workspace: {
      id: input.workspaceId,
      name: input.workspaceName,
      slug: input.workspaceSlug,
      onboardingComplete: input.onboardingComplete,
      demoMode: settingsRow.demoMode,
    },
    settings: buildSettingsView(settingsRow, capUsd),
    tags,
    platforms,
    connection: toPublicConnection(connectionRow),
    accounts,
    youtube,
    apify: { spendUsd, capUsd, percent },
    library,
    guardrails,
    stats: {
      trackedCreators,
      enabledPlatforms: platforms.filter((p) => p.enabled).map((p) => p.key as Platform),
      lastRun,
      nextRunAt: nextRunAt.toISOString(),
    },
    version: APP_VERSION,
  };
}

function isoOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function mapLastRun(row: Record<string, unknown> | undefined): LastRunSummary | null {
  if (!row) return null;
  const postsByPlatform: Record<string, number> = {};
  if (row.posts_by_platform && typeof row.posts_by_platform === "object" && !Array.isArray(row.posts_by_platform)) {
    for (const [key, value] of Object.entries(row.posts_by_platform as Record<string, unknown>)) {
      const n = Number(value);
      if (Number.isFinite(n)) postsByPlatform[key] = n;
    }
  }
  return {
    id: String(row.id),
    status: String(row.status ?? "queued"),
    trigger: String(row.trigger ?? "manual"),
    startedAt: isoOrNull(row.started_at),
    finishedAt: isoOrNull(row.finished_at),
    creators: Number(row.creators ?? 0),
    postsScanned: Number(row.posts_scanned ?? 0),
    postsNew: Number(row.posts_new ?? 0),
    postsByPlatform,
    costUsd: Number(row.cost_usd ?? 0),
    contributedCount: Number(row.contributed_count ?? 0),
    error: row.error ? String(row.error) : null,
    note: row.note ? String(row.note) : null,
  };
}

export interface UpdateWorkspaceSettingsInput {
  workspaceId: string;
  patch: {
    workspaceName?: string;
    dailyTime?: string;
    timezone?: string;
    maxPostsPerRun?: number;
    runFrequency?: string;
    includeReplies?: boolean;
    includeReposts?: boolean;
    outlierRules?: unknown;
    creatorTypes?: unknown;
    demoMode?: boolean;
    scrapeCaps?: unknown;
    dailyBudgetCapUsd?: unknown;
    scrapingPaused?: unknown;
    scrapingPauseReason?: unknown;
    cacheDedupTtlHours?: unknown;
  };
}

export interface UpdateWorkspaceSettingsResult {
  ok: true;
  settings: SettingsView;
  workspaceName: string;
  recompute: { posts: number; baselines: number } | null;
  posts?: number;
  baselines?: number;
}

export async function updateWorkspaceSettings(
  input: UpdateWorkspaceSettingsInput,
): Promise<UpdateWorkspaceSettingsResult> {
  const { workspaceId, patch } = input;
  const { settings: currentRow, connection } = await ensureWorkspaceConnection(workspaceId);
  const now = new Date();
  const updates: Partial<typeof workspaceSettings.$inferInsert> = {};
  let nextWorkspaceName: string | undefined;
  let rulesChanged = false;
  let recomputeSummary: { posts: number; baselines: number } | null = null;

  if (patch.workspaceName !== undefined) {
    nextWorkspaceName = validateWorkspaceName(patch.workspaceName);
  }
  if (patch.dailyTime !== undefined) {
    updates.dailyTime = validateDailyTime(patch.dailyTime);
  }
  if (patch.timezone !== undefined) {
    updates.timezone = validateTimezone(patch.timezone);
  }
  if (patch.maxPostsPerRun !== undefined) {
    updates.maxPostsPerRun = validateMaxPostsPerRun(patch.maxPostsPerRun);
  }
  if (patch.runFrequency !== undefined) {
    validateRunFrequency(patch.runFrequency);
  }
  if (patch.includeReplies !== undefined) {
    if (typeof patch.includeReplies !== "boolean") {
      throw new SettingsValidationError("includeReplies must be a boolean.");
    }
    updates.defaultIncludeReplies = patch.includeReplies;
  }
  if (patch.includeReposts !== undefined) {
    if (typeof patch.includeReposts !== "boolean") {
      throw new SettingsValidationError("includeReposts must be a boolean.");
    }
    updates.defaultIncludeReposts = patch.includeReposts;
  }

  if (patch.outlierRules !== undefined) {
    if (!patch.outlierRules || typeof patch.outlierRules !== "object" || Array.isArray(patch.outlierRules)) {
      throw new SettingsValidationError("Outlier rules must be an object.");
    }
    const record = patch.outlierRules as Record<string, unknown>;
    if ("includeReplies" in record && record.includeReplies !== undefined) {
      if (typeof record.includeReplies !== "boolean") {
        throw new SettingsValidationError("includeReplies must be a boolean.");
      }
      if (patch.includeReplies === undefined) {
        updates.defaultIncludeReplies = record.includeReplies;
      }
    }
    const { includeReplies: _ignored, ...ruleFields } = record;
    void _ignored;
    const currentRules = mergeOutlierRules(currentRow.outlierRules);
    const nextRules: OutlierRules = validateOutlierRulesPatch(ruleFields, currentRules);
    rulesChanged = (Object.keys(ruleFields) as (keyof OutlierRules)[]).some(
      (key) => nextRules[key] !== currentRules[key],
    );
    if (Object.keys(ruleFields).length > 0) {
      updates.outlierRules = nextRules;
    }
  }

  if (patch.creatorTypes !== undefined) {
    updates.creatorTypes = validateCreatorTypes(patch.creatorTypes);
  }
  if (patch.demoMode !== undefined) {
    if (typeof patch.demoMode !== "boolean") {
      throw new SettingsValidationError("demoMode must be a boolean.");
    }
    updates.demoMode = patch.demoMode;
  }
  if (patch.scrapeCaps !== undefined) {
    if (!patch.scrapeCaps || typeof patch.scrapeCaps !== "object" || Array.isArray(patch.scrapeCaps)) {
      throw new SettingsValidationError("Scrape caps must be an object.");
    }
    updates.scrapeCaps = normalizeScrapeCaps(patch.scrapeCaps);
  }
  if (patch.dailyBudgetCapUsd !== undefined) {
    const cap = validateDailyBudgetCap(patch.dailyBudgetCapUsd);
    updates.dailyBudgetCapUsd = cap === null ? null : cap.toFixed(4);
  }
  if (patch.cacheDedupTtlHours !== undefined) {
    updates.cacheDedupTtlHours = validateCacheDedupTtlHours(patch.cacheDedupTtlHours);
  }
  if (patch.scrapingPauseReason !== undefined) {
    const reason = validateScrapingPauseReason(patch.scrapingPauseReason);
    if (patch.scrapingPaused === undefined) {
      updates.scrapingPauseReason = reason;
    }
  }
  if (patch.scrapingPaused !== undefined) {
    if (typeof patch.scrapingPaused !== "boolean") {
      throw new SettingsValidationError("scrapingPaused must be a boolean.");
    }
    if (patch.scrapingPaused) {
      updates.scrapingPaused = true;
      updates.scrapingPausedAt = currentRow.scrapingPaused
        ? currentRow.scrapingPausedAt ?? now
        : now;
      if (patch.scrapingPauseReason !== undefined) {
        updates.scrapingPauseReason = validateScrapingPauseReason(patch.scrapingPauseReason);
      } else if (!currentRow.scrapingPaused) {
        updates.scrapingPauseReason = "Paused from Settings → Scraping";
      }
    } else {
      updates.scrapingPaused = false;
      updates.scrapingPausedAt = null;
      updates.scrapingPauseReason = null;
    }
  }

  const hasSettingsUpdate = Object.keys(updates).length > 0;
  if (!hasSettingsUpdate && nextWorkspaceName === undefined) {
    throw new SettingsValidationError("Provide at least one setting to update.");
  }

  if (hasSettingsUpdate) updates.updatedAt = now;

  await db.transaction(async (tx) => {
    if (nextWorkspaceName !== undefined) {
      await tx
        .update(workspaces)
        .set({ name: nextWorkspaceName, updatedAt: now })
        .where(eq(workspaces.id, workspaceId));
    }
    if (hasSettingsUpdate) {
      await tx
        .update(workspaceSettings)
        .set(updates)
        .where(eq(workspaceSettings.workspaceId, workspaceId));
    }
    if (patch.demoMode !== undefined) {
      await tx
        .update(providerConnections)
        .set({
          status: patch.demoMode
            ? sql`case when ${providerConnections.status} in ('invalid', 'exhausted', 'cooldown', 'disabled') then ${providerConnections.status} else 'demo' end`
            : sql`case when ${providerConnections.status} = 'demo' then 'active' else ${providerConnections.status} end`,
          updatedAt: now,
        })
        .where(
          and(
            eq(providerConnections.workspaceId, workspaceId),
            eq(providerConnections.provider, "apify"),
          ),
        );
    }
  });

  if (rulesChanged) {
    const summary = await recomputeWorkspaceScores(workspaceId);
    recomputeSummary = { posts: summary.posts, baselines: summary.baselines };
  }

  const { settings: freshSettings } = await ensureWorkspaceConnection(workspaceId);
  let workspaceName = nextWorkspaceName;
  if (workspaceName === undefined) {
    const [ws] = await db
      .select({ name: workspaces.name })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);
    workspaceName = ws?.name ?? "";
  }

  return {
    ok: true,
    settings: buildSettingsView(freshSettings, Number(connection.budgetCapUsd)),
    workspaceName,
    recompute: recomputeSummary,
    ...(recomputeSummary
      ? { posts: recomputeSummary.posts, baselines: recomputeSummary.baselines }
      : {}),
  };
}

export async function updateActorSettings(
  workspaceId: string,
  patch: ActorConfigPatchInput,
): Promise<{ actorConfig: ActorOverrideMap }> {
  const { connection, settings } = await ensureWorkspaceConnection(workspaceId);
  const current = normalizeOverrides(connection.actorConfig, settings.actorChoices);
  const merged = validateActorConfigPatch(current, patch);
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(providerConnections)
      .set({ actorConfig: merged, updatedAt: now })
      .where(eq(providerConnections.id, connection.id));
    await tx
      .update(workspaceSettings)
      .set({ actorChoices: merged as Record<string, unknown>, updatedAt: now })
      .where(eq(workspaceSettings.workspaceId, workspaceId));
  });
  return { actorConfig: merged };
}

export async function getLibrarySettings(
  workspaceId: string,
  contributorOptIn?: boolean,
): Promise<LibrarySettingsView> {
  const [countsRes, syncRes] = await Promise.all([
    pool.query(
      `select
         count(*) filter (where status = 'pending')::int as pending,
         count(*) filter (where status = 'sent')::int as sent,
         count(*) filter (where status = 'failed')::int as failed,
         max(sent_at) as last_sent_at
       from library_contributions
       where workspace_id = $1`,
      [workspaceId],
    ),
    pool.query(
      "select cursor, updated_at from library_sync_state where workspace_id = $1 limit 1",
      [workspaceId],
    ),
  ]);
  const row = countsRes.rows[0] ?? {};
  const syncRow = syncRes.rows[0];
  const candidates = [row.last_sent_at, syncRow?.updated_at]
    .filter(Boolean)
    .map((value) => new Date(String(value)))
    .filter((date) => !Number.isNaN(date.getTime()))
    .sort((a, b) => b.getTime() - a.getTime());

  let resolvedOptIn = contributorOptIn;
  if (resolvedOptIn === undefined) {
    const [settings] = await db
      .select({ contributorOptIn: workspaceSettings.contributorOptIn })
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, workspaceId))
      .limit(1);
    resolvedOptIn = settings?.contributorOptIn ?? false;
  }

  return {
    contributorOptIn: resolvedOptIn,
    pending: Number(row.pending ?? 0),
    sent: Number(row.sent ?? 0),
    failed: Number(row.failed ?? 0),
    lastSyncAt: candidates[0] ? candidates[0].toISOString() : null,
    cursor: syncRow ? Number(syncRow.cursor ?? 0) : 0,
  };
}

export async function updateLibraryOptIn(
  workspaceId: string,
  contributorOptIn: boolean,
): Promise<{ contributorOptIn: boolean; library: LibrarySettingsView }> {
  if (typeof contributorOptIn !== "boolean") {
    throw new SettingsValidationError("contributorOptIn must be a boolean.");
  }
  await ensureWorkspaceConnection(workspaceId);
  await db
    .update(workspaceSettings)
    .set({ contributorOptIn, updatedAt: new Date() })
    .where(eq(workspaceSettings.workspaceId, workspaceId));
  const library = await getLibrarySettings(workspaceId, contributorOptIn);
  return { contributorOptIn, library };
}

async function reloadConnection(connectionId: string): Promise<ProviderConnectionRow | null> {
  const [row] = await db
    .select()
    .from(providerConnections)
    .where(eq(providerConnections.id, connectionId))
    .limit(1);
  return row ?? null;
}

function secretContext(workspaceId: string, connection: ProviderConnectionRow) {
  return {
    workspaceId,
    connectionId: connection.id,
    provider: connection.provider,
    masterKey: env.OPENEDEN_MASTER_KEY,
  };
}

export async function testApifyConnection(input: {
  workspaceId: string;
  token?: string;
}): Promise<ApifyTestResponse> {
  const { connection, settings } = await ensureWorkspaceConnection(input.workspaceId);
  const inputToken = input.token?.trim();
  let token = inputToken ?? "";
  let usedStored = false;

  if (!token) {
    usedStored = true;
    const demoWorkspace = settings.demoMode || isDemoMode() || connection.status === "demo";
    if (connection.secretCiphertext) {
      try {
        token = decryptSecret(connection.secretCiphertext, secretContext(input.workspaceId, connection));
      } catch {
        await db
          .update(providerConnections)
          .set({ status: "invalid", updatedAt: new Date() })
          .where(eq(providerConnections.id, connection.id));
        const updated = await reloadConnection(connection.id);
        return {
          ok: false,
          error: "Stored Apify key could not be decrypted. Replace the key.",
          demo: false,
          last4: connection.last4,
          ...(updated ? { connection: toPublicConnection(updated) } : {}),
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
        connection: toPublicConnection(connection),
      };
    }
  }

  const demo = shouldUseDemoApify({
    token,
    workspaceDemoMode: settings.demoMode,
    instanceDemoMode: isDemoMode(),
    connectionStatus: connection.status,
  });
  const result = await getApifyClient({ demoMode: demo, token }).testConnection(token);
  const last4 = inputToken
    ? token.length >= 4
      ? token.slice(-4)
      : connection.last4
    : (connection.last4 ?? (token.length >= 4 ? token.slice(-4) : null));
  const now = new Date();
  let updatedRow = connection;

  if (usedStored) {
    const nextStatus = result.ok
      ? demo || connection.status === "demo"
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
    await db
      .update(providerConnections)
      .set({
        status: nextStatus,
        testedAt: result.ok ? now : connection.testedAt,
        enabled: result.ok ? true : connection.enabled,
        cooldownUntil: result.ok ? null : connection.cooldownUntil,
        lastError: result.ok ? null : connection.lastError,
        lastErrorAt: result.ok ? null : connection.lastErrorAt,
        updatedAt: now,
      })
      .where(eq(providerConnections.id, connection.id));
    updatedRow = (await reloadConnection(connection.id)) ?? connection;
  }

  return {
    ok: result.ok,
    username: result.username,
    plan: result.plan,
    error: result.error,
    demo,
    last4: inputToken ? last4 : (updatedRow.last4 ?? last4),
    testedAt: usedStored && result.ok ? now.toISOString() : undefined,
    connection: toPublicConnection(updatedRow),
  };
}

export async function replaceApifyConnection(input: {
  workspaceId: string;
  token?: string;
  budgetCapUsd?: number;
}): Promise<{ connection: PublicSettingsConnection }> {
  const { connection, settings } = await ensureWorkspaceConnection(input.workspaceId);
  const hasToken = typeof input.token === "string" && input.token.trim().length > 0;
  const hasCap = input.budgetCapUsd !== undefined;
  if (!hasToken && !hasCap) {
    throw new SettingsValidationError("Provide a token or budget cap to update.");
  }

  let tokenValue: string | null = null;
  if (hasToken) {
    const trimmed = (input.token as string).trim();
    const formatError = validateApifyTokenFormat(trimmed);
    if (formatError) throw new SettingsValidationError(formatError);
    const demo = shouldUseDemoApify({
      token: trimmed,
      workspaceDemoMode: settings.demoMode,
      instanceDemoMode: isDemoMode(),
      connectionStatus: connection.status,
    });
    const result = await getApifyClient({ demoMode: demo, token: trimmed }).testConnection(trimmed);
    if (!result.ok) {
      throw new SettingsValidationError(result.error ?? "Apify rejected the token.");
    }
    tokenValue = trimmed;
  }

  const cap = hasCap ? validateBudgetCap(input.budgetCapUsd) : null;
  const now = new Date();
  const updates: Partial<typeof providerConnections.$inferInsert> = { updatedAt: now };

  if (tokenValue) {
    const encrypted = encryptSecret(tokenValue, secretContext(input.workspaceId, connection));
    const demo = shouldUseDemoApify({
      token: tokenValue,
      workspaceDemoMode: settings.demoMode,
      instanceDemoMode: isDemoMode(),
      connectionStatus: connection.status,
    });
    updates.secretCiphertext = encrypted.ciphertext;
    updates.keyVersion = encrypted.keyVersion;
    updates.last4 = encrypted.last4;
    updates.status = demo ? "demo" : "connected";
    updates.testedAt = now;
    updates.enabled = true;
    updates.cooldownUntil = null;
    updates.lastError = null;
    updates.lastErrorAt = null;
  }
  if (cap !== null) {
    updates.budgetCapUsd = cap.toFixed(4);
  }

  await db.transaction(async (tx) => {
    await tx
      .update(providerConnections)
      .set(updates)
      .where(eq(providerConnections.id, connection.id));
    if (cap !== null) {
      await tx
        .update(workspaceSettings)
        .set({ budgetCapUsd: cap.toFixed(4), updatedAt: now })
        .where(eq(workspaceSettings.workspaceId, input.workspaceId));
    }
  });

  const updated = await reloadConnection(connection.id);
  if (!updated) throw new Error("Could not reload provider connection");
  return { connection: toPublicConnection(updated) };
}
