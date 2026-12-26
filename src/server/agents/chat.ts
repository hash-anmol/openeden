import { randomUUID } from "node:crypto";
import { pool } from "@/lib/db";
import { env } from "@/lib/env";
import {
  composeActionPrompt,
  getQuickActionsForContext,
  resolveAgentContextType,
  buildCopyMcpPrompt,
} from "@/lib/agents/presets";
import { buildOpenBotHeaders } from "@/lib/agents/hmac";
import type {
  AgentActionContext,
  AgentContextRefs,
  AgentContextType,
  AgentProvider,
  AgentThreadMessageView,
  AgentThreadSummary,
  AgentThreadView,
  PublicAgentConnection,
} from "@/lib/agents/types";
import { postAgentReply } from "@/server/mcp/agents";
import { ToolError } from "@/server/mcp/errors";
import { AgentError } from "./errors";
import {
  getAgentConnectionRow,
  toPublicAgentConnection as toPublicConnection,
} from "./connections";
import {
  decryptAgentSecret,
  dispatchOpenAiCompatible,
  dispatchOpenBotWebhook,
  type OpenAiChatMessage,
} from "./transport";
import type {
  AgentConnectionRow,
  AgentMessageRow,
  AgentThreadRow,
} from "./types";

const MAX_PROMPT_LENGTH = 20_000;
const MAX_PRIOR_CONTEXT = 12;
const MAX_PRIOR_ITEM_CHARS = 1500;

function toIso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseMetadata(raw: unknown): Record<string, unknown> {
  return isRecord(raw) ? raw : {};
}

function normalizeContextRefs(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw.slice(0, 20);
  if (isRecord(raw)) return [raw];
  return [];
}

function normalizeThreadContextType(raw: unknown): string {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (
    value === "post" ||
    value === "creator" ||
    value === "list" ||
    value === "general" ||
    value === "short_post" ||
    value === "long_youtube" ||
    value === "long_piece"
  ) {
    return value;
  }
  return "general";
}

function validatePrompt(raw: unknown): string {
  const prompt = typeof raw === "string" ? raw.trim() : "";
  if (!prompt) throw new AgentError("Prompt is required.", 400, "VALIDATION_ERROR");
  if (prompt.length > MAX_PROMPT_LENGTH) {
    throw new AgentError(
      `Prompt must be ${MAX_PROMPT_LENGTH.toLocaleString("en-US")} characters or fewer.`,
      400,
      "VALIDATION_ERROR",
    );
  }
  return prompt;
}

function cleanTitle(raw: unknown, fallback: string): string {
  const value = typeof raw === "string" ? raw.trim() : "";
  const source = value || fallback;
  return source.replace(/\s+/g, " ").slice(0, 120) || "Agent request";
}

function getActionLabel(providerType: AgentContextType, actionKey: string | null): string | null {
  if (!actionKey) return null;
  const action = getQuickActionsForContext(providerType).find((item) => item.key === actionKey);
  return action?.label ?? null;
}

function resolvePresetType(
  contextType: unknown,
  refsList: unknown[],
): AgentContextType {
  const refs = isRecord(refsList[0]) ? (refsList[0] as AgentContextRefs) : {};
  return resolveAgentContextType({
    type: typeof contextType === "string" ? contextType : undefined,
    platform: typeof refs.platform === "string" ? refs.platform : undefined,
    kind: typeof refs.kind === "string" ? refs.kind : undefined,
    url:
      typeof refs.postUrl === "string"
        ? refs.postUrl
        : typeof refs.profileUrl === "string"
          ? refs.profileUrl
          : typeof refs.listUrl === "string"
            ? refs.listUrl
            : undefined,
    mediaKind: typeof refs.mediaKind === "string" ? refs.mediaKind : undefined,
  });
}

function messageView(row: AgentMessageRow): AgentThreadMessageView {
  return {
    id: row.id,
    threadId: row.thread_id,
    role: row.role,
    actionKey: row.action_key ?? null,
    contentMd: row.content_md ?? "",
    deliveryId: row.delivery_id ?? null,
    status: row.status,
    error: row.error ?? null,
    metadata: parseMetadata(row.metadata),
    createdAt: toIso(row.created_at) ?? new Date(0).toISOString(),
  };
}

