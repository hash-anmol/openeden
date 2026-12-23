import type { Platform } from "@/lib/adapters/registry";

export type OnboardingPlatforms = Record<Platform, boolean>;

export interface OnboardingDraft {
  step: number;
  workspaceName: string;
  role: string;
  goal: string;
  tokenTested: boolean;
  tokenSkipped: boolean;
  last4: string | null;
  connectionMode: "demo" | "live" | null;
  accountLabel: string | null;
  plan: string | null;
  budget: number;
  platforms: OnboardingPlatforms;
  selected: string[];
  addedHandles: string[];
  libraryAdded: string[];
  time: string;
  maxPosts: number;
  contribute: boolean;
  timezone: string;
}

export interface StoredOnboardingDraft extends Partial<OnboardingDraft> {
  replay?: boolean;
}

export interface XCreatorOption {
  handle: string;
  name: string;
  avatarUrl: string | null;
  followers: number | null;
  added?: boolean;
}

export interface LibraryCreatorItem {
  id: string;
  platform: string;
  handle: string;
  name: string;
  avatarUrl: string | null;
  followers: number;
  publicPostCount: number;
  contributorCount: number;
  actor: string | null;
  updatedAt: string;
  updated?: string;
}

export interface OnboardingConnectionPublic {
  status: string;
  last4: string | null;
  hasKey: boolean;
  maskedKey: string;
  budgetCapUsd: number;
  mode: "demo" | "live" | null;
}

export interface OnboardingBootstrap {
  replay: boolean;
  workspace: {
    id: string;
    name: string;
    role: string | null;
    goal: string | null;
    onboardingComplete: boolean;
  };
  settings: {
    timezone: string;
    dailyTime: string;
    maxPostsPerRun: number;
    budgetCapUsd: number;
    contributorOptIn: boolean;
    demoMode: boolean;
  };
  connection: OnboardingConnectionPublic;
  draft: OnboardingDraft;
  xCreators: XCreatorOption[];
  libraryIndex: LibraryCreatorItem[];
  demoMode: boolean;
}

export interface TestApifyResult {
  ok: boolean;
  mode: "demo" | "live";
  last4: string;
  accountLabel?: string;
  plan?: string;
  error?: string;
}

export interface OnboardingConnectionResponse {
  ok: boolean;
  connection: OnboardingConnectionPublic;
  draft: StoredOnboardingDraft;
}

export interface OnboardingFinishResponse {
  ok: boolean;
  redirectTo: string;
  runId: string | null;
  warning?: string;
}
