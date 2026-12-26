import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "better-auth/crypto";
import { pool } from "@/lib/db";
import { env } from "@/lib/env";
import { auth } from "@/server/auth/config";
import { getActiveContextForHeaders } from "@/server/auth/helpers";
import { getSetupState } from "@/server/setup";
import { POST as authPost } from "@/app/api/auth/[...all]/route";
import { GET as healthRoute } from "@/app/api/health/route";
import { POST as bootstrapRoute } from "@/app/api/setup/bootstrap/route";
import { POST as instancesRoute } from "@/app/api/v1/instances/route";

const ENV_KEYS = [
  "ALLOW_OPEN_SIGNUP",
  "LIBRARY_REGISTER_TOKEN",
  "LIBRARY_OPEN_REGISTRATION",
] as const;
type EnvKey = (typeof ENV_KEYS)[number];

const previousEnv: Partial<Record<EnvKey, string | undefined>> = {};
const createdUserIds = new Set<string>();
const createdUserEmails = new Set<string>();
const createdWorkspaceIds = new Set<string>();
const createdInstanceIds = new Set<string>();
const createdInvitationIds = new Set<string>();

function unique(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
}

function jsonRequest(url: string, method: string, body: unknown, headers?: HeadersInit): Request {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json", ...(headers ?? {}) },
    body: JSON.stringify(body),
  });
}

function authBaseUrl(): string {
  return env.APP_URL.replace(/\/+$/, "");
}