async function loadThreadRow(workspaceId: string, threadId: string): Promise<AgentThreadRow | null> {
  const result = await pool.query<AgentThreadRow>(
    `select * from agent_threads where workspace_id = $1 and id = $2 limit 1`,
    [workspaceId, threadId],
  );
  return result.rows[0] ?? null;
}

async function loadThreadMessages(threadId: string): Promise<AgentMessageRow[]> {
  const result = await pool.query<AgentMessageRow>(
    `select * from agent_messages where thread_id = $1 order by created_at asc, id asc`,
    [threadId],
  );
  return result.rows;
}

async function connectionForThread(
  workspaceId: string,
  row: AgentThreadRow,
): Promise<PublicAgentConnection | null> {
  if (!row.connection_id) return null;
  const connection = await getAgentConnectionRow(workspaceId, row.connection_id);
  return connection ? toPublicConnection(connection) : null;
}

export async function getAgentThread(
  workspaceId: string,
  threadId: string,
): Promise<AgentThreadView> {
  const row = await loadThreadRow(workspaceId, threadId);
  if (!row) throw new AgentError("Agent thread not found in this workspace.", 404, "NOT_FOUND");
  const [messages, connection] = await Promise.all([
    loadThreadMessages(row.id),
    connectionForThread(workspaceId, row),
  ]);
  return {
    id: row.id,
    connectionId: row.connection_id ?? null,
    title: row.title ?? "",
    status: row.status,
    contextType: row.context_type,
    contextRefs: Array.isArray(row.context_refs) ? row.context_refs : [],
    createdAt: toIso(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updated_at) ?? new Date(0).toISOString(),
    connection,
    messages: messages.map(messageView),
  };
}

export interface ListAgentThreadsResult {
  threads: AgentThreadSummary[];
  activeCount: number;
  total: number;
  counts: {
    total: number;
    active: number;
    waitingReply: number;
    completed: number;
    failed: number;
  };
}

export async function listAgentThreads(
  workspaceId: string,
  options: { limit?: number } = {},
): Promise<ListAgentThreadsResult> {
  const limit = Math.min(100, Math.max(1, Math.floor(options.limit ?? 50)));
  const threadResult = await pool.query<AgentThreadRow>(
    `select * from agent_threads
      where workspace_id = $1
      order by updated_at desc, created_at desc, id desc
      limit $2`,
    [workspaceId, limit],
  );
  const rows = threadResult.rows;
  if (rows.length === 0) {
    return {
      threads: [],
      activeCount: 0,
      total: 0,
      counts: { total: 0, active: 0, waitingReply: 0, completed: 0, failed: 0 },
    };
  }
  const connectionResult = await pool.query<AgentConnectionRow>(
    `select * from agent_connections where workspace_id = $1`,
    [workspaceId],
  );
  const connections = new Map(connectionResult.rows.map((row) => [row.id, toPublicConnection(row)]));
  const messageResult = await pool.query<AgentMessageRow>(
    `select * from agent_messages
      where thread_id = any($1::text[])
      order by created_at asc, id asc`,
    [rows.map((row) => row.id)],
  );
  const messagesByThread = new Map<string, AgentMessageRow[]>();
  for (const message of messageResult.rows) {
    const list = messagesByThread.get(message.thread_id) ?? [];
    list.push(message);
    messagesByThread.set(message.thread_id, list);
  }
  const threads: AgentThreadSummary[] = rows.map((row) => {
    const messages = messagesByThread.get(row.id) ?? [];
    const last = messages[messages.length - 1] ?? null;
    return {
      id: row.id,
      connectionId: row.connection_id ?? null,
      title: row.title ?? "",
      status: row.status,
      contextType: row.context_type,
      contextRefs: Array.isArray(row.context_refs) ? row.context_refs : [],
      createdAt: toIso(row.created_at) ?? new Date(0).toISOString(),
      updatedAt: toIso(row.updated_at) ?? new Date(0).toISOString(),
      connection: row.connection_id ? connections.get(row.connection_id) ?? null : null,
      lastMessage: last ? messageView(last) : null,
      messageCount: messages.length,
      pending: row.status === "queued" || row.status === "waiting_reply",
    };
  });
  const activeCount = threads.filter((thread) => thread.pending).length;
  const counts = {
    total: rows.length,
    active: activeCount,
    waitingReply: rows.filter((row) => row.status === "waiting_reply").length,
    completed: rows.filter((row) => row.status === "completed").length,
    failed: rows.filter((row) => row.status === "failed").length,
  };
  return { threads, activeCount, total: rows.length, counts };
}

