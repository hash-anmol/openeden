import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { creatorPlatformAccounts } from "./creators";

export const providerConnections = pgTable(
  "provider_connections",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    provider: text("provider").notNull().default("apify"),
    label: text("label").notNull().default("Apify"),
    secretCiphertext: text("secret_ciphertext"),
    keyVersion: integer("key_version").notNull().default(1),
    last4: text("last4"),
    status: text("status").notNull().default("connected"),
    testedAt: timestamp("tested_at", { withTimezone: true }),
    budgetCapUsd: numeric("budget_cap_usd", { precision: 10, scale: 4 }).default("5"),
    actorConfig: jsonb("actor_config").$type<Record<string, { actor?: string; enabled?: boolean }>>().notNull().default({}),
    priority: integer("priority").notNull().default(1),
    enabled: boolean("enabled").notNull().default(true),
    cooldownUntil: timestamp("cooldown_until", { withTimezone: true }),
    lastError: text("last_error"),
    lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("provider_connections_workspace_provider_idx").on(t.workspaceId, t.provider),
    index("provider_connections_priority_idx").on(t.workspaceId, t.provider, t.priority),
  ],
);

export const trackingConfigs = pgTable(
  "tracking_configs",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    accountId: text("account_id").references(() => creatorPlatformAccounts.id, {
      onDelete: "cascade",
    }),
    connectionId: text("connection_id").references(() => providerConnections.id, {
      onDelete: "set null",
    }),
    platform: text("platform").notNull(),
    targetHandle: text("target_handle"),
    enabled: boolean("enabled").notNull().default(true),
    cadence: text("cadence").notNull().default("Daily"),
    actor: text("actor"),
    input: jsonb("input").$type<Record<string, unknown>>(),
    maxItems: integer("max_items").notNull().default(200),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    lastError: text("last_error"),
    pinActive: boolean("pin_active").notNull().default(false),
    consecutiveEmptyRuns: integer("consecutive_empty_runs").notNull().default(0),
    retryCount: integer("retry_count").notNull().default(0),
    lastErrorKind: text("last_error_kind"),
    lastErrorCode: text("last_error_code"),
    lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
    deadLetterAt: timestamp("dead_letter_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("tracking_configs_workspace_account_unique").on(t.workspaceId, t.accountId),
    index("tracking_configs_due_idx").on(t.enabled, t.nextRunAt),
    index("tracking_configs_platform_idx").on(t.platform),
  ],
);

export const platformCircuitBreakers = pgTable(
  "platform_circuit_breakers",
  {
    workspaceId: text("workspace_id").notNull(),
    platform: text("platform").notNull(),
    state: text("state").notNull().default("closed"),
    consecutiveErrors: integer("consecutive_errors").notNull().default(0),
    openedAt: timestamp("opened_at", { withTimezone: true }),
    openUntil: timestamp("open_until", { withTimezone: true }),
    lastError: text("last_error"),
    lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.platform] }),
    index("platform_circuit_breakers_workspace_idx").on(t.workspaceId, t.state),
  ],
);

export const scrapeJobs = pgTable(
  "scrape_jobs",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    connectionId: text("connection_id").references(() => providerConnections.id, {
      onDelete: "set null",
    }),
    bossJobId: text("boss_job_id"),
    trigger: text("trigger").notNull().default("manual"),
    status: text("status").notNull().default("queued"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("scrape_jobs_idempotency_unique").on(t.idempotencyKey),
    index("scrape_jobs_workspace_idx").on(t.workspaceId, t.createdAt),
  ],
);

export const scrapeRuns = pgTable(
  "scrape_runs",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    provider: text("provider").notNull().default("apify"),
    connectionId: text("connection_id").references(() => providerConnections.id, {
      onDelete: "set null",
    }),
    jobId: text("job_id").references(() => scrapeJobs.id, { onDelete: "set null" }),
    apifyRunId: text("apify_run_id"),
    datasetId: text("dataset_id"),
    actor: text("actor"),
    status: text("status").notNull().default("queued"),
    trigger: text("trigger").notNull().default("scheduled"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    creators: integer("creators").notNull().default(0),
    postsScanned: integer("posts_scanned").notNull().default(0),
    postsNew: integer("posts_new").notNull().default(0),
    skippedDuplicates: integer("skipped_duplicates").notNull().default(0),
    postsByPlatform: jsonb("posts_by_platform").$type<Record<string, number>>().notNull().default({}),
    costUsd: numeric("cost_usd", { precision: 10, scale: 4 }).notNull().default("0"),
    reservedUsd: numeric("reserved_usd", { precision: 10, scale: 4 }).notNull().default("0"),
    contributedCount: integer("contributed_count").notNull().default(0),
    error: text("error"),
    note: text("note"),
    logs: jsonb("logs").$type<unknown[]>().notNull().default([]),
    steps: jsonb("steps").$type<unknown[]>().notNull().default([]),
    targetConfigIds: jsonb("target_config_ids").$type<string[]>().notNull().default([]),
    dueOnly: boolean("due_only").notNull().default(false),
    platforms: jsonb("platforms").$type<string[]>().notNull().default([]),
    scrapeKind: text("scrape_kind"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("scrape_runs_workspace_started_idx").on(t.workspaceId, t.startedAt)],
);

export const usageEvents = pgTable(
  "usage_events",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    runId: text("run_id").references(() => scrapeRuns.id, { onDelete: "set null" }),
    connectionId: text("connection_id").references(() => providerConnections.id, {
      onDelete: "set null",
    }),
    kind: text("kind").notNull(),
    amountUsd: numeric("amount_usd", { precision: 10, scale: 6 }).notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("usage_events_idempotency_unique").on(t.idempotencyKey),
    index("usage_events_workspace_idx").on(t.workspaceId),
    index("usage_events_connection_idx").on(t.workspaceId, t.connectionId, t.createdAt),
  ],
);
