import type { Platform } from "@/lib/adapters/registry";
import {
  isFreePlatform,
  isSupportedPlatformActor,
  PLATFORM_ORDER,
  PLATFORMS,
} from "@/lib/adapters/registry";
import type { ScrapeKind } from "./types";

export type { ScrapeKind };

export type ActorOverrides = Record<string, { actor?: string; enabled?: boolean } | string>;

export type PlatformCapMap = Partial<Record<Platform, number>>;

export interface ScrapeCaps {
  backfill?: PlatformCapMap;
  ongoing?: PlatformCapMap;
}

export const MAX_POSTS_PER_BATCH = 100;

export const DEFAULT_BACKFILL_CAPS: Record<Platform, number> = {
  youtube: 50,
  x: 100,
  instagram: 50,
  linkedin: 30,
  substack: 20,
};

export const DEFAULT_ONGOING_CAPS: Record<Platform, number> = {
  youtube: 30,
  x: 50,
  instagram: 24,
  linkedin: 20,
  substack: 20,
};

export interface PlanConfigInput {
  configId: string;
  accountId: string;
  creatorId: string | null;
  platform: string;
  handle: string;
  name: string;
  bio?: string | null;
  avatarUrl?: string | null;
  followers: number;
  medianViews: number | null;
  maxItems: number;
  actor?: string | null;
  enabled: boolean;
  includeReposts?: boolean;
  profileUrl?: string | null;
  lastRunAt?: Date | string | null;
  nextRunAt?: Date | string | null;
  scrapeKind?: ScrapeKind | null;
}

export interface ScrapeTarget {
  configId: string;
  accountId: string;
  creatorId: string | null;
  platform: Platform;
  handle: string;
  name: string;
  bio: string | null;
  avatarUrl: string | null;
  followers: number;
  medianViews: number | null;
  maxItems: number;
  includeReposts?: boolean;
  profileUrl?: string | null;
  scrapeKind?: ScrapeKind;
}

export interface PlatformPlanEntry {
  platform: Platform;
  actor: string;
  isFallback: boolean;
  scrapeKind: ScrapeKind;
  targets: ScrapeTarget[];
  reserveUsd: number;
  maxItems?: number;
}

export interface RunPlan {
  platforms: PlatformPlanEntry[];
  creatorsCount: number;
  reserveUsd: number;
  excludedPlatforms: Platform[];
}

export interface PlanOverridesSource {
  actorChoices?: ActorOverrides | null;
  actorConfig?: ActorOverrides | null;
}

export interface BuildRunPlanScope {
  targetConfigIds?: string[];
  dueOnly?: boolean;
  platforms?: string[];
  scrapeKind?: ScrapeKind;
  now?: Date;
  caps?: ScrapeCaps | null;
}

function clampCap(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined;
  return Math.max(1, Math.floor(value));
}

function normalizeCapMap(value: unknown): PlatformCapMap {
  const out: PlatformCapMap = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const platform = key.toLowerCase() as Platform;
    if (!PLATFORM_ORDER.includes(platform)) continue;
    const cap = clampCap(raw);
    if (cap !== undefined) out[platform] = cap;
  }
  return out;
}

export function normalizeScrapeCaps(value: unknown): ScrapeCaps {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  const out: ScrapeCaps = {};
  const backfill = normalizeCapMap(record.backfill);
  const ongoing = normalizeCapMap(record.ongoing);
  if (Object.keys(backfill).length) out.backfill = backfill;
  if (Object.keys(ongoing).length) out.ongoing = ongoing;
  return out;
}

export function resolvePlatformCap(
  platform: Platform,
  kind: ScrapeKind,
  caps?: ScrapeCaps | null,
): number {
  const configured = kind === "backfill" ? caps?.backfill?.[platform] : caps?.ongoing?.[platform];
  const fallback =
    kind === "backfill" ? DEFAULT_BACKFILL_CAPS[platform] : DEFAULT_ONGOING_CAPS[platform];
  const cap = clampCap(configured) ?? fallback;
  return Math.max(1, Math.min(cap, MAX_POSTS_PER_BATCH));
}

export function resolveTargetMaxItems(
  platform: Platform,
  kind: ScrapeKind,
  requested: number | null | undefined,
  caps?: ScrapeCaps | null,
): number {
  const cap = resolvePlatformCap(platform, kind, caps);
  const req = clampCap(requested) ?? cap;
  return Math.max(1, Math.min(req, cap));
}

