import { randomUUID } from "node:crypto";
import { pool } from "@/lib/db";
import { maskSecret } from "@/lib/crypto";
import {
  AGENT_PROVIDERS,
  type AgentProvider,
  type AgentQuickAction,
  type PublicAgentConnection,
} from "@/lib/agents/types";
import { buildOpenBotHeaders } from "@/lib/agents/hmac";
import { validateAgentEndpointUrl } from "@/lib/agents/security";
import { AgentError } from "./errors";
import {
  decryptAgentSecret,
  dispatchOpenAiCompatible,
  dispatchOpenBotWebhook,
  encryptAgentSecret,
} from "./transport";
import type { AgentConnectionRow } from "./types";

const MAX_NAME_LENGTH = 60;
const MAX_SYSTEM_PROMPT_LENGTH = 8000;
const MAX_QUICK_ACTIONS = 20;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,59}$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasControlCharacters(value: string): boolean {
  return /[\u0000-\u001f\u007f]/.test(value);
}

function validateName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name) throw new AgentError("Agent name is required.", 400, "VALIDATION_ERROR");
  if (name.length > MAX_NAME_LENGTH) {
    throw new AgentError(
      `Agent name must be ${MAX_NAME_LENGTH} characters or fewer.`,
      400,
      "VALIDATION_ERROR",
    );
  }
  if (hasControlCharacters(name)) {
    throw new AgentError("Agent name contains invalid characters.", 400, "VALIDATION_ERROR");
  }
  return name;
}

function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "agent";
}

function validateSlug(raw: unknown): string {
  const slug = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!slug || !SLUG_PATTERN.test(slug)) {
    throw new AgentError(
      "Slug must start with a letter or number and contain only lowercase letters, numbers and hyphens.",
      400,
      "VALIDATION_ERROR",
    );
  }
  return slug;
}

function validateProvider(raw: unknown): AgentProvider {
  const provider = typeof raw === "string" ? raw.trim() : "";
  if (!(AGENT_PROVIDERS as readonly string[]).includes(provider)) {
    throw new AgentError(
      "Provider must be openbot_webhook, openai_compat or copy_mcp.",
      400,
      "VALIDATION_ERROR",
    );
  }
  return provider as AgentProvider;
}

function validateEndpointForProvider(
  provider: AgentProvider,
  raw: unknown,
): string | null {
  const endpoint = typeof raw === "string" ? raw.trim() : "";
  if (!endpoint) {
    if (provider === "copy_mcp") return null;
    throw new AgentError(
      provider === "openai_compat"
        ? "OpenAI-compatible base URL is required."
        : "Webhook URL is required.",
      400,
      "VALIDATION_ERROR",
    );
  }
  const validation = validateAgentEndpointUrl(endpoint);
  if (!validation.ok) {
    throw new AgentError(validation.error, 400, validation.code);
  }
  return endpoint;
}

function validateModel(provider: AgentProvider, raw: unknown): string | null {
  const model = typeof raw === "string" ? raw.trim() : "";
  if (model.length > 120) {
    throw new AgentError("Model name must be 120 characters or fewer.", 400, "VALIDATION_ERROR");
  }
  if (provider === "openai_compat") return model || "gpt-4o-mini";
  if (provider === "openbot_webhook") return model || null;
  return null;
}

function validateSystemPrompt(raw: unknown): string {
  const value = typeof raw === "string" ? raw : "";
  if (value.length > MAX_SYSTEM_PROMPT_LENGTH) {
    throw new AgentError(
      `System prompt must be ${MAX_SYSTEM_PROMPT_LENGTH} characters or fewer.`,
      400,
      "VALIDATION_ERROR",
    );
  }
  return value;
}

function validateColor(raw: unknown, fallback: string): string {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!COLOR_PATTERN.test(value)) {
    throw new AgentError("Avatar color must be a hex color like #8bb6ee.", 400, "VALIDATION_ERROR");
  }
  return value;
}

function validateEmoji(raw: unknown, fallback: string): string {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value || value.length > 16 || hasControlCharacters(value)) {
    throw new AgentError("Avatar emoji must be 1-16 characters.", 400, "VALIDATION_ERROR");
  }
  return value;
}

