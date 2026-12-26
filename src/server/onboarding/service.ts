import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { pool } from "@/lib/db";
import { env, isDemoMode } from "@/lib/env";
import { KEY_VERSION, encryptSecret, maskSecret } from "@/lib/crypto";
import { PLATFORM_ORDER } from "@/lib/adapters/registry";
import { creatorProfileUrl, normalizeCreatorHandle, normalizePlatform } from "@/lib/creators/handle";
import {
  isPlatformOn,
  mergeActorOverrides,
  resolvePlatformActor,
} from "@/lib/scraping/run-plan";
import { nextDailyRunAt } from "@/lib/scraping/time";
import type { PublicRun } from "@/lib/scraping/types";
import { ensureConnection } from "@/server/scraping/settings";
import {
  ActiveRunError,
  BudgetCapError,
  WorkspaceConcurrencyError,
} from "@/server/scraping/errors";
import {
  createRunForWorkspace,
  listRuns,
  type ScrapeRunQueueMessage,
} from "@/server/scraping/run-service";
import type { ActiveContext } from "@/server/auth/helpers";
import {
  DEFAULT_ONBOARDING_BUDGET,
  DEFAULT_ONBOARDING_GOAL,
  DEFAULT_ONBOARDING_MAX_POSTS,
  DEFAULT_ONBOARDING_ROLE,
  DEFAULT_ONBOARDING_TIME,
  DEFAULT_ONBOARDING_TIMEZONE,
  DEFAULT_ONBOARDING_WORKSPACE,
  DEMO_APIFY_TOKEN_PREFIX,
  ONBOARDING_DAILY_TIMES,
  ONBOARDING_DRAFT_KEY,
  ONBOARDING_GOALS,
  ONBOARDING_MAX_POSTS_OPTIONS,
  ONBOARDING_PLATFORM_KEYS,
  ONBOARDING_ROLES,
} from "@/lib/onboarding/constants";
import type {
  LibraryCreatorItem,
  OnboardingBootstrap,
  OnboardingConnectionPublic,
  OnboardingConnectionResponse,
  OnboardingDraft,
  OnboardingFinishResponse,
  OnboardingPlatforms,
  StoredOnboardingDraft,
  XCreatorOption,
} from "@/lib/onboarding/types";
import { testApifyToken } from "./apify";
import { OnboardingError } from "./errors";
import { listAllOnboardingLibraryCreators } from "./library";

const X_HANDLE_PATTERN = /^[A-Za-z0-9_]{1,15}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isValidTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function roundBudget(value: number): number {
  return Math.round(value * 100) / 100;
}

function budgetOrDefault(value: unknown, fallback = DEFAULT_ONBOARDING_BUDGET): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return roundBudget(Math.min(100, Math.max(1, n)));
}

function uniqueCaseInsensitive(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

function sanitizeStoredHandleArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const handle = item.trim().replace(/^@+/, "");
    if (!X_HANDLE_PATTERN.test(handle)) continue;
    out.push(handle);
  }
  return uniqueCaseInsensitive(out).slice(0, 500);
}

function normalizeHandleList(values: string[], fieldLabel: string): string[] {
  const out: string[] = [];
  for (const raw of values) {
    const handle = raw.trim().replace(/^@+/, "");
    if (!X_HANDLE_PATTERN.test(handle)) {
      throw new OnboardingError(
        400,
        "INVALID_HANDLE",
        `Enter a valid X handle (letters, numbers and underscores, 1–15 characters) in ${fieldLabel}.`,
      );
    }
    out.push(handle);
  }
  return uniqueCaseInsensitive(out);
}

function sanitizeStoredLibraryIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id || id.length > 100) continue;
    out.push(id);
  }
  return [...new Set(out)].slice(0, 500);
}

function sanitizeStoredDraft(raw: unknown): StoredOnboardingDraft {
  if (!isRecord(raw)) return {};
  const out: StoredOnboardingDraft = {};
  if (typeof raw.replay === "boolean") out.replay = raw.replay;
  if (
    typeof raw.step === "number" &&
    Number.isInteger(raw.step) &&
    raw.step >= 1 &&
    raw.step <= 4
  ) {
    out.step = raw.step;
  }
  if (typeof raw.workspaceName === "string") {
    const name = raw.workspaceName.trim();
    if (name && name.length <= 120) out.workspaceName = name;
  }
  if (typeof raw.role === "string" && (ONBOARDING_ROLES as readonly string[]).includes(raw.role)) {
    out.role = raw.role;
  }
  if (typeof raw.goal === "string" && (ONBOARDING_GOALS as readonly string[]).includes(raw.goal)) {
    out.goal = raw.goal;
  }
  if (typeof raw.tokenTested === "boolean") out.tokenTested = raw.tokenTested;
  if (typeof raw.tokenSkipped === "boolean") out.tokenSkipped = raw.tokenSkipped;
  if (raw.last4 === null) out.last4 = null;
  else if (typeof raw.last4 === "string" && raw.last4.length <= 16) out.last4 = raw.last4;
  if (
    raw.connectionMode === null ||
    raw.connectionMode === "demo" ||
    raw.connectionMode === "live"
  ) {
    out.connectionMode = raw.connectionMode;
  }
  if (raw.accountLabel === null) out.accountLabel = null;
  else if (typeof raw.accountLabel === "string" && raw.accountLabel.length <= 160) {
    out.accountLabel = raw.accountLabel;
  }
  if (raw.plan === null) out.plan = null;
  else if (typeof raw.plan === "string" && raw.plan.length <= 160) out.plan = raw.plan;
  if (typeof raw.budget === "number" && Number.isFinite(raw.budget)) {
    out.budget = budgetOrDefault(raw.budget);
  }
  if (isRecord(raw.platforms)) {
    const platforms: Partial<OnboardingPlatforms> = {};
    for (const key of ONBOARDING_PLATFORM_KEYS) {
      if (typeof raw.platforms[key] === "boolean") {
        platforms[key] = raw.platforms[key] as boolean;
      }
    }
    if (Object.keys(platforms).length > 0) out.platforms = platforms as OnboardingPlatforms;
  }
  if (Array.isArray(raw.selected)) out.selected = sanitizeStoredHandleArray(raw.selected);
  if (Array.isArray(raw.addedHandles)) out.addedHandles = sanitizeStoredHandleArray(raw.addedHandles);
  if (Array.isArray(raw.libraryAdded)) {
    out.libraryAdded = sanitizeStoredLibraryIds(raw.libraryAdded);
  }
  if (typeof raw.time === "string" && (ONBOARDING_DAILY_TIMES as readonly string[]).includes(raw.time)) {
    out.time = raw.time;
  }
  if (
    typeof raw.maxPosts === "number" &&
    (ONBOARDING_MAX_POSTS_OPTIONS as readonly number[]).includes(raw.maxPosts)
  ) {
    out.maxPosts = raw.maxPosts;
  }
  if (typeof raw.contribute === "boolean") out.contribute = raw.contribute;
  if (typeof raw.timezone === "string" && isValidTimezone(raw.timezone)) {
    out.timezone = raw.timezone;
  }
  return out;
}

