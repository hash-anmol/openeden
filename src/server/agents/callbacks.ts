import { z } from "zod";
import { pool } from "@/lib/db";
import {
  readOpenBotHeaders,
  validateOpenBotTimestamp,
  verifyOpenBotSignature,
} from "@/lib/agents/hmac";
import { AgentError } from "./errors";
import { decryptAgentSecret } from "./transport";
import type { AgentConnectionRow, AgentThreadRow } from "./types";
import { postAgentReply } from "@/server/mcp/agents";
import { ToolError } from "@/server/mcp/errors";

const CallbackBodySchema = z
  .object({
    event: z.string().trim().min(1).max(100).optional(),
    threadId: z.string().trim().min(1).max(200).optional(),
    connectionId: z.string().trim().min(1).max(200).optional(),
    deliveryId: z.string().trim().min(1).max(200).optional(),
    replyMd: z.string().min(1).max(100_000),
    status: z.enum(["completed", "failed", "waiting_reply"]).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export interface CallbackResult {
  status: number;
  body: Record<string, unknown>;
}

function failure(status: number, error: string, code: string): CallbackResult {
  return { status, body: { ok: false, error, code } };
}

async function resolveThread(
  threadId: string | undefined,
  deliveryId: string,
): Promise<AgentThreadRow | null> {
  if (threadId) {
    const result = await pool.query<AgentThreadRow>(
      `select * from agent_threads where id = $1 limit 1`,
      [threadId],
    );
    return result.rows[0] ?? null;
  }
  const result = await pool.query<AgentThreadRow>(
    `select t.*
       from agent_threads t
       join agent_messages m on m.thread_id = t.id
      where m.metadata->>'deliveryId' = $1 or m.delivery_id = $1
      order by m.created_at desc, m.id desc
      limit 1`,
    [deliveryId],
  );
  return result.rows[0] ?? null;
}

export async function handleAgentCallback(input: {
  headers: Headers;
  rawBody: string;
  nowSeconds?: number;
}): Promise<CallbackResult> {
  if (input.rawBody.length > 200_000) {
    return failure(413, "Callback body is too large.", "PAYLOAD_TOO_LARGE");
  }
  const headerResult = readOpenBotHeaders(input.headers);
  if (!headerResult.ok) {
    return failure(401, headerResult.error, "INVALID_HEADERS");
  }
  const headerData = headerResult.data;
  const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const timestampCheck = validateOpenBotTimestamp(headerData.timestampSeconds, nowSeconds);
  if (!timestampCheck.ok) {
    return failure(401, timestampCheck.error, "STALE_TIMESTAMP");
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(input.rawBody) as unknown;
  } catch {
    return failure(400, "Invalid JSON body.", "INVALID_JSON");
  }
  const parsed = CallbackBodySchema.safeParse(rawJson);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path?.length ? `${issue.path.join(".")}: ` : "";
    return failure(400, `${path}${issue?.message ?? "Invalid callback body."}`, "VALIDATION_ERROR");
  }
  const body = parsed.data;
  if (body.deliveryId && body.deliveryId !== headerData.deliveryId) {
    return failure(400, "deliveryId does not match X-OpenBot-Delivery-Id.", "DELIVERY_MISMATCH");
  }

  const thread = await resolveThread(body.threadId, headerData.deliveryId);
  if (!thread) {
    return failure(404, "Agent thread not found.", "NOT_FOUND");
  }
  if (body.connectionId && thread.connection_id && body.connectionId !== thread.connection_id) {
    return failure(400, "connectionId does not match the thread's connection.", "CONNECTION_MISMATCH");
  }
  const connectionId = thread.connection_id ?? body.connectionId;
  if (!connectionId) {
    return failure(401, "Callback authentication failed.", "AUTH_FAILED");
  }
  const connectionResult = await pool.query<AgentConnectionRow>(
    `select * from agent_connections where id = $1 and workspace_id = $2 limit 1`,
    [connectionId, thread.workspace_id],
  );
  const connection = connectionResult.rows[0];
  if (!connection) {
    return failure(401, "Callback authentication failed.", "AUTH_FAILED");
  }
  let secret: string;
  try {
    secret = decryptAgentSecret(connection);
  } catch {
    return failure(401, "Callback authentication failed.", "AUTH_FAILED");
  }
  const signatureValid = verifyOpenBotSignature({
    secret,
    timestamp: headerData.timestamp,
    deliveryId: headerData.deliveryId,
    rawBody: input.rawBody,
    signature: headerData.signature,
  });
  if (!signatureValid) {
    return failure(401, "Invalid OpenBot signature.", "INVALID_SIGNATURE");
  }

  try {
    const result = await postAgentReply(thread.workspace_id, {
      threadId: thread.id,
      replyMd: body.replyMd,
      deliveryId: headerData.deliveryId,
      status: body.status ?? "completed",
      metadata: {
        ...(body.metadata ?? {}),
        source: "callback",
        event: body.event ?? "openeden.agent_reply",
        connectionId: connection.id,
      },
    });
    return {
      status: 200,
      body: {
        ok: true,
        received: true,
        ...result,
      },
    };
  } catch (error) {
    if (error instanceof ToolError) {
      return failure(error.httpStatus, error.message, error.status.toUpperCase().replace(/-/g, "_"));
    }
    if (error instanceof AgentError) {
      return failure(error.status, error.message, error.code);
    }
    return failure(500, "Could not process the agent callback.", "CALLBACK_FAILED");
  }
}
