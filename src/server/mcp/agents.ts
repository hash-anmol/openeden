import { randomUUID } from "node:crypto";
import { pool } from "@/lib/db";
import { ToolError } from "./errors";
import { toIso } from "./shared";

export interface ListPendingAgentRequestsInput {
  limit?: number;
  connectionId?: string;
}

export async function listPendingAgentRequests(
  workspaceId: string,
  input: ListPendingAgentRequestsInput,
): Promise<Record<string, unknown>> {
  const limit = Math.min(100, Math.max(1, Math.floor(input.limit ?? 50)));
  const connectionId = input.connectionId?.trim() || null;
  const result = await pool.query<{
    thread_id: string;
    connection_id: string | null;
    title: string;
    thread_status: string;
    context_type: string;
    context_refs: unknown;
    created_by_user_id: string | null;
    created_at: Date | string;
    updated_at: Date | string;
    message_id: string | null;
    action_key: string | null;
    content_md: string | null;
    message_delivery_id: string | null;
    message_status: string | null;
    message_metadata: unknown;
    message_created_at: Date | string | null;
  }>(
    `select t.id as thread_id,
            t.connection_id,
            t.title,
            t.status as thread_status,
            t.context_type,
            t.context_refs,
            t.created_by_user_id,
            t.created_at,
            t.updated_at,
            m.id as message_id,
            m.action_key,
            m.content_md,
            m.delivery_id as message_delivery_id,
            m.status as message_status,
            m.metadata as message_metadata,
            m.created_at as message_created_at
       from agent_threads t
       left join lateral (
         select m0.*
           from agent_messages m0
          where m0.thread_id = t.id
            and m0.role = 'user'
            and m0.status in ('pending', 'sent')
          order by m0.created_at asc, m0.id asc
          limit 1
       ) m on true
      where t.workspace_id = $1
        and ($2::text is null or t.connection_id = $2)
        and t.status not in ('completed', 'failed')
        and (t.status in ('queued', 'waiting_reply') or m.id is not null)
      order by coalesce(m.created_at, t.created_at) asc, t.id asc
      limit $3`,
    [workspaceId, connectionId, limit],
  );

  const requests = result.rows.map((row) => ({
    threadId: row.thread_id,
    connectionId: row.connection_id ?? null,
    threadStatus: row.thread_status,
    title: row.title ?? "",
    actionKey: row.action_key ?? null,
    contextType: row.context_type,
    contextRefs: row.context_refs ?? [],
    prompt: row.content_md ?? row.title ?? "",
    messageId: row.message_id ?? null,
    deliveryId: row.message_delivery_id ?? null,
    messageStatus: row.message_status ?? null,
    metadata: row.message_metadata ?? {},
    createdAt: toIso(row.message_created_at ?? row.created_at) ?? new Date(0).toISOString(),
    threadCreatedAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  }));

  return {
    requests,
    pending: requests,
    count: requests.length,
    limit,
    connectionId,
  };
}

export interface PostAgentReplyInput {
  threadId: string;
  replyMd: string;
  deliveryId?: string;
  status?: "completed" | "failed" | "waiting_reply";
  metadata?: Record<string, unknown>;
}

interface ExistingDeliveryRow {
  id: string;
  thread_id: string;
  status: string;
}

export async function postAgentReply(
  workspaceId: string,
  input: PostAgentReplyInput,
): Promise<Record<string, unknown>> {
  const threadId = input.threadId.trim();
  const replyMd = input.replyMd;
  const deliveryId = input.deliveryId?.trim() || null;
  const nextStatus = input.status ?? "completed";
  if (!threadId) throw new ToolError("invalid", "threadId is required.");
  if (typeof replyMd !== "string" || replyMd.length === 0) {
    throw new ToolError("invalid", "replyMd is required.");
  }
  if (replyMd.length > 100_000) {
    throw new ToolError("invalid", "replyMd must be 100,000 characters or fewer.");
  }
  if (!["completed", "failed", "waiting_reply"].includes(nextStatus)) {
    throw new ToolError("invalid", "status must be completed, failed or waiting_reply.");
  }
  if (deliveryId && deliveryId.length > 200) {
    throw new ToolError("invalid", "deliveryId must be 200 characters or fewer.");
  }
  const metadata =
    input.metadata && typeof input.metadata === "object" && !Array.isArray(input.metadata)
      ? input.metadata
      : {};

  const threadResult = await pool.query<{ id: string; status: string }>(
    `select id, status from agent_threads where workspace_id = $1 and id = $2 limit 1`,
    [workspaceId, threadId],
  );
  const thread = threadResult.rows[0];
  if (!thread) throw new ToolError("not-found", "Agent thread not found in this workspace.");

  if (deliveryId) {
    const existingResult = await pool.query<ExistingDeliveryRow>(
      `select id, thread_id, status from agent_messages where delivery_id = $1 limit 1`,
      [deliveryId],
    );
    const existing = existingResult.rows[0];
    if (existing) {
      if (existing.thread_id !== thread.id) {
        throw new ToolError("conflict", "deliveryId has already been used by another agent message.");
      }
      return {
        threadId: thread.id,
        messageId: existing.id,
        status: thread.status,
        messageStatus: existing.status,
        duplicate: true,
      };
    }
  }

  const latestUser = await pool.query<{ action_key: string | null }>(
    `select action_key
       from agent_messages
      where thread_id = $1 and role = 'user'
      order by created_at desc, id desc
      limit 1`,
    [thread.id],
  );
  const actionKey = latestUser.rows[0]?.action_key ?? null;
  const messageId = `msg-${randomUUID()}`;

  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(
      `insert into agent_messages
         (id, thread_id, role, action_key, content_md, delivery_id, status, metadata, created_at)
       values ($1, $2, 'assistant', $3, $4, $5, 'received', $6::jsonb, now())`,
      [messageId, thread.id, actionKey, replyMd, deliveryId, JSON.stringify(metadata)],
    );
    const updated = await client.query<{ status: string }>(
      `update agent_threads
          set status = $1, updated_at = now()
        where workspace_id = $2 and id = $3
        returning status`,
      [nextStatus, workspaceId, thread.id],
    );
    await client.query("commit");
    return {
      threadId: thread.id,
      messageId,
      status: updated.rows[0]?.status ?? nextStatus,
      messageStatus: "received",
      duplicate: false,
    };
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    const code =
      error && typeof error === "object" && "code" in error
        ? String((error as { code?: unknown }).code ?? "")
        : "";
    if (deliveryId && code === "23505") {
      const existingResult = await pool.query<ExistingDeliveryRow>(
        `select id, thread_id, status from agent_messages where delivery_id = $1 limit 1`,
        [deliveryId],
      );
      const existing = existingResult.rows[0];
      if (existing && existing.thread_id === thread.id) {
        return {
          threadId: thread.id,
          messageId: existing.id,
          status: thread.status,
          messageStatus: existing.status,
          duplicate: true,
        };
      }
      throw new ToolError("conflict", "deliveryId has already been used by another agent message.");
    }
    throw error;
  } finally {
    client.release();
  }
}
