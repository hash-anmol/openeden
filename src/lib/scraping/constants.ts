export const MAX_WORKSPACE_CONCURRENT_RUNS = 2;
export const YOUTUBE_FREE_RSS_BACKFILL_LIMIT = 15;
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
