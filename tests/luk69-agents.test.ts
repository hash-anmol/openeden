import { createHmac, randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { pool } from "@/lib/db";
import { env } from "@/lib/env";
import { decryptSecret } from "@/lib/crypto";
import {
  buildOpenBotHeaders,
  signOpenBotPayload,
  validateOpenBotTimestamp,
  verifyOpenBotSignature,
} from "@/lib/agents/hmac";
import {
  isPrivateOrLocalHost,
  validateAgentEndpointUrl,
} from "@/lib/agents/security";
import {
  buildCopyMcpPrompt,
  composeActionPrompt,
  getQuickActionsForContext,
  resolveAgentContextType,
} from "@/lib/agents/presets";
import { sanitizeMarkdownHref } from "@/lib/agents/markdown";
import {
  listPendingAgentRequests,
  postAgentReply,
} from "@/server/mcp/agents";

type FakeCtx = {
  user: { id: string; name: string; email: string; role: string };
  workspace: {
    id: string;
    name: string;
    slug: string;
    onboardingComplete: boolean;
    settings: Record<string, unknown>;
  };
  instance: Record<string, unknown>;
};

const auth = vi.hoisted(() => ({ ctx: null as FakeCtx | null }));

vi.mock("@/server/auth/helpers", () => ({
  getActiveContext: async () => auth.ctx,
  requireActiveContext: async () => auth.ctx,
}));

import {
  GET as getAgentsRoute,
  POST as createAgentRoute,
} from "@/app/api/settings/agents/route";
import {
  DELETE as deleteAgentRoute,
  PATCH as patchAgentRoute,
} from "@/app/api/settings/agents/[id]/route";
import { POST as testAgentRoute } from "@/app/api/settings/agents/[id]/test/route";
import { POST as sendAgentRoute } from "@/app/api/agents/send/route";
import { GET as getThreadsRoute } from "@/app/api/agents/threads/route";
import { GET as getThreadRoute } from "@/app/api/agents/threads/[id]/route";
import { POST as replyThreadRoute } from "@/app/api/agents/threads/[id]/reply/route";
import { POST as callbackRoute } from "@/app/api/v1/agent/callbacks/route";
import { POST as saveNoteRoute } from "@/app/api/lists/[id]/notes/route";

let dbAvailable = false;
const probe = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 1500 });
try {
  await probe.connect();
  await probe.query("select 1");
  await probe.query("select 1 from agent_connections limit 1");
  await probe.query("select 1 from agent_threads limit 1");
  await probe.query("select 1 from agent_messages limit 1");
  dbAvailable = true;
} catch {
  dbAvailable = false;
} finally {
  await probe.end().catch(() => undefined);
}

