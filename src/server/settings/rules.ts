import { DEFAULT_RULES, type OutlierRules } from "@/lib/scoring";
import { isSupportedPlatformActor, PLATFORM_ORDER, PLATFORMS, type Platform } from "@/lib/adapters/registry";
import type { ActorOverride, ActorOverrideMap } from "./types";
import {
  MAX_CACHE_DEDUP_TTL_HOURS,
  MAX_DAILY_BUDGET_CAP_USD,
  MIN_CACHE_DEDUP_TTL_HOURS,
  MIN_DAILY_BUDGET_CAP_USD,
} from "@/lib/scraping/constants";

export class SettingsValidationError extends Error {
  readonly code = "VALIDATION_ERROR";
  constructor(message: string) {
    super(message);
    this.name = "SettingsValidationError";
  }
}

export const APP_VERSION = "0.1.0";

export const DEFAULT_OUTLIER_RULES: OutlierRules = { ...DEFAULT_RULES };

export const DEFAULT_CREATOR_TYPES = [
  "GTM Engineer",
  "Founder",
  "Content & Creative",
  "AI & Automation",
];

export const DEFAULT_TIMEZONE = "Asia/Kolkata";
export const DEFAULT_DAILY_TIME = "06:00";
export const DEFAULT_MAX_POSTS_PER_RUN = 200;

export const DAILY_TIME_OPTIONS = ["05:00", "06:00", "07:00", "09:00"] as const;
export const ALLOWED_DAILY_TIMES = ["05:00", "06:00", "07:00", "08:00", "09:00"] as const;
export const MAX_POSTS_OPTIONS = [100, 200, 500] as const;
export const RUN_FREQUENCIES = ["daily"] as const;

export const TIMEZONE_OPTIONS = [
  { value: "Asia/Kolkata", label: "Asia/Kolkata (IST)" },
  { value: "UTC", label: "UTC" },
  { value: "America/New_York", label: "America/New_York (ET)" },
  { value: "America/Los_Angeles", label: "America/Los_Angeles (PT)" },
  { value: "Europe/London", label: "Europe/London (GMT/BST)" },
  { value: "Europe/Berlin", label: "Europe/Berlin (CET)" },
  { value: "Asia/Singapore", label: "Asia/Singapore (SGT)" },
  { value: "Australia/Sydney", label: "Australia/Sydney (AEST)" },
] as const;

export const PERCENTILE_OPTIONS = [
  { value: 0.99, label: "Top 1%" },
  { value: 0.97, label: "Top 3%" },
  { value: 0.95, label: "Top 5%" },
] as const;

export const MAX_CREATOR_TYPES = 20;
export const MAX_CREATOR_TYPE_LENGTH = 40;
export const MIN_BUDGET_CAP_USD = 1;
export const MAX_BUDGET_CAP_USD = 100;

export const OUTLIER_RULE_BOUNDS: Record<keyof OutlierRules, { min: number; max: number; integer?: boolean }> = {
  breakoutX: { min: 1.5, max: 100 },
  hiddenGemX: { min: 1.5, max: 100 },
  hiddenFollowers: { min: 100, max: 100_000_000, integer: true },
  viralDays: { min: 1, max: 365, integer: true },
  viralX: { min: 1.5, max: 100 },
  allTimePercentile: { min: 0.5, max: 0.9999 },
  minBaselinePosts: { min: 1, max: 1000, integer: true },
  minSamples: { min: 1, max: 1000, integer: true },
};

const RULE_KEYS = Object.keys(DEFAULT_RULES) as (keyof OutlierRules)[];

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/** Merge persisted JSONB with defaults, ignoring unknown or non-numeric fields. */
export function mergeOutlierRules(raw: unknown, base: OutlierRules = DEFAULT_OUTLIER_RULES): OutlierRules {
  const merged: OutlierRules = { ...base };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return merged;
  const record = raw as Record<string, unknown>;
  for (const key of RULE_KEYS) {
    if (!(key in record)) continue;
    const value = finiteNumber(record[key]);
    if (value !== null) merged[key] = value;
  }
  return merged;
}

export function readCreatorTypes(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    const cleaned = raw
      .filter((value): value is string => typeof value === "string")
      .map((value) => value.trim())
      .filter(Boolean);
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const value of cleaned) {
      const key = value.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(value);
    }
    if (unique.length) return unique.slice(0, MAX_CREATOR_TYPES);
  }
  return [...DEFAULT_CREATOR_TYPES];
}

