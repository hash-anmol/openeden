import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { pool } from "@/lib/db";
import { env } from "@/lib/env";
import { sha256Hex } from "@/lib/crypto";
import type { ApiTokenScope } from "@/lib/mcp/scopes";
import {
  API_TOKEN_RATE_LIMIT,
  consumeRateLimit,
  resetRateLimits,
} from "@/server/mcp/rate-limit";
import {
  authenticateApiToken,
  createApiToken,
  generateApiToken,
  hashApiToken,
  listApiTokens,
  revokeApiToken,
  TokenError,
} from "@/server/mcp/tokens";
import {
  buildOpenApiDocument,
  buildSkillMarkdown,
  listAllTools,
  listToolsForScopes,
} from "@/server/mcp/tools";

const authState = vi.hoisted(() => ({
  ctx: null as null | {
    user: { id: string; name: string; email: string; role: string };
    workspace: {
      id: string;
      name: string;
      slug: string;
      onboardingComplete: boolean;
      settings: Record<string, unknown>;
    };
    instance: Record<string, unknown>;
  },
}));

vi.mock("@/server/auth/helpers", () => ({
  getActiveContext: async () => authState.ctx,
  requireActiveContext: async () => authState.ctx,
}));

import { POST as mcpPost, GET as mcpGet, DELETE as mcpDelete } from "@/app/api/mcp/route";
import { GET as skillGet } from "@/app/api/mcp/skill.md/route";
import { GET as openapiGet } from "@/app/api/v1/openapi.json/route";
import { GET as toolsListGet } from "@/app/api/v1/tools/route";
import { POST as toolCallPost } from "@/app/api/v1/tools/[tool]/route";
import {
  GET as tokensGet,
  POST as tokensPost,
} from "@/app/api/settings/tokens/route";
import { DELETE as tokenDelete } from "@/app/api/settings/tokens/[id]/route";

let dbAvailable = false;
const probe = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 1500 });
try {
  await probe.connect();
  await probe.query("select 1");
  await probe.query("select 1 from api_tokens limit 1");
  dbAvailable = true;
} catch {
  dbAvailable = false;
} finally {
  await probe.end().catch(() => {});
}

const suffix = `mcp-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
const createdWorkspaceIds: string[] = [];
const createdUserIds: string[] = [];
const createdCreatorIds: string[] = [];
const createdAccountIds: string[] = [];
const createdPostIds: string[] = [];
const createdBaselineIds: string[] = [];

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

async function createTempWorkspace(label: string, demoMode = true) {
  const id = unique(`ws-${label}`);
  const userId = `usr-${id}`;
  const email = `${id}@example.local`;
  await pool.query(
    `insert into users (id, name, email, email_verified, role, created_at, updated_at)
     values ($1, 'MCP Test', $2, true, 'admin', now(), now())`,
    [userId, email],
  );
  await pool.query(
    `insert into workspaces (id, name, slug, owner_id, onboarding_complete, created_at, updated_at)
     values ($1, $2, $1, $3, true, now(), now())`,
    [id, `MCP Test ${label}`, userId],
  );
  await pool.query(
    `insert into workspace_members (id, workspace_id, user_id, role, created_at)
     values ($1, $2, $3, 'owner', now())`,
    [`mem-${id}`, id, userId],
  );
  await pool.query(
    `insert into workspace_settings (workspace_id, demo_mode, created_at, updated_at)
     values ($1, $2, now(), now())`,
    [id, demoMode],
  );
  createdWorkspaceIds.push(id);
  createdUserIds.push(userId);
  return { workspaceId: id, userId, email };
}

async function issueToken(
  workspaceId: string,
  userId: string,
  scopes: ApiTokenScope[],
  expiresAt?: Date | null,
) {
  const created = await createApiToken({
    workspaceId,
    userId,
    name: `Test ${scopes.join("+")}`,
    scopes,
    expiresAt: expiresAt ?? null,
  });
  const auth = await authenticateApiToken(created.plaintext);
  expect(auth).not.toBeNull();
  return { ...created, auth: auth! };
}

async function seedCreatorPost(input: {
  workspaceId: string;
  label: string;
  platform?: "x" | "linkedin" | "instagram" | "youtube";
  handle?: string;
  creatorName?: string;
  url?: string;
  platformPostId?: string;
  kind?: string;
  text?: string;
  title?: string | null;
  mediaKind?: string | null;
  media?: unknown;
  views?: number;
  likes?: number;
  multiple?: number | null;
  percentile?: number | null;
  baselineMedian?: number | null;
  postedAt?: Date;
  track?: boolean;
}) {
  const platform = input.platform ?? "x";
  const shortId = `${suffix}-${input.label}`.toLowerCase().replace(/[^a-z0-9-]/g, "-");
  const creatorId = `cr-${shortId}`;
  const accountId = `acc-${shortId}`;
  const postId = `post-${shortId}`;
  const handle = (input.handle ?? `mcptest_${input.label}`).toLowerCase().slice(0, 30);
  const postedAt = input.postedAt ?? new Date(Date.now() - 3_600_000);
  const baselineId = input.baselineMedian !== null && input.baselineMedian !== undefined
    ? `base-${shortId}`
    : null;

  await pool.query(
    `insert into creators (id, name, handle, bio, type, origin, created_at, updated_at)
     values ($1, $2, $3, '', 'Founder', 'local', now(), now())`,
    [creatorId, input.creatorName ?? `MCP Creator ${input.label}`, handle],
  );
  await pool.query(
    `insert into creator_platform_accounts
       (id, creator_id, platform, platform_user_id, handle, profile_url, followers,
        posts_count, verified, enabled, median_views, max_views, created_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, 5000, 10, false, true, $7, $7, now(), now())`,
    [
      accountId,
      creatorId,
      platform,
      shortId,
      handle,
      input.url ?? `https://x.com/${handle}`,
      input.baselineMedian ?? 100,
    ],
  );
  if (input.track !== false) {
    await pool.query(
      `insert into tracking_configs
         (id, workspace_id, account_id, platform, target_handle, enabled, cadence, max_items, created_at, updated_at)
       values ($1, $2, $3, $4, $5, true, 'Daily', 50, now(), now())`,
      [`tc-${shortId}`, input.workspaceId, accountId, platform, handle],
    );
  }
  if (baselineId) {
    await pool.query(
      `insert into creator_baselines
         (id, account_id, kind, metric, sample_size, non_null_samples, median, window_days,
          method_version, computed_at)
       values ($1, $2, 'post', 'views', 30, 30, $3, 30, 'v1', now())`,
      [baselineId, accountId, input.baselineMedian],
    );
    createdBaselineIds.push(baselineId);
  }
  await pool.query(
    `insert into posts
       (id, creator_id, account_id, platform, platform_post_id, url, kind, creator_name,
        text, title, thumbnail_url, duration_seconds, media_kind, media, posted_at,
        first_seen_at, last_seen_at, views, likes, replies, reposts, quotes, bookmarks,
        shares, saves, origin, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, null, null, $11, $12::jsonb, $13, now(), now(),
             $14, $15, 0, 0, 0, 0, 0, 0, 'local', now())`,
    [
      postId,
      creatorId,
      accountId,
      platform,
      input.platformPostId ?? shortId,
      input.url ?? `https://x.com/${handle}/status/${shortId}`,
      input.kind ?? "post",
      input.creatorName ?? `MCP Creator ${input.label}`,
      input.text ?? `MCP fixture ${input.label} post`,
      input.title ?? null,
      input.mediaKind ?? null,
      input.media ? JSON.stringify(input.media) : null,
      postedAt.toISOString(),
      input.views ?? 10_000,
      input.likes ?? 500,
    ],
  );
  if (input.multiple !== null && input.multiple !== undefined) {
    await pool.query(
      `insert into post_scores
         (id, post_id, metric, baseline_id, multiple, percentile, eligible, computed_at)
       values ($1, $2, 'views', $3, $4, $5, true, now())`,
      [
        `score-${shortId}`,
        postId,
        baselineId,
        input.multiple,
        input.percentile ?? 0.995,
      ],
    );
  }
  createdCreatorIds.push(creatorId);
  createdAccountIds.push(accountId);
  createdPostIds.push(postId);
  return { creatorId, accountId, postId, handle, baselineId };
}