function readStoredDraftFromActorConfig(actorConfig: unknown): StoredOnboardingDraft {
  if (!isRecord(actorConfig)) return {};
  const raw = actorConfig[ONBOARDING_DRAFT_KEY];
  return sanitizeStoredDraft(raw);
}

function mergeDraft(
  base: OnboardingDraft,
  patch: Partial<OnboardingDraft> | StoredOnboardingDraft,
): OnboardingDraft {
  const next: OnboardingDraft = { ...base };
  if (typeof patch.step === "number") next.step = patch.step;
  if (typeof patch.workspaceName === "string") next.workspaceName = patch.workspaceName;
  if (typeof patch.role === "string") next.role = patch.role;
  if (typeof patch.goal === "string") next.goal = patch.goal;
  if (typeof patch.tokenTested === "boolean") next.tokenTested = patch.tokenTested;
  if (typeof patch.tokenSkipped === "boolean") next.tokenSkipped = patch.tokenSkipped;
  if (patch.last4 !== undefined) next.last4 = patch.last4 ?? null;
  if (patch.connectionMode !== undefined) {
    next.connectionMode = patch.connectionMode ?? null;
  }
  if (patch.accountLabel !== undefined) next.accountLabel = patch.accountLabel ?? null;
  if (patch.plan !== undefined) next.plan = patch.plan ?? null;
  if (typeof patch.budget === "number") next.budget = patch.budget;
  if (patch.platforms) {
    next.platforms = {
      ...base.platforms,
      ...(patch.platforms as Partial<OnboardingPlatforms>),
    };
  }
  if (Array.isArray(patch.selected)) next.selected = [...patch.selected];
  if (Array.isArray(patch.addedHandles)) next.addedHandles = [...patch.addedHandles];
  if (Array.isArray(patch.libraryAdded)) next.libraryAdded = [...patch.libraryAdded];
  if (typeof patch.time === "string") next.time = patch.time;
  if (typeof patch.maxPosts === "number") next.maxPosts = patch.maxPosts;
  if (typeof patch.contribute === "boolean") next.contribute = patch.contribute;
  if (typeof patch.timezone === "string") next.timezone = patch.timezone;
  return next;
}

const draftPatchSchema = z.object({
  step: z.number().int().min(1).max(4).optional(),
  workspaceName: z.string().trim().min(1).max(120).optional(),
  role: z.enum(ONBOARDING_ROLES).optional(),
  goal: z.enum(ONBOARDING_GOALS).optional(),
  budget: z.number().finite().min(1).max(100).optional(),
  platforms: z
    .object({
      x: z.boolean().optional(),
      linkedin: z.boolean().optional(),
      instagram: z.boolean().optional(),
      youtube: z.boolean().optional(),
      substack: z.boolean().optional(),
    })
    .optional(),
  selected: z.array(z.string()).max(1000).optional(),
  addedHandles: z.array(z.string()).max(500).optional(),
  libraryAdded: z.array(z.string()).max(500).optional(),
  time: z.enum(ONBOARDING_DAILY_TIMES).optional(),
  maxPosts: z
    .number()
    .int()
    .refine((v) => (ONBOARDING_MAX_POSTS_OPTIONS as readonly number[]).includes(v), {
      message: "Max posts per run must be 100, 200 or 500.",
    })
    .optional(),
  contribute: z.boolean().optional(),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .refine((v) => isValidTimezone(v), { message: "Enter a valid IANA timezone." })
    .optional(),
  replay: z.boolean().optional(),
});

const connectionBodySchema = z.object({
  action: z.enum(["skip", "reset"]).optional(),
  token: z.string().max(500).optional(),
  budgetCapUsd: z.number().finite().min(1).max(100).optional(),
});

const finishBodySchema = z.object({
  replay: z.boolean().optional(),
  draft: z.unknown().optional(),
});

function parseDraftPatch(raw: unknown): StoredOnboardingDraft {
  const parsed = draftPatchSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new OnboardingError(400, "INVALID_DRAFT", issue?.message ?? "Invalid onboarding draft.");
  }
  const data = parsed.data;
  const patch: StoredOnboardingDraft = {};
  if (data.replay !== undefined) patch.replay = data.replay;
  if (data.step !== undefined) patch.step = data.step;
  if (data.workspaceName !== undefined) patch.workspaceName = data.workspaceName;
  if (data.role !== undefined) patch.role = data.role;
  if (data.goal !== undefined) patch.goal = data.goal;
  if (data.budget !== undefined) patch.budget = roundBudget(data.budget);
  if (data.platforms !== undefined) {
    const platforms: Partial<OnboardingPlatforms> = {};
    for (const key of ONBOARDING_PLATFORM_KEYS) {
      if (typeof data.platforms[key] === "boolean") {
        platforms[key] = data.platforms[key] as boolean;
      }
    }
    if (Object.keys(platforms).length > 0) {
      patch.platforms = platforms as OnboardingPlatforms;
    }
  }
  if (data.selected !== undefined) {
    patch.selected = normalizeHandleList(data.selected, "selected creators");
  }
  if (data.addedHandles !== undefined) {
    patch.addedHandles = normalizeHandleList(data.addedHandles, "added handles");
  }
  if (data.libraryAdded !== undefined) {
    patch.libraryAdded = sanitizeStoredLibraryIds(data.libraryAdded);
  }
  if (data.time !== undefined) patch.time = data.time;
  if (data.maxPosts !== undefined) patch.maxPosts = data.maxPosts;
  if (data.contribute !== undefined) patch.contribute = data.contribute;
  if (data.timezone !== undefined) patch.timezone = data.timezone;
  return patch;
}

function mergeStoredDraft(
  current: StoredOnboardingDraft,
  patch: StoredOnboardingDraft,
): StoredOnboardingDraft {
  const next: StoredOnboardingDraft = { ...current, ...patch };
  if (patch.platforms) {
    next.platforms = {
      ...(current.platforms ?? {}),
      ...patch.platforms,
    } as OnboardingPlatforms;
  }
  return next;
}

