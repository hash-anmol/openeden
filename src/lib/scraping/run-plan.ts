import type { Platform } from "@/lib/adapters/registry";
import { isSupportedPlatformActor, PLATFORM_ORDER, PLATFORMS } from "@/lib/adapters/registry";

export type ActorOverrides = Record<string, { actor?: string; enabled?: boolean } | string>;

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
}

export interface PlatformPlanEntry {
  platform: Platform;
  actor: string;
  isFallback: boolean;
  maxItems: number;
  targets: ScrapeTarget[];
  reserveUsd: number;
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

/** Small deterministic reserve estimate per platform, rounded up to the next cent. */
export function estimatePlatformReserveUsd(
  platform: Platform,
  creators: number,
  maxItems = 200,
  actor?: string,
): number {
  if (creators <= 0) return 0;
  const meta = PLATFORMS[platform];
  const pricePer1k = parsePriceUsd(meta.price);
  const expectedPerCreator = Math.min(2, Math.max(1, maxItems));
  const startFee = platform === "x" ? 0.006 : platform === "instagram" ? 0.005 : 0;
  // A switched fallback actor carries a different price in real life; keep the same estimate basis.
  void actor;
  const raw = 0.01 + creators * expectedPerCreator * (pricePer1k / 1000) + startFee;
  return Math.max(0.01, Math.ceil(raw * 100 - 1e-9) / 100);
}

export function buildRunPlan(input: {
  configs: PlanConfigInput[];
  overrides?: ActorOverrides | null;
  defaultMaxItems?: number;
}): RunPlan {
  const overrides = input.overrides ?? {};
  const platforms: PlatformPlanEntry[] = [];
  const included = new Set<Platform>();
  let creatorsCount = 0;
  let reserveUsd = 0;

  for (const platform of PLATFORM_ORDER) {
    if (!isPlatformOn(platform, overrides)) {
      continue;
    }
    const meta = PLATFORMS[platform];
    const actor = resolvePlatformActor(platform, overrides);
    const isFallback = actor === meta.fallback && meta.fallback !== meta.actor;

    const targets: ScrapeTarget[] = input.configs
      .filter((c) => c.enabled && c.platform === platform && c.accountId)
      .map((c) => ({
        configId: c.configId,
        accountId: c.accountId,
        creatorId: c.creatorId,
        platform,
        handle: c.handle,
        name: c.name || c.handle,
        bio: c.bio ?? null,
        avatarUrl: c.avatarUrl ?? null,
        followers: c.followers ?? 0,
        medianViews: c.medianViews ?? null,
        maxItems: c.maxItems || input.defaultMaxItems || 200,
        includeReposts: c.includeReposts ?? false,
        profileUrl: c.profileUrl ?? null,
      }));
    if (!targets.length) continue;

    const maxItems = Math.max(...targets.map((t) => t.maxItems));
    const platformReserve = estimatePlatformReserveUsd(platform, targets.length, maxItems, actor);
    platforms.push({ platform, actor, isFallback, maxItems, targets, reserveUsd: platformReserve });
    included.add(platform);
    creatorsCount += targets.length;
    reserveUsd += platformReserve;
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
