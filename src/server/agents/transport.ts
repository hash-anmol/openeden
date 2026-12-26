import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { env } from "@/lib/env";
import { validateAgentEndpointUrl } from "@/lib/agents/security";
import { AgentError } from "./errors";
import type { AgentConnectionRow } from "./types";

export interface AgentSecretContextInput {
  workspaceId: string;
  connectionId: string;
  provider: string;
}

export function agentSecretContext(input: AgentSecretContextInput) {
  return {
    workspaceId: input.workspaceId,
    connectionId: input.connectionId,
    provider: input.provider,
    masterKey: env.OPENEDEN_MASTER_KEY,
  };
}

export function encryptAgentSecret(
  input: AgentSecretContextInput & { secret: string },
): { ciphertext: string; last4: string } {
  const encrypted = encryptSecret(input.secret, agentSecretContext(input));
  return { ciphertext: encrypted.ciphertext, last4: encrypted.last4 };
}

export function decryptAgentSecret(row: AgentConnectionRow): string {
  if (!row.secret_ciphertext) {
    throw new AgentError("This agent has no stored secret.", 400, "MISSING_SECRET");
  }
  try {
    return decryptSecret(row.secret_ciphertext, agentSecretContext({
      workspaceId: row.workspace_id,
      connectionId: row.id,
      provider: row.provider,
    }));
  } catch {
    throw new AgentError(
      "Stored agent secret could not be decrypted. Update the secret in Settings → Agents.",
      400,
      "SECRET_DECRYPT_FAILED",
    );
  }
}

export interface WebhookDispatchInput {
  connection: AgentConnectionRow;
  secret: string;
  deliveryId: string;
  rawBody: string;
  headers: Record<string, string>;
}

export interface WebhookDispatchResult {
  accepted: boolean;
  httpStatus: number | null;
  latencyMs: number;
  error?: string;
  code?: string;
}

export async function dispatchOpenBotWebhook(
  input: WebhookDispatchInput,
): Promise<WebhookDispatchResult> {
  const endpoint = input.connection.endpoint_url;
  if (!endpoint) {
    return { accepted: false, httpStatus: null, latencyMs: 0, error: "Webhook URL is not configured.", code: "MISSING_ENDPOINT" };
  }
  const validation = validateAgentEndpointUrl(endpoint);
  if (!validation.ok) {
    return {
      accepted: false,
      httpStatus: null,
      latencyMs: 0,
      error: validation.error,
      code: validation.code,
    };
  }
  const startedAt = Date.now();
  try {
    const response = await fetch(validation.url.toString(), {
      method: "POST",
      headers: input.headers,
      body: input.rawBody,
      signal: AbortSignal.timeout(10_000),
    });
    const latencyMs = Math.max(0, Date.now() - startedAt);
    await response.text().catch(() => "");
    if (response.status === 200 || response.status === 202) {
      return { accepted: true, httpStatus: response.status, latencyMs };
    }
    return {
      accepted: false,
      httpStatus: response.status,
      latencyMs,
      error: `Webhook returned HTTP ${response.status}.`,
      code: "WEBHOOK_REJECTED",
    };
  } catch {
    return {
      accepted: false,
      httpStatus: null,
      latencyMs: Math.max(0, Date.now() - startedAt),
      error: "Could not reach the webhook endpoint.",
      code: "WEBHOOK_UNREACHABLE",
    };
  }
}

export interface OpenAiChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface OpenAiDispatchInput {
  connection: AgentConnectionRow;
  secret: string;
  messages: OpenAiChatMessage[];
  maxTokens?: number;
}

export interface OpenAiDispatchResult {
  ok: boolean;
  replyMd?: string;
  httpStatus: number | null;
  latencyMs: number;
  error?: string;
  code?: string;
}

function chatCompletionsUrl(raw: string): string | null {
  const validation = validateAgentEndpointUrl(raw);
  if (!validation.ok) return null;
  const url = validation.url;
  if (!/\/chat\/completions\/?$/i.test(url.pathname)) {
    const base = url.pathname.replace(/\/+$/, "");
    url.pathname = `${base}/chat/completions`;
  }
  return url.toString();
}

export async function dispatchOpenAiCompatible(
  input: OpenAiDispatchInput,
): Promise<OpenAiDispatchResult> {
  const endpoint = input.connection.endpoint_url;
  if (!endpoint) {
    return { ok: false, httpStatus: null, latencyMs: 0, error: "OpenAI-compatible URL is not configured.", code: "MISSING_ENDPOINT" };
  }
  const validation = validateAgentEndpointUrl(endpoint);
  if (!validation.ok) {
    return { ok: false, httpStatus: null, latencyMs: 0, error: validation.error, code: validation.code };
  }
  const url = chatCompletionsUrl(endpoint);
  if (!url) {
    return { ok: false, httpStatus: null, latencyMs: 0, error: "OpenAI-compatible URL is invalid.", code: "INVALID_URL" };
  }
  const startedAt = Date.now();
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${input.secret}`,
      },
      body: JSON.stringify({
        model: input.connection.model ?? "gpt-4o-mini",
        messages: input.messages,
        ...(input.maxTokens ? { max_tokens: input.maxTokens } : {}),
      }),
      signal: AbortSignal.timeout(30_000),
    });
    const latencyMs = Math.max(0, Date.now() - startedAt);
    const text = await response.text().catch(() => "");
    if (!response.ok) {
      return {
        ok: false,
        httpStatus: response.status,
        latencyMs,
        error: `OpenAI-compatible endpoint returned HTTP ${response.status}.`,
        code: "OPENAI_REJECTED",
      };
    }
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = null;
    }
    const record = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    const choices = Array.isArray(record?.choices) ? (record.choices as unknown[]) : [];
    const first = choices[0] && typeof choices[0] === "object" ? (choices[0] as Record<string, unknown>) : null;
    const message = first?.message && typeof first.message === "object" ? (first.message as Record<string, unknown>) : null;
    const content = typeof message?.content === "string" ? message.content.trim() : "";
    if (!content) {
      return {
        ok: false,
        httpStatus: response.status,
        latencyMs,
        error: "OpenAI-compatible endpoint returned no reply content.",
        code: "OPENAI_EMPTY",
      };
    }
    return { ok: true, replyMd: content, httpStatus: response.status, latencyMs };
  } catch {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: Math.max(0, Date.now() - startedAt),
      error: "Could not reach the OpenAI-compatible endpoint.",
      code: "OPENAI_UNREACHABLE",
    };
  }
}