const runSuffix = `luk69-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
const createdWorkspaceIds: string[] = [];
const createdUserIds: string[] = [];

function unique(label: string): string {
  return `${label}-${randomUUID().slice(0, 8)}`;
}

function jsonRequest(url: string, method: string, body: unknown, headers?: HeadersInit): Request {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json", ...(headers ?? {}) },
    body: JSON.stringify(body),
  });
}

function routeParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

async function createTempWorkspace(label: string): Promise<FakeCtx> {
  const id = unique(`ws-${runSuffix}-${label}`);
  const userId = `usr-${id}`;
  const email = `${id}@example.local`;
  await pool.query(
    `insert into users (id, name, email, email_verified, role, created_at, updated_at)
     values ($1, 'LUK69 Test', $2, true, 'admin', now(), now())`,
    [userId, email],
  );
  await pool.query(
    `insert into workspaces (id, name, slug, owner_id, onboarding_complete, created_at, updated_at)
     values ($1, $2, $1, $3, true, now(), now())`,
    [id, `LUK69 ${label}`, userId],
  );
  await pool.query(
    `insert into workspace_members (id, workspace_id, user_id, role, created_at)
     values ($1, $2, $3, 'owner', now())`,
    [`mem-${id}`, id, userId],
  );
  await pool.query(
    `insert into workspace_settings (workspace_id, demo_mode, created_at, updated_at)
     values ($1, true, now(), now())`,
    [id],
  );
  createdWorkspaceIds.push(id);
  createdUserIds.push(userId);
  return {
    user: { id: userId, name: "LUK69 Test", email, role: "admin" },
    workspace: {
      id,
      name: `LUK69 ${label}`,
      slug: `luk69-${label}`,
      onboardingComplete: true,
      settings: { demoMode: true },
    },
    instance: {},
  };
}

async function cleanupData() {
  const workspaceIds = createdWorkspaceIds.splice(0);
  if (workspaceIds.length) {
    await pool.query(
      `delete from agent_messages
        where thread_id in (select id from agent_threads where workspace_id = any($1::text[]))`,
      [workspaceIds],
    );
    await pool.query("delete from agent_threads where workspace_id = any($1::text[])", [workspaceIds]);
    await pool.query("delete from agent_connections where workspace_id = any($1::text[])", [workspaceIds]);
    await pool.query("delete from list_item_notes where workspace_id = any($1::text[])", [workspaceIds]);
    await pool.query("delete from lists where workspace_id = any($1::text[])", [workspaceIds]);
    await pool.query("delete from workspace_settings where workspace_id = any($1::text[])", [workspaceIds]);
    await pool.query("delete from workspace_members where workspace_id = any($1::text[])", [workspaceIds]);
    await pool.query("delete from workspaces where id = any($1::text[])", [workspaceIds]);
  }
  const userIds = createdUserIds.splice(0);
  if (userIds.length) {
    await pool.query("delete from users where id = any($1::text[])", [userIds]);
  }
  auth.ctx = null;
}

afterEach(async () => {
  vi.restoreAllMocks();
  if (dbAvailable) await cleanupData();
  delete process.env.OPENEDEN_ALLOW_PRIVATE_WEBHOOKS;
});

afterAll(async () => {
  if (dbAvailable) await cleanupData();
  await pool.end().catch(() => undefined);
});

function headerValue(headers: HeadersInit | undefined, name: string): string | null {
  if (!headers) return null;
  const target = name.toLowerCase();
  if (headers instanceof Headers) return headers.get(name);
  if (Array.isArray(headers)) {
    const found = headers.find(([key]) => key.toLowerCase() === target);
    return found ? found[1] : null;
  }
  for (const [key, value] of Object.entries(headers as Record<string, string>)) {
    if (key.toLowerCase() === target) return value;
  }
  return null;
}

function mockWebhookFetch(status = 202) {
  const calls: Array<{ url: string; init?: RequestInit; body: string | null }> = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const body = typeof init?.body === "string" ? init.body : null;
    calls.push({ url, init, body });
    return new Response(JSON.stringify({ ok: status < 400 }), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  });
  return { spy, calls };
}

async function createConnectionViaRoute(
  ctx: FakeCtx,
  input: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  auth.ctx = ctx;
  const response = await createAgentRoute(
    jsonRequest("http://localhost/api/settings/agents", "POST", input),
  );
  expect(response.status).toBe(201);
  const data = (await response.json()) as { agent: Record<string, unknown> };
  return data.agent;
}

describe("OpenBot signing, SSRF validation, presets and prompt helpers", () => {
  it("signs and verifies the exact OpenBot HMAC payload format", () => {
    const secret = "cora-signing-secret-123";
    const timestamp = "1798500000";
    const deliveryId = "dlv-exact-format-1";
    const rawBody = JSON.stringify({
      event: "openeden.agent_request",
      threadId: "thr-1",
      prompt: "Write my version",
    });
    const expected =
      "sha256=" +
      createHmac("sha256", secret)
        .update(`${timestamp}.${deliveryId}.${rawBody}`, "utf8")
        .digest("hex");
    expect(signOpenBotPayload({ secret, timestamp, deliveryId, rawBody })).toBe(expected);
    expect(
      verifyOpenBotSignature({
        secret,
        timestamp,
        deliveryId,
        rawBody,
        signature: expected,
      }),
    ).toBe(true);
    expect(
      verifyOpenBotSignature({
        secret,
        timestamp,
        deliveryId,
        rawBody: `${rawBody} `,
        signature: expected,
      }),
    ).toBe(false);
    expect(
      verifyOpenBotSignature({
        secret: "wrong-secret",
        timestamp,
        deliveryId,
        rawBody,
        signature: expected,
      }),
    ).toBe(false);
    expect(
      verifyOpenBotSignature({
        secret,
        timestamp,
        deliveryId: "dlv-other",
        rawBody,
        signature: expected,
      }),
    ).toBe(false);
    expect(
      verifyOpenBotSignature({
        secret,
        timestamp,
        deliveryId,
        rawBody,
        signature: expected.toUpperCase(),
      }),
    ).toBe(false);

    const headers = buildOpenBotHeaders({ secret, deliveryId, rawBody, timestamp });
    expect(headers["X-OpenBot-Timestamp"]).toBe(timestamp);
    expect(headers["X-OpenBot-Delivery-Id"]).toBe(deliveryId);
    expect(headers["X-OpenBot-Signature"]).toBe(expected);

    const now = 1_800_000_000;
    expect(validateOpenBotTimestamp(now, now).ok).toBe(true);
    expect(validateOpenBotTimestamp(now - 300, now).ok).toBe(true);
    expect(validateOpenBotTimestamp(now + 300, now).ok).toBe(true);
    expect(validateOpenBotTimestamp(now - 301, now).ok).toBe(false);
    expect(validateOpenBotTimestamp(now + 301, now).ok).toBe(false);
  });

  it("blocks private, loopback, link-local and metadata endpoints by default and honors opt-in", () => {
    delete process.env.OPENEDEN_ALLOW_PRIVATE_WEBHOOKS;
    for (const host of [
      "127.0.0.1",
      "localhost",
      "10.1.2.3",
      "172.16.5.4",
      "192.168.1.9",
      "169.254.169.254",
      "100.64.0.1",
      "::1",
      "fe80::1",
      "fc00::1",
      "metadata.google.internal",
      "service.local",
    ]) {
      expect(isPrivateOrLocalHost(host)).toBe(true);
    }
    expect(isPrivateOrLocalHost("hooks.example.com")).toBe(false);
    for (const url of [
      "http://127.0.0.1/hook",
      "http://localhost:3000/api/agent",
      "http://169.254.169.254/latest/meta-data",
      "http://10.0.0.5/webhook",
      "http://192.168.0.10/webhook",
      "http://[::1]/webhook",
      "http://[fe80::1]/webhook",
      "http://metadata.google.internal/computeMetadata/v1/",
    ]) {
      const result = validateAgentEndpointUrl(url);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe("UNSAFE_ENDPOINT");
    }
    expect(validateAgentEndpointUrl("https://hooks.example.com/openeden").ok).toBe(true);
    expect(validateAgentEndpointUrl("ftp://hooks.example.com/x").ok).toBe(false);
    expect(validateAgentEndpointUrl("https://user:pass@hooks.example.com/x").ok).toBe(false);

    process.env.OPENEDEN_ALLOW_PRIVATE_WEBHOOKS = "1";
    expect(validateAgentEndpointUrl("http://127.0.0.1:8080/webhook").ok).toBe(true);
    expect(validateAgentEndpointUrl("http://169.254.169.254/latest/meta-data").ok).toBe(true);
    delete process.env.OPENEDEN_ALLOW_PRIVATE_WEBHOOKS;
  });

  it("returns the exact quick-action preset matrix for each context", () => {
    expect(getQuickActionsForContext("short_post").map((action) => action.label)).toEqual([
      "Write my version",
      "Give me variations",
      "Reverse engineer it",
      "Make it longform",
      "Just save it",
    ]);
    expect(getQuickActionsForContext("long_youtube").map((action) => action.label)).toEqual([
      "Write my version",
      "Reverse engineer it",
      "Give me title ideas",
      "Break it into posts",
      "Just save it",
    ]);
    expect(getQuickActionsForContext("creator").map((action) => action.label)).toEqual([
      "Analyze voice & hooks",
      "Summarize top outliers",
      "Draft posts in their style",
    ]);
    expect(getQuickActionsForContext("list").map((action) => action.label)).toEqual([
      "Give me post ideas",
      "Write posts like these",
      "Give me hooks",
      "Outline a longform piece",
    ]);

    expect(
      resolveAgentContextType({ platform: "x", kind: "post", url: "https://x.com/a/status/1" }),
    ).toBe("short_post");
    expect(
      resolveAgentContextType({
        platform: "youtube",
        kind: "post",
        url: "https://www.youtube.com/watch?v=abc",
      }),
    ).toBe("long_youtube");
    expect(
      resolveAgentContextType({
        platform: "youtube",
        kind: "short",
        url: "https://www.youtube.com/shorts/abc",
      }),
    ).toBe("short_post");
    expect(resolveAgentContextType({ type: "creator" })).toBe("creator");
    expect(resolveAgentContextType({ type: "list" })).toBe("list");

    const action = getQuickActionsForContext("short_post")[0];
    expect(composeActionPrompt(action, "Mention our ICP")).toContain("Additional direction from me: Mention our ICP");
  });

  it("builds copy-MCP prompts with target URLs and MCP tool hints, and sanitizes links", () => {
    const postPrompt = buildCopyMcpPrompt({
      context: {
        type: "short_post",
        refs: {
          postId: "post-9",
          postUrl: "https://x.com/maya/status/9",
          creatorHandle: "maya",
        },
      },
      action: getQuickActionsForContext("short_post")[0],
      customPrompt: "Keep it short",
    });
    expect(postPrompt).toContain("https://x.com/maya/status/9");
    expect(postPrompt).toContain("openeden_get_post");
    expect(postPrompt).toContain("openeden_search_posts");
    expect(postPrompt).toContain("/api/mcp");
    expect(postPrompt).toContain("Keep it short");

    const creatorPrompt = buildCopyMcpPrompt({
      context: {
        type: "creator",
        refs: {
          creatorHandle: "maya",
          profileUrl: "https://www.youtube.com/@maya",
          creatorName: "Maya",
        },
      },
      customPrompt: "Analyze hooks",
    });
    expect(creatorPrompt).toContain("https://www.youtube.com/@maya");
    expect(creatorPrompt).toContain("openeden_analyze_creator");

    const listPrompt = buildCopyMcpPrompt({
      context: {
        type: "list",
        refs: {
          listId: "list-42",
          listName: "GTM hooks",
          listUrl: "https://openeden.example/lists/list-42",
        },
      },
      customPrompt: "Give me post ideas",
    });
    expect(listPrompt).toContain("https://openeden.example/lists/list-42");
    expect(listPrompt).toContain("openeden_get_list");

    expect(sanitizeMarkdownHref("https://example.com/a")).toBe("https://example.com/a");
    expect(sanitizeMarkdownHref("/discover?post=1")).toBe("/discover?post=1");
    expect(sanitizeMarkdownHref("javascript:alert(1)")).toBeNull();
    expect(sanitizeMarkdownHref("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(sanitizeMarkdownHref("//evil.example/x")).toBeNull();
  });
});

describe.skipIf(!dbAvailable)("LUK-69 agent connections, send bridge and callbacks (database)", () => {
  it("creates, updates and deletes encrypted connections without leaking secrets", async () => {
    const ctx = await createTempWorkspace("connections");
    auth.ctx = ctx;
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("network should not be called during CRUD"));

    const secret = "cora-signing-secret-9xyz";
    const agent = await createConnectionViaRoute(ctx, {
      name: "Cora",
      provider: "openbot_webhook",
      endpointUrl: "https://cora.example.test/webhook",
      secret,
      systemPrompt: "You are Cora, a content strategy helper.",
      avatarEmoji: "🌸",
      avatarColor: "#8bb6ee",
    });
    expect(agent).toMatchObject({
      name: "Cora",
      slug: "cora",
      provider: "openbot_webhook",
      hasSecret: true,
      secretLast4: "9xyz",
      maskedSecret: "••••••••9xyz",
      isDefault: true,
      enabled: true,
    });
    const agentJson = JSON.stringify(agent);
    expect(agentJson).not.toContain(secret);
    expect(agentJson).not.toContain("secretCiphertext");
    expect(agentJson).not.toContain("secret_ciphertext");
    expect(agentJson).not.toContain("ciphertext");

    const row = await pool.query<{ secret_ciphertext: string; secret_last4: string }>(
      `select secret_ciphertext, secret_last4 from agent_connections where id = $1 and workspace_id = $2`,
      [agent.id, ctx.workspace.id],
    );
    expect(row.rows[0]?.secret_ciphertext).toBeTruthy();
    expect(row.rows[0]?.secret_ciphertext).not.toContain(secret);
    expect(row.rows[0]?.secret_last4).toBe("9xyz");
    expect(
      decryptSecret(row.rows[0].secret_ciphertext, {
        workspaceId: ctx.workspace.id,
        connectionId: String(agent.id),
        provider: "openbot_webhook",
        masterKey: env.OPENEDEN_MASTER_KEY,
      }),
    ).toBe(secret);

    const veraSecret = "sk-vera-secret-4321";
    const vera = await createConnectionViaRoute(ctx, {
      name: "Vera",
      provider: "openai_compat",
      endpointUrl: "https://api.example.test/v1",
      apiKey: veraSecret,
      model: "gpt-4o-mini",
      isDefault: false,
    });
    expect(vera).toMatchObject({
      name: "Vera",
      provider: "openai_compat",
      hasSecret: true,
      secretLast4: "4321",
      isDefault: false,
    });
    expect(JSON.stringify(vera)).not.toContain(veraSecret);
    const veraRow = await pool.query<{ secret_ciphertext: string }>(
      `select secret_ciphertext from agent_connections where id = $1`,
      [vera.id],
    );
    expect(
      decryptSecret(veraRow.rows[0].secret_ciphertext, {
        workspaceId: ctx.workspace.id,
        connectionId: String(vera.id),
        provider: "openai_compat",
        masterKey: env.OPENEDEN_MASTER_KEY,
      }),
    ).toBe(veraSecret);

    const listResponse = await getAgentsRoute();
    expect(listResponse.status).toBe(200);
    const listData = (await listResponse.json()) as { agents: Array<Record<string, unknown>> };
    expect(listData.agents).toHaveLength(2);
    expect(listData.agents[0]).toMatchObject({ name: "Cora", isDefault: true });
    const listJson = JSON.stringify(listData);
    expect(listJson).not.toContain(secret);
    expect(listJson).not.toContain(veraSecret);
    expect(listJson).not.toContain("ciphertext");

    const patchResponse = await patchAgentRoute(
      jsonRequest(`http://localhost/api/settings/agents/${vera.id}`, "PATCH", {
        enabled: false,
        name: "Vera Updated",
      }),
      routeParams(String(vera.id)),
    );
    expect(patchResponse.status).toBe(200);
    const patched = (await patchResponse.json()) as { agent: Record<string, unknown> };
    expect(patched.agent).toMatchObject({ name: "Vera Updated", enabled: false });

    const secretUpdate = await patchAgentRoute(
      jsonRequest(`http://localhost/api/settings/agents/${vera.id}`, "PATCH", {
        apiKey: "sk-vera-rotated-5678",
      }),
      routeParams(String(vera.id)),
    );
    expect(secretUpdate.status).toBe(200);
    const rotated = (await secretUpdate.json()) as { agent: Record<string, unknown> };
    expect(rotated.agent.secretLast4).toBe("5678");
    expect(JSON.stringify(rotated)).not.toContain("sk-vera-rotated-5678");
    const rotatedRow = await pool.query<{ secret_ciphertext: string }>(
      `select secret_ciphertext from agent_connections where id = $1`,
      [vera.id],
    );
    expect(rotatedRow.rows[0].secret_ciphertext).not.toBe(veraRow.rows[0].secret_ciphertext);

    const blockedCreate = await createAgentRoute(
      jsonRequest("http://localhost/api/settings/agents", "POST", {
        name: "Local Hook",
        provider: "openbot_webhook",
        endpointUrl: "http://127.0.0.1:9999/hook",
        secret: "local-secret-0000",
      }),
    );
    expect(blockedCreate.status).toBe(400);
    const blockedJson = (await blockedCreate.json()) as { code?: string; error?: string };
    expect(blockedJson.code).toBe("UNSAFE_ENDPOINT");
    expect(JSON.stringify(blockedJson)).not.toContain("local-secret-0000");

    const deleteResponse = await deleteAgentRoute(
      new Request(`http://localhost/api/settings/agents/${vera.id}`, { method: "DELETE" }),
      routeParams(String(vera.id)),
    );
    expect(deleteResponse.status).toBe(200);
    const afterDelete = await getAgentsRoute();
    const afterDeleteData = (await afterDelete.json()) as { agents: Array<Record<string, unknown>> };
    expect(afterDeleteData.agents.map((item) => item.name)).toEqual(["Cora"]);

    const copyAgent = await createConnectionViaRoute(ctx, {
      name: "Copy Helper",
      provider: "copy_mcp",
    });
    expect(copyAgent).toMatchObject({ provider: "copy_mcp", hasSecret: false, maskedSecret: "••••••••" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("tests OpenBot and OpenAI-compatible connections with signed pings and actionable errors", async () => {
    const ctx = await createTempWorkspace("ping");
    const secret = "ping-signing-secret-2468";
    const agent = await createConnectionViaRoute(ctx, {
      name: "Cora",
      provider: "openbot_webhook",
      endpointUrl: "https://cora.example.test/webhook",
      secret,
    });
    auth.ctx = ctx;

    const { spy, calls } = mockWebhookFetch(202);
    const testResponse = await testAgentRoute(
      new Request(`http://localhost/api/settings/agents/${agent.id}/test`, { method: "POST" }),
      routeParams(String(agent.id)),
    );
    expect(testResponse.status).toBe(200);
    const pingResult = (await testResponse.json()) as Record<string, unknown>;
    expect(pingResult).toMatchObject({
      ok: true,
      status: "accepted",
      httpStatus: 202,
    });
    expect(typeof pingResult.latencyMs).toBe("number");
    expect(JSON.stringify(pingResult)).not.toContain(secret);
    expect(spy).toHaveBeenCalledTimes(1);
    const call = calls[0];
    expect(call.url).toBe("https://cora.example.test/webhook");
    expect(call.body).toBeTruthy();
    const timestamp = headerValue(call.init?.headers, "X-OpenBot-Timestamp");
    const deliveryId = headerValue(call.init?.headers, "X-OpenBot-Delivery-Id");
    const signature = headerValue(call.init?.headers, "X-OpenBot-Signature");
    expect(timestamp).toMatch(/^\d+$/);
    expect(deliveryId).toBeTruthy();
    expect(signature).toBeTruthy();
    expect(
      verifyOpenBotSignature({
        secret,
        timestamp: timestamp as string,
        deliveryId: deliveryId as string,
        rawBody: call.body as string,
        signature: signature as string,
      }),
    ).toBe(true);
    const pingPayload = JSON.parse(call.body as string) as Record<string, unknown>;
    expect(pingPayload).toMatchObject({
      event: "openeden.ping",
      deliveryId,
      connectionId: agent.id,
    });
    expect(pingPayload.agent).toMatchObject({ name: "Cora", slug: "cora" });
    expect(String(pingPayload.callbackUrl)).toMatch(/\/api\/v1\/agent\/callbacks$/);

    const storedPing = await pool.query<{ last_ping_at: Date | null; last_ping_status: string | null }>(
      `select last_ping_at, last_ping_status from agent_connections where id = $1`,
      [agent.id],
    );
    expect(storedPing.rows[0]?.last_ping_at).toBeTruthy();
    expect(storedPing.rows[0]?.last_ping_status).toBe("accepted:202");

    spy.mockRestore();
    const failing = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("nope", { status: 500 }),
    );
    const failedPing = await testAgentRoute(
      new Request(`http://localhost/api/settings/agents/${agent.id}/test`, { method: "POST" }),
      routeParams(String(agent.id)),
    );
    expect(failedPing.status).toBe(200);
    const failedResult = (await failedPing.json()) as Record<string, unknown>;
    expect(failedResult.ok).toBe(false);
    expect(String(failedResult.error)).toContain("500");
    expect(JSON.stringify(failedResult)).not.toContain(secret);
    expect(failing).toHaveBeenCalledTimes(1);
    failing.mockRestore();

    const unreachable = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("ECONNREFUSED"));
    const unreachableResult = (await (
      await testAgentRoute(
        new Request(`http://localhost/api/settings/agents/${agent.id}/test`, { method: "POST" }),
        routeParams(String(agent.id)),
      )
    ).json()) as Record<string, unknown>;
    expect(unreachableResult.ok).toBe(false);
    expect(String(unreachableResult.error)).toContain("Could not reach");
    expect(JSON.stringify(unreachableResult)).not.toContain(secret);
    unreachable.mockRestore();

    const copyAgent = await createConnectionViaRoute(ctx, {
      name: "Copy Helper",
      provider: "copy_mcp",
    });
    const copyFetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network"));
    const copyPing = (await (
      await testAgentRoute(
        new Request(`http://localhost/api/settings/agents/${copyAgent.id}/test`, { method: "POST" }),
        routeParams(String(copyAgent.id)),
      )
    ).json()) as Record<string, unknown>;
    expect(copyPing).toMatchObject({ ok: true, status: "skipped" });
    expect(copyFetch).not.toHaveBeenCalled();
    copyFetch.mockRestore();

    const apiKey = "sk-ping-secret-7777";
    const openAiAgent = await createConnectionViaRoute(ctx, {
      name: "Vera",
      provider: "openai_compat",
      endpointUrl: "https://api.example.test/v1",
      apiKey,
      model: "gpt-test-model",
    });
    const openAiCalls: Array<{ url: string; init?: RequestInit; body: string | null }> = [];
    const openAiFetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      openAiCalls.push({ url, init, body: typeof init?.body === "string" ? init.body : null });
      return new Response(
        JSON.stringify({ choices: [{ message: { role: "assistant", content: "pong" } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    const openAiPing = (await (
      await testAgentRoute(
        new Request(`http://localhost/api/settings/agents/${openAiAgent.id}/test`, { method: "POST" }),
        routeParams(String(openAiAgent.id)),
      )
    ).json()) as Record<string, unknown>;
    expect(openAiPing).toMatchObject({
      ok: true,
      status: "accepted",
      httpStatus: 200,
    });
    expect(openAiCalls[0]?.url).toBe("https://api.example.test/v1/chat/completions");
    expect(headerValue(openAiCalls[0]?.init?.headers, "Authorization")).toBe(`Bearer ${apiKey}`);
    expect(JSON.stringify(openAiPing)).not.toContain(apiKey);
    openAiFetch.mockRestore();
  });

  it("sends a signed webhook, supports callbacks idempotently, MCP replies and multi-turn follow-ups", async () => {
    const ctx = await createTempWorkspace("roundtrip");
    const secret = "roundtrip-signing-secret-1357";
    const agent = await createConnectionViaRoute(ctx, {
      name: "Cora",
      provider: "openbot_webhook",
      endpointUrl: "https://cora.example.test/webhook",
      secret,
      systemPrompt: "Be concise.",
    });
    auth.ctx = ctx;
    const { spy, calls } = mockWebhookFetch(202);

    const sendResponse = await sendAgentRoute(
      jsonRequest("http://localhost/api/agents/send", "POST", {
        connectionId: agent.id,
        prompt: "Write my version of this post.",
        actionKey: "write_my_version",
        contextType: "short_post",
        contextRefs: [
          {
            postId: "post-luk69-1",
            postUrl: "https://x.com/maya/status/123",
            platform: "x",
            kind: "post",
            creatorHandle: "maya",
          },
        ],
      }),
    );
    expect(sendResponse.status).toBe(200);
    const sendData = (await sendResponse.json()) as Record<string, unknown>;
    expect(sendData).toMatchObject({
      ok: true,
      mode: "openbot_webhook",
      delivery: "webhook",
      status: "waiting_reply",
    });
    const threadId = String(sendData.threadId);
    const deliveryId = String(sendData.deliveryId);
    expect(threadId).toMatch(/^thr-/);
    expect(deliveryId).toMatch(/^dlv-/);
    expect(JSON.stringify(sendData)).not.toContain(secret);

    expect(spy).toHaveBeenCalledTimes(1);
    const webhookCall = calls[0];
    expect(webhookCall.url).toBe("https://cora.example.test/webhook");
    expect(webhookCall.body).toBeTruthy();
    const timestamp = headerValue(webhookCall.init?.headers, "X-OpenBot-Timestamp");
    const headerDeliveryId = headerValue(webhookCall.init?.headers, "X-OpenBot-Delivery-Id");
    const signature = headerValue(webhookCall.init?.headers, "X-OpenBot-Signature");
    expect(headerDeliveryId).toBe(deliveryId);
    expect(
      verifyOpenBotSignature({
        secret,
        timestamp: timestamp as string,
        deliveryId: headerDeliveryId as string,
        rawBody: webhookCall.body as string,
        signature: signature as string,
      }),
    ).toBe(true);
    const payload = JSON.parse(webhookCall.body as string) as Record<string, unknown>;
    expect(payload).toMatchObject({
      event: "openeden.agent_request",
      deliveryId,
      threadId,
      connectionId: agent.id,
      actionKey: "write_my_version",
      prompt: "Write my version of this post.",
    });
    expect(String(payload.callbackUrl)).toMatch(/\/api\/v1\/agent\/callbacks$/);
    expect(payload.context).toMatchObject({ type: "short_post" });
    expect(payload.mcp).toMatchObject({
      pullTool: "openeden_list_pending_agent_requests",
      replyTool: "openeden_post_agent_reply",
    });

    const pending = await listPendingAgentRequests(ctx.workspace.id, {});
    expect(pending.count).toBe(1);
    const pendingRequests = pending.requests as Array<Record<string, unknown>>;
    expect(pendingRequests[0]).toMatchObject({
      threadId,
      connectionId: agent.id,
      actionKey: "write_my_version",
      prompt: "Write my version of this post.",
    });

    const threadResponse = await getThreadRoute(
      new Request(`http://localhost/api/agents/threads/${threadId}`),
      routeParams(threadId),
    );
    expect(threadResponse.status).toBe(200);
    const threadData = (await threadResponse.json()) as {
      thread: { status: string; messages: Array<Record<string, unknown>>; connection: Record<string, unknown> };
    };
    expect(threadData.thread.status).toBe("waiting_reply");
    expect(threadData.thread.messages).toHaveLength(1);
    expect(threadData.thread.messages[0]).toMatchObject({
      role: "user",
      status: "sent",
      contentMd: "Write my version of this post.",
    });
    expect(threadData.thread.connection).toMatchObject({
      name: "Cora",
      maskedSecret: "••••••••1357",
    });
    expect(JSON.stringify(threadData)).not.toContain(secret);

    const callbackBody = JSON.stringify({
      event: "openeden.agent_reply",
      threadId,
      replyMd: "**Here is your draft**\n\n- Strong hook\n- Clear payoff",
      status: "completed",
    });
    const callbackTimestamp = String(Math.floor(Date.now() / 1000));
    const callbackSignature = signOpenBotPayload({
      secret,
      timestamp: callbackTimestamp,
      deliveryId,
      rawBody: callbackBody,
    });
    const callbackRequest = () =>
      new Request("http://localhost/api/v1/agent/callbacks", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OpenBot-Timestamp": callbackTimestamp,
          "X-OpenBot-Delivery-Id": deliveryId,
          "X-OpenBot-Signature": callbackSignature,
        },
        body: callbackBody,
      });
    const callbackResponse = await callbackRoute(callbackRequest());
    expect(callbackResponse.status).toBe(200);
    const callbackData = (await callbackResponse.json()) as Record<string, unknown>;
    expect(callbackData).toMatchObject({
      ok: true,
      received: true,
      threadId,
      status: "completed",
      duplicate: false,
    });
    const assistantMessageId = callbackData.messageId;

    const messagesAfterCallback = await pool.query<{
      role: string;
      content_md: string;
      status: string;
    }>(
      `select role, content_md, status from agent_messages where thread_id = $1 order by created_at asc, id asc`,
      [threadId],
    );
    expect(messagesAfterCallback.rows).toHaveLength(2);
    expect(messagesAfterCallback.rows[1]).toMatchObject({
      role: "assistant",
      status: "received",
      content_md: "**Here is your draft**\n\n- Strong hook\n- Clear payoff",
    });

    const duplicateResponse = await callbackRoute(callbackRequest());
    expect(duplicateResponse.status).toBe(200);
    await expect(duplicateResponse.json()).resolves.toMatchObject({
      ok: true,
      duplicate: true,
      messageId: assistantMessageId,
      threadId,
    });
    const assistantCount = await pool.query<{ n: number }>(
      `select count(*)::int as n from agent_messages where thread_id = $1 and role = 'assistant'`,
      [threadId],
    );
    expect(assistantCount.rows[0].n).toBe(1);

    const badSignature = await callbackRoute(
      new Request("http://localhost/api/v1/agent/callbacks", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OpenBot-Timestamp": callbackTimestamp,
          "X-OpenBot-Delivery-Id": `bad-${deliveryId}`,
          "X-OpenBot-Signature": `sha256=${"0".repeat(64)}`,
        },
        body: JSON.stringify({ threadId, replyMd: "Tampered" }),
      }),
    );
    expect(badSignature.status).toBe(401);
    await expect(badSignature.json()).resolves.toMatchObject({
      ok: false,
      code: "INVALID_SIGNATURE",
    });

    const staleTimestamp = String(Math.floor(Date.now() / 1000) - 301);
    const staleBody = JSON.stringify({ threadId, replyMd: "Too late" });
    const staleSignature = signOpenBotPayload({
      secret,
      timestamp: staleTimestamp,
      deliveryId: `stale-${deliveryId}`,
      rawBody: staleBody,
    });
    const stale = await callbackRoute(
      new Request("http://localhost/api/v1/agent/callbacks", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OpenBot-Timestamp": staleTimestamp,
          "X-OpenBot-Delivery-Id": `stale-${deliveryId}`,
          "X-OpenBot-Signature": staleSignature,
        },
        body: staleBody,
      }),
    );
    expect(stale.status).toBe(401);
    await expect(stale.json()).resolves.toMatchObject({
      ok: false,
      code: "STALE_TIMESTAMP",
    });

    const pendingAfter = await listPendingAgentRequests(ctx.workspace.id, {});
    expect(pendingAfter.count).toBe(0);

    const threadsResponse = await getThreadsRoute(
      new Request("http://localhost/api/agents/threads?limit=10"),
    );
    expect(threadsResponse.status).toBe(200);
    const threadsData = (await threadsResponse.json()) as {
      threads: Array<Record<string, unknown>>;
      activeCount: number;
    };
    expect(threadsData.threads).toHaveLength(1);
    expect(threadsData.activeCount).toBe(0);
    expect(threadsData.threads[0]).toMatchObject({
      id: threadId,
      status: "completed",
    });
    expect(JSON.stringify(threadsData)).not.toContain(secret);

    calls.length = 0;
    const followUp = await replyThreadRoute(
      jsonRequest(`http://localhost/api/agents/threads/${threadId}/reply`, "POST", {
        prompt: "Make it punchier and add a CTA.",
      }),
      routeParams(threadId),
    );
    expect(followUp.status).toBe(200);
    const followUpData = (await followUp.json()) as Record<string, unknown>;
    expect(followUpData).toMatchObject({ ok: true, threadId, status: "waiting_reply" });
    expect(followUpData.deliveryId).not.toBe(deliveryId);
    expect(spy).toHaveBeenCalledTimes(2);
    const followUpCall = calls[0];
    const followUpPayload = JSON.parse(followUpCall.body as string) as Record<string, unknown>;
    expect(followUpPayload.threadId).toBe(threadId);
    expect(followUpPayload.prompt).toBe("Make it punchier and add a CTA.");
    expect(followUpPayload.turn).toBe(2);
    const priorContext = followUpPayload.priorContext as Array<Record<string, unknown>>;
    expect(priorContext).toHaveLength(2);
    expect(priorContext[0]).toMatchObject({ role: "user", content: "Write my version of this post." });
    expect(String(priorContext[1].content)).toContain("Here is your draft");
    expect(String(followUpPayload.priorContextSummary)).toContain("Agent:");
    expect(
      verifyOpenBotSignature({
        secret,
        timestamp: headerValue(followUpCall.init?.headers, "X-OpenBot-Timestamp") as string,
        deliveryId: headerValue(followUpCall.init?.headers, "X-OpenBot-Delivery-Id") as string,
        rawBody: followUpCall.body as string,
        signature: headerValue(followUpCall.init?.headers, "X-OpenBot-Signature") as string,
      }),
    ).toBe(true);

    const mcpReply = await postAgentReply(ctx.workspace.id, {
      threadId,
      replyMd: "Punchier version with a CTA.",
      deliveryId: `mcp-delivery-${runSuffix}`,
      status: "completed",
    });
    expect(mcpReply).toMatchObject({ threadId, duplicate: false, status: "completed" });

    const finalThread = (await (
      await getThreadRoute(
        new Request(`http://localhost/api/agents/threads/${threadId}`),
        routeParams(threadId),
      )
    ).json()) as { thread: { status: string; messages: Array<{ role: string }> } };
    expect(finalThread.thread.status).toBe("completed");
    expect(finalThread.thread.messages).toHaveLength(4);
    expect(finalThread.thread.messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
    ]);
  });

  it("dispatches OpenAI-compatible agents synchronously and supports retry on delivery failure", async () => {
    const ctx = await createTempWorkspace("sync-retry");
    const apiKey = "sk-sync-secret-8642";
    const openAiAgent = await createConnectionViaRoute(ctx, {
      name: "Vera",
      provider: "openai_compat",
      endpointUrl: "https://api.example.test/v1",
      apiKey,
      model: "gpt-test",
      systemPrompt: "You are Vera.",
    });
    auth.ctx = ctx;
    const openAiCalls: Array<{ url: string; init?: RequestInit; body: string | null }> = [];
    const openAiFetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      openAiCalls.push({ url, init, body: typeof init?.body === "string" ? init.body : null });
      return new Response(
        JSON.stringify({
          choices: [{ message: { role: "assistant", content: "Sync OpenAI-compatible reply" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const sendResponse = await sendAgentRoute(
      jsonRequest("http://localhost/api/agents/send", "POST", {
        connectionId: openAiAgent.id,
        prompt: "Give me hooks for this creator.",
        contextType: "creator",
        contextRefs: [{ creatorHandle: "maya", profileUrl: "https://x.com/maya" }],
      }),
    );
    expect(sendResponse.status).toBe(200);
    const sendData = (await sendResponse.json()) as Record<string, unknown>;
    expect(sendData).toMatchObject({
      ok: true,
      mode: "openai_compat",
      delivery: "sync",
      status: "completed",
      replyMd: "Sync OpenAI-compatible reply",
    });
    expect(JSON.stringify(sendData)).not.toContain(apiKey);
    expect(openAiCalls).toHaveLength(1);
    expect(openAiCalls[0].url).toBe("https://api.example.test/v1/chat/completions");
    expect(headerValue(openAiCalls[0].init?.headers, "Authorization")).toBe(`Bearer ${apiKey}`);
    const openAiBody = JSON.parse(openAiCalls[0].body as string) as {
      model: string;
      messages: Array<{ role: string; content: string }>;
    };
    expect(openAiBody.model).toBe("gpt-test");
    expect(openAiBody.messages[0]).toEqual({ role: "system", content: "You are Vera." });
    expect(openAiBody.messages[openAiBody.messages.length - 1]).toEqual({
      role: "user",
      content: "Give me hooks for this creator.",
    });
    const threadId = String(sendData.threadId);
    const syncThread = (await (
      await getThreadRoute(
        new Request(`http://localhost/api/agents/threads/${threadId}`),
        routeParams(threadId),
      )
    ).json()) as { thread: { status: string; messages: Array<{ role: string; contentMd: string }> } };
    expect(syncThread.thread.status).toBe("completed");
    expect(syncThread.thread.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect(syncThread.thread.messages[1].contentMd).toBe("Sync OpenAI-compatible reply");
    openAiFetch.mockRestore();

    const webhookSecret = "retry-signing-secret-9753";
    const webhookAgent = await createConnectionViaRoute(ctx, {
      name: "Cora",
      provider: "openbot_webhook",
      endpointUrl: "https://cora.example.test/webhook",
      secret: webhookSecret,
    });
    const failedAttempts = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("down", { status: 503 }));
    const failedSend = await sendAgentRoute(
      jsonRequest("http://localhost/api/agents/send", "POST", {
        connectionId: webhookAgent.id,
        prompt: "This will need a retry.",
        actionKey: "reverse_engineer",
      }),
    );
    expect(failedSend.status).toBe(502);
    const failedData = (await failedSend.json()) as Record<string, unknown>;
    expect(failedData).toMatchObject({ ok: false, status: "failed" });
    const failedThreadId = String(failedData.threadId);
    const failedDeliveryId = String(failedData.deliveryId);
    expect(failedThreadId).toMatch(/^thr-/);
    expect(String(failedData.error)).toContain("503");
    expect(JSON.stringify(failedData)).not.toContain(webhookSecret);
    const failedMessages = await pool.query<{ status: string; error: string | null }>(
      `select status, error from agent_messages where thread_id = $1 and role = 'user'`,
      [failedThreadId],
    );
    expect(failedMessages.rows[0].status).toBe("failed");
    expect(String(failedMessages.rows[0].error)).toContain("503");
    failedAttempts.mockRestore();

    const retryCalls: Array<{ url: string; init?: RequestInit; body: string | null }> = [];
    const retryFetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      retryCalls.push({
        url,
        init,
        body: typeof init?.body === "string" ? init.body : null,
      });
      return new Response("accepted", { status: 202 });
    });
    const retryResponse = await replyThreadRoute(
      jsonRequest(`http://localhost/api/agents/threads/${failedThreadId}/reply`, "POST", {
        retry: true,
      }),
      routeParams(failedThreadId),
    );
    expect(retryResponse.status).toBe(200);
    const retryData = (await retryResponse.json()) as Record<string, unknown>;
    expect(retryData).toMatchObject({
      ok: true,
      status: "waiting_reply",
      threadId: failedThreadId,
      deliveryId: failedDeliveryId,
    });
    const retryPayload = JSON.parse(retryCalls[0].body as string) as Record<string, unknown>;
    expect(retryPayload.deliveryId).toBe(failedDeliveryId);
    expect(retryPayload.prompt).toBe("This will need a retry.");
    expect(retryPayload.actionKey).toBe("reverse_engineer");
    expect(
      verifyOpenBotSignature({
        secret: webhookSecret,
        timestamp: headerValue(retryCalls[0].init?.headers, "X-OpenBot-Timestamp") as string,
        deliveryId: failedDeliveryId,
        rawBody: retryCalls[0].body as string,
        signature: headerValue(retryCalls[0].init?.headers, "X-OpenBot-Signature") as string,
      }),
    ).toBe(true);
    retryFetch.mockRestore();
  });

  it("returns copy-MCP fallback prompts and enforces workspace isolation on connections, threads and callbacks", async () => {
    const wsA = await createTempWorkspace("iso-a");
    const wsB = await createTempWorkspace("iso-b");
    const secretA = "iso-secret-a-1111";
    const secretB = "iso-secret-b-2222";
    const agentA = await createConnectionViaRoute(wsA, {
      name: "Cora A",
      provider: "openbot_webhook",
      endpointUrl: "https://a.example.test/webhook",
      secret: secretA,
    });
    const agentB = await createConnectionViaRoute(wsB, {
      name: "Cora B",
      provider: "openbot_webhook",
      endpointUrl: "https://b.example.test/webhook",
      secret: secretB,
    });

    auth.ctx = wsB;
    const noAgents = await getAgentsRoute();
    const noAgentsData = (await noAgents.json()) as { agents: unknown[] };
    expect(noAgentsData.agents).toHaveLength(1);
    expect(JSON.stringify(noAgentsData)).not.toContain(secretA);
    expect(JSON.stringify(noAgentsData)).not.toContain(secretB);

    const patchCross = await patchAgentRoute(
      jsonRequest(`http://localhost/api/settings/agents/${agentA.id}`, "PATCH", { name: "Hacked" }),
      routeParams(String(agentA.id)),
    );
    expect(patchCross.status).toBe(404);
    const deleteCross = await deleteAgentRoute(
      new Request(`http://localhost/api/settings/agents/${agentA.id}`, { method: "DELETE" }),
      routeParams(String(agentA.id)),
    );
    expect(deleteCross.status).toBe(404);
    const testCross = await testAgentRoute(
      new Request(`http://localhost/api/settings/agents/${agentA.id}/test`, { method: "POST" }),
      routeParams(String(agentA.id)),
    );
    expect(testCross.status).toBe(404);
    const sendCross = await sendAgentRoute(
      jsonRequest("http://localhost/api/agents/send", "POST", {
        connectionId: agentA.id,
        prompt: "Cross workspace attempt",
      }),
    );
    expect(sendCross.status).toBe(404);

    const { spy } = mockWebhookFetch(202);
    auth.ctx = wsA;
    const sendA = await sendAgentRoute(
      jsonRequest("http://localhost/api/agents/send", "POST", {
        connectionId: agentA.id,
        prompt: "Workspace A prompt",
        contextType: "list",
        contextRefs: [{ listId: "list-a", listUrl: "https://openeden.example/lists/list-a" }],
      }),
    );
    expect(sendA.status).toBe(200);
    const sendAData = (await sendA.json()) as Record<string, unknown>;
    const threadA = String(sendAData.threadId);
    spy.mockRestore();

    auth.ctx = wsB;
    const threadsB = (await (
      await getThreadsRoute(new Request("http://localhost/api/agents/threads"))
    ).json()) as { threads: Array<{ id: string }> };
    expect(threadsB.threads.some((thread) => thread.id === threadA)).toBe(false);
    const getCross = await getThreadRoute(
      new Request(`http://localhost/api/agents/threads/${threadA}`),
      routeParams(threadA),
    );
    expect(getCross.status).toBe(404);
    const replyCross = await replyThreadRoute(
      jsonRequest(`http://localhost/api/agents/threads/${threadA}/reply`, "POST", {
        prompt: "Cross workspace reply",
      }),
      routeParams(threadA),
    );
    expect(replyCross.status).toBe(404);

    const callbackBody = JSON.stringify({ threadId: threadA, replyMd: "Cross-signed callback" });
    const callbackTimestamp = String(Math.floor(Date.now() / 1000));
    const callbackDeliveryId = `iso-callback-${runSuffix}`;
    const crossSigned = await callbackRoute(
      new Request("http://localhost/api/v1/agent/callbacks", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OpenBot-Timestamp": callbackTimestamp,
          "X-OpenBot-Delivery-Id": callbackDeliveryId,
          "X-OpenBot-Signature": signOpenBotPayload({
            secret: secretB,
            timestamp: callbackTimestamp,
            deliveryId: callbackDeliveryId,
            rawBody: callbackBody,
          }),
        },
        body: callbackBody,
      }),
    );
    expect(crossSigned.status).toBe(401);
    const mismatch = await callbackRoute(
      new Request("http://localhost/api/v1/agent/callbacks", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OpenBot-Timestamp": callbackTimestamp,
          "X-OpenBot-Delivery-Id": `iso-mismatch-${runSuffix}`,
          "X-OpenBot-Signature": signOpenBotPayload({
            secret: secretA,
            timestamp: callbackTimestamp,
            deliveryId: `iso-mismatch-${runSuffix}`,
            rawBody: JSON.stringify({
              threadId: threadA,
              connectionId: agentB.id,
              replyMd: "Mismatch",
            }),
          }),
        },
        body: JSON.stringify({
          threadId: threadA,
          connectionId: agentB.id,
          replyMd: "Mismatch",
        }),
      }),
    );
    expect(mismatch.status).toBe(400);
    await expect(mismatch.json()).resolves.toMatchObject({ code: "CONNECTION_MISMATCH" });

    auth.ctx = wsA;
    const copyResult = await createConnectionViaRoute(wsA, {
      name: "Copy MCP",
      provider: "copy_mcp",
      isDefault: true,
    });
    expect(copyResult.provider).toBe("copy_mcp");
    const copySend = await sendAgentRoute(
      jsonRequest("http://localhost/api/agents/send", "POST", {
        connectionId: copyResult.id,
        prompt: "Give me hooks",
        contextType: "long_youtube",
        contextRefs: [
          {
            postId: "yt-video-1",
            postUrl: "https://www.youtube.com/watch?v=abc123",
            platform: "youtube",
          },
        ],
      }),
    );
    expect(copySend.status).toBe(200);
    const copyData = (await copySend.json()) as Record<string, unknown>;
    expect(copyData).toMatchObject({ ok: true, mode: "copy_mcp", delivery: "copy_mcp" });
    expect(String(copyData.copyPrompt)).toContain("https://www.youtube.com/watch?v=abc123");
    expect(String(copyData.copyPrompt)).toContain("openeden_get_post");
    expect(String(copyData.copyPrompt)).toContain("/api/mcp");
    expect(JSON.stringify(copyData)).not.toContain(secretA);

    const listId = `list-${runSuffix}-note`;
    await pool.query(
      `insert into lists (id, workspace_id, name, description, builtin, kind, created_at, updated_at)
       values ($1, $2, 'Agent notes', '', false, 'posts', now(), now())`,
      [listId, wsA.workspace.id],
    );
    const saveNote = await saveNoteRoute(
      jsonRequest(`http://localhost/api/lists/${listId}/notes`, "POST", {
        itemType: "post",
        itemId: "post-luk69-1",
        note: "**Saved from chat**",
      }),
      routeParams(listId),
    );
    expect(saveNote.status).toBe(200);
    const savedNote = await pool.query<{ user_note: string }>(
      `select user_note from list_item_notes where workspace_id = $1 and list_id = $2 and item_type = 'post' and item_id = 'post-luk69-1'`,
      [wsA.workspace.id, listId],
    );
    expect(savedNote.rows[0]?.user_note).toBe("**Saved from chat**");

    auth.ctx = wsB;
    const noteCross = await saveNoteRoute(
      jsonRequest(`http://localhost/api/lists/${listId}/notes`, "POST", {
        itemType: "post",
        itemId: "post-luk69-1",
        note: "Cross workspace note",
      }),
      routeParams(listId),
    );
    expect(noteCross.status).toBe(404);
  });

  it("keeps ws-demo untouched", async () => {
    const connections = await pool.query<{ n: number }>(
      `select count(*)::int as n from agent_connections where workspace_id = 'ws-demo'`,
    );
    expect(connections.rows[0].n).toBe(0);
    const threads = await pool.query<{ n: number }>(
      `select count(*)::int as n from agent_threads where workspace_id = 'ws-demo'`,
    );
    expect(threads.rows[0].n).toBe(0);
    const messages = await pool.query<{ n: number }>(
      `select count(*)::int as n from agent_messages where thread_id in (select id from agent_threads where workspace_id = 'ws-demo')`,
    );
    expect(messages.rows[0].n).toBe(0);
  });
});