export interface PriorContextItem {
  role: "user" | "assistant";
  content: string;
  actionKey?: string | null;
}

function buildPriorContext(messages: AgentMessageRow[]): PriorContextItem[] {
  return messages
    .filter((message) => message.role === "user" || message.role === "assistant")
    .slice(-MAX_PRIOR_CONTEXT)
    .map((message) => ({
      role: message.role as "user" | "assistant",
      content: (message.content_md ?? "").slice(0, MAX_PRIOR_ITEM_CHARS),
      ...(message.action_key ? { actionKey: message.action_key } : {}),
    }));
}

function priorContextSummary(items: PriorContextItem[]): string {
  return items
    .map((item) => `${item.role === "assistant" ? "Agent" : "User"}: ${item.content.replace(/\s+/g, " ").trim()}`)
    .join("\n")
    .slice(0, 4000);
}

async function markMessageStatus(
  messageId: string,
  status: string,
  error: string | null,
): Promise<void> {
  await pool.query(
    `update agent_messages set status = $2, error = $3 where id = $1`,
    [messageId, status, error ? error.slice(0, 1000) : null],
  );
}

async function markThreadStatus(threadId: string, status: string): Promise<void> {
  await pool.query(
    `update agent_threads set status = $2, updated_at = now() where id = $1`,
    [threadId, status],
  );
}

async function resolveEnabledConnection(
  workspaceId: string,
  connectionId?: string | null,
): Promise<AgentConnectionRow> {
  let row: AgentConnectionRow | null;
  if (connectionId) {
    row = await getAgentConnectionRow(workspaceId, connectionId);
    if (!row) {
      throw new AgentError("Agent connection not found in this workspace.", 404, "NOT_FOUND");
    }
  } else {
    const result = await pool.query<AgentConnectionRow>(
      `select * from agent_connections
        where workspace_id = $1 and enabled = true
        order by is_default desc, created_at asc, id asc
        limit 1`,
      [workspaceId],
    );
    row = result.rows[0] ?? null;
    if (!row) {
      throw new AgentError(
        "No agent configured. Add an agent in Settings → Agents or copy an MCP prompt instead.",
        400,
        "NO_AGENT_CONFIGURED",
      );
    }
  }
  if (!row.enabled) {
    throw new AgentError("This agent is disabled. Enable it in Settings → Agents.", 400, "AGENT_DISABLED");
  }
  return row;
}

export interface DispatchResult {
  ok: boolean;
  mode: "openbot_webhook" | "openai_compat";
  delivery: "webhook" | "sync";
  status: string;
  threadId: string;
  userMessageId: string;
  assistantMessageId: string | null;
  messageId: string;
  deliveryId: string;
  error?: string;
  code?: string;
  replyMd?: string;
  httpStatus?: number | null;
  latencyMs?: number;
}

