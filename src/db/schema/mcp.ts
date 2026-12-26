import {
  boolean,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { users, workspaces } from "./auth";
import { lists } from "./curation";

export const apiTokens = pgTable(
  "api_tokens",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    prefix: text("prefix").notNull(),
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("api_tokens_token_hash_unique").on(t.tokenHash),
    index("api_tokens_workspace_idx").on(t.workspaceId),
    index("api_tokens_user_idx").on(t.userId),
  ],
);

export const agentThreads = pgTable(
  "agent_threads",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    connectionId: text("connection_id"),
    title: text("title").notNull().default(""),
    status: text("status").notNull().default("queued"),
    contextType: text("context_type").notNull().default("general"),
    contextRefs: jsonb("context_refs").$type<unknown>().notNull().default([]),
    createdByUserId: text("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("agent_threads_workspace_status_idx").on(t.workspaceId, t.status),
    index("agent_threads_connection_idx").on(t.connectionId),
    index("agent_threads_workspace_created_idx").on(t.workspaceId, t.createdAt),
  ],
);

export const agentMessages = pgTable(
  "agent_messages",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id")
      .notNull()
      .references(() => agentThreads.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    actionKey: text("action_key"),
    contentMd: text("content_md").notNull().default(""),
    deliveryId: text("delivery_id"),
    status: text("status").notNull().default("pending"),
    error: text("error"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("agent_messages_delivery_id_unique").on(t.deliveryId),
    index("agent_messages_thread_created_idx").on(t.threadId, t.createdAt),
  ],
);

export const agentConnections = pgTable(
  "agent_connections",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    provider: text("provider").notNull().default("openbot_webhook"),
    endpointUrl: text("endpoint_url"),
    secretCiphertext: text("secret_ciphertext"),
    secretLast4: text("secret_last4"),
    model: text("model"),
    systemPrompt: text("system_prompt").notNull().default(""),
    avatarColor: text("avatar_color").notNull().default("#8bb6ee"),
    avatarEmoji: text("avatar_emoji").notNull().default("🤖"),
    quickActions: jsonb("quick_actions")
      .$type<Array<{ key: string; label: string; prompt?: string }>>()
      .notNull()
      .default([]),
    isDefault: boolean("is_default").notNull().default(false),
    enabled: boolean("enabled").notNull().default(true),
    lastPingAt: timestamp("last_ping_at", { withTimezone: true }),
    lastPingStatus: text("last_ping_status"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("agent_connections_workspace_slug_unique").on(t.workspaceId, t.slug),
    index("agent_connections_workspace_idx").on(t.workspaceId),
    index("agent_connections_workspace_default_idx").on(t.workspaceId, t.isDefault),
  ],
);

export const listItemNotes = pgTable(
  "list_item_notes",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    listId: text("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    itemType: text("item_type").notNull(),
    itemId: text("item_id").notNull(),
    userNote: text("user_note").notNull().default(""),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.listId, t.itemType, t.itemId] }),
    index("list_item_notes_list_idx").on(t.listId),
  ],
);