export function normalizeActorOverrides(value: unknown): Record<string, { actor?: string; enabled?: boolean }> {
  const out: Record<string, { actor?: string; enabled?: boolean }> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const platform = key.toLowerCase();
    if (typeof raw === "string") {
      out[platform] = { actor: raw };
      continue;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const rec = raw as Record<string, unknown>;
    const entry: { actor?: string; enabled?: boolean } = {};
    if (typeof rec.actor === "string" && rec.actor.trim()) entry.actor = rec.actor.trim();
    if (typeof rec.enabled === "boolean") entry.enabled = rec.enabled;
    if (Object.keys(entry).length) out[platform] = entry;
  }
  return out;
}

/** Canonical per-platform overrides: workspace actor_choices wins, connection actor_config fills gaps. */
export function mergeActorOverrides(
  ...sources: (ActorOverrides | null | undefined)[]
): Record<string, { actor?: string; enabled?: boolean }> {
  const merged: Record<string, { actor?: string; enabled?: boolean }> = {};
  for (const source of sources) {
    const normalized = normalizeActorOverrides(source);
    for (const [platform, entry] of Object.entries(normalized)) {
      merged[platform] = { ...merged[platform], ...entry };
    }
  }
  return merged;
}

export function resolvePlatformActor(platform: Platform, overrides: ActorOverrides): string {
  const meta = PLATFORMS[platform];
  const entry = overrides[platform];
  const candidate =
    typeof entry === "string" ? entry : entry && typeof entry === "object" ? entry.actor : undefined;
  if (candidate && isSupportedPlatformActor(platform, candidate)) return candidate;
  return meta.actor;
}

export function isPlatformOn(platform: Platform, overrides: ActorOverrides): boolean {
  const entry = overrides[platform];
  if (entry && typeof entry === "object" && entry.enabled === false) return false;
  return true;
}

export function parsePriceUsd(price: string): number {
  const match = price.match(/([0-9]+(?:\.[0-9]+)?)/);
  return match ? Number(match[1]) : 0;
}

/**
 * Reserve estimate using the actual per-creator post caps plus a per-run start fee.
 * Accepts either a creator count with a maxItems number/array, or an array of
 * targets ({ maxItems }) / caps so mixed per-creator caps are summed exactly.
 */
export function estimatePlatformReserveUsd(
  platform: Platform,
  creatorsOrTargets: number | Array<number | { maxItems?: number | null }>,
  maxItems?: number | number[],
  actor?: string,
  options?: { startFeeUsd?: number; scrapeKind?: ScrapeKind; caps?: ScrapeCaps | null },
): number {
  if (isFreePlatform(platform)) return 0;
  const meta = PLATFORMS[platform];
  const fallbackCap = resolvePlatformCap(platform, options?.scrapeKind ?? "backfill", options?.caps);
  let totalItems = 0;
  let creators = 0;

  if (Array.isArray(creatorsOrTargets)) {
    const caps = creatorsOrTargets.map((entry) =>
      clampCap(typeof entry === "number" ? entry : entry?.maxItems) ?? fallbackCap,
    );
    creators = caps.length;
    if (creators <= 0) return 0;
    totalItems = caps.reduce((sum, value) => sum + value, 0);
  } else {
    creators = Math.max(0, Math.floor(Number.isFinite(creatorsOrTargets) ? creatorsOrTargets : 0));
    if (creators <= 0) return 0;
    if (Array.isArray(maxItems)) {
      const caps = Array.from({ length: creators }, (_, index) => {
        const candidate = maxItems[index] ?? maxItems[maxItems.length - 1];
        return clampCap(candidate) ?? fallbackCap;
      });
      totalItems = caps.reduce((sum, value) => sum + value, 0);
    } else {
      const perCreator = clampCap(maxItems) ?? fallbackCap;
      totalItems = creators * perCreator;
    }
  }

  const pricePer1k = parsePriceUsd(meta.price);
  const startFee =
    options?.startFeeUsd ?? (platform === "x" ? 0.006 : platform === "instagram" ? 0.005 : 0);
  // A switched fallback actor carries a different price in real life; keep the same estimate basis.
  void actor;
  const raw = 0.01 + totalItems * (pricePer1k / 1000) + startFee;
  return Math.max(0.01, Math.ceil(raw * 100 - 1e-9) / 100);
}

