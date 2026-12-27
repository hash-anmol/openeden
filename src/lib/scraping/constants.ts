export const MAX_WORKSPACE_CONCURRENT_RUNS = 2;
export const YOUTUBE_FREE_RSS_BACKFILL_LIMIT = 15;
export const SUBSTACK_FREE_RSS_BACKFILL_LIMIT = 20;
export const RAW_RETENTION_DAYS = 30;
export const MIN_BUDGET_CAP_USD = 1;
export const MAX_BUDGET_CAP_USD = 100;
export const DEFAULT_BUDGET_CAP_USD = 5;
export const DEMO_RUN_COST_USD = 0.02;

export const STEP_NAMES = [
  "Reserve budget",
  "Decrypt key",
  "Start actor",
  "Poll dataset",
  "Normalize & upsert",
  "Recompute scores",
] as const;

export const DEFAULT_DAILY_BUDGET_CAP_USD: number | null = null;
export const MIN_DAILY_BUDGET_CAP_USD = 0.01;
export const MAX_DAILY_BUDGET_CAP_USD = 1000;
export const DEFAULT_CACHE_DEDUP_TTL_HOURS = 24;
export const MIN_CACHE_DEDUP_TTL_HOURS = 0;
export const MAX_CACHE_DEDUP_TTL_HOURS = 720;

export const TRANSIENT_RETRY_LIMIT = 2;
export const RETRY_BACKOFF_BASE_MS = 5 * 60 * 1000;
export const RETRY_BACKOFF_MAX_MS = 60 * 60 * 1000;

export const CIRCUIT_BREAKER_ERROR_THRESHOLD = 5;
export const CIRCUIT_BREAKER_COOLDOWN_MINUTES = 30;
export const CIRCUIT_BREAKER_COOLDOWN_MS = CIRCUIT_BREAKER_COOLDOWN_MINUTES * 60 * 1000;

export const INACTIVITY_BACKOFF_DAYS = [3, 7, 14, 30] as const;
export const MAX_INACTIVITY_BACKOFF_DAYS = 30;