async function cleanupData() {
  for (const workspaceId of createdWorkspaceIds.splice(0)) {
    await pool.query("delete from agent_threads where workspace_id = $1", [workspaceId]);
    await pool.query("delete from api_tokens where workspace_id = $1", [workspaceId]);
    await pool.query("delete from list_item_notes where workspace_id = $1", [workspaceId]);
    await pool.query("delete from lists where workspace_id = $1", [workspaceId]);
    await pool.query("delete from saved_posts where workspace_id = $1", [workspaceId]);
    await pool.query("delete from tags where workspace_id = $1", [workspaceId]);
    await pool.query("delete from usage_events where workspace_id = $1", [workspaceId]);
    await pool.query("delete from scrape_runs where workspace_id = $1", [workspaceId]);
    await pool.query("delete from scrape_jobs where workspace_id = $1", [workspaceId]);
    await pool.query("delete from tracking_configs where workspace_id = $1", [workspaceId]);
    await pool.query("delete from workspace_settings where workspace_id = $1", [workspaceId]);
    await pool.query("delete from workspace_members where workspace_id = $1", [workspaceId]);
    await pool.query("delete from workspaces where id = $1", [workspaceId]);
  }
  const postIds = createdPostIds.splice(0);
  if (postIds.length) {
    await pool.query("delete from post_metrics where post_id = any($1::text[])", [postIds]);
    await pool.query("delete from post_transcripts where post_id = any($1::text[])", [postIds]);
    await pool.query("delete from post_topics where post_id = any($1::text[])", [postIds]);
    await pool.query("delete from post_tags where post_id = any($1::text[])", [postIds]);
    await pool.query("delete from saved_posts where post_id = any($1::text[])", [postIds]);
    await pool.query("delete from list_posts where post_id = any($1::text[])", [postIds]);
    await pool.query("delete from post_scores where post_id = any($1::text[])", [postIds]);
    await pool.query("delete from posts where id = any($1::text[])", [postIds]);
  }
  const baselineIds = createdBaselineIds.splice(0);
  if (baselineIds.length) {
    await pool.query("delete from creator_baselines where id = any($1::text[])", [baselineIds]);
  }
  const creatorIds = createdCreatorIds.splice(0);
  if (creatorIds.length) {
    await pool.query("delete from creator_tags where creator_id = any($1::text[])", [creatorIds]);
    await pool.query("delete from list_creators where creator_id = any($1::text[])", [creatorIds]);
    await pool.query("delete from creator_platform_accounts where creator_id = any($1::text[])", [
      creatorIds,
    ]);
    await pool.query("delete from creators where id = any($1::text[])", [creatorIds]);
  }
  const accountIds = createdAccountIds.splice(0);
  if (accountIds.length) {
    await pool.query("delete from tracking_configs where account_id = any($1::text[])", [
      accountIds,
    ]);
  }
  const userIds = createdUserIds.splice(0);
  if (userIds.length) {
    await pool.query("delete from api_tokens where user_id = any($1::text[])", [userIds]);
    await pool.query("delete from users where id = any($1::text[])", [userIds]);
  }
  authState.ctx = null;
}

afterEach(async () => {
  if (dbAvailable) await cleanupData();
});

afterAll(async () => {
  if (dbAvailable) await cleanupData();
  try {
    await pool.end();
  } catch {
    // ignore
  }
});