function toTime(value: Date | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  return Number.isNaN(time) ? null : time;
}

function configKind(config: PlanConfigInput): ScrapeKind {
  if (config.scrapeKind === "backfill" || config.scrapeKind === "ongoing") return config.scrapeKind;
  return toTime(config.lastRunAt) !== null ? "ongoing" : "backfill";
}

function isConfigDue(config: PlanConfigInput, nowMs: number): boolean {
  const next = toTime(config.nextRunAt);
  if (next === null) return true;
  return next <= nowMs;
}

export function buildRunPlan(input: {
  configs: PlanConfigInput[];
  overrides?: ActorOverrides | null;
  defaultMaxItems?: number;
  targetConfigIds?: string[] | null;
  dueOnly?: boolean | null;
  platforms?: string[] | null;
  scrapeKind?: ScrapeKind | null;
  now?: Date;
} & Pick<BuildRunPlanScope, "caps">): RunPlan {
  const overrides = input.overrides ?? {};
  const platforms: PlatformPlanEntry[] = [];
  const included = new Set<Platform>();
  let creatorsCount = 0;
  let reserveUsd = 0;

  const targetIdSet = new Set(
    (input.targetConfigIds ?? []).map((id) => String(id)).filter(Boolean),
  );
  const platformSet = new Set(
    (input.platforms ?? []).map((platform) => String(platform).toLowerCase()).filter(Boolean),
  );
  const nowMs = (input.now ?? new Date()).getTime();

  const eligible = input.configs.filter((config) => {
    if (!config.enabled || !config.accountId) return false;
    if (targetIdSet.size && !targetIdSet.has(String(config.configId))) return false;
    if (platformSet.size && !platformSet.has(String(config.platform).toLowerCase())) return false;
    if (input.dueOnly && !isConfigDue(config, nowMs)) return false;
    return true;
  });

  for (const platform of PLATFORM_ORDER) {
    if (!isPlatformOn(platform, overrides)) {
      continue;
    }
    const meta = PLATFORMS[platform];
    const actor = resolvePlatformActor(platform, overrides);
    const isFallback = actor === meta.fallback && meta.fallback !== meta.actor;
    const platformConfigs = eligible.filter(
      (config) => String(config.platform).toLowerCase() === platform,
    );
    if (!platformConfigs.length) continue;

    for (const kind of ["backfill", "ongoing"] as const) {
      const kindConfigs = platformConfigs.filter(
        (config) => (input.scrapeKind ?? configKind(config)) === kind,
      );
      if (!kindConfigs.length) continue;
      const targets: ScrapeTarget[] = kindConfigs.map((config) => ({
        configId: config.configId,
        accountId: config.accountId,
        creatorId: config.creatorId,
        platform,
        handle: config.handle,
        name: config.name || config.handle,
        bio: config.bio ?? null,
        avatarUrl: config.avatarUrl ?? null,
        followers: config.followers ?? 0,
        medianViews: config.medianViews ?? null,
        maxItems: resolveTargetMaxItems(
          platform,
          kind,
          config.maxItems || input.defaultMaxItems || 200,
          input.caps,
        ),
        includeReposts: config.includeReposts ?? false,
        profileUrl: config.profileUrl ?? null,
        scrapeKind: kind,
      }));
      if (!targets.length) continue;
      const platformReserve = estimatePlatformReserveUsd(platform, targets, undefined, actor);
      platforms.push({
        platform,
        actor,
        isFallback,
        scrapeKind: kind,
        targets,
        reserveUsd: platformReserve,
      });
      included.add(platform);
      creatorsCount += targets.length;
      reserveUsd += platformReserve;
    }
  }

  const excludedPlatforms = PLATFORM_ORDER.filter((platform) => !included.has(platform));

  return {
    platforms,
    creatorsCount,
    reserveUsd: Math.round(reserveUsd * 100) / 100,
    excludedPlatforms,
  };
}

export function plannedPlatformMap(plan: RunPlan): Record<string, number> {
  const map: Record<string, number> = {};
  for (const entry of plan.platforms) map[entry.platform] = 0;
  return map;
}