export function validateOutlierRulesPatch(patch: unknown, current: OutlierRules): OutlierRules {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new SettingsValidationError("Outlier rules must be an object.");
  }
  const record = patch as Record<string, unknown>;
  const next: OutlierRules = { ...current };
  for (const key of RULE_KEYS) {
    if (!(key in record) || record[key] === undefined) continue;
    const raw = record[key];
    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      throw new SettingsValidationError(`${key} must be a finite number.`);
    }
    const bounds = OUTLIER_RULE_BOUNDS[key];
    if (bounds.integer && !Number.isInteger(raw)) {
      throw new SettingsValidationError(`${key} must be a whole number.`);
    }
    if (raw < bounds.min || raw > bounds.max) {
      if (key === "allTimePercentile") {
        throw new SettingsValidationError(
          "All-time percentile must be between 0.5 and 0.9999 (use 0.99 for the top 1%).",
        );
      }
      throw new SettingsValidationError(
        `${key} must be between ${bounds.min.toLocaleString("en-US")} and ${bounds.max.toLocaleString("en-US")}.`,
      );
    }
    next[key] = raw;
  }
  return next;
}

export function validateCreatorTypes(input: unknown): string[] {
  if (!Array.isArray(input)) {
    throw new SettingsValidationError("Creator types must be a list of names.");
  }
  if (input.length === 0) {
    throw new SettingsValidationError("Keep at least one creator type.");
  }
  if (input.length > MAX_CREATOR_TYPES) {
    throw new SettingsValidationError(`Use ${MAX_CREATOR_TYPES} creator types or fewer.`);
  }
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    if (typeof item !== "string") {
      throw new SettingsValidationError("Each creator type must be text.");
    }
    const trimmed = item.trim();
    if (!trimmed) throw new SettingsValidationError("Creator types cannot be empty.");
    if (trimmed.length > MAX_CREATOR_TYPE_LENGTH) {
      throw new SettingsValidationError(
        `Creator types must be ${MAX_CREATOR_TYPE_LENGTH} characters or fewer.`,
      );
    }
    if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
      throw new SettingsValidationError("Creator types cannot contain control characters.");
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) {
      throw new SettingsValidationError(`Duplicate creator type: ${trimmed}.`);
    }
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

export function validateDailyTime(value: unknown): string {
  if (typeof value !== "string" || !(ALLOWED_DAILY_TIMES as readonly string[]).includes(value.trim())) {
    throw new SettingsValidationError(
      `Daily scrape time must be one of ${ALLOWED_DAILY_TIMES.join(", ")}.`,
    );
  }
  return value.trim();
}

export function validateTimezone(value: unknown): string {
  if (typeof value !== "string") {
    throw new SettingsValidationError("Timezone must be an IANA timezone name.");
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 80) {
    throw new SettingsValidationError("Timezone must be an IANA timezone name.");
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed }).format(new Date());
  } catch {
    throw new SettingsValidationError(`Unknown timezone: ${trimmed}.`);
  }
  return trimmed;
}

export function validateMaxPostsPerRun(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    !(MAX_POSTS_OPTIONS as readonly number[]).includes(value)
  ) {
    throw new SettingsValidationError(`Max posts per run must be one of ${MAX_POSTS_OPTIONS.join(", ")}.`);
  }
  return value;
}

export function validateRunFrequency(value: unknown): "daily" {
  if (typeof value !== "string" || !(RUN_FREQUENCIES as readonly string[]).includes(value.trim())) {
    throw new SettingsValidationError("Run frequency must be daily.");
  }
  return "daily";
}

export function validateWorkspaceName(value: unknown): string {
  if (typeof value !== "string") {
    throw new SettingsValidationError("Workspace name is required.");
  }
  const trimmed = value.trim();
  if (!trimmed) throw new SettingsValidationError("Workspace name is required.");
  if (trimmed.length > 80) {
    throw new SettingsValidationError("Workspace name must be 80 characters or fewer.");
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new SettingsValidationError("Workspace name cannot contain control characters.");
  }
  return trimmed;
}

export function validateBudgetCap(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new SettingsValidationError("Budget cap must be a number.");
  }
  if (value < MIN_BUDGET_CAP_USD || value > MAX_BUDGET_CAP_USD) {
    throw new SettingsValidationError(
      `Budget cap must be between $${MIN_BUDGET_CAP_USD} and $${MAX_BUDGET_CAP_USD}.`,
    );
  }
  return Math.round(value * 100) / 100;
}

export function validateApifyTokenFormat(token: string): string | null {
  const value = (token || "").trim();
  if (!value) return "Apify token is required.";
  if (value.length < 15) return "Apify token looks too short (expected apify_api_…).";
  if (!value.startsWith("apify_api_")) return "Apify token must start with apify_api_.";
  return null;
}

