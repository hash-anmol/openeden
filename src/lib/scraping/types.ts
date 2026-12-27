import type { Platform, PlatformActorOption } from "@/lib/adapters/registry";
import type { PublicApifyAccount } from "@/server/scraping/apify-accounts";

export type RunStatus = "queued" | "running" | "succeeded" | "partial" | "failed";
export type RunTrigger = "scheduled" | "manual" | "onboarding" | "auto";
export type ScrapeKind = "backfill" | "ongoing";

export const ACTIVE_RUN_STATUSES: RunStatus[] = ["queued", "running"];
export const TERMINAL_RUN_STATUSES: RunStatus[] = ["succeeded", "partial", "failed"];

export interface RunStep {
  name: string;
  status: "pending" | "running" | "done" | "failed" | string;
  ms?: number;
  detail?: string;
}

export interface RunLogEntry {
  at?: string;
  level?: "info" | "ok" | "warn" | "error" | string;
  text: string;
}

export type RunLog = string | RunLogEntry;

export interface PublicRun {
  id: string;
  workspaceId: string;
  status: RunStatus;
  trigger: string;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  creators: number;
  postsScanned: number;
  postsNew: number;
  skippedDuplicates: number;
  postsByPlatform: Record<string, number>;
  costUsd: number;
  reservedUsd: number;
  contributedCount: number;
  error: string | null;
  note: string | null;
  logs: RunLog[];
  steps: RunStep[];
  actor: string | null;
  connectionId: string | null;
  accountLabel: string | null;
  accountLast4: string | null;
  apifyRunId: string | null;
  datasetId: string | null;
  createdAt: string;
  targetConfigIds: string[];
  dueOnly: boolean;
  platforms: string[];
  scrapeKind: ScrapeKind | null;
}

export interface PublicConnection {
  id: string;
  provider: string;
  label: string;
  status: string;
  last4: string | null;
  maskedKey: string;
  hasKey: boolean;
  budgetCapUsd: number;
  testedAt: string | null;
  actorConfig: Record<string, { actor?: string; enabled?: boolean }>;
  updatedAt: string | null;
}

export interface PlatformCard {
  key: Platform;
  name: string;
  short: string;
  icon: string;
  actor: string;
  primaryActor: string;
  fallbackActor: string;
  actorOptions: PlatformActorOption[];
  actorChoice: string;
  usingFallback: boolean;
  enabled: boolean;
  price: string;
  unit: string;
  note: string;
  handleHint: string;
  creators: number;
  posts: number;
}

export interface LibrarySummary {
  contributorOptIn: boolean;
  pending: number;
  sent: number;
  failed: number;
  lastSyncAt: string | null;
}

export interface ProjectedSpendPlatform {
  platform: Platform;
  creators: number;
  postCap: number;
  estimatedUsd: number;
}

export interface ProjectedSpendPreview {
  estimated: true;
  unscrapedCreators: number;
  platforms: ProjectedSpendPlatform[];
  estimatedTotalUsd: number;
  disclaimer: string;
}

export interface CircuitBreakerView {
  platform: Platform;
  state: "closed" | "open";
  tripped: boolean;
  consecutiveErrors: number;
  openedAt: string | null;
  openUntil: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  threshold: number;
  cooldownMinutes: number;
}

export interface DeadLetterCreatorView {
  configId: string;
  accountId: string | null;
  creatorId: string | null;
  handle: string;
  name: string;
  platform: string;
  lastError: string | null;
  lastErrorKind: string | null;
  lastErrorCode: string | null;
  deadLetterAt: string;
  retryCount: number;
}

export interface GuardrailsSnapshot {
  paused: boolean;
  pausedAt: string | null;
  pauseReason: string | null;
  dailyBudgetCapUsd: number | null;
  dailySpendUsd: number;
  dailyRemainingUsd: number | null;
  monthlyCapUsd: number;
  monthlySpendUsd: number;
  cacheDedupTtlHours: number;
  circuitBreakers: CircuitBreakerView[];
  deadLetters: DeadLetterCreatorView[];
  projectedBackfill: ProjectedSpendPreview;
}

export interface ScrapingStats {
  trackedCreators: number;
  postsTotal: number;
  spendUsd: number;
  budgetCapUsd: number;
  budgetPercent: number;
  nextRunAt: string;
  dailyTime: string;
  timezone: string;
  enabledPlatforms: Platform[];
  scrapingPaused: boolean;
  pausedReason: string | null;
}

export interface ScrapingSnapshot {
  fetchedAt: string;
  workspaceId: string;
  workspaceName: string;
  workspace: {
    timezone: string;
    dailyTime: string;
    maxPostsPerRun: number;
  };
  stats: ScrapingStats;
  runs: PublicRun[];
  platforms: PlatformCard[];
  connection: PublicConnection;
  accounts: PublicApifyAccount[];
  library: LibrarySummary;
  guardrails: GuardrailsSnapshot;
  demoMode: boolean;
}

export interface RunListResponse {
  runs: PublicRun[];
}

export interface RunResponse {
  run: PublicRun;
}

export interface TestConnectionResponse {
  ok: boolean;
  username?: string;
  plan?: string;
  error?: string;
  demo: boolean;
  last4?: string | null;
  testedAt?: string;
  account?: PublicApifyAccount;
  accounts?: PublicApifyAccount[];
}

export interface ConnectionResponse {
  connection: PublicConnection;
  accounts?: PublicApifyAccount[];
}

export interface ActorsResponse {
  actorConfig: Record<string, { actor?: string; enabled?: boolean }>;
}

export interface LibraryResponse {
  contributorOptIn: boolean;
  library: LibrarySummary;
}