async function signUpRequest(
  email: string,
  options: { query?: string; headers?: HeadersInit } = {},
): Promise<Response> {
  const base = authBaseUrl();
  return authPost(
    new Request(`${base}/api/auth/sign-up/email${options.query ?? ""}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: base,
        ...(options.headers ?? {}),
      },
      body: JSON.stringify({
        name: "Security Test",
        email,
        password: "SecurityTest123!",
      }),
    }),
  );
}

async function signInCookie(email: string, password: string): Promise<string> {
  const res = await auth.api.signInEmail({
    body: { email, password },
    asResponse: true,
  });
  expect(res.status).toBe(200);
  const headers = res.headers as Headers & { getSetCookie?: () => string[] };
  const rawCookies = headers.getSetCookie?.() ?? [headers.get("set-cookie") ?? ""];
  return rawCookies
    .map((cookie) => cookie.split(";")[0]?.trim() ?? "")
    .filter(Boolean)
    .join("; ");
}

async function createTempAccount(options: { withWorkspace: boolean }): Promise<{
  userId: string;
  email: string;
  password: string;
  workspaceId: string | null;
}> {
  const suffix = unique("sec");
  const userId = `usr-${suffix.replace(/[^a-z0-9]/gi, "").slice(0, 24)}`;
  const email = `${suffix}@example.local`;
  const password = "SecurityTest123!";
  const passwordHash = await hashPassword(password);
  createdUserIds.add(userId);
  createdUserEmails.add(email);

  await pool.query(
    `insert into users (id, name, email, email_verified, role, created_at, updated_at)
     values ($1, 'Security Test', $2, true, 'admin', now(), now())`,
    [userId, email],
  );
  await pool.query(
    `insert into accounts (id, account_id, provider_id, user_id, password, created_at, updated_at)
     values ($1, $2, 'credential', $2, $3, now(), now())`,
    [`acc-${suffix}`, userId, passwordHash],
  );

  let workspaceId: string | null = null;
  if (options.withWorkspace) {
    workspaceId = `ws-${suffix}`;
    createdWorkspaceIds.add(workspaceId);
    await pool.query(
      `insert into workspaces (id, name, slug, owner_id, onboarding_complete, created_at, updated_at)
       values ($1, 'Security Test Workspace', $1, $2, true, now(), now())`,
      [workspaceId, userId],
    );
    await pool.query(
      `insert into workspace_members (id, workspace_id, user_id, role, created_at)
       values ($1, $2, $3, 'owner', now())`,
      [`mem-${suffix}`, workspaceId, userId],
    );
    await pool.query(
      `insert into workspace_settings (workspace_id, demo_mode, created_at, updated_at)
       values ($1, true, now(), now())`,
      [workspaceId],
    );
  }

  return { userId, email, password, workspaceId };
}

function instancesRequest(headers?: HeadersInit): Request {
  return new Request("http://localhost/api/v1/instances", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(headers ?? {}) },
  });
}

beforeAll(() => {
  for (const key of ENV_KEYS) previousEnv[key] = process.env[key];
});

afterEach(async () => {
  try {
    if (createdInvitationIds.size) {
      await pool.query("delete from invitations where id = any($1::text[])", [
        [...createdInvitationIds],
      ]);
      createdInvitationIds.clear();
    }
    if (createdInstanceIds.size) {
      await pool.query("delete from ingest_instances where instance_id = any($1::text[])", [
        [...createdInstanceIds],
      ]);
      createdInstanceIds.clear();
    }
    if (createdWorkspaceIds.size) {
      const ids = [...createdWorkspaceIds];
      await pool.query("delete from workspace_settings where workspace_id = any($1::text[])", [ids]);
      await pool.query("delete from workspace_members where workspace_id = any($1::text[])", [ids]);
      await pool.query("delete from workspaces where id = any($1::text[])", [ids]);
      createdWorkspaceIds.clear();
    }
    if (createdUserIds.size) {
      const ids = [...createdUserIds];
      await pool.query("delete from sessions where user_id = any($1::text[])", [ids]);
      await pool.query("delete from accounts where user_id = any($1::text[])", [ids]);
      await pool.query("delete from users where id = any($1::text[])", [ids]);
      createdUserIds.clear();
    }
    if (createdUserEmails.size) {
      const emails = [...createdUserEmails];
      await pool.query(
        "delete from sessions where user_id in (select id from users where email = any($1::text[]))",
        [emails],
      );
      await pool.query(
        "delete from accounts where user_id in (select id from users where email = any($1::text[]))",
        [emails],
      );
      await pool.query("delete from users where email = any($1::text[])", [emails]);
      createdUserEmails.clear();
    }
  } finally {
    for (const key of ENV_KEYS) {
      const value = previousEnv[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

afterAll(async () => {
  await pool.end();
});

describe("public health endpoint", () => {
  it("is public and returns only minimal status fields", async () => {
    const res = await healthRoute();
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ status: "ok", db: "ok" });
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("instanceId");
    expect(serialized).not.toContain("demoMode");
    expect(serialized).not.toContain("timestamp");
  });
});

describe("workspace authentication without default fallback", () => {
  it("returns null for unauthenticated callers", async () => {
    await expect(getActiveContextForHeaders(new Headers())).resolves.toBeNull();
  });

  it("does not give a signed-in non-member the default workspace", async () => {
    const account = await createTempAccount({ withWorkspace: false });
    const cookie = await signInCookie(account.email, account.password);
    const ctx = await getActiveContextForHeaders(new Headers({ cookie }));
    expect(ctx).toBeNull();
  });

  it("returns a context for a signed-in member of a workspace", async () => {
    const account = await createTempAccount({ withWorkspace: true });
    const cookie = await signInCookie(account.email, account.password);
    const ctx = await getActiveContextForHeaders(new Headers({ cookie }));
    expect(ctx?.workspace.id).toBe(account.workspaceId);
  });
});

describe("public signup lock", () => {
  it("rejects public sign-up by default without creating a user", async () => {
    delete process.env.ALLOW_OPEN_SIGNUP;
    const email = `${unique("signup-blocked")}@example.local`;
    createdUserEmails.add(email);
    const res = await signUpRequest(email);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("SIGN_UP_DISABLED");
    const rows = await pool.query("select id from users where email = $1", [email]);
    expect(rows.rowCount).toBe(0);
  });

  it("allows public sign-up when ALLOW_OPEN_SIGNUP=true", async () => {
    process.env.ALLOW_OPEN_SIGNUP = "true";
    const email = `${unique("signup-open")}@example.local`;
    createdUserEmails.add(email);
    const res = await signUpRequest(email);
    expect([200, 201]).toContain(res.status);
    const rows = await pool.query("select id from users where email = $1", [email]);
    expect(rows.rowCount).toBe(1);
  });

  it("allows sign-up with a valid invite token", async () => {
    delete process.env.ALLOW_OPEN_SIGNUP;
    const workspace = await pool.query<{ id: string }>("select id from workspaces limit 1");
    expect(workspace.rows[0]?.id).toBeTruthy();
    const token = unique("invite-token");
    const invitationId = `inv-${unique("test")}`;
    const email = `${unique("signup-invite")}@example.local`;
    createdInvitationIds.add(invitationId);
    createdUserEmails.add(email);
    await pool.query(
      `insert into invitations (id, workspace_id, email, role, token, expires_at, created_at)
       values ($1, $2, $3, 'member', $4, now() + interval '1 hour', now())`,
      [invitationId, workspace.rows[0].id, email, token],
    );
    const res = await signUpRequest(email, { query: `?invite=${encodeURIComponent(token)}` });
    expect([200, 201]).toContain(res.status);
    const rows = await pool.query("select id from users where email = $1", [email]);
    expect(rows.rowCount).toBe(1);
  });
});

describe("setup bootstrap lock", () => {
  it("rejects an invalid setup token with 403", async () => {
    const email = `${unique("bootstrap-bad-token")}@example.local`;
    createdUserEmails.add(email);
    const res = await bootstrapRoute(
      jsonRequest("http://localhost/api/setup/bootstrap", "POST", {
        token: `wrong-${unique("token")}`,
        name: "Setup Test",
        email,
        password: "SecurityTest123!",
        workspaceName: "Setup Test Workspace",
      }),
    );
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("invalid_setup_token");
    const rows = await pool.query("select id from users where email = $1", [email]);
    expect(rows.rowCount).toBe(0);
  });

  it("rejects with 409 once users/workspaces exist even if setupLocked is cleared", async () => {
    const previous = await pool.query<{ setup_locked: boolean }>(
      "select setup_locked from instance_settings where id = 'singleton'",
    );
    const previousLocked = previous.rows[0]?.setup_locked;
    const email = `${unique("bootstrap-locked")}@example.local`;
    createdUserEmails.add(email);
    try {
      await pool.query("update instance_settings set setup_locked = false where id = 'singleton'");
      const state = await getSetupState();
      expect(state.locked).toBe(true);
      const res = await bootstrapRoute(
        jsonRequest("http://localhost/api/setup/bootstrap", "POST", {
          token: env.SETUP_TOKEN,
          name: "Setup Test",
          email,
          password: "SecurityTest123!",
          workspaceName: "Setup Test Workspace",
        }),
      );
      expect(res.status).toBe(409);
      const body = (await res.json()) as { code?: string };
      expect(body.code).toBe("setup_already_initialized");
      const rows = await pool.query("select id from users where email = $1", [email]);
      expect(rows.rowCount).toBe(0);
    } finally {
      if (previousLocked !== undefined) {
        await pool.query(
          "update instance_settings set setup_locked = $1 where id = 'singleton'",
          [previousLocked],
        );
      }
    }
  });
});

describe("POST /api/v1/instances authentication", () => {
  it("fails closed without auth token or open-registration opt-in", async () => {
    delete process.env.LIBRARY_REGISTER_TOKEN;
    delete process.env.LIBRARY_OPEN_REGISTRATION;
    const response = await instancesRoute(instancesRequest());
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "Unauthorized", code: "unauthorized" });
  });

  it("rejects an invalid bearer token and never echoes it", async () => {
    process.env.LIBRARY_REGISTER_TOKEN = `register-${unique("secret")}`;
    delete process.env.LIBRARY_OPEN_REGISTRATION;
    const wrong = `wrong-${unique("token")}`;
    const response = await instancesRoute(
      instancesRequest({ Authorization: `Bearer ${wrong}` }),
    );
    expect(response.status).toBe(401);
    const text = await response.text();
    expect(text).not.toContain(wrong);
    expect(text).not.toContain(process.env.LIBRARY_REGISTER_TOKEN);
  });

  it("accepts the configured registration token and does not leak tokens on conflict", async () => {
    const registerToken = `register-${unique("secret")}`;
    process.env.LIBRARY_REGISTER_TOKEN = registerToken;
    delete process.env.LIBRARY_OPEN_REGISTRATION;
    const first = await instancesRoute(
      instancesRequest({ Authorization: `Bearer ${registerToken}` }),
    );
    expect(first.status).toBe(201);
    const created = (await first.json()) as { instanceId: string; token: string };
    createdInstanceIds.add(created.instanceId);
    expect(created.token).toMatch(/^oe_lib_/);

    const conflictToken = `oe_lib_${unique("conflict")}`;
    const conflict = await instancesRoute(
      jsonRequest(
        "http://localhost/api/v1/instances",
        "POST",
        { instanceId: created.instanceId, token: conflictToken },
        { Authorization: `Bearer ${registerToken}` },
      ),
    );
    expect(conflict.status).toBe(409);
    const text = await conflict.text();
    expect(text).not.toContain(created.token);
    expect(text).not.toContain(conflictToken);
    expect(text).not.toContain(registerToken);
  });

  it("allows unauthenticated registration only with LIBRARY_OPEN_REGISTRATION=true", async () => {
    delete process.env.LIBRARY_REGISTER_TOKEN;
    process.env.LIBRARY_OPEN_REGISTRATION = "true";
    const response = await instancesRoute(instancesRequest());
    expect(response.status).toBe(201);
    const created = (await response.json()) as { instanceId: string };
    createdInstanceIds.add(created.instanceId);
  });

  it("accepts an authenticated workspace session", async () => {
    delete process.env.LIBRARY_REGISTER_TOKEN;
    delete process.env.LIBRARY_OPEN_REGISTRATION;
    const account = await createTempAccount({ withWorkspace: true });
    const cookie = await signInCookie(account.email, account.password);
    const response = await instancesRoute(instancesRequest({ Cookie: cookie }));
    expect(response.status).toBe(201);
    const created = (await response.json()) as { instanceId: string };
    createdInstanceIds.add(created.instanceId);
  });
});
