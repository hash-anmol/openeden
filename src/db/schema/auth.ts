import { relations } from "drizzle-orm";
import type { ScrapeCaps } from "@/lib/scraping/run-plan";
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    role: text("role").notNull().default("admin"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("users_email_unique").on(t.email)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [uniqueIndex("sessions_token_unique").on(t.token), index("sessions_user_idx").on(t.userId)],
);

export const accounts = pgTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("accounts_user_idx").on(t.userId)],
);

export const verifications = pgTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)],
);

export const passkeys = pgTable(
  "passkeys",
  {
    id: text("id").primaryKey(),
    name: text("name"),
    publicKey: text("public_key").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    credentialID: text("credential_id").notNull(),
    counter: integer("counter").notNull().default(0),
    deviceType: text("device_type").notNull(),
    backedUp: boolean("backed_up").notNull().default(false),
    transports: text("transports"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    aaguid: text("aaguid"),
  },
  (t) => [index("passkeys_user_idx").on(t.userId), index("passkeys_credential_id_idx").on(t.credentialID)],
);

export const workspaces = pgTable(
  "workspaces",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role"),
    goal: text("goal"),
    onboardingComplete: boolean("onboarding_complete").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("workspaces_slug_unique").on(t.slug)],
);

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("owner"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("workspace_members_unique").on(t.workspaceId, t.userId)],
);

export const invitations = pgTable(
  "invitations",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").notNull().default("member"),
    token: text("token").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("invitations_token_unique").on(t.token)],
);

export const instanceSettings = pgTable("instance_settings", {
  id: text("id").primaryKey().default("singleton"),
  instanceId: text("instance_id").notNull(),
  setupLocked: boolean("setup_locked").notNull().default(false),
  adminUserId: text("admin_user_id"),
  defaultWorkspaceId: text("default_workspace_id"),
  demoMode: boolean("demo_mode").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const DEFAULT_OUTLIER_RULES = {
  breakoutX: 5,
  hiddenGemX: 3,
  hiddenFollowers: 10000,
  viralDays: 14,
  viralX: 3,
  allTimePercentile: 0.99,
  minBaselinePosts: 20,
  minSamples: 5,
};

export const DEFAULT_CREATOR_TYPES = [
  "GTM Engineer",
  "Founder",
  "Content & Creative",
  "AI & Automation",
];

export const workspaceSettings = pgTable("workspace_settings", {
  workspaceId: text("workspace_id")
    .primaryKey()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  timezone: text("timezone").notNull().default("Asia/Kolkata"),
  dailyTime: text("daily_time").notNull().default("06:00"),
  maxPostsPerRun: integer("max_posts_per_run").notNull().default(200),
  budgetCapUsd: numeric("budget_cap_usd", { precision: 10, scale: 4 }).notNull().default("5"),
  defaultIncludeReplies: boolean("default_include_replies").notNull().default(true),
  defaultIncludeReposts: boolean("default_include_reposts").notNull().default(false),
  demoMode: boolean("demo_mode").notNull().default(false),
  contributorOptIn: boolean("contributor_opt_in").notNull().default(false),
  outlierRules: jsonb("outlier_rules").$type<typeof DEFAULT_OUTLIER_RULES>().notNull().default(DEFAULT_OUTLIER_RULES),
  creatorTypes: jsonb("creator_types").$type<string[]>().notNull().default(DEFAULT_CREATOR_TYPES),
  actorChoices: jsonb("actor_choices").$type<Record<string, unknown>>().notNull().default({}),
  scrapeCaps: jsonb("scrape_caps").$type<ScrapeCaps>().notNull().default({}),
  dailyBudgetCapUsd: numeric("daily_budget_cap_usd", { precision: 10, scale: 4 }),
  scrapingPaused: boolean("scraping_paused").notNull().default(false),
  scrapingPausedAt: timestamp("scraping_paused_at", { withTimezone: true }),
  scrapingPauseReason: text("scraping_pause_reason"),
  cacheDedupTtlHours: integer("cache_dedup_ttl_hours").notNull().default(24),
  youtubeStrategy: text("youtube_strategy")
    .$type<"auto" | "rss_api" | "rss_apify" | "apify_only">()
    .notNull()
    .default("auto"),
  youtubeTranscriptActor: text("youtube_transcript_actor")
    .notNull()
    .default("streamers/youtube-scraper"),
  youtubeTranscriptCostCapUsd: numeric("youtube_transcript_cost_cap_usd", {
    precision: 10,
    scale: 4,
  })
    .notNull()
    .default("0.05"),
  instagramTranscriptActor: text("instagram_transcript_actor")
    .notNull()
    .default("firsthand/instagram-reel-transcripts"),
  instagramTranscriptCostCapUsd: numeric("instagram_transcript_cost_cap_usd", {
    precision: 10,
    scale: 4,
  })
    .notNull()
    .default("0.05"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const usersRelations = relations(users, ({ many }) => ({
  sessions: many(sessions),
  accounts: many(accounts),
  passkeys: many(passkeys),
  memberships: many(workspaceMembers),
}));

export const workspacesRelations = relations(workspaces, ({ one, many }) => ({
  owner: one(users, { fields: [workspaces.ownerId], references: [users.id] }),
  members: many(workspaceMembers),
  settings: one(workspaceSettings, {
    fields: [workspaces.id],
    references: [workspaceSettings.workspaceId],
  }),
}));