export function normalizeQuickActions(raw: unknown): AgentQuickAction[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new AgentError("Quick actions must be an array.", 400, "VALIDATION_ERROR");
  }
  if (raw.length > MAX_QUICK_ACTIONS) {
    throw new AgentError(
      `Quick actions must contain ${MAX_QUICK_ACTIONS} entries or fewer.`,
      400,
      "VALIDATION_ERROR",
    );
  }
  const seen = new Set<string>();
  const actions: AgentQuickAction[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) {
      throw new AgentError("Each quick action must be an object.", 400, "VALIDATION_ERROR");
    }
    const key = typeof entry.key === "string" ? entry.key.trim() : "";
    const label = typeof entry.label === "string" ? entry.label.trim() : "";
    const prompt = typeof entry.prompt === "string" ? entry.prompt.trim() : "";
    if (!key || key.length > 60 || !/^[a-zA-Z0-9_-]+$/.test(key)) {
      throw new AgentError("Quick action key is invalid.", 400, "VALIDATION_ERROR");
    }
    if (seen.has(key)) {
      throw new AgentError(`Duplicate quick action key: ${key}.`, 400, "VALIDATION_ERROR");
    }
    if (!label || label.length > 80) {
      throw new AgentError("Quick action label must be 1-80 characters.", 400, "VALIDATION_ERROR");
    }
    if (prompt.length > 2000) {
      throw new AgentError(
        "Quick action prompt must be 2,000 characters or fewer.",
        400,
        "VALIDATION_ERROR",
      );
    }
    seen.add(key);
    actions.push({ key, label, prompt });
  }
  return actions;
}

function publicConnection(row: AgentConnectionRow): PublicAgentConnection {
  const last4 = row.secret_last4 ?? null;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    provider: validateProvider(row.provider),
    endpointUrl: row.endpoint_url ?? null,
    hasSecret: Boolean(row.secret_ciphertext),
    secretLast4: last4,
    maskedSecret: maskSecret(last4),
    model: row.model ?? null,
    systemPrompt: row.system_prompt ?? "",
    avatarColor: row.avatar_color ?? "#8bb6ee",
    avatarEmoji: row.avatar_emoji ?? "🤖",
    quickActions: Array.isArray(row.quick_actions) ? row.quick_actions : [],
    isDefault: Boolean(row.is_default),
    enabled: Boolean(row.enabled),
    lastPingAt: iso(row.last_ping_at),
    lastPingStatus: row.last_ping_status ?? null,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: iso(row.updated_at) ?? new Date(0).toISOString(),
  };
}

export { publicConnection as toPublicAgentConnection };

export async function getAgentConnectionRow(
  workspaceId: string,
  id: string,
): Promise<AgentConnectionRow | null> {
  const result = await pool.query<AgentConnectionRow>(
    `select * from agent_connections where workspace_id = $1 and id = $2 limit 1`,
    [workspaceId, id],
  );
  return result.rows[0] ?? null;
}

export async function getAgentConnectionRowById(
  id: string,
): Promise<AgentConnectionRow | null> {
  const result = await pool.query<AgentConnectionRow>(
    `select * from agent_connections where id = $1 limit 1`,
    [id],
  );
  return result.rows[0] ?? null;
}

export async function listAgentConnectionRows(
  workspaceId: string,
): Promise<AgentConnectionRow[]> {
  const result = await pool.query<AgentConnectionRow>(
    `select * from agent_connections
      where workspace_id = $1
      order by is_default desc, created_at asc, id asc`,
    [workspaceId],
  );
  return result.rows;
}

export async function listAgentConnections(
  workspaceId: string,
): Promise<PublicAgentConnection[]> {
  const rows = await listAgentConnectionRows(workspaceId);
  return rows.map(publicConnection);
}

async function slugExists(
  workspaceId: string,
  slug: string,
  excludeId?: string,
): Promise<boolean> {
  const result = await pool.query<{ id: string }>(
    `select id from agent_connections
      where workspace_id = $1 and slug = $2 and ($3::text is null or id <> $3)
      limit 1`,
    [workspaceId, slug, excludeId ?? null],
  );
  return Boolean(result.rows[0]);
}

async function uniqueAutoSlug(workspaceId: string, name: string): Promise<string> {
  const base = slugify(name);
  let candidate = base;
  for (let suffix = 2; suffix < 500; suffix += 1) {
    if (!(await slugExists(workspaceId, candidate))) return candidate;
    candidate = `${base.slice(0, 50)}-${suffix}`;
  }
  return `${base.slice(0, 40)}-${randomUUID().slice(0, 6)}`;
}

export interface CreateAgentConnectionInput {
  name: unknown;
  slug?: unknown;
  provider?: unknown;
  endpointUrl?: unknown;
  secret?: unknown;
  apiKey?: unknown;
  model?: unknown;
  systemPrompt?: unknown;
  avatarColor?: unknown;
  avatarEmoji?: unknown;
  quickActions?: unknown;
  isDefault?: unknown;
  enabled?: unknown;
}

