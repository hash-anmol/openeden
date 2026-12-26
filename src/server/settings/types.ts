import type { Platform, PlatformActorOption } from "@/lib/adapters/registry";
import type { OutlierRules } from "@/lib/scoring";
import type { ActiveYouTubeStrategy, YouTubeStrategySetting } from "@/lib/youtube/config";
import type { ScrapeCaps } from "@/lib/scraping/run-plan";
import type { GuardrailsSnapshot } from "@/lib/scraping/types";
import type { PublicApifyAccount } from "@/server/scraping/apify-accounts";
import type { TagView } from "@/lib/tags";

export type ActorOverride = { actor?: string; enabled?: boolean };
export type ActorOverrideMap = Record<string, ActorOverride>;

export interface SettingsView {
  dailyTime: string;
  timezone: string;
  maxPostsPerRun: number;
  runFrequency: "daily";
  includeReplies: boolean;
  includeReposts: boolean;
  budgetCapUsd: number;
  outlierRules: OutlierRules;
  creatorTypes: string[];
  contributorOptIn: boolean;
  demoMode: boolean;
  scrapeCaps: ScrapeCaps;
  dailyBudgetCapUsd: number | null;
  scrapingPaused: boolean;
  scrapingPausedAt: string | null;
  scrapingPauseReason: string | null;
  cacheDedupTtlHours: number;
}

export interface SettingsDraft {
  dailyTime: string;
  timezone: string;
  maxPostsPerRun: number;
  runFrequency: "daily";
  includeReplies: boolean;
  includeReposts: boolean;
  outlierRules: OutlierRules;
}

export interface SettingsPlatformView {
  key: Platform;
  name: string;
  short: string;
  icon: string;
  actor: string;
  primaryActor: string;
  fallbackActor: string;
  actorOptions: PlatformActorOption[];
  enabled: boolean;
  price: string;
  unit: string;
  note: string;
  handleHint: string;
  creators: number;
  posts: number;
}

export interface PublicSettingsConnection {
  id: string;
  provider: string;
  label: string;
  status: string;
  last4: string | null;
  maskedKey: string;
  hasKey: boolean;
  budgetCapUsd: number;
  testedAt: string | null;
  actorConfig: ActorOverrideMap;
  updatedAt: string | null;
}

export interface ApifyTestResponse {
  ok: boolean;
  username?: string;
  plan?: string;
  error?: string;
  demo: boolean;
  last4: string | null;
  testedAt?: string;
  connection?: PublicSettingsConnection;
}

export interface LibrarySettingsView {
  contributorOptIn: boolean;
  pending: number;
  sent: number;
  failed: number;
  lastSyncAt: string | null;
  cursor: number;
}

export interface LastRunSummary {
  id: string;
  status: string;
  trigger: string;
  startedAt: string | null;
  finishedAt: string | null;
  creators: number;
  postsScanned: number;
  postsNew: number;
  postsByPlatform: Record<string, number>;
  costUsd: number;
  contributedCount: number;
  error: string | null;
  note: string | null;
}

export interface PublicYouTubeSettings {
  strategy: YouTubeStrategySetting;
  activeStrategy: ActiveYouTubeStrategy;
  strategyNote: string;
  hasApiKey: boolean;
  maskedKey: string;
  last4: string | null;
  status: string;
  testedAt: string | null;
  transcriptActor: string;
  transcriptCostCapUsd: number;
  pricingNote: string;
}

export interface SettingsSnapshot {
  fetchedAt: string;
  instanceDemoMode?: boolean;
  user: { name: string; email: string; role: string };
  workspace: {
    id: string;
    name: string;
    slug: string;
    onboardingComplete: boolean;
    demoMode: boolean;
  };
  settings: SettingsView;
  tags: TagView[];
  platforms: SettingsPlatformView[];
  connection: PublicSettingsConnection;
  accounts: PublicApifyAccount[];
  youtube: PublicYouTubeSettings;
  apify: {
    spendUsd: number;
    capUsd: number;
    percent: number;
  };
  library: LibrarySettingsView;
  guardrails: GuardrailsSnapshot;
  stats: {
    trackedCreators: number;
    enabledPlatforms: Platform[];
    lastRun: LastRunSummary | null;
    nextRunAt: string;
  };
  version: string;
}
