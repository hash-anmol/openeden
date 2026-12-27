export type YouTubeStrategySetting = "auto" | "rss_api" | "rss_apify" | "apify_only";

export type ActiveYouTubeStrategy =
  | "RSS + YouTube API"
  | "RSS + Apify stats"
  | "Apify only";

export const YOUTUBE_STRATEGY_OPTIONS: readonly YouTubeStrategySetting[] = [
  "auto",
  "rss_api",
  "rss_apify",
  "apify_only",
];

export const DEFAULT_YOUTUBE_TRANSCRIPT_ACTOR = "streamers/youtube-scraper";
export const DEFAULT_YOUTUBE_TRANSCRIPT_COST_CAP_USD = 0.05;
export const MIN_YOUTUBE_TRANSCRIPT_COST_CAP_USD = 0.01;
export const MAX_YOUTUBE_TRANSCRIPT_COST_CAP_USD = 5;

export const YOUTUBE_TRANSCRIPT_PRICING_NOTE =
  "Per-transcript reserve is a configurable estimate used as an Apify maxTotalChargeUsd guardrail; actual actor pricing may vary and is only known after the run settles.";

export const YOUTUBE_STRATEGY_NOTES: Record<ActiveYouTubeStrategy, string> = {
  "RSS + YouTube API":
    "Free YouTube Atom/RSS discovery (long-form + Shorts) enriched through your encrypted YouTube Data API v3 key in batches of 50 videos.",
  "RSS + Apify stats":
    "YouTube Data API key is not configured, so discovery stays RSS-first while Apify supplies stats as a low-cost fallback.",
  "Apify only":
    "Skips free RSS discovery and runs the configured Apify YouTube actor for discovery and historical archive backfill.",
};

export function normalizeYouTubeStrategySetting(value: unknown): YouTubeStrategySetting {
  if (typeof value === "string") {
    const trimmed = value.trim() as YouTubeStrategySetting;
    if ((YOUTUBE_STRATEGY_OPTIONS as readonly string[]).includes(trimmed)) return trimmed;
  }
  return "auto";
}

export function validateYouTubeStrategySetting(value: unknown): YouTubeStrategySetting {
  if (
    typeof value !== "string" ||
    !(YOUTUBE_STRATEGY_OPTIONS as readonly string[]).includes(value.trim())
  ) {
    throw new Error(`YouTube strategy must be one of ${YOUTUBE_STRATEGY_OPTIONS.join(", ")}.`);
  }
  return value.trim() as YouTubeStrategySetting;
}

export function resolveActiveYouTubeStrategy(input: {
  configured?: string | null;
  hasYouTubeApiKey: boolean;
  hasApifyKey?: boolean;
}): ActiveYouTubeStrategy {
  const configured = normalizeYouTubeStrategySetting(input.configured);
  const hasApify = input.hasApifyKey !== false;
  if (configured === "apify_only") return "Apify only";
  if (configured === "rss_apify") return "RSS + Apify stats";
  if (configured === "rss_api") {
    if (input.hasYouTubeApiKey) return "RSS + YouTube API";
    return hasApify ? "RSS + Apify stats" : "Apify only";
  }
  if (input.hasYouTubeApiKey) return "RSS + YouTube API";
  return hasApify ? "RSS + Apify stats" : "Apify only";
}

export function validateYouTubeApiKey(value: string): string | null {
  const key = (value ?? "").trim();
  if (!key) return "YouTube Data API key is required.";
  if (key.length < 8) return "YouTube Data API key looks too short.";
  if (key.length > 300) return "YouTube Data API key is too long.";
  if (/[\s\u0000-\u001f\u007f]/.test(key)) {
    return "YouTube Data API key cannot contain whitespace or control characters.";
  }
  return null;
}

export function validateYouTubeTranscriptActor(value: string): string | null {
  const actor = (value ?? "").trim();
  if (!actor) return "Transcript actor is required.";
  if (actor.length > 120) return "Transcript actor must be 120 characters or fewer.";
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(actor)) {
    return "Transcript actor must use the owner/actor-slug format.";
  }
  return null;
}

export function validateYouTubeTranscriptCostCap(value: number): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "Per-transcript cost guardrail must be a number.";
  }
  if (
    value < MIN_YOUTUBE_TRANSCRIPT_COST_CAP_USD ||
    value > MAX_YOUTUBE_TRANSCRIPT_COST_CAP_USD
  ) {
    return `Per-transcript cost guardrail must be between $${MIN_YOUTUBE_TRANSCRIPT_COST_CAP_USD.toFixed(2)} and $${MAX_YOUTUBE_TRANSCRIPT_COST_CAP_USD.toFixed(2)}.`;
  }
  return null;
}