async function dispatchUserTurn(input: {
  workspaceId: string;
  thread: AgentThreadRow;
  connection: AgentConnectionRow;
  userMessageId: string;
  deliveryId: string;
  prompt: string;
  actionKey: string | null;
  priorContext: PriorContextItem[];
}): Promise<DispatchResult> {
  const { workspaceId, thread, connection, userMessageId, deliveryId, prompt, actionKey, priorContext } = input;
  const provider = connection.provider as AgentProvider;
  const baseResult = {
    mode: provider === "openai_compat" ? ("openai_compat" as const) : ("openbot_webhook" as const),
    delivery: provider === "openai_compat" ? ("sync" as const) : ("webhook" as const),
    threadId: thread.id,
    userMessageId,
    deliveryId,
  };

  let secret: string;
  try {
    secret = decryptAgentSecret(connection);
  } catch (error) {
    const message = error instanceof AgentError ? error.message : "Stored secret is unavailable.";
    await markMessageStatus(userMessageId, "failed", message);
    await markThreadStatus(thread.id, "failed");
    return {
      ...baseResult,
      ok: false,
      status: "failed",
      assistantMessageId: null,
      messageId: userMessageId,
      error: message,
      code: "MISSING_SECRET",
    };
  }

  if (provider === "openai_compat") {
    const messages: OpenAiChatMessage[] = [];
    if (connection.system_prompt?.trim()) {
      messages.push({ role: "system", content: connection.system_prompt.trim() });
    }
    for (const item of priorContext) {
      messages.push({ role: item.role, content: item.content });
    }
    messages.push({ role: "user", content: prompt });
    const result = await dispatchOpenAiCompatible({ connection, secret, messages });
    if (!result.ok || !result.replyMd) {
      const message = result.error ?? "OpenAI-compatible agent failed to reply.";
      await markMessageStatus(userMessageId, "failed", message);
      await markThreadStatus(thread.id, "failed");
      return {
        ...baseResult,
        ok: false,
        status: "failed",
        assistantMessageId: null,
        messageId: userMessageId,
        error: message,
        code: result.code ?? "DELIVERY_FAILED",
        httpStatus: result.httpStatus,
        latencyMs: result.latencyMs,
      };
    }
    await markMessageStatus(userMessageId, "sent", null);
    try {
      const reply = await postAgentReply(workspaceId, {
        threadId: thread.id,
        replyMd: result.replyMd,
        deliveryId,
        status: "completed",
        metadata: {
          provider: "openai_compat",
          model: connection.model ?? "gpt-4o-mini",
          httpStatus: result.httpStatus,
          deliveryId,
        },
      });
      const assistantMessageId = typeof reply.messageId === "string" ? reply.messageId : null;
      return {
        ...baseResult,
        ok: true,
        status: "completed",
        assistantMessageId,
        messageId: assistantMessageId ?? userMessageId,
        replyMd: result.replyMd,
        httpStatus: result.httpStatus,
        latencyMs: result.latencyMs,
      };
    } catch (error) {
      const message = error instanceof ToolError ? error.message : "Could not store the agent reply.";
      await markMessageStatus(userMessageId, "failed", message);
      await markThreadStatus(thread.id, "failed");
      return {
        ...baseResult,
        ok: false,
        status: "failed",
        assistantMessageId: null,
        messageId: userMessageId,
        error: message,
        code: "REPLY_STORE_FAILED",
      };
    }
  }

  const refs = Array.isArray(thread.context_refs) ? thread.context_refs : [];
  const appUrl = env.APP_URL.replace(/\/+$/, "");
  const payload = {
    event: "openeden.agent_request",
    deliveryId,
    threadId: thread.id,
    connectionId: connection.id,
    agent: {
      name: connection.name,
      slug: connection.slug,
      emoji: connection.avatar_emoji,
      color: connection.avatar_color,
    },
    actionKey: actionKey ?? null,
    prompt,
    systemPrompt: connection.system_prompt ?? "",
    context: {
      type: thread.context_type,
      refs,
    },
    priorContext: priorContext.slice(-MAX_PRIOR_CONTEXT),
    priorContextSummary: priorContextSummary(priorContext),
    turn: priorContext.filter((item) => item.role === "user").length + 1,
    callbackUrl: `${appUrl}/api/v1/agent/callbacks`,
    mcp: {
      url: `${appUrl}/api/mcp`,
      pullTool: "openeden_list_pending_agent_requests",
      replyTool: "openeden_post_agent_reply",
    },
    createdAt: new Date().toISOString(),
  };
  const rawBody = JSON.stringify(payload);
  const headers = buildOpenBotHeaders({ secret, deliveryId, rawBody });
  const result = await dispatchOpenBotWebhook({
    connection,
    secret,
    deliveryId,
    rawBody,
    headers,
  });
  if (result.accepted) {
    await markMessageStatus(userMessageId, "sent", null);
    await markThreadStatus(thread.id, "waiting_reply");
    return {
      ...baseResult,
      ok: true,
      status: "waiting_reply",
      assistantMessageId: null,
      messageId: userMessageId,
      httpStatus: result.httpStatus,
      latencyMs: result.latencyMs,
    };
  }
  const message = result.error ?? "Webhook delivery failed.";
  await markMessageStatus(userMessageId, "failed", message);
  await markThreadStatus(thread.id, "failed");
  return {
    ...baseResult,
    ok: false,
    status: "failed",
    assistantMessageId: null,
    messageId: userMessageId,
    error: message,
    code: result.code ?? "DELIVERY_FAILED",
    httpStatus: result.httpStatus,
    latencyMs: result.latencyMs,
  };
}