export function shouldUseDemoApify(input: {
  token?: string | null;
  workspaceDemoMode?: boolean | null;
  instanceDemoMode?: boolean | null;
  connectionStatus?: string | null;
}): boolean {
  const token = (input.token ?? "").trim();
  return Boolean(
    input.workspaceDemoMode ||
      input.instanceDemoMode ||
      input.connectionStatus === "demo" ||
      token.startsWith("apify_api_demo_"),
  );
}

export interface ActorConfigPatchInput {
  platform?: string;
  actor?: string;
  enabled?: boolean;
  actorConfig?: Record<string, ActorOverride>;
}

export function validateActorConfigPatch(
  current: ActorOverrideMap,
  patch: ActorConfigPatchInput,
): ActorOverrideMap {
  const merged: ActorOverrideMap = {};
  for (const [key, value] of Object.entries(current)) {
    merged[key] = { ...value };
  }

  const entries: [string, ActorOverride][] = [];
  if (patch.platform !== undefined) {
    const key = patch.platform.toLowerCase();
    const entry: ActorOverride = {};
    if (patch.actor !== undefined) entry.actor = patch.actor;
    if (patch.enabled !== undefined) entry.enabled = patch.enabled;
    if (Object.keys(entry).length === 0) {
      throw new SettingsValidationError("Provide an actor or enabled value to update.");
    }
    entries.push([key, entry]);
  } else if (patch.actor !== undefined || patch.enabled !== undefined) {
    throw new SettingsValidationError("Platform is required when updating an actor or enabled state.");
  }
  if (patch.actorConfig) {
    if (typeof patch.actorConfig !== "object" || Array.isArray(patch.actorConfig)) {
      throw new SettingsValidationError("actorConfig must be an object keyed by platform.");
    }
    for (const [key, value] of Object.entries(patch.actorConfig)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new SettingsValidationError(`actorConfig.${key} must be an object.`);
      }
      entries.push([key.toLowerCase(), value]);
    }
  }
  if (!entries.length) {
    throw new SettingsValidationError("No actor configuration fields provided.");
  }

  for (const [platformKey, entry] of entries) {
    if (!PLATFORM_ORDER.includes(platformKey as Platform)) {
      throw new SettingsValidationError(`Unknown platform: ${platformKey}.`);
    }
    const platform = platformKey as Platform;
    const meta = PLATFORMS[platform];
    const next: ActorOverride = { ...merged[platform] };
    if (entry.actor !== undefined) {
      const actor = typeof entry.actor === "string" ? entry.actor.trim() : "";
      if (!isSupportedPlatformActor(platform, actor)) {
        throw new SettingsValidationError(
          `Actor for ${meta.name} must be ${meta.actor} (primary) or ${meta.fallback} (fallback), or a supported value actor.`,
        );
      }
      next.actor = actor;
    }
    if (entry.enabled !== undefined) {
      if (typeof entry.enabled !== "boolean") {
        throw new SettingsValidationError("Platform enabled must be a boolean.");
      }
      next.enabled = entry.enabled;
    }
    merged[platform] = next;
  }
  return merged;
}

export function validateDailyBudgetCap(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new SettingsValidationError("Daily budget cap must be a number or null to disable.");
  }
  if (value < MIN_DAILY_BUDGET_CAP_USD || value > MAX_DAILY_BUDGET_CAP_USD) {
    throw new SettingsValidationError(
      `Daily budget cap must be between $${MIN_DAILY_BUDGET_CAP_USD} and $${MAX_DAILY_BUDGET_CAP_USD}.`,
    );
  }
  return Math.round(value * 100) / 100;
}

export function validateCacheDedupTtlHours(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new SettingsValidationError("Cache dedup TTL must be a whole number of hours.");
  }
  if (value < MIN_CACHE_DEDUP_TTL_HOURS || value > MAX_CACHE_DEDUP_TTL_HOURS) {
    throw new SettingsValidationError(
      `Cache dedup TTL must be between ${MIN_CACHE_DEDUP_TTL_HOURS} and ${MAX_CACHE_DEDUP_TTL_HOURS} hours.`,
    );
  }
  return value;
}

export function validateScrapingPauseReason(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") {
    throw new SettingsValidationError("Pause reason must be text.");
  }
  const trimmed = value.trim();
  if (trimmed.length > 200) {
    throw new SettingsValidationError("Pause reason must be 200 characters or fewer.");
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new SettingsValidationError("Pause reason cannot contain control characters.");
  }
  return trimmed || null;
}