function publicConnectionFromValues(values: {
  status: string;
  last4: string | null;
  hasKey: boolean;
  budgetCapUsd: number;
}): OnboardingConnectionPublic {
  return {
    status: values.status,
    last4: values.last4,
    hasKey: values.hasKey,
    maskedKey: maskSecret(values.last4),
    budgetCapUsd: roundBudget(values.budgetCapUsd),
    mode: values.status === "demo" ? "demo" : values.hasKey ? "live" : null,
  };
}

function connectionModeFromRow(connection: {
  status: string;
  secretCiphertext: string | null;
}): "demo" | "live" | null {
  if (connection.status === "demo") return "demo";
  if (connection.secretCiphertext) return "live";
  return null;
}

interface WorkspaceRow {
  id: string;
  name: string;
  role: string | null;
  goal: string | null;
  onboarding_complete: boolean;
}

interface SettingsRow {
  workspace_id: string;
  timezone: string;
  daily_time: string;
  max_posts_per_run: number;
  budget_cap_usd: string | number;
  contributor_opt_in: boolean;
  demo_mode: boolean;
  actor_choices: Record<string, unknown> | null;
}

interface ConfigRow {
  enabled: boolean;
  platform: string | null;
  target_handle: string | null;
  account_id: string | null;
  account_handle: string | null;
  account_platform: string | null;
  platform_user_id: string | null;
  creator_origin: string | null;
  matched_library_id: string | null;
}

export async function getOnboardingBootstrap(
  ctx: ActiveContext,
  opts: { replay?: boolean } = {},
): Promise<OnboardingBootstrap> {
  const workspaceId = ctx.workspace.id;
  const replay = Boolean(opts.replay);
  const { connection } = await ensureConnection(workspaceId);

  const [wsRes, settingsRes, xsRes, libraryIndex, configRes] = await Promise.all([
    pool.query<WorkspaceRow>(
      "select id, name, role, goal, onboarding_complete from workspaces where id = $1 limit 1",
      [workspaceId],
    ),
    pool.query<SettingsRow>(
      `select workspace_id, timezone, daily_time, max_posts_per_run, budget_cap_usd,
              contributor_opt_in, demo_mode, actor_choices
         from workspace_settings where workspace_id = $1 limit 1`,
      [workspaceId],
    ),
    pool.query<{
      handle: string;
      name: string;
      avatar_url: string | null;
      followers: number | string | null;
    }>(
      `select a.handle, c.name, c.avatar_url, a.followers
         from creator_platform_accounts a
         join creators c on c.id = a.creator_id
        where a.platform = 'x' and c.origin <> 'library'
        order by a.followers desc, c.name asc`,
    ),
    listAllOnboardingLibraryCreators(),
    pool.query<ConfigRow>(
      `select tc.enabled, tc.platform, tc.target_handle, tc.account_id,
              a.handle as account_handle, a.platform as account_platform,
              a.platform_user_id, c.origin as creator_origin,
              lc.id as matched_library_id
         from tracking_configs tc
         left join creator_platform_accounts a on a.id = tc.account_id
         left join creators c on c.id = a.creator_id
         left join library_creators lc
                on lc.platform = a.platform and lower(lc.handle) = lower(a.handle)
        where tc.workspace_id = $1`,
      [workspaceId],
    ),
  ]);

  const workspace = wsRes.rows[0];
  if (!workspace) {
    throw new OnboardingError(404, "WORKSPACE_NOT_FOUND", "Workspace not found.");
  }
  const settingsRow = settingsRes.rows[0];
  if (!settingsRow) {
    throw new OnboardingError(404, "SETTINGS_NOT_FOUND", "Workspace settings not found.");
  }

  const xCreators: XCreatorOption[] = xsRes.rows.map((row) => ({
    handle: row.handle,
    name: row.name,
    avatarUrl: row.avatar_url,
    followers: row.followers === null || row.followers === undefined ? null : Number(row.followers),
  }));

  const overrides = mergeActorOverrides(
    connection.actorConfig,
    (isRecord(settingsRow.actor_choices) ? settingsRow.actor_choices : {}) as Record<
      string,
      { actor?: string; enabled?: boolean }
    >,
  );

  const configRows = configRes.rows;
  const hasConfigs = configRows.length > 0;
  const enabledXHandles = uniqueCaseInsensitive(
    configRows
      .filter(
        (row) =>
          row.enabled &&
          (row.account_platform ?? row.platform) === "x" &&
          Boolean(row.account_handle ?? row.target_handle),
      )
      .map((row) => String(row.account_handle ?? row.target_handle)),
  );
  const enabledXSet = new Set(enabledXHandles.map((h) => h.toLowerCase()));
  const xOptionSet = new Set(xCreators.map((c) => c.handle.toLowerCase()));
  const selectedDefault = hasConfigs
    ? uniqueCaseInsensitive([
        ...xCreators.filter((c) => enabledXSet.has(c.handle.toLowerCase())).map((c) => c.handle),
        ...enabledXHandles.filter((h) => !xOptionSet.has(h.toLowerCase())),
      ])
    : xCreators.map((c) => c.handle);

  const enabledLibraryIds = [
    ...new Set(
      configRows
        .filter((row) => row.enabled && Boolean(row.matched_library_id))
        .map((row) => String(row.matched_library_id)),
    ),
  ];

  const connectionHasKey = Boolean(connection.secretCiphertext);
  const seededDemoKey = connection.status === "demo" && Boolean(connection.last4);
  const tokenTestedDefault = connectionHasKey
    ? connection.status === "connected" || connection.status === "demo"
    : seededDemoKey;
  const settingsBudget = budgetOrDefault(settingsRow.budget_cap_usd);
  const settingsTimezone =
    typeof settingsRow.timezone === "string" && isValidTimezone(settingsRow.timezone)
      ? settingsRow.timezone
      : DEFAULT_ONBOARDING_TIMEZONE;

  const platformsDefault = Object.fromEntries(
    ONBOARDING_PLATFORM_KEYS.map((platform) => [
      platform,
      isPlatformOn(platform, overrides),
    ]),
  ) as OnboardingPlatforms;

  const baseDraft: OnboardingDraft = {
    step: 1,
    workspaceName: workspace.name?.trim() || DEFAULT_ONBOARDING_WORKSPACE,
    role:
      typeof workspace.role === "string" &&
      (ONBOARDING_ROLES as readonly string[]).includes(workspace.role)
        ? workspace.role
        : DEFAULT_ONBOARDING_ROLE,
    goal:
      typeof workspace.goal === "string" &&
      (ONBOARDING_GOALS as readonly string[]).includes(workspace.goal)
        ? workspace.goal
        : DEFAULT_ONBOARDING_GOAL,
    tokenTested: tokenTestedDefault,
    tokenSkipped: false,
    last4: connection.last4 ?? null,
    connectionMode: connectionModeFromRow(connection),
    accountLabel:
      connection.status === "demo"
        ? "demo account"
        : tokenTestedDefault
          ? "Apify account"
          : null,
    plan: connection.status === "demo" ? "Apify Free plan" : null,
    budget: settingsBudget,
    platforms: platformsDefault,
    selected: selectedDefault,
    addedHandles: [],
    libraryAdded: enabledLibraryIds,
    time: (ONBOARDING_DAILY_TIMES as readonly string[]).includes(settingsRow.daily_time)
      ? settingsRow.daily_time
      : DEFAULT_ONBOARDING_TIME,
    maxPosts: (ONBOARDING_MAX_POSTS_OPTIONS as readonly number[]).includes(
      Number(settingsRow.max_posts_per_run),
    )
      ? Number(settingsRow.max_posts_per_run)
      : DEFAULT_ONBOARDING_MAX_POSTS,
    contribute: replay ? Boolean(settingsRow.contributor_opt_in) : true,
    timezone: settingsTimezone,
  };

  const storedRaw = readStoredDraftFromActorConfig(connection.actorConfig);
  const storedReplay = storedRaw.replay === true;
  const useStored = replay ? storedReplay : !storedReplay;
  let draft = baseDraft;
  if (useStored) {
    draft = mergeDraft(baseDraft, storedRaw);
  }

  const libraryIdSet = new Set(libraryIndex.map((item) => item.id));
  draft = {
    ...draft,
    libraryAdded: draft.libraryAdded.filter((id) => libraryIdSet.has(id)),
    addedHandles: sanitizeStoredHandleArray(draft.addedHandles),
    selected: sanitizeStoredHandleArray(draft.selected),
  };

  return {
    replay,
    workspace: {
      id: workspace.id,
      name: workspace.name,
      role: workspace.role,
      goal: workspace.goal,
      onboardingComplete: Boolean(workspace.onboarding_complete),
    },
    settings: {
      timezone: settingsTimezone,
      dailyTime: settingsRow.daily_time,
      maxPostsPerRun: Number(settingsRow.max_posts_per_run),
      budgetCapUsd: settingsBudget,
      contributorOptIn: Boolean(settingsRow.contributor_opt_in),
      demoMode: Boolean(settingsRow.demo_mode),
    },
    connection: publicConnectionFromValues({
      status: connection.status,
      last4: connection.last4,
      hasKey: connectionHasKey,
      budgetCapUsd: Number(connection.budgetCapUsd ?? settingsBudget),
    }),
    draft,
    xCreators,
    libraryIndex,
    demoMode: Boolean(settingsRow.demo_mode) || isDemoMode(),
  };
}