export interface SendAgentRequestInput {
  connectionId?: string | null;
  prompt: unknown;
  actionKey?: unknown;
  title?: unknown;
  contextType?: unknown;
  contextRefs?: unknown;
}

export interface SendAgentResult {
  ok: boolean;
  mode: AgentProvider;
  delivery: "webhook" | "sync" | "copy_mcp";
  status: string;
  threadId: string | null;
  deliveryId: string | null;
  userMessageId?: string;
  assistantMessageId?: string | null;
  messageId?: string;
  error?: string;
  code?: string;
  replyMd?: string;
  httpStatus?: number | null;
  latencyMs?: number;
  copyPrompt?: string;
  connection: PublicAgentConnection;
  thread?: AgentThreadView | null;
}

export async function sendAgentRequest(input: {
  workspaceId: string;
  userId: string;
  body: SendAgentRequestInput;
}): Promise<SendAgentResult> {
  const prompt = validatePrompt(input.body.prompt);
  const connection = await resolveEnabledConnection(input.workspaceId, input.body.connectionId);
  const refs = normalizeContextRefs(input.body.contextRefs);
  const contextType = normalizeThreadContextType(input.body.contextType);
  const actionKey =
    typeof input.body.actionKey === "string" && input.body.actionKey.trim()
      ? input.body.actionKey.trim().slice(0, 80)
      : null;
  const presetType = resolvePresetType(contextType, refs);

  if (connection.provider === "copy_mcp") {
    const publicRow = toPublicConnection(connection);
    const refsObject = isRecord(refs[0]) ? (refs[0] as AgentContextRefs) : {};
    const action =
      getQuickActionsForContext(presetType).find((item) => item.key === actionKey) ?? null;
    const actionContext: AgentActionContext = { type: presetType, refs: refsObject };
    const custom = actionKey ? null : prompt;
    return {
      ok: true,
      mode: "copy_mcp",
      delivery: "copy_mcp",
      status: "copy_mcp",
      threadId: null,
      deliveryId: null,
      copyPrompt: buildCopyMcpPrompt({
        context: actionContext,
        action,
        customPrompt: custom,
        appUrl: env.APP_URL,
      }),
      connection: publicRow,
    };
  }

  const now = new Date().toISOString();
  const threadId = `thr-${randomUUID()}`;
  const userMessageId = `msg-${randomUUID()}`;
  const deliveryId = `dlv-${randomUUID()}`;
  const title = cleanTitle(input.body.title, prompt);
  const metadata = {
    deliveryId,
    connectionId: connection.id,
    provider: connection.provider,
    actionKey,
    actionLabel: getActionLabel(presetType, actionKey),
    contextType,
    turn: 1,
  };
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(
      `insert into agent_threads
         (id, workspace_id, connection_id, title, status, context_type, context_refs,
          created_by_user_id, created_at, updated_at)
       values ($1, $2, $3, $4, 'queued', $5, $6::jsonb, $7, $8, $8)`,
      [
        threadId,
        input.workspaceId,
        connection.id,
        title,
        contextType,
        JSON.stringify(refs),
        input.userId,
        now,
      ],
    );
    await client.query(
      `insert into agent_messages
         (id, thread_id, role, action_key, content_md, delivery_id, status, error, metadata, created_at)
       values ($1, $2, 'user', $3, $4, null, 'pending', null, $5::jsonb, $6)`,
      [userMessageId, threadId, actionKey, prompt, JSON.stringify(metadata), now],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  const threadRow = (await loadThreadRow(input.workspaceId, threadId))!;
  const dispatch = await dispatchUserTurn({
    workspaceId: input.workspaceId,
    thread: threadRow,
    connection,
    userMessageId,
    deliveryId,
    prompt,
    actionKey,
    priorContext: [],
  });
  const thread = await getAgentThread(input.workspaceId, threadId).catch(() => null);
  return {
    ...dispatch,
    mode: connection.provider as AgentProvider,
    connection: toPublicConnection(connection),
    thread,
  };
}

export interface ReplyToAgentThreadInput {
  prompt?: unknown;
  actionKey?: unknown;
  retry?: unknown;
}

export async function replyToAgentThread(input: {
  workspaceId: string;
  threadId: string;
  body: ReplyToAgentThreadInput;
}): Promise<SendAgentResult> {
  const thread = await loadThreadRow(input.workspaceId, input.threadId);
  if (!thread) throw new AgentError("Agent thread not found in this workspace.", 404, "NOT_FOUND");
  if (!thread.connection_id) {
    throw new AgentError("This thread has no connected agent.", 400, "MISSING_CONNECTION");
  }
  const connection = await getAgentConnectionRow(input.workspaceId, thread.connection_id);
  if (!connection) {
    throw new AgentError("The agent for this thread was not found.", 404, "MISSING_CONNECTION");
  }
  const messages = await loadThreadMessages(thread.id);
  const retry = input.body.retry === true;

  if (retry) {
    const lastUser = [...messages].reverse().find((message) => message.role === "user");
    if (!lastUser) {
      throw new AgentError("This thread has no user request to retry.", 400, "NOTHING_TO_RETRY");
    }
    if (lastUser.status !== "failed") {
      throw new AgentError("Only failed agent deliveries can be retried.", 400, "NOT_FAILED");
    }
    const metadata = parseMetadata(lastUser.metadata);
    const existingDeliveryId =
      typeof metadata.deliveryId === "string" && metadata.deliveryId.trim()
        ? metadata.deliveryId.trim()
        : `dlv-${randomUUID()}`;
    const actionKey = lastUser.action_key ?? null;
    const prompt = lastUser.content_md;
    const priorMessages = messages.filter((message) => message.id !== lastUser.id);
    const priorContext = buildPriorContext(priorMessages);
    await pool.query(
      `update agent_messages
          set status = 'pending', error = null,
              metadata = metadata || $2::jsonb
        where id = $1`,
      [lastUser.id, JSON.stringify({ deliveryId: existingDeliveryId, retried: true })],
    );
    await markThreadStatus(thread.id, "queued");
    const dispatch = await dispatchUserTurn({
      workspaceId: input.workspaceId,
      thread,
      connection,
      userMessageId: lastUser.id,
      deliveryId: existingDeliveryId,
      prompt,
      actionKey,
      priorContext,
    });
    const freshThread = await getAgentThread(input.workspaceId, thread.id).catch(() => null);
    return {
      ...dispatch,
      mode: connection.provider as AgentProvider,
      connection: toPublicConnection(connection),
      thread: freshThread,
    };
  }

  const prompt = validatePrompt(input.body.prompt);
  const actionKey =
    typeof input.body.actionKey === "string" && input.body.actionKey.trim()
      ? input.body.actionKey.trim().slice(0, 80)
      : null;
  const userCount = messages.filter((message) => message.role === "user").length;
  const priorContext = buildPriorContext(messages);
  const deliveryId = `dlv-${randomUUID()}`;
  const messageId = `msg-${randomUUID()}`;
  const metadata = {
    deliveryId,
    connectionId: connection.id,
    provider: connection.provider,
    actionKey,
    turn: userCount + 1,
    followUp: true,
  };
  const now = new Date().toISOString();
  await pool.query(
    `insert into agent_messages
       (id, thread_id, role, action_key, content_md, delivery_id, status, error, metadata, created_at)
     values ($1, $2, 'user', $3, $4, null, 'pending', null, $5::jsonb, $6)`,
    [messageId, thread.id, actionKey, prompt, JSON.stringify(metadata), now],
  );
  await markThreadStatus(thread.id, "queued");
  const dispatch = await dispatchUserTurn({
    workspaceId: input.workspaceId,
    thread,
    connection,
    userMessageId: messageId,
    deliveryId,
    prompt,
    actionKey,
    priorContext,
  });
  const freshThread = await getAgentThread(input.workspaceId, thread.id).catch(() => null);
  return {
    ...dispatch,
    mode: connection.provider as AgentProvider,
    connection: toPublicConnection(connection),
    thread: freshThread,
  };
}

export function resolvePresetTypeForRefs(contextType: string, refs: AgentContextRefs): AgentContextType {
  return resolveAgentContextType({
    type: contextType,
    platform: refs.platform,
    kind: refs.kind,
    url: refs.postUrl ?? refs.profileUrl ?? refs.listUrl,
  });
}

export function promptForAction(
  contextType: AgentContextType,
  actionKey: string,
  customPrompt?: string,
): string {
  const action = getQuickActionsForContext(contextType).find((item) => item.key === actionKey) ?? null;
  return composeActionPrompt(action, customPrompt);
}
