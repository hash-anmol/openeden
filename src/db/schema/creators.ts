import { relations } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const creators = pgTable(
  "creators",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    handle: text("handle").notNull(),
    bio: text("bio").notNull().default(""),
    avatarUrl: text("avatar_url"),
    type: text("type").notNull().default("Founder"),
    origin: text("origin").notNull().default("local"),
    profileSnapshot: jsonb("profile_snapshot").$type<Record<string, unknown>>(),
    contributorCount: integer("contributor_count"),
    publicPostCount: integer("public_post_count"),
    lastContributedAt: timestamp("last_contributed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("creators_handle_unique").on(t.handle),
    index("creators_origin_idx").on(t.origin),
    index("creators_type_idx").on(t.type),
  ],
);

export const creatorPlatformAccounts = pgTable(
  "creator_platform_accounts",
  {
    id: text("id").primaryKey(),
    creatorId: text("creator_id")
      .notNull()
      .references(() => creators.id, { onDelete: "cascade" }),
    platform: text("platform").notNull(),
    platformUserId: text("platform_user_id"),
    handle: text("handle").notNull(),
    profileUrl: text("profile_url"),
    followers: integer("followers").notNull().default(0),
    postsCount: integer("posts_count").notNull().default(0),
    verified: boolean("verified").notNull().default(false),
    location: text("location"),
    joined: text("joined"),
    medianViews: integer("median_views"),
    maxViews: integer("max_views"),
    medianLikes: integer("median_likes"),
    lastScrapedAt: timestamp("last_scraped_at", { withTimezone: true }),
    newestPostAt: timestamp("newest_post_at", { withTimezone: true }),
    newestPostId: text("newest_post_id"),
    feedUrl: text("feed_url"),
    feedEtag: text("feed_etag"),
    feedLastModified: text("feed_last_modified"),
    enabled: boolean("enabled").notNull().default(true),
    frequency: text("frequency").notNull().default("Daily"),
    maxPosts: integer("max_posts").notNull().default(200),
    includeReplies: boolean("include_replies").notNull().default(true),
    includeReposts: boolean("include_reposts").notNull().default(false),
    excludeFromFeed: boolean("exclude_from_feed").notNull().default(false),
    baseline: text("baseline").notNull().default("all"),
    raw: jsonb("raw").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("creator_accounts_platform_handle_unique").on(t.platform, t.handle),
    index("creator_accounts_creator_idx").on(t.creatorId),
    index("creator_accounts_enabled_idx").on(t.enabled),
  ],
);

export const creatorsRelations = relations(creators, ({ many }) => ({
  accounts: many(creatorPlatformAccounts),
}));

export const creatorPlatformAccountsRelations = relations(creatorPlatformAccounts, ({ one }) => ({
  creator: one(creators, { fields: [creatorPlatformAccounts.creatorId], references: [creators.id] }),
}));
