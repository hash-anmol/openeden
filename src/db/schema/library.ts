import {
  bigint,
  primaryKey,
  bigserial,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const libraryContributions = pgTable(
  "library_contributions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: text("workspace_id").notNull(),
    platform: text("platform").notNull(),
    platformPostId: text("platform_post_id").notNull(),
    payloadHash: text("payload_hash").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [
    index("library_contributions_status_idx").on(t.status, t.createdAt),
    uniqueIndex("library_contributions_dedupe_idx").on(t.platform, t.platformPostId),
  ],
);

export const librarySyncState = pgTable("library_sync_state", {
  workspaceId: text("workspace_id").primaryKey(),
  cursor: bigint("cursor", { mode: "number" }).notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const ingestInstances = pgTable(
  "ingest_instances",
  {
    instanceId: text("instance_id").primaryKey(),
    tokenHash: text("token_hash").notNull(),
    status: text("status").notNull().default("active"),
    rateLimit: integer("rate_limit").notNull().default(500),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ingest_instances_token_hash_unique").on(t.tokenHash)],
);

export const libraryCreators = pgTable(
  "library_creators",
  {
    id: text("id").primaryKey(),
    platform: text("platform").notNull(),
    handle: text("handle").notNull(),
    name: text("name").notNull(),
    avatarUrl: text("avatar_url"),
    followers: integer("followers").notNull().default(0),
    publicPostCount: integer("public_post_count").notNull().default(0),
    contributorCount: integer("contributor_count").notNull().default(0),
    actor: text("actor"),
    lastContributedAt: timestamp("last_contributed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("library_creators_platform_handle_unique").on(t.platform, t.handle),
    index("library_creators_platform_idx").on(t.platform),
  ],
);

export const changeLog = pgTable(
  "change_log",
  {
    seq: bigserial("seq", { mode: "number" }).primaryKey(),
    entity: text("entity").notNull(),
    entityId: text("entity_id").notNull(),
    op: text("op").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("change_log_seq_idx").on(t.seq)],
);

export const libraryContributorMarks = pgTable(
  "library_contributor_marks",
  {
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    instanceId: text("instance_id").notNull(),
    firstAt: timestamp("first_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.entityType, t.entityId, t.instanceId] }),
    index("library_contributor_marks_entity_idx").on(t.entityType, t.entityId),
  ],
);

export const ingestIdempotency = pgTable(
  "ingest_idempotency",
  {
    idempotencyKey: text("idempotency_key").primaryKey(),
    instanceId: text("instance_id").notNull(),
    payloadHash: text("payload_hash").notNull(),
    response: jsonb("response").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ingest_idempotency_instance_idx").on(t.instanceId, t.createdAt)],
);