async function mcpRequest(
  token: string | null,
  payload: unknown,
  options: { method?: string; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    ...(options.headers ?? {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const req = new Request("http://localhost/api/mcp", {
    method: options.method ?? "POST",
    headers,
    ...(options.method && options.method !== "POST"
      ? {}
      : { body: JSON.stringify(payload) }),
  });
  if (options.method === "GET") return mcpGet(req);
  if (options.method === "DELETE") return mcpDelete(req);
  return mcpPost(req);
}

async function mcpJson(token: string | null, payload: unknown) {
  const response = await mcpRequest(token, payload);
  const body = (await response.json()) as Record<string, unknown>;
  return { response, body };
}

function parseMcpToolResult(body: Record<string, unknown>): Record<string, unknown> {
  const result = body.result as Record<string, unknown>;
  expect(result).toBeTruthy();
  const structured = result.structuredContent as Record<string, unknown> | undefined;
  if (structured) return structured;
  const content = result.content as Array<{ text?: string }> | undefined;
  return JSON.parse(content?.[0]?.text ?? "{}") as Record<string, unknown>;
}

async function callRestTool(
  token: string,
  name: string,
  body: unknown,
  headerMode: "bearer" | "x-api-key" = "bearer",
) {
  const headers: Record<string, string> =
    headerMode === "bearer" ? { Authorization: `Bearer ${token}` } : { "x-api-key": token };
  const response = await toolCallPost(
    jsonRequest(`http://localhost/api/v1/tools/${name}`, "POST", body, headers),
    { params: Promise.resolve({ tool: name }) },
  );
  const json = (await response.json()) as Record<string, unknown>;
  return { response, json };
}

describe("token generation and rate limit helpers", () => {
  it("generates oe_pat_ tokens with SHA-256 hashes and a display prefix", () => {
    const generated = generateApiToken();
    expect(generated.token).toMatch(/^oe_pat_[A-Za-z0-9_-]{20,}$/);
    expect(generated.prefix).toMatch(/^oe_pat_[A-Za-z0-9_-]{4}$/);
    expect(generated.token.startsWith(generated.prefix)).toBe(true);
    expect(generated.hash).toBe(sha256Hex(generated.token));
    expect(generated.hash).toBe(hashApiToken(generated.token));
    expect(generated.hash).not.toBe(generated.token);
    expect(generated.hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("enforces a sliding/fixed window rate limit with retry-after seconds", () => {
    resetRateLimits("unit-limit");
    const now = 1_000_000;
    expect(consumeRateLimit("unit-limit", { limit: 2, windowMs: 1000, now }).allowed).toBe(true);
    expect(
      consumeRateLimit("unit-limit", { limit: 2, windowMs: 1000, now: now + 10 }).allowed,
    ).toBe(true);
    const blocked = consumeRateLimit("unit-limit", { limit: 2, windowMs: 1000, now: now + 20 });
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    }
    expect(
      consumeRateLimit("unit-limit", { limit: 2, windowMs: 1000, now: now + 1001 }).allowed,
    ).toBe(true);
    resetRateLimits("unit-limit");
    expect(API_TOKEN_RATE_LIMIT).toBe(120);
  });

  it("registers the full tool catalog with the expected scopes", () => {
    const tools = listAllTools();
    expect(tools).toHaveLength(17);
    const byName = new Map(tools.map((tool) => [tool.name, tool.scope]));
    expect(byName.get("openeden_status")).toBe("read");
    expect(byName.get("openeden_search_posts")).toBe("read");
    expect(byName.get("openeden_get_post")).toBe("read");
    expect(byName.get("openeden_get_transcript")).toBe("transcripts");
    expect(byName.get("openeden_list_creators")).toBe("read");
    expect(byName.get("openeden_analyze_creator")).toBe("read");
    expect(byName.get("openeden_study_top_titles")).toBe("read");
    expect(byName.get("openeden_list_lists")).toBe("read");
    expect(byName.get("openeden_get_list")).toBe("read");
    expect(byName.get("openeden_save_to_list")).toBe("write");
    expect(byName.get("openeden_add_creators")).toBe("write");
    expect(byName.get("openeden_list_tags")).toBe("read");
    expect(byName.get("openeden_update_tags")).toBe("write");
    expect(byName.get("openeden_trigger_scrape")).toBe("scrape");
    expect(byName.get("openeden_get_run")).toBe("scrape");
    expect(byName.get("openeden_list_pending_agent_requests")).toBe("agents");
    expect(byName.get("openeden_post_agent_reply")).toBe("agents");
    expect(listToolsForScopes(["read"]).map((tool) => tool.name)).not.toContain(
      "openeden_get_transcript",
    );
  });

  it("generates OpenAPI 3.1 and a plain-Markdown SKILL.md guide", async () => {
    const doc = buildOpenApiDocument();
    expect(doc.openapi).toBe("3.1.0");
    const paths = doc.paths as Record<string, unknown>;
    expect(paths["/api/v1/tools/openeden_study_top_titles"]).toBeTruthy();
    expect(paths["/api/v1/tools/openeden_list_pending_agent_requests"]).toBeTruthy();
    expect(paths["/api/mcp"]).toBeTruthy();
    const openapiRes = await openapiGet();
    expect(openapiRes.status).toBe(200);
    const openapiBody = (await openapiRes.json()) as { openapi?: string };
    expect(openapiBody.openapi).toBe("3.1.0");

    const skillText = buildSkillMarkdown();
    expect(skillText).toContain("OpenEden MCP Skill");
    expect(skillText).toContain("openeden_study_top_titles");
    expect(skillText).toContain("openeden_list_pending_agent_requests");
    expect(skillText).toContain("saved");
    expect(skillText).toContain("120 requests/minute/token");
    const skillRes = await skillGet();
    expect(skillRes.status).toBe(200);
    expect(skillRes.headers.get("content-type")).toContain("text/markdown");
    const skillBody = await skillRes.text();
    expect(skillBody).toContain("openeden_post_agent_reply");
  });
});

describe.skipIf(!dbAvailable)("MCP tokens, scopes, rate limits and tools (database)", () => {
  beforeEach(() => {
    authState.ctx = null;
  });

  it("stores only SHA-256 hashes, expires/revokes tokens and isolates workspaces", async () => {
    const wsA = await createTempWorkspace("tok-a");
    const wsB = await createTempWorkspace("tok-b");
    const created = await createApiToken({
      workspaceId: wsA.workspaceId,
      userId: wsA.userId,
      name: "Read only",
      scopes: ["read"],
    });
    const hash = sha256Hex(created.plaintext);
    expect(created.plaintext).toMatch(/^oe_pat_/);
    expect(created.token.prefix).toMatch(/^oe_pat_/);

    const row = await pool.query<{
      token_hash: string;
      prefix: string;
      scopes: string[];
      token: string | null;
    }>(
      "select token_hash, prefix, scopes from api_tokens where id = $1",
      [created.token.id],
    );
    expect(row.rows[0]?.token_hash).toBe(hash);
    expect(row.rows[0]?.token_hash).not.toBe(created.plaintext);
    expect(row.rows[0]?.scopes).toEqual(["read"]);

    const listed = await listApiTokens(wsA.workspaceId);
    expect(listed.map((token) => token.id)).toContain(created.token.id);
    const serializedList = JSON.stringify(listed);
    expect(serializedList).not.toContain(created.plaintext);
    expect(serializedList).not.toContain(hash);
    expect(serializedList).not.toContain("token_hash");
    expect(listed[0]).not.toHaveProperty("tokenHash");
    expect(listed.map((token) => token.id)).not.toContain(
      (await listApiTokens(wsB.workspaceId))[0]?.id,
    );

    expect(await authenticateApiToken(created.plaintext)).toMatchObject({
      workspaceId: wsA.workspaceId,
      userId: wsA.userId,
      scopes: ["read"],
    });
    expect(await authenticateApiToken(`${created.plaintext}x`)).toBeNull();
    expect(await authenticateApiToken("not-a-token")).toBeNull();

    const expired = await createApiToken({
      workspaceId: wsA.workspaceId,
      userId: wsA.userId,
      name: "Expired",
      scopes: ["read"],
      expiresAt: new Date(Date.now() - 60_000),
    });
    expect(await authenticateApiToken(expired.plaintext)).toBeNull();
    const expiredListed = (await listApiTokens(wsA.workspaceId)).find(
      (token) => token.id === expired.token.id,
    );
    expect(expiredListed?.status).toBe("expired");

    const revoked = await revokeApiToken(wsA.workspaceId, created.token.id);
    expect(revoked.status).toBe("revoked");
    expect(revoked.revokedAt).toBeTruthy();
    expect(await authenticateApiToken(created.plaintext)).toBeNull();
    await expect(revokeApiToken(wsB.workspaceId, created.token.id)).rejects.toBeInstanceOf(
      TokenError,
    );
  });

  it("protects /api/settings/tokens with workspace sessions and shows plaintext once", async () => {
    const ws = await createTempWorkspace("settings-token");
    authState.ctx = null;
    const unauthGet = await tokensGet();
    expect(unauthGet.status).toBe(401);
    const unauthPost = await tokensPost(
      jsonRequest("http://localhost/api/settings/tokens", "POST", {
        name: "No auth",
        scopes: ["read"],
      }),
    );
    expect(unauthPost.status).toBe(401);
    const unauthDelete = await tokenDelete(
      new Request("http://localhost/api/settings/tokens/x", { method: "DELETE" }),
      { params: Promise.resolve({ id: "x" }) },
    );
    expect(unauthDelete.status).toBe(401);

    authState.ctx = {
      user: { id: ws.userId, name: "MCP Test", email: ws.email, role: "admin" },
      workspace: {
        id: ws.workspaceId,
        name: "MCP Test settings-token",
        slug: ws.workspaceId,
        onboardingComplete: true,
        settings: {},
      },
      instance: {},
    };
    const createRes = await tokensPost(
      jsonRequest("http://localhost/api/settings/tokens", "POST", {
        name: "Claude Code",
        scopes: ["read", "transcripts"],
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      }),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      ok: boolean;
      token: { id: string; prefix: string; scopes: string[] };
      plaintext: string;
    };
    expect(created.ok).toBe(true);
    expect(created.plaintext).toMatch(/^oe_pat_/);
    expect(created.token.prefix).toBe(created.plaintext.slice(0, 11));

    const listRes = await tokensGet();
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { tokens: Array<Record<string, unknown>> };
    expect(listBody.tokens).toHaveLength(1);
    const listText = JSON.stringify(listBody);
    expect(listText).not.toContain(created.plaintext);
    expect(listText).not.toContain(sha256Hex(created.plaintext));
    expect(listText).not.toContain("token_hash");
    expect(listText).not.toContain("tokenHash");

    const deleteRes = await tokenDelete(
      new Request(`http://localhost/api/settings/tokens/${created.token.id}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: created.token.id }) },
    );
    expect(deleteRes.status).toBe(200);
    const revoked = (await deleteRes.json()) as { token: { status: string } };
    expect(revoked.token.status).toBe("revoked");
    expect(await authenticateApiToken(created.plaintext)).toBeNull();

    const past = await tokensPost(
      jsonRequest("http://localhost/api/settings/tokens", "POST", {
        name: "Past",
        scopes: ["read"],
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
      }),
    );
    expect(past.status).toBe(400);
  });

  it("filters tools by scope on REST and MCP and rejects direct unauthorized calls", async () => {
    const ws = await createTempWorkspace("scopes");
    const token = await issueToken(ws.workspaceId, ws.userId, ["read"]);

    const listRes = await toolsListGet(
      new Request("http://localhost/api/v1/tools", {
        headers: { Authorization: `Bearer ${token.plaintext}` },
      }),
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      ok: boolean;
      tools: Array<{ name: string; inputSchema: Record<string, unknown> }>;
      scopes: string[];
    };
    expect(listBody.ok).toBe(true);
    expect(listBody.scopes).toEqual(["read"]);
    const names = listBody.tools.map((tool) => tool.name);
    expect(names).toContain("openeden_status");
    expect(names).toContain("openeden_search_posts");
    expect(names).toContain("openeden_get_post");
    expect(names).toContain("openeden_study_top_titles");
    expect(names).not.toContain("openeden_get_transcript");
    expect(names).not.toContain("openeden_update_tags");
    expect(names).not.toContain("openeden_trigger_scrape");
    expect(names).not.toContain("openeden_post_agent_reply");
    expect(names).toHaveLength(9);
    expect(listBody.tools[0]?.inputSchema?.type).toBe("object");

    const xApiKeyRes = await toolsListGet(
      new Request("http://localhost/api/v1/tools", {
        headers: { "x-api-key": token.plaintext },
      }),
    );
    expect(xApiKeyRes.status).toBe(200);

    const unauthorizedTool = await callRestTool(token.plaintext, "openeden_update_tags", {});
    expect(unauthorizedTool.response.status).toBe(403);
    expect(unauthorizedTool.json).toMatchObject({
      ok: false,
      status: "forbidden",
    });

    const unknownTool = await callRestTool(token.plaintext, "openeden_nope", {});
    expect(unknownTool.response.status).toBe(404);
    expect(unknownTool.json).toMatchObject({ ok: false, status: "not-found" });

    const mcpList = await mcpJson(token.plaintext, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {},
    });
    expect(mcpList.response.status).toBe(200);
    const mcpTools = (mcpList.body.result as { tools: Array<{ name: string }> }).tools;
    expect(mcpTools.map((tool) => tool.name)).toEqual(names);

    const mcpForbidden = await mcpJson(token.plaintext, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "openeden_update_tags", arguments: {} },
    });
    expect(mcpForbidden.response.status).toBe(200);
    const mcpResult = mcpForbidden.body.result as { isError?: boolean };
    expect(mcpResult.isError).toBe(true);
    expect(parseMcpToolResult(mcpForbidden.body)).toMatchObject({
      ok: false,
      status: "forbidden",
    });

    const unauthTools = await toolsListGet(new Request("http://localhost/api/v1/tools"));
    expect(unauthTools.status).toBe(401);
    const unauthText = await unauthTools.text();
    expect(JSON.parse(unauthText)).toMatchObject({ ok: false, status: "auth-expired" });

    const unauthMcp = await mcpRequest(null, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/list",
      params: {},
    });
    expect(unauthMcp.status).toBe(401);
    await expect(unauthMcp.json()).resolves.toMatchObject({
      ok: false,
      status: "auth-expired",
    });

    const wrongToken = await toolsListGet(
      new Request("http://localhost/api/v1/tools", {
        headers: { Authorization: `Bearer oe_pat_this_is_not_a_real_token_12345` },
      }),
    );
    expect(wrongToken.status).toBe(401);
    const wrongText = await wrongToken.text();
    expect(wrongText).not.toContain("oe_pat_this_is_not_a_real_token_12345");
  });

  it("enforces 120 requests/minute per token with HTTP 429 and Retry-After", async () => {
    const ws = await createTempWorkspace("ratelimit");
    const token = await issueToken(ws.workspaceId, ws.userId, ["read"]);
    resetRateLimits(token.auth.tokenId);
    try {
      for (let i = 0; i < API_TOKEN_RATE_LIMIT; i += 1) {
        const result = consumeRateLimit(token.auth.tokenId);
        expect(result.allowed).toBe(true);
      }
      const response = await toolsListGet(
        new Request("http://localhost/api/v1/tools", {
          headers: { Authorization: `Bearer ${token.plaintext}` },
        }),
      );
      expect(response.status).toBe(429);
      expect(response.headers.get("retry-after")).toBeTruthy();
      expect(Number(response.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
      await expect(response.json()).resolves.toMatchObject({
        ok: false,
        status: "rate-limited",
      });
    } finally {
      resetRateLimits(token.auth.tokenId);
    }
  });

  it("redacts secrets from tool output and token lists", async () => {
    const ws = await createTempWorkspace("redact");
    const token = await issueToken(ws.workspaceId, ws.userId, ["read"]);
    const hash = sha256Hex(token.plaintext);
    const status = await callRestTool(token.plaintext, "openeden_status", {});
    expect(status.response.status).toBe(200);
    expect(status.json.ok).toBe(true);

    const list = await toolsListGet(
      new Request("http://localhost/api/v1/tools", {
        headers: { Authorization: `Bearer ${token.plaintext}` },
      }),
    );
    const listBody = await list.text();
    const statusBody = JSON.stringify(status.json);
    for (const serialized of [listBody, statusBody]) {
      expect(serialized).not.toContain(token.plaintext);
      expect(serialized).not.toContain(hash);
      expect(serialized).not.toContain(env.OPENEDEN_MASTER_KEY);
      expect(serialized).not.toContain(env.BETTER_AUTH_SECRET);
      expect(serialized).not.toContain("token_hash");
      expect(serialized).not.toContain("secretCiphertext");
      expect(serialized).not.toContain("secret_ciphertext");
    }
  });

  it("builds frame skeletons and doNotReuse facts in openeden_study_top_titles", async () => {
    const ws = await createTempWorkspace("titles");
    const token = await issueToken(ws.workspaceId, ws.userId, ["read"]);
    const seeded = await seedCreatorPost({
      workspaceId: ws.workspaceId,
      label: "titles",
      platform: "youtube",
      handle: "mcptitlesch",
      platformPostId: "zzluk63title1",
      url: "https://www.youtube.com/watch?v=zzluk63title1",
      kind: "post",
      mediaKind: "video",
      title: "How I Used Cursor to Get 10x More Replies in 30 Days",
      text: "Video fixture",
      views: 25_000,
      multiple: 12.5,
      percentile: 0.998,
      baselineMedian: 2000,
      postedAt: new Date(Date.now() - 7 * 86_400_000),
    });

    const result = await callRestTool(token.plaintext, "openeden_study_top_titles", {
      platform: "youtube",
      limit: 10,
    });
    expect(result.response.status).toBe(200);
    expect(result.json.ok).toBe(true);
    const titles = result.json.titles as Array<Record<string, unknown>>;
    const item = titles.find((entry) => entry.postId === seeded.postId);
    expect(item).toBeTruthy();
    expect(item?.verbatimTitle).toBe(
      "How I Used Cursor to Get 10x More Replies in 30 Days",
    );
    const skeleton = String(item?.skeleton ?? "");
    expect(skeleton).toContain("[Tool]");
    expect(skeleton).toContain("[Number]");
    expect(skeleton).toContain("[Timeframe]");
    expect(item?.slots).toEqual(expect.arrayContaining(["[Tool]", "[Number]", "[Timeframe]"]));
    const doNotReuse = item?.doNotReuse as string[];
    expect(Array.isArray(doNotReuse)).toBe(true);
    expect(doNotReuse.length).toBeGreaterThan(0);
    expect(doNotReuse.join(" ")).toContain("Do not reuse");
    const source = item?.source as Record<string, unknown>;
    expect(source.postId).toBe(seeded.postId);
    expect(source.url).toBe("https://www.youtube.com/watch?v=zzluk63title1");
    expect(Array.isArray(result.json.doNotReuse)).toBe(true);
  });

  it("performs openeden_add_creators preview as a zero-write dry run", async () => {
    const ws = await createTempWorkspace("addpreview");
    const token = await issueToken(ws.workspaceId, ws.userId, ["read", "write"]);
    const xHandle = `zzl63x${Math.random().toString(36).slice(2, 6)}`;
    const liHandle = `zz-luk63-${Math.random().toString(36).slice(2, 7)}`;
    const listName = `ZZ LUK63 Preview ${unique("list")}`;
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("dry-run should not fetch"));
    try {
      const preview = await callRestTool(token.plaintext, "openeden_add_creators", {
        creators: [
          `https://x.com/${xHandle}`,
          `https://www.linkedin.com/in/${liHandle}`,
        ],
        tags: ["gtm-test"],
        listName,
        preview: true,
      });
      expect(preview.response.status).toBe(200);
      expect(preview.json).toMatchObject({
        ok: true,
        preview: true,
        dryRun: true,
        created: 0,
        written: 0,
      });
      const results = preview.json.results as Array<Record<string, unknown>>;
      expect(results).toHaveLength(2);
      expect(results.map((entry) => entry.platform)).toEqual(["x", "linkedin"]);
      expect(results.every((entry) => entry.status === "would-create")).toBe(true);
      expect(fetchSpy).not.toHaveBeenCalled();

      const creatorsCount = await pool.query(
        "select count(*)::int as n from creators where lower(handle) = any($1::text[])",
        [[xHandle, liHandle]],
      );
      expect(creatorsCount.rows[0].n).toBe(0);
      const accountsCount = await pool.query(
        "select count(*)::int as n from creator_platform_accounts where lower(handle) = any($1::text[])",
        [[xHandle, liHandle]],
      );
      expect(accountsCount.rows[0].n).toBe(0);
      const trackingCount = await pool.query(
        "select count(*)::int as n from tracking_configs where workspace_id = $1",
        [ws.workspaceId],
      );
      expect(trackingCount.rows[0].n).toBe(0);
      const listCount = await pool.query(
        "select count(*)::int as n from lists where workspace_id = $1",
        [ws.workspaceId],
      );
      expect(listCount.rows[0].n).toBe(0);
      const tagCount = await pool.query(
        "select count(*)::int as n from tags where workspace_id = $1",
        [ws.workspaceId],
      );
      expect(tagCount.rows[0].n).toBe(0);
    } finally {
      fetchSpy.mockRestore();
    }

    const real = await callRestTool(token.plaintext, "openeden_add_creators", {
      creators: [
        `https://x.com/${xHandle}`,
        `https://www.linkedin.com/in/${liHandle}`,
      ],
      tags: ["gtm-test"],
      listName,
    });
    expect(real.response.status).toBe(200);
    expect(real.json).toMatchObject({ ok: true, preview: false, created: 2 });
    const results = real.json.results as Array<Record<string, unknown>>;
    for (const entry of results) {
      if (typeof entry.creatorId === "string") createdCreatorIds.push(entry.creatorId);
      if (typeof entry.accountId === "string") createdAccountIds.push(entry.accountId);
    }
    const list = real.json.list as { id?: string | null; addedCount?: number };
    expect(list.id).toBeTruthy();
    expect(list.addedCount).toBe(2);
    const dbCreators = await pool.query<{ id: string }>(
      "select id from creators where lower(handle) = any($1::text[])",
      [[xHandle, liHandle]],
    );
    expect(dbCreators.rows).toHaveLength(2);
    const creatorTagsCount = await pool.query(
      `select count(*)::int as n
         from creator_tags ct
         join tags t on t.id = ct.tag_id
        where t.workspace_id = $1 and t.name = 'gtm-test'`,
      [ws.workspaceId],
    );
    expect(creatorTagsCount.rows[0].n).toBe(2);
  });

  it("saves posts and creators to lists with userNote and updates tags", async () => {
    const ws = await createTempWorkspace("lists");
    const token = await issueToken(ws.workspaceId, ws.userId, ["read", "write"]);
    const seeded = await seedCreatorPost({
      workspaceId: ws.workspaceId,
      label: "listitem",
      text: "List item fixture",
      multiple: 6,
    });
    const listRes = await pool.query<{ id: string }>(
      `insert into lists (id, workspace_id, name, description, builtin, kind, created_at, updated_at)
       values ($1, $2, 'ZZ LUK63 Posts', '', false, 'posts', now(), now())
       returning id`,
      [`list-${suffix}-posts`, ws.workspaceId],
    );
    const creatorListRes = await pool.query<{ id: string }>(
      `insert into lists (id, workspace_id, name, description, builtin, kind, created_at, updated_at)
       values ($1, $2, 'ZZ LUK63 Creators', '', false, 'creators', now(), now())
       returning id`,
      [`list-${suffix}-creators`, ws.workspaceId],
    );

    const saved = await callRestTool(token.plaintext, "openeden_save_to_list", {
      listId: listRes.rows[0].id,
      postIds: [seeded.postId],
      userNote: "Great hook structure",
    });
    expect(saved.response.status).toBe(200);
    expect(saved.json).toMatchObject({ ok: true, kind: "posts", addedCount: 1 });
    expect(saved.json.userNote).toBe("Great hook structure");

    const got = await callRestTool(token.plaintext, "openeden_get_list", {
      listId: listRes.rows[0].id,
    });
    expect(got.response.status).toBe(200);
    const list = got.json.list as {
      posts: Array<{ id: string; userNote?: string | null }>;
    };
    const savedPost = list.posts.find((post) => post.id === seeded.postId);
    expect(savedPost?.userNote).toBe("Great hook structure");

    const tagsUpdate = await callRestTool(token.plaintext, "openeden_update_tags", {
      target: "post",
      postId: seeded.postId,
      add: ["outlier-test"],
    });
    expect(tagsUpdate.response.status).toBe(200);
    expect((tagsUpdate.json.tags as Array<{ name: string }>).map((tag) => tag.name)).toContain(
      "outlier-test",
    );
    const listTags = await callRestTool(token.plaintext, "openeden_list_tags", {
      q: "outlier-test",
    });
    expect(listTags.response.status).toBe(200);
    expect((listTags.json.tags as Array<{ name: string }>).map((tag) => tag.name)).toContain(
      "outlier-test",
    );

    const savedCreator = await callRestTool(token.plaintext, "openeden_save_to_list", {
      listId: creatorListRes.rows[0].id,
      creatorIds: [seeded.creatorId],
      userNote: "Track weekly",
    });
    expect(savedCreator.response.status).toBe(200);
    expect(savedCreator.json).toMatchObject({ ok: true, kind: "creators", addedCount: 1 });
    const creatorList = await callRestTool(token.plaintext, "openeden_get_list", {
      listId: creatorListRes.rows[0].id,
    });
    const creator = (creatorList.json.list as {
      creators: Array<{ id: string; userNote?: string | null }>;
    }).creators.find((entry) => entry.id === seeded.creatorId);
    expect(creator?.userNote).toBe("Track weekly");

    const otherWs = await createTempWorkspace("lists-other");
    const otherToken = await issueToken(otherWs.workspaceId, otherWs.userId, ["read"]);
    const crossRead = await callRestTool(otherToken.plaintext, "openeden_get_list", {
      listId: listRes.rows[0].id,
    });
    expect(crossRead.response.status).toBe(404);
    expect(crossRead.json).toMatchObject({ ok: false, status: "not-found" });
  });

  it("round-trips agent pending requests and replies with idempotency and isolation", async () => {
    const wsA = await createTempWorkspace("agents-a");
    const wsB = await createTempWorkspace("agents-b");
    const tokenA = await issueToken(wsA.workspaceId, wsA.userId, ["read", "agents"]);
    const tokenB = await issueToken(wsB.workspaceId, wsB.userId, ["read", "agents"]);
    const threadA = `thr-${suffix}-a`;
    const threadB = `thr-${suffix}-b`;
    const messageA = `msg-${suffix}-a`;
    const messageB = `msg-${suffix}-b`;
    await pool.query(
      `insert into agent_threads
         (id, workspace_id, connection_id, title, status, context_type, context_refs,
          created_by_user_id, created_at, updated_at)
       values ($1, $2, 'conn-a', 'Summarize outlier', 'queued', 'post', $3::jsonb, $4, now(), now()),
              ($5, $6, 'conn-b', 'Other workspace', 'queued', 'general', '[]'::jsonb, $7, now(), now())`,
      [
        threadA,
        wsA.workspaceId,
        JSON.stringify([{ postId: "post-x" }]),
        wsA.userId,
        threadB,
        wsB.workspaceId,
        wsB.userId,
      ],
    );
    await pool.query(
      `insert into agent_messages
         (id, thread_id, role, action_key, content_md, delivery_id, status, metadata, created_at)
       values ($1, $2, 'user', 'summarize_post', 'Please summarize this post', $3, 'pending', '{"source":"test"}'::jsonb, now()),
              ($4, $5, 'user', 'other_action', 'Other prompt', $6, 'pending', '{}'::jsonb, now())`,
      [
        messageA,
        threadA,
        `user-deliv-${suffix}-a`,
        messageB,
        threadB,
        `user-deliv-${suffix}-b`,
      ],
    );

    const pendingA = await callRestTool(tokenA.plaintext, "openeden_list_pending_agent_requests", {});
    expect(pendingA.response.status).toBe(200);
    const requestsA = pendingA.json.requests as Array<Record<string, unknown>>;
    expect(requestsA).toHaveLength(1);
    expect(requestsA[0]).toMatchObject({
      threadId: threadA,
      connectionId: "conn-a",
      actionKey: "summarize_post",
      contextType: "post",
      contextRefs: [{ postId: "post-x" }],
      prompt: "Please summarize this post",
    });
    expect(requestsA.some((request) => request.threadId === threadB)).toBe(false);

    const filteredB = await callRestTool(tokenA.plaintext, "openeden_list_pending_agent_requests", {
      connectionId: "conn-b",
    });
    expect(filteredB.json.count).toBe(0);

    const deliveryId = `reply-deliv-${suffix}`;
    const reply = await callRestTool(tokenA.plaintext, "openeden_post_agent_reply", {
      threadId: threadA,
      replyMd: "Here is the summary.",
      deliveryId,
    });
    expect(reply.response.status).toBe(200);
    expect(reply.json).toMatchObject({
      ok: true,
      threadId: threadA,
      status: "completed",
      duplicate: false,
    });
    const messageId = reply.json.messageId as string;
    const dbReply = await pool.query<{
      role: string;
      status: string;
      content_md: string;
      delivery_id: string;
    }>("select role, status, content_md, delivery_id from agent_messages where id = $1", [
      messageId,
    ]);
    expect(dbReply.rows[0]).toMatchObject({
      role: "assistant",
      status: "received",
      content_md: "Here is the summary.",
    });

    const duplicate = await callRestTool(tokenA.plaintext, "openeden_post_agent_reply", {
      threadId: threadA,
      replyMd: "Different content should be ignored.",
      deliveryId,
    });
    expect(duplicate.response.status).toBe(200);
    expect(duplicate.json).toMatchObject({
      ok: true,
      threadId: threadA,
      messageId,
      duplicate: true,
      status: "completed",
    });
    const assistantCount = await pool.query(
      "select count(*)::int as n from agent_messages where thread_id = $1 and role = 'assistant'",
      [threadA],
    );
    expect(assistantCount.rows[0].n).toBe(1);

    const pendingAfter = await callRestTool(
      tokenA.plaintext,
      "openeden_list_pending_agent_requests",
      {},
    );
    expect(pendingAfter.json.count).toBe(0);

    const crossReply = await callRestTool(tokenB.plaintext, "openeden_post_agent_reply", {
      threadId: threadA,
      replyMd: "Should not be allowed",
      deliveryId: `cross-${suffix}`,
    });
    expect(crossReply.response.status).toBe(404);
    expect(crossReply.json).toMatchObject({ ok: false, status: "not-found" });
    const assistantCountAfterCross = await pool.query(
      "select count(*)::int as n from agent_messages where thread_id = $1 and role = 'assistant'",
      [threadA],
    );
    expect(assistantCountAfterCross.rows[0].n).toBe(1);
  });

  it("runs an end-to-end MCP Streamable HTTP smoke test with saved vs global separation", async () => {
    const ws = await createTempWorkspace("smoke", true);
    const token = await issueToken(ws.workspaceId, ws.userId, ["read", "transcripts"]);
    const post = await seedCreatorPost({
      workspaceId: ws.workspaceId,
      label: "smoke-video",
      platform: "youtube",
      handle: "mcpsmokech",
      creatorName: "MCP Smoke Creator",
      platformPostId: "zzluk63smoke",
      url: "https://www.youtube.com/watch?v=zzluk63smoke",
      kind: "post",
      mediaKind: "video",
      title: "MCP Smoke Video",
      text: "MCP Smoke fixture global outlier",
      views: 50_000,
      likes: 1200,
      multiple: 8.5,
      percentile: 0.997,
      baselineMedian: 5000,
      postedAt: new Date(Date.now() - 2 * 3_600_000),
    });
    const savedPost = await seedCreatorPost({
      workspaceId: ws.workspaceId,
      label: "smoke-saved",
      platform: "x",
      handle: "mcpsmokech2",
      creatorName: "MCP Saved Creator",
      text: "MCP Smoke fixture saved-only item",
      views: 9000,
      likes: 300,
      multiple: 4.2,
      percentile: 0.96,
      baselineMedian: 2000,
      postedAt: new Date(Date.now() - 5 * 3_600_000),
    });
    await pool.query(
      `insert into saved_posts (workspace_id, post_id, created_at) values ($1, $2, now())`,
      [ws.workspaceId, savedPost.postId],
    );
    await pool.query(
      `insert into post_metrics
         (id, post_id, captured_at, views, likes, source)
       values ($1, $2, now(), 50000, 1200, 'test')`,
      [`metric-${suffix}-smoke`, post.postId],
    );

    const initialized = await mcpJson(token.plaintext, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "vitest", version: "1.0.0" },
      },
    });
    expect(initialized.response.status).toBe(200);
    expect((initialized.body.result as Record<string, unknown>).serverInfo).toMatchObject({
      name: "openeden",
    });

    const list = await mcpJson(token.plaintext, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    });
    const names = (
      list.body.result as { tools: Array<{ name: string; inputSchema: unknown }> }
    ).tools.map((tool) => tool.name);
    expect(names).toContain("openeden_status");
    expect(names).toContain("openeden_search_posts");
    expect(names).toContain("openeden_get_post");
    expect(names).toContain("openeden_get_transcript");
    expect(names).not.toContain("openeden_save_to_list");
    expect(names).not.toContain("openeden_trigger_scrape");
    expect(names).not.toContain("openeden_list_pending_agent_requests");

    const status = await mcpJson(token.plaintext, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "openeden_status", arguments: {} },
    });
    const statusEnvelope = parseMcpToolResult(status.body);
    expect(statusEnvelope).toMatchObject({ ok: true, demoMode: true });
    expect((statusEnvelope.workspace as { id: string }).id).toBe(ws.workspaceId);

    const searchGlobal = await mcpJson(token.plaintext, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "openeden_search_posts",
        arguments: { q: "MCP Smoke fixture", scope: "global", limit: 10 },
      },
    });
    const globalEnvelope = parseMcpToolResult(searchGlobal.body);
    expect(globalEnvelope.ok).toBe(true);
    const globalIds = (globalEnvelope.posts as Array<{ id: string }>).map((item) => item.id);
    expect(globalIds).toContain(post.postId);
    expect(globalIds).toContain(savedPost.postId);

    const searchSaved = await mcpJson(token.plaintext, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "openeden_search_posts",
        arguments: { q: "MCP Smoke fixture", scope: "saved", limit: 10 },
      },
    });
    const savedEnvelope = parseMcpToolResult(searchSaved.body);
    const savedIds = (savedEnvelope.posts as Array<{ id: string }>).map((item) => item.id);
    expect(savedIds).toEqual([savedPost.postId]);

    const getByUrl = await mcpJson(token.plaintext, {
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: {
        name: "openeden_get_post",
        arguments: { url: "https://www.youtube.com/watch?v=zzluk63smoke" },
      },
    });
    const postEnvelope = parseMcpToolResult(getByUrl.body);
    expect(postEnvelope.ok).toBe(true);
    const postData = postEnvelope.post as Record<string, unknown>;
    expect(postData.id).toBe(post.postId);
    expect((postEnvelope.outlierMath as { multiple?: number }).multiple).toBeCloseTo(8.5, 4);
    expect((postEnvelope.baseline as { median?: number }).median).toBe(5000);
    expect(Array.isArray(postEnvelope.metricsHistory)).toBe(true);
    expect((postEnvelope.metricsHistory as unknown[]).length).toBeGreaterThanOrEqual(1);

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("demo transcript must stay network-zero"));
    try {
      const transcript = await mcpJson(token.plaintext, {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: {
          name: "openeden_get_transcript",
          arguments: { postId: post.postId },
        },
      });
      const transcriptEnvelope = parseMcpToolResult(transcript.body);
      expect(transcriptEnvelope.ok).toBe(true);
      expect(transcriptEnvelope.demo).toBe(true);
      expect(String(transcriptEnvelope.fullText ?? "").length).toBeGreaterThan(0);
      expect(Array.isArray(transcriptEnvelope.segments)).toBe(true);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }

    const forbidden = await mcpJson(token.plaintext, {
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: { name: "openeden_update_tags", arguments: {} },
    });
    expect((forbidden.body.result as { isError?: boolean }).isError).toBe(true);
    expect(parseMcpToolResult(forbidden.body)).toMatchObject({
      ok: false,
      status: "forbidden",
    });

    const wrongScopeRest = await callRestTool(token.plaintext, "openeden_list_pending_agent_requests", {});
    expect(wrongScopeRest.response.status).toBe(403);
    expect(wrongScopeRest.json).toMatchObject({ ok: false, status: "forbidden" });

    const getMcp = await mcpRequest(token.plaintext, null, { method: "GET" });
    expect(getMcp.status).toBe(405);
    expect(getMcp.headers.get("allow")).toBe("POST");
    const deleteMcp = await mcpRequest(token.plaintext, null, { method: "DELETE" });
    expect(deleteMcp.status).toBe(405);

    const postWithXApiKey = await callRestTool(
      token.plaintext,
      "openeden_status",
      {},
      "x-api-key",
    );
    expect(postWithXApiKey.response.status).toBe(200);
    expect(postWithXApiKey.json.ok).toBe(true);
  });

  it("queues a targeted scrape and reads run status/cost", async () => {
    const ws = await createTempWorkspace("scrape", true);
    const token = await issueToken(ws.workspaceId, ws.userId, ["read", "scrape"]);
    const seeded = await seedCreatorPost({
      workspaceId: ws.workspaceId,
      label: "scrape",
      handle: `mcpscrape${Math.random().toString(36).slice(2, 5)}`,
      views: 12_000,
      multiple: 5,
    });
    let bossJobIds: string[] = [];
    try {
      const trigger = await callRestTool(token.plaintext, "openeden_trigger_scrape", {
        scope: "creator",
        creator: seeded.handle,
      });
      expect(trigger.response.status).toBe(200);
      expect(trigger.json).toMatchObject({
        ok: true,
        queued: true,
        demoMode: true,
      });
      const run = trigger.json.run as {
        id: string;
        status: string;
        creators: number;
        costUsd: number;
        note: string | null;
      };
      expect(run.id).toMatch(/^RUN-\d+$/);
      expect(run.status).toBe("queued");
      expect(run.creators).toBe(1);
      expect(run.note).toContain(seeded.handle);

      const jobs = await pool.query<{ boss_job_id: string | null }>(
        "select boss_job_id from scrape_jobs where workspace_id = $1",
        [ws.workspaceId],
      );
      bossJobIds = jobs.rows
        .map((row) => row.boss_job_id)
        .filter((id): id is string => Boolean(id));

      const runRead = await callRestTool(token.plaintext, "openeden_get_run", {
        runId: run.id,
      });
      expect(runRead.response.status).toBe(200);
      expect(runRead.json.ok).toBe(true);
      expect((runRead.json.run as { id: string; costUsd: number }).id).toBe(run.id);
      expect((runRead.json.run as { costUsd: number }).costUsd).toBe(0);

      const runs = await callRestTool(token.plaintext, "openeden_get_run", {});
      expect(runs.response.status).toBe(200);
      expect((runs.json.runs as Array<{ id: string }>).map((entry) => entry.id)).toContain(
        run.id,
      );
    } finally {
      if (bossJobIds.length) {
        await pool
          .query("delete from pgboss.job where id = any($1::text[])", [bossJobIds])
          .catch(() => undefined);
      }
    }
  });

  it("filters search, creators and analysis across corpus scopes", async () => {
    const ws = await createTempWorkspace("filters", true);
    const token = await issueToken(ws.workspaceId, ws.userId, ["read", "write"]);
    const handle = `mcpfilters${Math.random().toString(36).slice(2, 5)}`;
    const seeded = await seedCreatorPost({
      workspaceId: ws.workspaceId,
      label: "filters-video",
      platform: "youtube",
      handle,
      creatorName: "MCP Filter Creator",
      platformPostId: `zzluk63filter${Math.random().toString(36).slice(2, 6)}`,
      url: `https://www.youtube.com/watch?v=zzluk63filter${Math.random().toString(36).slice(2, 6)}`,
      kind: "post",
      mediaKind: "video",
      title: "MCP Filter Video Title",
      text: "MCP Filter unique phrase for global search",
      views: 20_000,
      likes: 900,
      multiple: 10,
      percentile: 0.999,
      baselineMedian: 2000,
      postedAt: new Date(Date.now() - 2 * 86_400_000),
    });
    await callRestTool(token.plaintext, "openeden_update_tags", {
      target: "post",
      postId: seeded.postId,
      add: ["video-tag"],
    });
    await callRestTool(token.plaintext, "openeden_update_tags", {
      target: "creator",
      handle,
      add: ["creator-tag"],
    });

    const filtered = await callRestTool(token.plaintext, "openeden_search_posts", {
      q: "MCP Filter",
      scope: "global",
      platforms: ["youtube"],
      kind: "video",
      tags: "video-tag",
      minMultiple: 5,
      minPercentile: 99,
      minFollowers: 1000,
      maxFollowers: 20_000,
      dateRange: "30d",
      sort: "outlier",
      limit: 10,
    });
    expect(filtered.response.status).toBe(200);
    const ids = (filtered.json.posts as Array<{ id: string }>).map((post) => post.id);
    expect(ids).toContain(seeded.postId);

    const creatorScope = await callRestTool(token.plaintext, "openeden_search_posts", {
      scope: "creator",
      creator: handle,
      limit: 10,
    });
    expect(creatorScope.response.status).toBe(200);
    expect(
      (creatorScope.json.posts as Array<{ id: string }>).map((post) => post.id),
    ).toContain(seeded.postId);

    const listId = `list-${suffix}-filter-creators`;
    await pool.query(
      `insert into lists (id, workspace_id, name, description, builtin, kind, created_at, updated_at)
       values ($1, $2, 'Filter creators', '', false, 'creators', now(), now())`,
      [listId, ws.workspaceId],
    );
    await pool.query(
      `insert into list_creators (list_id, creator_id, added_at) values ($1, $2, now())`,
      [listId, seeded.creatorId],
    );
    const listScope = await callRestTool(token.plaintext, "openeden_search_posts", {
      scope: "list",
      listId,
      limit: 10,
    });
    expect(listScope.response.status).toBe(200);
    expect(
      (listScope.json.posts as Array<{ id: string }>).map((post) => post.id),
    ).toContain(seeded.postId);

    const otherWs = await createTempWorkspace("filters-other");
    const otherToken = await issueToken(otherWs.workspaceId, otherWs.userId, ["read"]);
    const crossListScope = await callRestTool(otherToken.plaintext, "openeden_search_posts", {
      scope: "list",
      listId,
    });
    expect(crossListScope.response.status).toBe(404);
    expect(crossListScope.json).toMatchObject({ ok: false, status: "not-found" });

    const creators = await callRestTool(token.plaintext, "openeden_list_creators", {
      platform: "youtube",
      tags: ["creator-tag"],
      minFollowers: 1000,
      maxFollowers: 20_000,
      tracking: "tracked",
    });
    expect(creators.response.status).toBe(200);
    const creatorIds = (creators.json.creators as Array<{ id: string }>).map((c) => c.id);
    expect(creatorIds).toContain(seeded.creatorId);

    const untracked = await callRestTool(token.plaintext, "openeden_list_creators", {
      tracking: "untracked",
      q: handle,
    });
    expect(untracked.response.status).toBe(200);
    expect((untracked.json.creators as Array<{ id: string }>).map((c) => c.id)).not.toContain(
      seeded.creatorId,
    );

    const analysis = await callRestTool(token.plaintext, "openeden_analyze_creator", {
      creator: handle,
    });
    expect(analysis.response.status).toBe(200);
    expect(analysis.json.ok).toBe(true);
    expect(analysis.json.baseline).toMatchObject({ median: 2000, metric: "views" });
    expect(analysis.json.stats).toMatchObject({
      postsTracked: 1,
      breakouts: 1,
    });
    expect((analysis.json.stats as { breakoutRate: number }).breakoutRate).toBe(1);
    expect(analysis.json.postingCadence).toBeTruthy();
    expect(Array.isArray(analysis.json.bestFormats)).toBe(true);
    expect((analysis.json.topOutliers as Array<{ id: string }>)[0]?.id).toBe(seeded.postId);
  });

  it("keeps ws-demo untouched by test data", async () => {
    const rows = await pool.query<{ n: number }>(
      "select count(*)::int as n from api_tokens where workspace_id = 'ws-demo'",
    );
    expect(rows.rows[0].n).toBe(0);
    const threads = await pool.query<{ n: number }>(
      "select count(*)::int as n from agent_threads where workspace_id = 'ws-demo'",
    );
    expect(threads.rows[0].n).toBe(0);
  });
});
