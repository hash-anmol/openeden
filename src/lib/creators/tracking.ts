export const TRACKING_FREQUENCIES = ["Daily", "Every 12h", "Weekly"] as const;
export type TrackingFrequency = (typeof TRACKING_FREQUENCIES)[number];

export const MAX_POSTS_OPTIONS = [50, 100, 200, 500] as const;

export const BASELINE_OPTIONS = [
  { value: "all", label: "All scraped posts" },
  { value: "last30", label: "Last 30 posts" },
] as const;
export type BaselineValue = (typeof BASELINE_OPTIONS)[number]["value"];

export interface TrackingStateLike {
  enabled: boolean;
  frequency: string;
  maxPosts: number;
  includeReplies: boolean;
  includeReposts: boolean;
  excludeFromFeed: boolean;
  baseline: string;
  pinActive?: boolean;
}

export interface TrackingDraft {
  enabled: boolean;
  frequency: string;
  maxPosts: number;
  includeReplies: boolean;
  includeReposts: boolean;
  excludeFromFeed: boolean;
  baseline: string;
  pinActive?: boolean;
}

export interface TrackingPatch {
  enabled?: boolean;
  frequency?: TrackingFrequency;
  maxPosts?: number;
  includeReplies?: boolean;
  includeReposts?: boolean;
  excludeFromFeed?: boolean;
  baseline?: BaselineValue;
  pinActive?: boolean;
}

export function trackingDraftFrom(source: TrackingStateLike): TrackingDraft {
  const draft: TrackingDraft = {
    enabled: source.enabled,
    frequency: normalizeFrequency(source.frequency) ?? "Daily",
    maxPosts: normalizeMaxPosts(source.maxPosts) ?? 200,
    includeReplies: source.includeReplies,
    includeReposts: source.includeReposts,
    excludeFromFeed: source.excludeFromFeed,
    baseline: normalizeBaseline(source.baseline) ?? "all",
  };
  if (source.pinActive !== undefined) draft.pinActive = Boolean(source.pinActive);
  return draft;
}

export function trackingPatchFromDraft(draft: TrackingDraft): TrackingPatch {
  const patch: TrackingPatch = {
    enabled: draft.enabled,
    frequency: normalizeFrequency(draft.frequency) ?? "Daily",
    maxPosts: normalizeMaxPosts(draft.maxPosts) ?? 200,
    includeReplies: draft.includeReplies,
    includeReposts: draft.includeReposts,
    excludeFromFeed: draft.excludeFromFeed,
    baseline: normalizeBaseline(draft.baseline) ?? "all",
  };
  if (draft.pinActive !== undefined) patch.pinActive = draft.pinActive;
  return patch;
}

export function normalizeFrequency(value: unknown): TrackingFrequency | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase().replace(/\s+/g, " ");
  if (key === "daily" || key === "day") return "Daily";
  if (
    key === "every 12h" ||
    key === "12h" ||
    key === "every12h" ||
    key === "2x daily" ||
    key === "twice daily"
  ) {
    return "Every 12h";
  }
  if (key === "weekly" || key === "week") return "Weekly";
  return null;
}

export function normalizeBaseline(value: unknown): BaselineValue | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  if (key === "all" || key === "all scraped posts" || key === "all_posts") return "all";
  if (
    key === "last30" ||
    key === "last 30" ||
    key === "last 30 posts" ||
    key === "last_30" ||
    key === "last30posts"
  ) {
    return "last30";
  }
  return null;
}

export function normalizeMaxPosts(value: unknown): number | null {
  const num =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  if (!Number.isInteger(num) || num < 10 || num > 5000) return null;
  return num;
}

export type TrackingPatchResult =
  | { ok: true; patch: TrackingPatch }
  | { ok: false; error: string };

export function normalizeTrackingPatch(raw: Record<string, unknown>): TrackingPatchResult {
  const patch: TrackingPatch = {};
  let hasAny = false;

  const boolFields = [
    "enabled",
    "includeReplies",
    "includeReposts",
    "excludeFromFeed",
    "pinActive",
  ] as const;

  for (const field of boolFields) {
    if (raw[field] === undefined) continue;
    if (typeof raw[field] !== "boolean") {
      return { ok: false, error: `${field} must be true or false.` };
    }
    patch[field] = raw[field] as boolean;
    hasAny = true;
  }

  if (raw.frequency !== undefined) {
    const frequency = normalizeFrequency(raw.frequency);
    if (!frequency) {
      return { ok: false, error: "Choose a valid frequency: Daily, Every 12h or Weekly." };
    }
    patch.frequency = frequency;
    hasAny = true;
  }

  if (raw.maxPosts !== undefined) {
    const maxPosts = normalizeMaxPosts(raw.maxPosts);
    if (maxPosts === null) {
      return { ok: false, error: "Max posts per run must be a whole number between 10 and 5,000." };
    }
    patch.maxPosts = maxPosts;
    hasAny = true;
  }

  if (raw.baseline !== undefined) {
    const baseline = normalizeBaseline(raw.baseline);
    if (!baseline) {
      return { ok: false, error: "Baseline must be all scraped posts or the last 30 posts." };
    }
    patch.baseline = baseline;
    hasAny = true;
  }

  if (!hasAny) {
    return { ok: false, error: "No tracking changes provided." };
  }
  return { ok: true, patch };
}