function pickSecret(input: {
  secret?: unknown;
  apiKey?: unknown;
}): string | null {
  const candidate =
    typeof input.secret === "string" && input.secret.trim()
      ? input.secret
      : typeof input.apiKey === "string" && input.apiKey.trim()
        ? input.apiKey
        : null;
  if (candidate === null) return null;
  const trimmed = candidate.trim();
  if (trimmed.length > 4096) {
    throw new AgentError("Secret must be 4,096 characters or fewer.", 400, "VALIDATION_ERROR");
  }
  return trimmed;
}

export async function createAgentConnection(
  workspaceId: string,
  input: CreateAgentConnectionInput,
): Promise<PublicAgentConnection> {
  const name = validateName(input.name);
  const provider = validateProvider(input.provider ?? "openbot_webhook");
  const endpointUrl = validateEndpointForProvider(provider, input.endpointUrl);
  const secret = pickSecret(input);
  if (provider !== "copy_mcp" && !secret) {
    throw new AgentError(
      provider === "openai_compat" ? "API key is required." : "Signing secret is required.",
      400,
      "MISSING_SECRET",
    );
  }
  const model = validateModel(provider, input.model);
  const systemPrompt = validateSystemPrompt(input.systemPrompt);
  const avatarColor = validateColor(input.avatarColor, "#8bb6ee");
  const avatarEmoji = validateEmoji(input.avatarEmoji, "🤖");
  const quickActions = normalizeQuickActions(input.quickActions);
  const enabled = input.enabled === undefined ? true : Boolean(input.enabled);
  const explicitSlug =
    input.slug !== undefined && input.slug !== null && String(input.slug).trim() !== ""
      ? validateSlug(input.slug)
      : null;
  if (explicitSlug && (await slugExists(workspaceId, explicitSlug))) {
    throw new AgentError("An agent with this slug already exists.", 409, "SLUG_CONFLICT");
  }
  const slug = explicitSlug ?? (await uniqueAutoSlug(workspaceId, name));
  const existing = await pool.query<{ n: number }>(
    `select count(*)::int as n from agent_connections where workspace_id = $1`,
    [workspaceId],
  );
  const isDefault = input.isDefault === true || Number(existing.rows[0]?.n ?? 0) === 0;
  const id = `agent-${randomUUID()}`;
  const encrypted =
    secret !== null
      ? encryptAgentSecret({ workspaceId, connectionId: id, provider, secret })
      : null;
  const now = new Date();
  const client = await pool.connect();
  try {
    await client.query("begin");
    if (isDefault) {
      await client.query(
        `update agent_connections set is_default = false, updated_at = now()
          where workspace_id = $1 and is_default = true`,
        [workspaceId],
      );
    }
    const result = await client.query<AgentConnectionRow>(
      `insert into agent_connections
         (id, workspace_id, name, slug, provider, endpoint_url, secret_ciphertext, secret_last4,
          model, system_prompt, avatar_color, avatar_emoji, quick_actions, is_default, enabled,
          created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, $15, $16, $16)
       returning *`,
      [
        id,
        workspaceId,
        name,
        slug,
        provider,
        endpointUrl,
        encrypted?.ciphertext ?? null,
        encrypted?.last4 ?? null,
        model,
        systemPrompt,
        avatarColor,
        avatarEmoji,
        JSON.stringify(quickActions),
        isDefault,
        enabled,
        now.toISOString(),
      ],
    );
    await client.query("commit");
    return publicConnection(result.rows[0]);
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    if (isRecord(error) && error.code === "23505") {
      throw new AgentError("An agent with this slug already exists.", 409, "SLUG_CONFLICT");
    }
    throw error;
  } finally {
    client.release();
  }
}

export interface UpdateAgentConnectionInput {
  name?: unknown;
  slug?: unknown;
  provider?: unknown;
  endpointUrl?: unknown;
  secret?: unknown;
  apiKey?: unknown;
  model?: unknown;
  systemPrompt?: unknown;
  avatarColor?: unknown;
  avatarEmoji?: unknown;
  quickActions?: unknown;
  isDefault?: unknown;
  enabled?: unknown;
}

