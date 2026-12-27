import { relations } from "drizzle-orm";
import {
  boolean,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { creatorPlatformAccounts, creators } from "./creators";

const tsvector = customType<{ data: string; driverData: string }>({
  dataType() {
    return "tsvector";
  },
});

export type PostMediaKind = "video" | "short" | "image" | "carousel" | "text";
export type TranscriptSource = "youtube_captions" | "yt_dlp" | "apify";

export interface TranscriptSegment {
  startMs: number;
  durationMs: number;
  text: string;
}

export const posts = pgTable(
  "posts",
  {
    id: text("id").primaryKey(),
    creatorId: text("creator_id").references(() => creators.id, {
      onDelete: "set null",
    }),
    accountId: text("account_id").references(() => creatorPlatformAccounts.id, {
      onDelete: "set null",
    }),
    platform: text("platform").notNull(),
    platformPostId: text("platform_post_id").notNull(),
    url: text("url"),
    kind: text("kind").notNull().default("post"),
    creatorName: text("creator_name"),
    text: text("text").notNull().default(""),
    language: text("language"),
    title: text("title"),
    thumbnailUrl: text("thumbnail_url"),
    durationSeconds: integer("duration_seconds"),
    mediaKind: text("media_kind").$type<PostMediaKind>(),
    media: jsonb("media").$type<unknown>(),
    postedAt: timestamp("posted_at", { withTimezone: true }).notNull(),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    views: integer("views"),
    likes: integer("likes"),
    replies: integer("replies"),
    reposts: integer("reposts"),
    quotes: integer("quotes"),
    bookmarks: integer("bookmarks"),
    shares: integer("shares"),
    saves: integer("saves"),
    raw: jsonb("raw").$type<Record<string, unknown>>(),
    origin: text("origin").notNull().default("local"),
    collectedByInstanceId: text("collected_by_instance_id"),
    search: tsvector("search"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("posts_platform_post_unique").on(t.platform, t.platformPostId),
    index("posts_posted_at_idx").on(t.postedAt),
    index("posts_account_posted_idx").on(t.accountId, t.postedAt),
    index("posts_platform_kind_idx").on(t.platform, t.kind),
    index("posts_origin_idx").on(t.origin),
    index("posts_views_idx").on(t.views),
    index("posts_search_gin_idx").using("gin", t.search),
  ],
);

export const postTranscripts = pgTable("post_transcripts", {
  postId: text("post_id")
    .primaryKey()
    .references(() => posts.id, { onDelete: "cascade" }),
  source: text("source").$type<TranscriptSource>().notNull(),
  language: text("language").notNull().default("en"),
  fullText: text("full_text").notNull().default(""),
  segments: jsonb("segments").$type<TranscriptSegment[]>().notNull().default([]),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  costUsd: numeric("cost_usd", { precision: 10, scale: 6 }).notNull().default("0"),
  error: text("error"),
});

export const postMetrics = pgTable(
  "post_metrics",
  {
    id: text("id").primaryKey(),
    postId: text("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull().defaultNow(),
    views: integer("views"),
    likes: integer("likes"),
    replies: integer("replies"),
    reposts: integer("reposts"),
    quotes: integer("quotes"),
    bookmarks: integer("bookmarks"),
    shares: integer("shares"),
    saves: integer("saves"),
    source: text("source").notNull().default("seed"),
    scrapeRunId: text("scrape_run_id"),
  },
  (t) => [
    index("post_metrics_post_idx").on(t.postId, t.capturedAt),
    index("post_metrics_run_idx").on(t.scrapeRunId),
  ],
);

export const creatorBaselines = pgTable(
  "creator_baselines",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => creatorPlatformAccounts.id, { onDelete: "cascade" }),
    kind: text("kind").notNull().default("post"),
    metric: text("metric").notNull(),
    sampleSize: integer("sample_size").notNull().default(0),
    nonNullSamples: integer("non_null_samples").notNull().default(0),
    median: doublePrecision("median").notNull().default(0),
    p90: doublePrecision("p90"),
    p95: doublePrecision("p95"),
    p99: doublePrecision("p99"),
    windowDays: integer("window_days").notNull().default(30),
    methodVersion: text("method_version").notNull().default("v1"),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("creator_baselines_unique").on(t.accountId, t.kind, t.metric)],
);

export const postScores = pgTable(
  "post_scores",
  {
    id: text("id").primaryKey(),
    postId: text("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    metric: text("metric").notNull(),
    baselineId: text("baseline_id").references(() => creatorBaselines.id, { onDelete: "set null" }),
    multiple: numeric("multiple", { precision: 12, scale: 4 }),
    percentile: numeric("percentile", { precision: 8, scale: 6 }),
    eligible: boolean("eligible").notNull().default(false),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("post_scores_unique").on(t.postId, t.metric),
    index("post_scores_multiple_idx").on(t.multiple),
    index("post_scores_percentile_idx").on(t.percentile),
  ],
);

export const postsRelations = relations(posts, ({ one, many }) => ({
  account: one(creatorPlatformAccounts, {
    fields: [posts.accountId],
    references: [creatorPlatformAccounts.id],
  }),
  metrics: many(postMetrics),
  scores: many(postScores),
  transcript: one(postTranscripts, {
    fields: [posts.id],
    references: [postTranscripts.postId],
  }),
}));

export const postTranscriptsRelations = relations(postTranscripts, ({ one }) => ({
  post: one(posts, { fields: [postTranscripts.postId], references: [posts.id] }),
}));

export const postMetricsRelations = relations(postMetrics, ({ one }) => ({
  post: one(posts, { fields: [postMetrics.postId], references: [posts.id] }),
}));

export const creatorBaselinesRelations = relations(creatorBaselines, ({ one }) => ({
  account: one(creatorPlatformAccounts, {
    fields: [creatorBaselines.accountId],
    references: [creatorPlatformAccounts.id],
  }),
}));

export const postScoresRelations = relations(postScores, ({ one }) => ({
  post: one(posts, { fields: [postScores.postId], references: [posts.id] }),
  baseline: one(creatorBaselines, { fields: [postScores.baselineId], references: [creatorBaselines.id] }),
}));