export async function saveOnboardingDraft(
  ctx: ActiveContext,
  rawPatch: unknown,
): Promise<{ ok: true; draft: StoredOnboardingDraft }> {
  const workspaceId = ctx.workspace.id;
  const patch = parseDraftPatch(rawPatch);
  await ensureConnection(workspaceId);

  const client = await pool.connect();
  try {
    await client.query("begin");
    const connRes = await client.query<{ id: string; actor_config: unknown }>(
      `select id, actor_config from provider_connections
        where workspace_id = $1 and provider = 'apify'
        order by priority asc, created_at asc, id asc
        limit 1 for update`,
      [workspaceId],
    );
    const primaryId = connRes.rows[0]?.id ?? null;
    const current = readStoredDraftFromActorConfig(connRes.rows[0]?.actor_config);
    const merged = mergeStoredDraft(current, patch);
    if (primaryId) {
      await client.query(
        `update provider_connections
            set actor_config = jsonb_set(
                  coalesce(actor_config, '{}'::jsonb),
                  '{_onboarding}',
                  $2::jsonb,
                  true
                ),
                updated_at = now()
          where id = $1`,
        [primaryId, JSON.stringify(merged)],
      );
    }
    if (
      patch.workspaceName !== undefined ||
      patch.role !== undefined ||
      patch.goal !== undefined
    ) {
      await client.query(
        `update workspaces
            set name = coalesce($2, name),
                role = coalesce($3, role),
                goal = coalesce($4, goal),
                updated_at = now()
          where id = $1`,
        [workspaceId, patch.workspaceName ?? null, patch.role ?? null, patch.goal ?? null],
      );
    }
    if (patch.budget !== undefined) {
      await client.query(
        `update workspace_settings
            set budget_cap_usd = $2::numeric, updated_at = now()
          where workspace_id = $1`,
        [workspaceId, patch.budget.toFixed(4)],
      );
      if (primaryId) {
        await client.query(
          `update provider_connections
              set budget_cap_usd = $2::numeric, updated_at = now()
            where id = $1`,
          [primaryId, patch.budget.toFixed(4)],
        );
      }
    }
    await client.query("commit");
    return { ok: true, draft: merged };
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function saveOnboardingConnection(
  ctx: ActiveContext,
  rawBody: unknown,
): Promise<OnboardingConnectionResponse> {
  const workspaceId = ctx.workspace.id;
  const parsed = connectionBodySchema.safeParse(rawBody ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new OnboardingError(400, "INVALID_BODY", issue?.message ?? "Invalid request body.");
  }
  const body = parsed.data;
  const { connection, settings } = await ensureConnection(workspaceId);
  const budgetFromBody =
    body.budgetCapUsd !== undefined ? roundBudget(body.budgetCapUsd) : undefined;

  if (body.action === "skip") {
    const result = await mutateStoredDraft(workspaceId, (current) => ({
      ...current,
      tokenSkipped: true,
      tokenTested: false,
    }));
    return {
      ok: true,
      connection: publicConnectionFromValues({
        status: connection.status,
        last4: connection.last4,
        hasKey: Boolean(connection.secretCiphertext),
        budgetCapUsd:
          budgetFromBody ??
          bodyBudget(connection.budgetCapUsd, settings.budgetCapUsd),
      }),
      draft: result.draft,
    };
  }

  if (body.action === "reset") {
    const result = await mutateStoredDraft(workspaceId, (current) => ({
      ...current,
      tokenTested: false,
      tokenSkipped: false,
      last4: null,
      connectionMode: null,
      accountLabel: null,
      plan: null,
      ...(budgetFromBody !== undefined ? { budget: budgetFromBody } : {}),
    }));
    return {
      ok: true,
      connection: publicConnectionFromValues({
        status: connection.status,
        last4: connection.last4,
        hasKey: Boolean(connection.secretCiphertext),
        budgetCapUsd:
          budgetFromBody ??
          bodyBudget(connection.budgetCapUsd, settings.budgetCapUsd),
      }),
      draft: result.draft,
    };
  }

  const token = (body.token ?? "").trim();

  if (!token) {
    if (budgetFromBody === undefined) {
      throw new OnboardingError(400, "TOKEN_REQUIRED", "Paste an Apify API token first.");
    }
    const client = await pool.connect();
    let nextBudget = budgetFromBody;
    let nextDraft: StoredOnboardingDraft = {};
    let updatedConnection = connection;
    try {
      await client.query("begin");
      const connRes = await client.query<{
        id: string;
        status: string;
        last4: string | null;
        secret_ciphertext: string | null;
        budget_cap_usd: string | number;
        actor_config: unknown;
      }>(
        `select id, status, last4, secret_ciphertext, budget_cap_usd, actor_config
           from provider_connections
          where workspace_id = $1 and provider = 'apify'
          order by priority asc, created_at asc, id asc
          limit 1 for update`,
        [workspaceId],
      );
      const row = connRes.rows[0];
      const stored = readStoredDraftFromActorConfig(row?.actor_config);
      nextBudget = budgetFromBody;
      nextDraft = { ...stored, budget: nextBudget };
      if (row?.id) {
        await client.query(
          `update provider_connections
              set budget_cap_usd = $2::numeric,
                  actor_config = jsonb_set(
                    coalesce(actor_config, '{}'::jsonb),
                    '{_onboarding}',
                    $3::jsonb,
                    true
                  ),
                  updated_at = now()
            where id = $1`,
          [row.id, nextBudget.toFixed(4), JSON.stringify(nextDraft)],
        );
      }
      await client.query(
        `update workspace_settings
            set budget_cap_usd = $2::numeric, updated_at = now()
          where workspace_id = $1`,
        [workspaceId, nextBudget.toFixed(4)],
      );
      await client.query("commit");
      updatedConnection = {
        ...connection,
        status: row?.status ?? connection.status,
        last4: row?.last4 ?? connection.last4,
        secretCiphertext: row?.secret_ciphertext ?? connection.secretCiphertext,
        budgetCapUsd: nextBudget,
      };
    } catch (err) {
      await client.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
    return {
      ok: true,
      connection: publicConnectionFromValues({
        status: updatedConnection.status,
        last4: updatedConnection.last4,
        hasKey: Boolean(updatedConnection.secretCiphertext),
        budgetCapUsd: nextBudget,
      }),
      draft: nextDraft,
    };
  }

  const demoPrefix = token.startsWith(DEMO_APIFY_TOKEN_PREFIX);
  const demoWorkspace = Boolean(settings.demoMode) || isDemoMode() || demoPrefix;
  const tested = await testApifyToken({
    token,
    workspaceDemo: demoWorkspace,
    envDemo: isDemoMode(),
  });
  if (!tested.ok) {
    throw new OnboardingError(
      422,
      "APIFY_TEST_FAILED",
      tested.error ?? "Apify rejected the token.",
    );
  }

  const encrypted = encryptSecret(token, {
    workspaceId,
    connectionId: connection.id,
    provider: connection.provider,
    masterKey: env.OPENEDEN_MASTER_KEY,
    keyVersion: KEY_VERSION,
  });
  const status = tested.mode === "demo" ? "demo" : "connected";

  const client = await pool.connect();
  let nextBudget = budgetFromBody ?? bodyBudget(connection.budgetCapUsd, settings.budgetCapUsd);
  let nextDraft: StoredOnboardingDraft = {};
  let nextLast4 = encrypted.last4;
  try {
    await client.query("begin");
    const connRes = await client.query<{
      id: string;
      status: string;
      last4: string | null;
      secret_ciphertext: string | null;
      budget_cap_usd: string | number;
      actor_config: unknown;
    }>(
      `select id, status, last4, secret_ciphertext, budget_cap_usd, actor_config
         from provider_connections
        where workspace_id = $1 and provider = 'apify'
        order by priority asc, created_at asc, id asc
        limit 1 for update`,
      [workspaceId],
    );
    const row = connRes.rows[0];
    const stored = readStoredDraftFromActorConfig(row?.actor_config);
    if (budgetFromBody === undefined) {
      const storedBudget = stored.budget;
      if (
        typeof storedBudget === "number" &&
        Number.isFinite(storedBudget) &&
        storedBudget >= 1 &&
        storedBudget <= 100
      ) {
        nextBudget = roundBudget(storedBudget);
      } else {
        nextBudget = bodyBudget(row?.budget_cap_usd, connection.budgetCapUsd);
      }
    }
    nextDraft = {
      ...stored,
      tokenTested: true,
      tokenSkipped: false,
      last4: encrypted.last4,
      connectionMode: tested.mode,
      accountLabel: tested.accountLabel ?? null,
      plan: tested.plan ?? null,
      budget: nextBudget,
    };
    if (row?.id) {
      await client.query(
        `update provider_connections
            set secret_ciphertext = $2,
                key_version = $3,
                last4 = $4,
                status = $5,
                tested_at = now(),
                budget_cap_usd = $6::numeric,
                actor_config = jsonb_set(
                  coalesce(actor_config, '{}'::jsonb),
                  '{_onboarding}',
                  $7::jsonb,
                  true
                ),
                cooldown_until = null,
                last_error = null,
                last_error_at = null,
                enabled = true,
                updated_at = now()
          where id = $1`,
        [
          row.id,
          encrypted.ciphertext,
          encrypted.keyVersion,
          encrypted.last4,
          status,
          nextBudget.toFixed(4),
          JSON.stringify(nextDraft),
        ],
      );
    }
    await client.query(
      `update workspace_settings
          set budget_cap_usd = $2::numeric, updated_at = now()
        where workspace_id = $1`,
      [workspaceId, nextBudget.toFixed(4)],
    );
    await client.query("commit");
    nextLast4 = encrypted.last4;
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  return {
    ok: true,
    connection: publicConnectionFromValues({
      status,
      last4: nextLast4,
      hasKey: true,
      budgetCapUsd: nextBudget,
    }),
    draft: nextDraft,
  };
}

function bodyBudget(a: unknown, b: unknown): number {
  return budgetOrDefault(b ?? a ?? DEFAULT_ONBOARDING_BUDGET);
}

async function mutateStoredDraft(
  workspaceId: string,
  mutate: (current: StoredOnboardingDraft) => StoredOnboardingDraft,
): Promise<{ draft: StoredOnboardingDraft }> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const connRes = await client.query<{ id: string; actor_config: unknown }>(
      `select id, actor_config from provider_connections
        where workspace_id = $1 and provider = 'apify'
        order by priority asc, created_at asc, id asc
        limit 1 for update`,
      [workspaceId],
    );
    const rowId = connRes.rows[0]?.id ?? null;
    const current = readStoredDraftFromActorConfig(connRes.rows[0]?.actor_config);
    const next = mutate(current);
    if (rowId) {
      await client.query(
        `update provider_connections
            set actor_config = jsonb_set(
                  coalesce(actor_config, '{}'::jsonb),
                  '{_onboarding}',
                  $2::jsonb,
                  true
                ),
                updated_at = now()
          where id = $1`,
        [rowId, JSON.stringify(next)],
      );
    }
    await client.query("commit");
    return { draft: next };
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

interface UpsertConfigParams {
  workspaceId: string;
  accountId: string;
  connectionId: string;
  platform: string;
  targetHandle: string;
  actor: string;
  input: Record<string, unknown>;
  maxItems: number;
  nextRunAt: Date;
}

async function upsertTrackingConfig(client: PoolClient, params: UpsertConfigParams): Promise<void> {
  const existing = await client.query<{ id: string }>(
    "select id from tracking_configs where workspace_id = $1 and account_id = $2 limit 1",
    [params.workspaceId, params.accountId],
  );
  if (existing.rows[0]) {
    await client.query(
      `update tracking_configs
          set connection_id = $2,
              platform = $3,
              target_handle = $4,
              enabled = true,
              cadence = 'Daily',
              actor = $5,
              input = $6::jsonb,
              max_items = $7,
              next_run_at = $8,
              last_error = null,
              updated_at = now()
        where id = $1`,
      [
        existing.rows[0].id,
        params.connectionId,
        params.platform,
        params.targetHandle,
        params.actor,
        JSON.stringify(params.input),
        params.maxItems,
        params.nextRunAt.toISOString(),
      ],
    );
    return;
  }
  await client.query(
    `insert into tracking_configs
       (id, workspace_id, account_id, connection_id, platform, target_handle, enabled,
        cadence, actor, input, max_items, next_run_at, created_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, true, 'Daily', $7, $8::jsonb, $9, $10, now(), now())`,
    [
      `tc-${randomUUID()}`,
      params.workspaceId,
      params.accountId,
      params.connectionId,
      params.platform,
      params.targetHandle,
      params.actor,
      JSON.stringify(params.input),
      params.maxItems,
      params.nextRunAt.toISOString(),
    ],
  );
}

export interface FinishOnboardingDeps {
  enqueueJob?: (data: ScrapeRunQueueMessage) => Promise<string | null>;
}

export async function finishOnboarding(
  ctx: ActiveContext,
  input: unknown,
  deps: FinishOnboardingDeps = {},
): Promise<OnboardingFinishResponse> {
  const parsed = finishBodySchema.safeParse(input ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new OnboardingError(400, "INVALID_BODY", issue?.message ?? "Invalid request body.");
  }
  const replay = Boolean(parsed.data.replay);
  const workspaceId = ctx.workspace.id;
  const bootstrap = await getOnboardingBootstrap(ctx, { replay });

  if (bootstrap.workspace.onboardingComplete && !replay) {
    throw new OnboardingError(
      409,
      "ALREADY_COMPLETE",
      "Onboarding is already complete. Open Replay from Settings to update it.",
    );
  }

  let draft = bootstrap.draft;
  if (parsed.data.draft !== undefined) {
    const incoming = parseDraftPatch(parsed.data.draft);
    draft = mergeDraft(draft, incoming);
  }

  const workspaceName = draft.workspaceName.trim().slice(0, 120);
  if (!workspaceName) {
    throw new OnboardingError(400, "WORKSPACE_NAME_REQUIRED", "Workspace name is required.");
  }
  if (!(ONBOARDING_ROLES as readonly string[]).includes(draft.role)) {
    throw new OnboardingError(400, "INVALID_ROLE", "Choose a valid role.");
  }
  if (!(ONBOARDING_GOALS as readonly string[]).includes(draft.goal)) {
    throw new OnboardingError(400, "INVALID_GOAL", "Choose a valid goal.");
  }
  if (!(ONBOARDING_DAILY_TIMES as readonly string[]).includes(draft.time)) {
    throw new OnboardingError(400, "INVALID_TIME", "Choose a valid daily scrape time.");
  }
  if (!(ONBOARDING_MAX_POSTS_OPTIONS as readonly number[]).includes(draft.maxPosts)) {
    throw new OnboardingError(400, "INVALID_MAX_POSTS", "Choose a valid max posts per run value.");
  }
  if (!draft.tokenTested && !draft.tokenSkipped) {
    throw new OnboardingError(
      422,
      "APIFY_NOT_READY",
      "Test your key first, or skip for now.",
    );
  }

  const budget = budgetOrDefault(draft.budget);
  const timezone = isValidTimezone(draft.timezone)
    ? draft.timezone
    : DEFAULT_ONBOARDING_TIMEZONE;
  const xHandles = uniqueCaseInsensitive([
    ...normalizeHandleList(draft.selected, "selected creators"),
    ...normalizeHandleList(draft.addedHandles, "added handles"),
  ]);
  const libraryAdded = sanitizeStoredLibraryIds(draft.libraryAdded);
  const libraryById = new Map(bootstrap.libraryIndex.map((item) => [item.id, item]));

  const client = await pool.connect();
  let connectionId = "";
  const now = new Date();
  const nextRunAt = nextDailyRunAt(draft.time, timezone, now);

  try {
    await client.query("begin");
    await client.query("select pg_advisory_xact_lock(hashtext($1))", [
      `openeden:onboarding:${workspaceId}`,
    ]);
    const wsRes = await client.query<{ onboarding_complete: boolean }>(
      "select onboarding_complete from workspaces where id = $1 for update",
      [workspaceId],
    );
    if (!wsRes.rows[0]) {
      throw new OnboardingError(404, "WORKSPACE_NOT_FOUND", "Workspace not found.");
    }
    if (wsRes.rows[0].onboarding_complete && !replay) {
      throw new OnboardingError(
        409,
        "ALREADY_COMPLETE",
        "Onboarding is already complete. Open Replay from Settings to update it.",
      );
    }
    const settingsRes = await client.query<SettingsRow>(
      `select workspace_id, timezone, daily_time, max_posts_per_run, budget_cap_usd,
              contributor_opt_in, demo_mode, actor_choices
         from workspace_settings where workspace_id = $1 for update`,
      [workspaceId],
    );
    const connRes = await client.query<{
      id: string;
      status: string;
      actor_config: Record<string, { actor?: string; enabled?: boolean }> | null;
      budget_cap_usd: string | number;
    }>(
      `select id, status, actor_config, budget_cap_usd
         from provider_connections
        where workspace_id = $1 and provider = 'apify'
        order by priority asc, created_at asc, id asc
        limit 1 for update`,
      [workspaceId],
    );
    if (!settingsRes.rows[0]) {
      throw new OnboardingError(404, "SETTINGS_NOT_FOUND", "Workspace settings not found.");
    }
    if (!connRes.rows[0]) {
      throw new OnboardingError(404, "CONNECTION_NOT_FOUND", "Apify connection row not found.");
    }
    connectionId = connRes.rows[0].id;

    const existingOverrides = mergeActorOverrides(
      connRes.rows[0].actor_config,
      settingsRes.rows[0].actor_choices as Record<string, { actor?: string; enabled?: boolean }>,
    );
    const finalOverrides: Record<string, { actor?: string; enabled?: boolean }> = {};
    for (const platform of PLATFORM_ORDER) {
      const prev = existingOverrides[platform];
      finalOverrides[platform] = {
        ...(prev?.actor ? { actor: prev.actor } : {}),
        enabled: Boolean(draft.platforms[platform]),
      };
    }

    await client.query(
      `update workspaces
          set name = $2,
              role = $3,
              goal = $4,
              onboarding_complete = true,
              updated_at = now()
        where id = $1`,
      [workspaceId, workspaceName, draft.role, draft.goal],
    );
    await client.query(
      `update workspace_settings
          set timezone = $2,
              daily_time = $3,
              max_posts_per_run = $4,
              budget_cap_usd = $5::numeric,
              contributor_opt_in = $6,
              actor_choices = $7::jsonb,
              updated_at = now()
        where workspace_id = $1`,
      [
        workspaceId,
        timezone,
        draft.time,
        draft.maxPosts,
        budget.toFixed(4),
        Boolean(draft.contribute),
        JSON.stringify(finalOverrides),
      ],
    );
    await client.query(
      `update provider_connections
          set budget_cap_usd = $2::numeric,
              actor_config = $3::jsonb,
              updated_at = now()
        where id = $1`,
      [connectionId, budget.toFixed(4), JSON.stringify(finalOverrides)],
    );

    const desiredAccountIds = new Set<string>();

    for (const handle of xHandles) {
      const accountRes = await client.query<{
        id: string;
        creator_id: string;
        handle: string;
      }>(
        `select id, creator_id, handle
           from creator_platform_accounts
          where platform = 'x' and lower(handle) = lower($1)
          limit 1`,
        [handle],
      );
      let accountId: string;
      let accountHandle: string;
      if (accountRes.rows[0]) {
        accountId = String(accountRes.rows[0].id);
        accountHandle = String(accountRes.rows[0].handle);
        await client.query(
          "update creator_platform_accounts set enabled = true, updated_at = now() where id = $1",
          [accountId],
        );
      } else {
        const normalized = normalizeCreatorHandle("x", handle);
        const cleanHandle = normalized.ok ? normalized.handle : handle.toLowerCase();
        const creatorRes = await client.query<{ id: string }>(
          "select id from creators where lower(handle) = lower($1) limit 1",
          [cleanHandle],
        );
        let creatorId: string;
        if (creatorRes.rows[0]) {
          creatorId = String(creatorRes.rows[0].id);
        } else {
          creatorId = `cr-${randomUUID()}`;
          await client.query(
            `insert into creators
               (id, name, handle, bio, avatar_url, type, origin, profile_snapshot, created_at, updated_at)
             values ($1, $2, $3, '', null, 'Founder', 'local', $4::jsonb, now(), now())`,
            [creatorId, `@${cleanHandle}`, cleanHandle, JSON.stringify({ source: "onboarding" })],
          );
        }
        accountId = `cpa-${randomUUID()}`;
        await client.query(
          `insert into creator_platform_accounts
             (id, creator_id, platform, platform_user_id, handle, profile_url, followers,
              posts_count, verified, enabled, frequency, max_posts, include_replies,
              include_reposts, exclude_from_feed, baseline, raw, created_at, updated_at)
           values ($1, $2, 'x', $3, $3, $4, 0, 0, false, true, 'Daily', $5, true, false,
                   false, 'all', $6::jsonb, now(), now())`,
          [
            accountId,
            creatorId,
            cleanHandle,
            `https://x.com/${cleanHandle}`,
            draft.maxPosts,
            JSON.stringify({ source: "onboarding", onboardingAdded: true }),
          ],
        );
        accountHandle = cleanHandle;
      }
      desiredAccountIds.add(accountId);
      await upsertTrackingConfig(client, {
        workspaceId,
        accountId,
        connectionId,
        platform: "x",
        targetHandle: accountHandle,
        actor: resolvePlatformActor("x", finalOverrides),
        input: { handle: accountHandle },
        maxItems: draft.maxPosts,
        nextRunAt,
      });
    }

    const selectedLibraryIds = libraryAdded.filter((id) => libraryById.has(id));
    const libraryRows = selectedLibraryIds
      .map((id) => libraryById.get(id))
      .filter((v): v is LibraryCreatorItem => Boolean(v));
    const libraryIdSet = new Set(bootstrap.libraryIndex.map((item) => item.id));

    for (const lib of libraryRows) {
      const platform = normalizePlatform(lib.platform);
      if (!platform) continue;
      const candidateHandle = `${lib.handle}-${platform}`;
      let creatorRes = await client.query<{ id: string }>(
        "select id from creators where id = $1 limit 1",
        [`cr-${lib.id}`],
      );
      if (!creatorRes.rows[0]) {
        creatorRes = await client.query<{ id: string }>(
          "select id from creators where lower(handle) = lower($1) limit 1",
          [candidateHandle],
        );
      }
      let creatorId: string;
      if (creatorRes.rows[0]) {
        creatorId = String(creatorRes.rows[0].id);
        await client.query(
          `update creators
              set name = $2,
                  origin = 'library',
                  avatar_url = coalesce($3, avatar_url),
                  contributor_count = $4,
                  public_post_count = $5,
                  last_contributed_at = coalesce($6, last_contributed_at),
                  updated_at = now()
            where id = $1`,
          [
            creatorId,
            lib.name,
            lib.avatarUrl,
            lib.contributorCount,
            lib.publicPostCount,
            lib.updatedAt ? new Date(lib.updatedAt) : null,
          ],
        );
      } else {
        creatorId = `cr-${lib.id}`;
        await client.query(
          `insert into creators
             (id, name, handle, bio, avatar_url, type, origin, contributor_count,
              public_post_count, last_contributed_at, profile_snapshot, created_at, updated_at)
           values ($1, $2, $3, $4, $5, 'Content & Creative', 'library', $6, $7, $8,
                   $9::jsonb, now(), now())`,
          [
            creatorId,
            lib.name,
            candidateHandle,
            `OpenEden Library creator (${lib.name})`,
            lib.avatarUrl,
            lib.contributorCount,
            lib.publicPostCount,
            lib.updatedAt ? new Date(lib.updatedAt) : new Date(),
            JSON.stringify({ libraryCreatorId: lib.id }),
          ],
        );
      }

      let accountRes = await client.query<{ id: string }>(
        "select id from creator_platform_accounts where id = $1 limit 1",
        [`acc-lib-${lib.id}`],
      );
      if (!accountRes.rows[0]) {
        accountRes = await client.query<{ id: string }>(
          `select id from creator_platform_accounts
            where platform = $1 and lower(handle) = lower($2) limit 1`,
          [platform, lib.handle],
        );
      }
      let accountId: string;
      if (accountRes.rows[0]) {
        accountId = String(accountRes.rows[0].id);
        await client.query(
          `update creator_platform_accounts
              set creator_id = $2,
                  platform = $3,
                  platform_user_id = $4,
                  handle = $5,
                  profile_url = coalesce(profile_url, $6),
                  followers = $7,
                  posts_count = $8,
                  enabled = true,
                  updated_at = now()
            where id = $1`,
          [
            accountId,
            creatorId,
            platform,
            lib.id,
            lib.handle,
            creatorProfileUrl(platform, lib.handle),
            lib.followers,
            lib.publicPostCount,
          ],
        );
      } else {
        accountId = `cpa-${randomUUID()}`;
        await client.query(
          `insert into creator_platform_accounts
             (id, creator_id, platform, platform_user_id, handle, profile_url, followers,
              posts_count, verified, enabled, frequency, max_posts, include_replies,
              include_reposts, exclude_from_feed, baseline, raw, created_at, updated_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, false, true, 'Daily', $9, true, false,
                   false, 'all', $10::jsonb, now(), now())`,
          [
            accountId,
            creatorId,
            platform,
            lib.id,
            lib.handle,
            creatorProfileUrl(platform, lib.handle),
            lib.followers,
            lib.publicPostCount,
            draft.maxPosts,
            JSON.stringify({ libraryCreatorId: lib.id }),
          ],
        );
      }
      desiredAccountIds.add(accountId);
      await upsertTrackingConfig(client, {
        workspaceId,
        accountId,
        connectionId,
        platform,
        targetHandle: lib.handle,
        actor: lib.actor || resolvePlatformActor(platform, finalOverrides),
        input: { handle: lib.handle, libraryCreatorId: lib.id },
        maxItems: draft.maxPosts,
        nextRunAt,
      });
    }

    const configRes = await client.query<{
      id: string;
      enabled: boolean;
      account_id: string | null;
      platform: string | null;
      platform_user_id: string | null;
      creator_origin: string | null;
      matched_library_id: string | null;
    }>(
      `select tc.id, tc.enabled, tc.account_id, a.platform, a.platform_user_id,
              c.origin as creator_origin, lc.id as matched_library_id
         from tracking_configs tc
         left join creator_platform_accounts a on a.id = tc.account_id
         left join creators c on c.id = a.creator_id
         left join library_creators lc
                on lc.platform = a.platform and lower(lc.handle) = lower(a.handle)
        where tc.workspace_id = $1`,
      [workspaceId],
    );
    for (const row of configRes.rows) {
      if (!row.enabled || !row.account_id) continue;
      if (desiredAccountIds.has(row.account_id)) continue;
      const managedX =
        row.creator_origin !== "library" && row.platform === "x";
      const managedLibrary =
        row.creator_origin === "library" &&
        (Boolean(row.matched_library_id) ||
          (row.platform_user_id !== null && libraryIdSet.has(String(row.platform_user_id))));
      if (managedX || managedLibrary) {
        await client.query(
          "update tracking_configs set enabled = false, updated_at = now() where id = $1",
          [row.id],
        );
      }
    }

    await client.query("commit");
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  let runId: string | null = null;
  let warning: string | undefined;
  try {
    const run: PublicRun = await createRunForWorkspace(
      { workspaceId, trigger: "onboarding", requestedBy: ctx.user.id },
      deps.enqueueJob ? { enqueueJob: deps.enqueueJob } : {},
    );
    runId = run.id;
  } catch (err) {
    if (err instanceof ActiveRunError) {
      runId = err.run.id;
      warning = "A scrape run is already in progress; opened the active run.";
    } else if (err instanceof WorkspaceConcurrencyError) {
      const runs = await listRuns(workspaceId, 10);
      const active = runs.find((run) => run.status === "queued" || run.status === "running");
      runId = active?.id ?? null;
      warning = err.message;
    } else if (err instanceof BudgetCapError) {
      warning = err.message;
    } else {
      console.error(
        "[onboarding] could not queue the first scrape run:",
        err instanceof Error ? err.message : "unknown error",
      );
      warning = "Workspace saved, but the first scrape run could not be queued.";
    }
  }

  return {
    ok: true,
    redirectTo: "/scraping",
    runId,
    ...(warning ? { warning } : {}),
  };
}

export async function skipOnboardingToApp(
  ctx: ActiveContext,
): Promise<{ ok: true; redirectTo: string }> {
  const workspaceId = ctx.workspace.id;
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("select pg_advisory_xact_lock(hashtext($1))", [
      `openeden:onboarding:${workspaceId}`,
    ]);
    await client.query(
      "update workspaces set onboarding_complete = true, updated_at = now() where id = $1",
      [workspaceId],
    );
    await client.query(
      `update provider_connections
          set actor_config = coalesce(actor_config, '{}'::jsonb) - '_onboarding',
              updated_at = now()
        where id = (
          select id from provider_connections
           where workspace_id = $1 and provider = 'apify'
           order by priority asc, created_at asc, id asc
           limit 1
        )`,
      [workspaceId],
    );
    await client.query("commit");
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  return { ok: true, redirectTo: "/discover" };
}