export async function updateAgentConnection(
  workspaceId: string,
  id: string,
  patch: UpdateAgentConnectionInput,
): Promise<PublicAgentConnection> {
  const existing = await getAgentConnectionRow(workspaceId, id);
  if (!existing) {
    throw new AgentError("Agent connection not found in this workspace.", 404, "NOT_FOUND");
  }
  const name = patch.name !== undefined ? validateName(patch.name) : existing.name;
  const provider = patch.provider !== undefined ? validateProvider(patch.provider) : validateProvider(existing.provider);
  const slug =
    patch.slug !== undefined
      ? validateSlug(patch.slug)
      : existing.slug;
  if (slug !== existing.slug && (await slugExists(workspaceId, slug, id))) {
    throw new AgentError("An agent with this slug already exists.", 409, "SLUG_CONFLICT");
  }
  const endpointUrl =
    patch.endpointUrl !== undefined
      ? validateEndpointForProvider(provider, patch.endpointUrl)
      : validateEndpointForProvider(provider, existing.endpoint_url);
  const model =
    patch.model !== undefined
      ? validateModel(provider, patch.model)
      : validateModel(provider, existing.model);
  const systemPrompt =
    patch.systemPrompt !== undefined
      ? validateSystemPrompt(patch.systemPrompt)
      : existing.system_prompt;
  const avatarColor =
    patch.avatarColor !== undefined
      ? validateColor(patch.avatarColor, existing.avatar_color)
      : existing.avatar_color;
  const avatarEmoji =
    patch.avatarEmoji !== undefined
      ? validateEmoji(patch.avatarEmoji, existing.avatar_emoji)
      : existing.avatar_emoji;
  const quickActions =
    patch.quickActions !== undefined
      ? normalizeQuickActions(patch.quickActions)
      : Array.isArray(existing.quick_actions)
        ? existing.quick_actions
        : [];
  const enabled = patch.enabled !== undefined ? Boolean(patch.enabled) : existing.enabled;
  const isDefault = patch.isDefault !== undefined ? Boolean(patch.isDefault) : existing.is_default;
  const newSecret = pickSecret({ secret: patch.secret, apiKey: patch.apiKey });

  let secretCiphertext = existing.secret_ciphertext;
  let secretLast4 = existing.secret_last4;
  if (provider === "copy_mcp") {
    secretCiphertext = null;
    secretLast4 = null;
  } else if (newSecret) {
    const encrypted = encryptAgentSecret({ workspaceId, connectionId: id, provider, secret: newSecret });
    secretCiphertext = encrypted.ciphertext;
    secretLast4 = encrypted.last4;
  } else if (existing.secret_ciphertext) {
    if (provider !== existing.provider) {
      const plaintext = decryptAgentSecret(existing);
      const encrypted = encryptAgentSecret({
        workspaceId,
        connectionId: id,
        provider,
        secret: plaintext,
      });
      secretCiphertext = encrypted.ciphertext;
      secretLast4 = encrypted.last4;
    }
  } else {
    throw new AgentError(
      provider === "openai_compat" ? "API key is required." : "Signing secret is required.",
      400,
      "MISSING_SECRET",
    );
  }

  const now = new Date();
  const client = await pool.connect();
  try {
    await client.query("begin");
    if (isDefault) {
      await client.query(
        `update agent_connections set is_default = false, updated_at = now()
          where workspace_id = $1 and id <> $2 and is_default = true`,
        [workspaceId, id],
      );
    }
    const result = await client.query<AgentConnectionRow>(
      `update agent_connections
          set name = $3,
              slug = $4,
              provider = $5,
              endpoint_url = $6,
              secret_ciphertext = $7,
              secret_last4 = $8,
              model = $9,
              system_prompt = $10,
              avatar_color = $11,
              avatar_emoji = $12,
              quick_actions = $13::jsonb,
              is_default = $14,
              enabled = $15,
              updated_at = $16
        where workspace_id = $1 and id = $2
        returning *`,
      [
        workspaceId,
        id,
        name,
        slug,
        provider,
        endpointUrl,
        secretCiphertext,
        secretLast4,
        model,
        systemPrompt,
        avatarColor,
        avatarEmoji,
        JSON.stringify(quickActions),
        isDefault,
        enabled,
        now.toISOString(),
      ],
    );
    await client.query("commit");
    return publicConnection(result.rows[0]);
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    if (isRecord(error) && error.code === "23505") {
      throw new AgentError("An agent with this slug already exists.", 409, "SLUG_CONFLICT");
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function deleteAgentConnection(
  workspaceId: string,
  id: string,
): Promise<PublicAgentConnection> {
  const result = await pool.query<AgentConnectionRow>(
    `delete from agent_connections
      where workspace_id = $1 and id = $2
      returning *`,
    [workspaceId, id],
  );
  const row = result.rows[0];
  if (!row) {
    throw new AgentError("Agent connection not found in this workspace.", 404, "NOT_FOUND");
  }
  return publicConnection(row);
}

export interface TestAgentConnectionResult {
  ok: boolean;
  status: "accepted" | "skipped" | "failed";
  httpStatus: number | null;
  latencyMs: number;
  error?: string;
  code?: string;
  testedAt: string;
  lastPingStatus: string | null;
  connection: PublicAgentConnection;
}

async function recordPing(
  id: string,
  testedAt: Date,
  status: string,
): Promise<AgentConnectionRow | null> {
  const result = await pool.query<AgentConnectionRow>(
    `update agent_connections
        set last_ping_at = $2, last_ping_status = $3
      where id = $1
      returning *`,
    [id, testedAt.toISOString(), status.slice(0, 200)],
  );
  return result.rows[0] ?? null;
}

export async function testAgentConnection(
  workspaceId: string,
  id: string,
): Promise<TestAgentConnectionResult> {
  const row = await getAgentConnectionRow(workspaceId, id);
  if (!row) {
    throw new AgentError("Agent connection not found in this workspace.", 404, "NOT_FOUND");
  }
  const testedAt = new Date();
  if (row.provider === "copy_mcp") {
    const updated = (await recordPing(row.id, testedAt, "copy_mcp")) ?? row;
    return {
      ok: true,
      status: "skipped",
      httpStatus: null,
      latencyMs: 0,
      testedAt: testedAt.toISOString(),
      lastPingStatus: updated.last_ping_status ?? "copy_mcp",
      connection: publicConnection(updated),
    };
  }

  let secret: string;
  try {
    secret = decryptAgentSecret(row);
  } catch (error) {
    const message = error instanceof AgentError ? error.message : "Stored secret is unavailable.";
    const updated = (await recordPing(row.id, testedAt, "error:MISSING_SECRET")) ?? row;
    return {
      ok: false,
      status: "failed",
      httpStatus: null,
      latencyMs: 0,
      error: message,
      code: "MISSING_SECRET",
      testedAt: testedAt.toISOString(),
      lastPingStatus: updated.last_ping_status,
      connection: publicConnection(updated),
    };
  }

  if (row.provider === "openai_compat") {
    const result = await dispatchOpenAiCompatible({
      connection: row,
      secret,
      messages: [{ role: "user", content: "ping" }],
      maxTokens: 5,
    });
    const lastPingStatus = result.ok
      ? `accepted:${result.httpStatus ?? 200}`
      : `error:${result.code ?? "FAILED"}`;
    const updated = (await recordPing(row.id, testedAt, lastPingStatus)) ?? row;
    return {
      ok: result.ok,
      status: result.ok ? "accepted" : "failed",
      httpStatus: result.httpStatus,
      latencyMs: result.latencyMs,
      ...(result.error ? { error: result.error } : {}),
      ...(result.code ? { code: result.code } : {}),
      testedAt: testedAt.toISOString(),
      lastPingStatus: updated.last_ping_status,
      connection: publicConnection(updated),
    };
  }

  const deliveryId = `ping-${randomUUID()}`;
  const payload = {
    event: "openeden.ping",
    deliveryId,
    connectionId: row.id,
    agent: { name: row.name, slug: row.slug },
    sentAt: testedAt.toISOString(),
    callbackUrl: `${(process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "")}/api/v1/agent/callbacks`,
  };
  const rawBody = JSON.stringify(payload);
  const headers = buildOpenBotHeaders({ secret, deliveryId, rawBody });
  const result = await dispatchOpenBotWebhook({
    connection: row,
    secret,
    deliveryId,
    rawBody,
    headers,
  });
  const lastPingStatus = result.accepted
    ? `accepted:${result.httpStatus ?? 200}`
    : `error:${result.code ?? "FAILED"}`;
  const updated = (await recordPing(row.id, testedAt, lastPingStatus)) ?? row;
  return {
    ok: result.accepted,
    status: result.accepted ? "accepted" : "failed",
    httpStatus: result.httpStatus,
    latencyMs: result.latencyMs,
    ...(result.error ? { error: result.error } : {}),
    ...(result.code ? { code: result.code } : {}),
    testedAt: testedAt.toISOString(),
    lastPingStatus: updated.last_ping_status,
    connection: publicConnection(updated),
  };
}
