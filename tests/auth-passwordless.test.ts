import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { hashPassword } from "better-auth/crypto";
import { pool } from "@/lib/db";
import { env } from "@/lib/env";
import { describeAuthError } from "@/lib/auth-errors";
import { auth, buildAuthOptions } from "@/server/auth/config";
import { getMailStatus } from "@/server/auth/email";
import {
  getAuthPublicStatus,
  getCookieAttributes,
  getGoogleProviderConfig,
  resolveTrustedOrigins,
} from "@/server/auth/public-config";
import { getPasswordResetTokenState } from "@/server/auth/password-reset";
import {
  hasValidInvitationForEmail,
  isEmailAllowedForPasswordlessSignIn,
  validateProvisionedUser,
} from "@/server/auth/signup";
import { getActiveContextForHeaders } from "@/server/auth/helpers";
import { GET as authGet, POST as authPost } from "@/app/api/auth/[...all]/route";
import { POST as passwordlessPost } from "@/app/api/auth/passwordless/route";
import { GET as authStatusGet } from "@/app/api/auth/status/route";
import { GET as resetStatusGet } from "@/app/api/auth/reset-password-status/route";

let dbAvailable = false;
const probe = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 1500 });
try {
  await probe.connect();
  await probe.query("select 1");
  dbAvailable = true;
} catch {
  dbAvailable = false;
} finally {
  await probe.end().catch(() => {});
}

const ENV_KEYS = [
  "ALLOW_OPEN_SIGNUP",
  "OPENEDEN_DEV_MAIL_LOG",
  "APP_URL",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "RESEND_API_KEY",
  "SMTP_HOST",
  "AUTH_EMAIL_FROM",
] as const;
type EnvKey = (typeof ENV_KEYS)[number];

const previousEnv: Partial<Record<EnvKey, string | undefined>> = {};
const createdUserIds = new Set<string>();
const createdUserEmails = new Set<string>();
const createdWorkspaceIds = new Set<string>();
const createdInvitationIds = new Set<string>();
const createdVerificationIdentifiers = new Set<string>();
const createdPasskeyIds = new Set<string>();

function unique(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
}

function authBaseUrl(): string {
  return env.APP_URL.replace(/\/+$/, "");
}

function authUrl(path: string): string {
  return `${authBaseUrl()}/api/auth${path}`;
}

async function callAuth(
  method: "GET" | "POST",
  path: string,
  options: { body?: unknown; headers?: Record<string, string>; absoluteUrl?: string } = {},
): Promise<Response> {
  const url = options.absoluteUrl ?? authUrl(path);
  const headers: Record<string, string> = {
    origin: authBaseUrl(),
    ...(options.headers ?? {}),
  };
  let body: string | undefined;
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const request = new Request(url, { method, headers, body });
  return method === "GET" ? authGet(request) : authPost(request);
}

function setCookiesFrom(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const raw = headers.getSetCookie?.() ?? [headers.get("set-cookie") ?? ""];
  return raw.filter(Boolean);
}

function cookieHeaderFrom(response: Response): string {
  return setCookiesFrom(response)
    .map((cookie) => cookie.split(";")[0]?.trim() ?? "")
    .filter(Boolean)
    .join("; ");
}

async function captureLogs<T>(fn: () => Promise<T>): Promise<{ result: T; log: string }> {
  const logs: string[] = [];
  const spy = vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => {
    logs.push(args.map((arg) => (typeof arg === "string" ? arg : String(arg))).join(" "));
  });
  try {
    const result = await fn();
    return { result, log: logs.join("\n") };
  } finally {
    spy.mockRestore();
  }
}

async function withEnv<T>(
  patch: Partial<Record<EnvKey, string | undefined>>,
  fn: () => Promise<T>,
): Promise<T> {
  const saved: Partial<Record<EnvKey, string | undefined>> = {};
  for (const key of Object.keys(patch) as EnvKey[]) {
    saved[key] = process.env[key];
    const value = patch[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await fn();
  } finally {
    for (const key of Object.keys(saved) as EnvKey[]) {
      const value = saved[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function createTempAccount(options: { password?: string } = {}): Promise<{
  userId: string;
  email: string;
  password: string;
}> {
  const suffix = unique("auth");
  const userId = `usr-${suffix.replace(/[^a-z0-9]/gi, "").slice(0, 24)}`;
  const email = `${suffix}@example.local`;
  const password = options.password ?? "SecurityTest123!";
  const passwordHash = await hashPassword(password);
  createdUserIds.add(userId);
  createdUserEmails.add(email);
  await pool.query(
    `insert into users (id, name, email, email_verified, role, created_at, updated_at)
     values ($1, 'Auth Test', $2, true, 'admin', now(), now())`,
    [userId, email],
  );
  await pool.query(
    `insert into accounts (id, account_id, provider_id, user_id, password, created_at, updated_at)
     values ($1, $2, 'credential', $2, $3, now(), now())`,
    [`acc-${suffix}`, userId, passwordHash],
  );
  return { userId, email, password };
}

function hashMagicToken(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}

beforeAll(() => {
  for (const key of ENV_KEYS) previousEnv[key] = process.env[key];
  process.env.OPENEDEN_DEV_MAIL_LOG = "1";
  delete process.env.ALLOW_OPEN_SIGNUP;
});

afterEach(async () => {
  for (const key of ENV_KEYS) {
    const value = previousEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  process.env.OPENEDEN_DEV_MAIL_LOG = "1";

  if (createdVerificationIdentifiers.size) {
    await pool.query("delete from verifications where identifier = any($1::text[])", [
      [...createdVerificationIdentifiers],
    ]);
    createdVerificationIdentifiers.clear();
  }
  if (createdPasskeyIds.size) {
    await pool.query("delete from passkeys where id = any($1::text[])", [[...createdPasskeyIds]]);
    createdPasskeyIds.clear();
  }
  if (createdInvitationIds.size) {
    await pool.query("delete from invitations where id = any($1::text[])", [
      [...createdInvitationIds],
    ]);
    createdInvitationIds.clear();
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
    await pool.query("delete from passkeys where user_id = any($1::text[])", [ids]);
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
      "delete from passkeys where user_id in (select id from users where email = any($1::text[]))",
      [emails],
    );
    await pool.query(
      "delete from accounts where user_id in (select id from users where email = any($1::text[]))",
      [emails],
    );
    await pool.query("delete from users where email = any($1::text[])", [emails]);
    createdUserEmails.clear();
  }
});

afterAll(async () => {
  for (const key of ENV_KEYS) {
    const value = previousEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await pool.end();
});

describe.skipIf(!dbAvailable)("passwordless auth integration", () => {
  it("signs in an existing user with a single-use magic link and stores hashed tokens", async () => {
    const account = await createTempAccount();

    const { result: sendRes, log } = await captureLogs(() =>
      callAuth("POST", "/sign-in/magic-link", {
        body: { email: account.email, callbackURL: "/", errorCallbackURL: "/login" },
      }),
    );
    const responseText = await sendRes.text();
    expect(sendRes.status).toBe(200);
    expect(responseText).not.toMatch(/token=/);
    expect(responseText).not.toContain(account.email);
    expect(JSON.parse(responseText)).toEqual({ status: true });

    const linkMatch = log.match(/https?:\/\/\S+\/api\/auth\/magic-link\/verify\?[^\s]+/);
    expect(linkMatch?.[0]).toBeTruthy();
    const verifyUrl = new URL(linkMatch![0]);
    const token = verifyUrl.searchParams.get("token");
    expect(token).toBeTruthy();

    const tokenHash = hashMagicToken(token!);
    createdVerificationIdentifiers.add(`magic-link:${tokenHash}`);
    const stored = await pool.query<{ value: string }>(
      "select value from verifications where identifier = $1",
      [`magic-link:${tokenHash}`],
    );
    expect(stored.rowCount).toBe(1);
    expect(stored.rows[0]?.value).not.toContain(token!);
    expect(stored.rows[0]?.value).toContain('"magic-link"');

    const verifyRes = await callAuth("GET", "", { absoluteUrl: verifyUrl.toString() });
    expect([302, 303, 307]).toContain(verifyRes.status);
    const setCookies = setCookiesFrom(verifyRes);
    const cookie = cookieHeaderFrom(verifyRes);
    expect(cookie).toContain("better-auth.session_token=");
    expect(setCookies.join("\n")).toContain("HttpOnly");
    expect(setCookies.join("\n")).toContain("SameSite=Lax");
    expect(setCookies.join("\n")).toContain("Max-Age=2592000");

    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(session?.user.email).toBe(account.email);

    const sessionRows = await pool.query<{ expires_at: Date }>(
      "select expires_at from sessions where user_id = $1 order by created_at desc limit 1",
      [account.userId],
    );
    expect(sessionRows.rowCount).toBe(1);
    const deltaDays =
      ((sessionRows.rows[0]!.expires_at.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
    expect(deltaDays).toBeGreaterThan(29);
    expect(deltaDays).toBeLessThanOrEqual(31);

    const replayRes = await callAuth("GET", "", { absoluteUrl: verifyUrl.toString() });
    expect([302, 303, 307]).toContain(replayRes.status);
    const replayLocation = replayRes.headers.get("location") ?? "";
    expect(replayLocation).toContain("error=INVALID_TOKEN");
    expect(cookieHeaderFrom(replayRes)).not.toContain("session_token=");
  });

  it("signs in an existing user with a 6-digit email OTP, rejects wrong codes and stores hashed OTPs", async () => {
    const account = await createTempAccount();
    const otpIdentifier = `sign-in-otp-${account.email}`;
    createdVerificationIdentifiers.add(otpIdentifier);

    const { result: sendRes, log } = await captureLogs(() =>
      callAuth("POST", "/email-otp/send-verification-otp", {
        body: { email: account.email, type: "sign-in" },
      }),
    );
    const sendText = await sendRes.text();
    expect(sendRes.status).toBe(200);
    expect(JSON.parse(sendText)).toEqual({ success: true });
    expect(sendText).not.toMatch(/\d{6}/);

    const codeMatch = log.match(/one-time code is: (\d{6})/i);
    expect(codeMatch?.[1]).toMatch(/^\d{6}$/);
    const code = codeMatch![1];
    expect(sendText).not.toContain(code);

    const stored = await pool.query<{ value: string }>(
      "select value from verifications where identifier = $1",
      [otpIdentifier],
    );
    expect(stored.rowCount).toBe(1);
    expect(stored.rows[0]?.value).not.toContain(code);

    const wrongCode = code === "000000" ? "999999" : "000000";
    const wrongRes = await callAuth("POST", "/sign-in/email-otp", {
      body: { email: account.email, otp: wrongCode },
    });
    expect(wrongRes.status).toBe(400);
    await expect(wrongRes.json()).resolves.toMatchObject({ code: "INVALID_OTP" });

    const serverOnlyRes = await callAuth("POST", "/email-otp/create-verification-otp", {
      body: { email: account.email, type: "sign-in" },
    });
    expect(serverOnlyRes.status).toBe(404);
    const serverOnlyRead = await callAuth(
      "GET",
      `/email-otp/get-verification-otp?email=${encodeURIComponent(account.email)}&type=sign-in`,
    );
    expect(serverOnlyRead.status).toBe(404);

    const okRes = await callAuth("POST", "/sign-in/email-otp", {
      body: { email: account.email, otp: code },
    });
    expect(okRes.status).toBe(200);
    const cookie = cookieHeaderFrom(okRes);
    expect(cookie).toContain("session_token=");
    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(session?.user.email).toBe(account.email);

    const replayRes = await callAuth("POST", "/sign-in/email-otp", {
      body: { email: account.email, otp: code },
    });
    expect(replayRes.status).toBe(400);
    await expect(replayRes.json()).resolves.toMatchObject({ code: "INVALID_OTP" });
  });

  it("sends one combined sign-in email from /api/auth/passwordless without leaking codes over HTTP", async () => {
    const account = await createTempAccount();

    const request = () =>
      new Request(`${authBaseUrl()}/api/auth/passwordless`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: authBaseUrl() },
        body: JSON.stringify({ email: account.email }),
      });

    const { result: res, log } = await captureLogs(() => passwordlessPost(request()));
    const responseText = await res.text();
    expect(res.status).toBe(200);
    const body = JSON.parse(responseText) as Record<string, unknown>;
    expect(body).toMatchObject({ ok: true, delivery: "dev-log", devLog: true });
    expect(responseText).not.toMatch(/token=/);
    expect(log).toContain("Sign-in link:");
    const linkMatch = log.match(/Sign-in link: (\S+)/);
    const codeMatch = log.match(/One-time code: (\d{6})/);
    expect(linkMatch?.[1]).toContain("/api/auth/magic-link/verify?");
    expect(codeMatch?.[1]).toMatch(/^\d{6}$/);
    expect(responseText).not.toContain(codeMatch![1]);

    const linkToken = new URL(linkMatch![1]).searchParams.get("token");
    expect(linkToken).toBeTruthy();
    createdVerificationIdentifiers.add(`magic-link:${hashMagicToken(linkToken!)}`);
    createdVerificationIdentifiers.add(`sign-in-otp-${account.email}`);

    const verifyRes = await callAuth("POST", "/sign-in/email-otp", {
      body: { email: account.email, otp: codeMatch![1] },
    });
    expect(verifyRes.status).toBe(200);
    expect(cookieHeaderFrom(verifyRes)).toContain("session_token=");

    const badReq = new Request(`${authBaseUrl()}/api/auth/passwordless`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "not-an-email" }),
    });
    const badRes = await passwordlessPost(badReq);
    expect(badRes.status).toBe(400);
    await expect(badRes.json()).resolves.toMatchObject({ code: "INVALID_EMAIL" });
  });

  it("refuses to send sign-in emails when production mail delivery is unconfigured", async () => {
    const account = await createTempAccount();
    await withEnv(
      { APP_URL: "https://openeden.example.com", OPENEDEN_DEV_MAIL_LOG: "0" },
      async () => {
        expect(getMailStatus().mode).toBe("unconfigured");
        const { result: res, log } = await captureLogs(() =>
          passwordlessPost(
            new Request("https://openeden.example.com/api/auth/passwordless", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ email: account.email }),
            }),
          ),
        );
        expect(res.status).toBe(503);
        await expect(res.json()).resolves.toMatchObject({ code: "EMAIL_NOT_CONFIGURED" });
        expect(log).toBe("");

        const statusRes = await authStatusGet();
        expect(statusRes.status).toBe(200);
        await expect(statusRes.json()).resolves.toMatchObject({
          emailDelivery: "unconfigured",
          emailConfigured: false,
        });

        const magicRes = await callAuth("POST", "/sign-in/magic-link", {
          body: { email: account.email, callbackURL: "/" },
        });
        expect(magicRes.status).toBe(503);
        await expect(magicRes.json()).resolves.toMatchObject({ code: "EMAIL_NOT_CONFIGURED" });

        const otpRes = await callAuth("POST", "/email-otp/send-verification-otp", {
          body: { email: account.email, type: "sign-in" },
        });
        expect(otpRes.status).toBe(503);
        await expect(otpRes.json()).resolves.toMatchObject({ code: "EMAIL_NOT_CONFIGURED" });
      },
    );
  });

  it("rejects unknown emails under the LUK-64 signup lock without creating accounts", async () => {
    const email = `${unique("unknown")}@example.local`;
    createdUserEmails.add(email);
    const otpIdentifier = `sign-in-otp-${email}`;
    createdVerificationIdentifiers.add(otpIdentifier);

    const { result: magicRes, log: magicLog } = await captureLogs(() =>
      callAuth("POST", "/sign-in/magic-link", {
        body: { email, callbackURL: "/" },
      }),
    );
    expect(magicRes.status).toBe(403);
    await expect(magicRes.json()).resolves.toMatchObject({ code: "ACCOUNT_NOT_ALLOWED" });
    expect(magicLog).toBe("");

    const { result: otpRes, log: otpLog } = await captureLogs(() =>
      callAuth("POST", "/email-otp/send-verification-otp", {
        body: { email, type: "sign-in" },
      }),
    );
    expect(otpRes.status).toBe(403);
    await expect(otpRes.json()).resolves.toMatchObject({ code: "ACCOUNT_NOT_ALLOWED" });
    expect(otpLog).toBe("");

    const { result: combinedRes, log: combinedLog } = await captureLogs(() =>
      passwordlessPost(
        new Request(`${authBaseUrl()}/api/auth/passwordless`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email }),
        }),
      ),
    );
    expect(combinedRes.status).toBe(403);
    await expect(combinedRes.json()).resolves.toMatchObject({ code: "ACCOUNT_NOT_ALLOWED" });
    expect(combinedLog).toBe("");

    const rows = await pool.query("select id from users where email = $1", [email]);
    expect(rows.rowCount).toBe(0);
    expect(await isEmailAllowedForPasswordlessSignIn(email)).toBe(false);
    expect(await hasValidInvitationForEmail(email)).toBe(false);

    expect(
      await validateProvisionedUser({
        user: { email },
        source: { action: "create-user", method: "magic-link" },
      }),
    ).toMatchObject({ error: "SIGN_UP_DISABLED" });
    expect(
      await validateProvisionedUser({
        user: { email },
        source: { action: "create-user", method: "email-otp" },
      }),
    ).toMatchObject({ error: "SIGN_UP_DISABLED" });
    expect(
      await validateProvisionedUser({
        user: { email },
        source: { action: "create-user", method: "oauth" },
      }),
    ).toMatchObject({ error: "SIGN_UP_DISABLED" });

    const otp = await auth.api.createVerificationOTP({
      body: { email, type: "sign-in" },
    });
    const otpVerifyRes = await callAuth("POST", "/sign-in/email-otp", {
      body: { email, otp },
    });
    expect(otpVerifyRes.status).toBe(403);
    await expect(otpVerifyRes.json()).resolves.toMatchObject({ code: "SIGN_UP_DISABLED" });
    expect((await pool.query("select id from users where email = $1", [email])).rowCount).toBe(0);

    const magicToken = `manual-${randomUUID()}`;
    const magicHash = hashMagicToken(magicToken);
    createdVerificationIdentifiers.add(`magic-link:${magicHash}`);
    await pool.query(
      `insert into verifications (id, identifier, value, expires_at, created_at, updated_at)
       values ($1, $2, $3, now() + interval '10 minutes', now(), now())`,
      [
        `ver-${unique("magic")}`,
        `magic-link:${magicHash}`,
        JSON.stringify({ type: "magic-link", email }),
      ],
    );
    const manualMagicRes = await callAuth(
      "GET",
      "",
      {
        absoluteUrl: authUrl(
          `/magic-link/verify?token=${encodeURIComponent(magicToken)}&callbackURL=%2F&errorCallbackURL=%2Flogin`,
        ),
      },
    );
    expect([302, 303, 307]).toContain(manualMagicRes.status);
    expect(manualMagicRes.headers.get("location") ?? "").toContain("error=SIGN_UP_DISABLED");
    expect((await pool.query("select id from users where email = $1", [email])).rowCount).toBe(0);
  });

  it("allows a validly invited email to create an account via passwordless sign-in without joining a workspace", async () => {
    const email = `${unique("invited")}@example.local`;
    createdUserEmails.add(email);
    const workspace = await pool.query<{ id: string }>("select id from workspaces limit 1");
    expect(workspace.rows[0]?.id).toBeTruthy();
    const invitationId = `inv-${unique("auth")}`;
    createdInvitationIds.add(invitationId);
    await pool.query(
      `insert into invitations (id, workspace_id, email, role, token, expires_at, created_at)
       values ($1, $2, $3, 'member', $4, now() + interval '1 hour', now())`,
      [invitationId, workspace.rows[0]!.id, email, unique("invite-token")],
    );
    expect(await hasValidInvitationForEmail(email)).toBe(true);
    expect(await isEmailAllowedForPasswordlessSignIn(email)).toBe(true);
    expect(
      await validateProvisionedUser({
        user: { email },
        source: { action: "create-user", method: "magic-link" },
      }),
    ).toBeUndefined();

    const { result: res, log } = await captureLogs(() =>
      passwordlessPost(
        new Request(`${authBaseUrl()}/api/auth/passwordless`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email }),
        }),
      ),
    );
    expect(res.status).toBe(200);
    const linkMatch = log.match(/Sign-in link: (\S+)/);
    expect(linkMatch?.[1]).toBeTruthy();
    const verifyUrl = new URL(linkMatch![1]);
    const token = verifyUrl.searchParams.get("token");
    expect(token).toBeTruthy();
    createdVerificationIdentifiers.add(`magic-link:${hashMagicToken(token!)}`);
    createdVerificationIdentifiers.add(`sign-in-otp-${email}`);

    const verifyRes = await callAuth("GET", "", { absoluteUrl: verifyUrl.toString() });
    expect([302, 303, 307]).toContain(verifyRes.status);
    expect(verifyRes.headers.get("location") ?? "").not.toContain("error=");
    const cookie = cookieHeaderFrom(verifyRes);
    expect(cookie).toContain("session_token=");

    const userRows = await pool.query<{ id: string }>("select id from users where email = $1", [
      email,
    ]);
    expect(userRows.rowCount).toBe(1);
    const userId = userRows.rows[0]!.id;
    createdUserIds.add(userId);
    const memberRows = await pool.query(
      "select id from workspace_members where user_id = $1",
      [userId],
    );
    expect(memberRows.rowCount).toBe(0);
    await expect(
      getActiveContextForHeaders(new Headers({ cookie })),
    ).resolves.toBeNull();
  });

  it("allows new passwordless accounts only when ALLOW_OPEN_SIGNUP=true", async () => {
    const email = `${unique("open-signup")}@example.local`;
    createdUserEmails.add(email);
    createdVerificationIdentifiers.add(`sign-in-otp-${email}`);
    await withEnv({ ALLOW_OPEN_SIGNUP: "true" }, async () => {
      expect(await isEmailAllowedForPasswordlessSignIn(email)).toBe(true);
      const { result: res, log } = await captureLogs(() =>
        passwordlessPost(
          new Request(`${authBaseUrl()}/api/auth/passwordless`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ email }),
          }),
        ),
      );
      expect(res.status).toBe(200);
      const code = log.match(/One-time code: (\d{6})/)?.[1];
      expect(code).toBeTruthy();
      const verifyRes = await callAuth("POST", "/sign-in/email-otp", {
        body: { email, otp: code! },
      });
      expect(verifyRes.status).toBe(200);
      expect((await pool.query("select id from users where email = $1", [email])).rowCount).toBe(1);
    });
  });

  it("supports password reset links with valid, consumed, expired and unknown states", async () => {
    const account = await createTempAccount({ password: "OldPassword123!" });
    const newPassword = "NewPassword456!";

    const { result: requestRes, log } = await captureLogs(() =>
      callAuth("POST", "/request-password-reset", {
        body: { email: account.email, redirectTo: "/reset-password" },
      }),
    );
    const requestText = await requestRes.text();
    expect(requestRes.status).toBe(200);
    expect(JSON.parse(requestText)).toMatchObject({ status: true });
    const resetMatch = log.match(/https?:\/\/\S+\/reset-password\?token=([A-Za-z0-9_-]+)/);
    expect(resetMatch?.[0]).toBeTruthy();
    const resetToken = resetMatch![1];
    createdVerificationIdentifiers.add(`reset-password:${resetToken}`);
    expect(requestText).not.toContain(resetToken);
    expect(await getPasswordResetTokenState(resetToken)).toBe("valid");

    const oldLogin = await callAuth("POST", "/sign-in/email", {
      body: { email: account.email, password: account.password },
    });
    expect(oldLogin.status).toBe(200);

    const resetRes = await callAuth("POST", "/reset-password", {
      body: { token: resetToken, newPassword },
    });
    expect(resetRes.status).toBe(200);
    await expect(resetRes.json()).resolves.toMatchObject({ status: true });
    expect(await getPasswordResetTokenState(resetToken)).toBe("invalid");

    const reuseRes = await callAuth("POST", "/reset-password", {
      body: { token: resetToken, newPassword: "AnotherPassword789!" },
    });
    expect(reuseRes.status).toBe(400);
    await expect(reuseRes.json()).resolves.toMatchObject({ code: "INVALID_TOKEN" });

    const oldPasswordRes = await callAuth("POST", "/sign-in/email", {
      body: { email: account.email, password: account.password },
    });
    expect(oldPasswordRes.status).toBeGreaterThanOrEqual(400);

    const newLogin = await callAuth("POST", "/sign-in/email", {
      body: { email: account.email, password: newPassword },
    });
    expect(newLogin.status).toBe(200);
    const cookie = cookieHeaderFrom(newLogin);
    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(session?.user.email).toBe(account.email);

    const expiredToken = `expired-${unique("reset")}`;
    createdVerificationIdentifiers.add(`reset-password:${expiredToken}`);
    await pool.query(
      `insert into verifications (id, identifier, value, expires_at, created_at, updated_at)
       values ($1, $2, $3, now() - interval '1 hour', now(), now())`,
      [`ver-${unique("reset")}`, `reset-password:${expiredToken}`, account.userId],
    );
    expect(await getPasswordResetTokenState(expiredToken)).toBe("expired");
    const expiredStatusRes = await resetStatusGet(
      new Request(`${authBaseUrl()}/api/auth/reset-password-status?token=${expiredToken}`),
    );
    expect(expiredStatusRes.status).toBe(200);
    await expect(expiredStatusRes.json()).resolves.toEqual({ state: "expired" });

    const expiredRes = await callAuth("POST", "/reset-password", {
      body: { token: expiredToken, newPassword: "ExpiredPass123!" },
    });
    expect(expiredRes.status).toBe(400);
    await expect(expiredRes.json()).resolves.toMatchObject({ code: "INVALID_TOKEN" });

    const invalidStatusRes = await resetStatusGet(
      new Request(`${authBaseUrl()}/api/auth/reset-password-status?token=not-real`),
    );
    expect(invalidStatusRes.status).toBe(200);
    await expect(invalidStatusRes.json()).resolves.toEqual({ state: "invalid" });

    const unknownEmail = `${unique("no-reset")}@example.local`;
    createdUserEmails.add(unknownEmail);
    const { result: unknownRes, log: unknownLog } = await captureLogs(() =>
      callAuth("POST", "/request-password-reset", {
        body: { email: unknownEmail, redirectTo: "/reset-password" },
      }),
    );
    expect(unknownRes.status).toBe(200);
    expect(unknownLog).toBe("");
  });

  it("wires passkey plugin, schema, options and account management endpoints", async () => {
    const pluginIds = (auth.options.plugins ?? []).map((plugin) => plugin.id);
    expect(pluginIds).toEqual(expect.arrayContaining(["magic-link", "email-otp", "passkey"]));

    const columns = await pool.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'passkeys'",
    );
    const columnNames = new Set(columns.rows.map((row) => row.column_name));
    for (const expected of [
      "id",
      "name",
      "public_key",
      "user_id",
      "credential_id",
      "counter",
      "device_type",
      "backed_up",
      "transports",
      "created_at",
      "aaguid",
    ]) {
      expect(columnNames.has(expected)).toBe(true);
    }

    const optionsRes = await callAuth("GET", "/passkey/generate-authenticate-options");
    expect(optionsRes.status).toBe(200);
    const optionsBody = (await optionsRes.json()) as {
      challenge?: string;
      rpId?: string;
      allowCredentials?: unknown[];
    };
    expect(typeof optionsBody.challenge).toBe("string");
    expect(optionsBody.rpId).toBe(new URL(env.APP_URL).hostname);
    expect(
      optionsBody.allowCredentials === undefined || Array.isArray(optionsBody.allowCredentials),
    ).toBe(true);

    const unauthList = await callAuth("GET", "/passkey/list-user-passkeys");
    expect(unauthList.status).toBe(401);

    const account = await createTempAccount();
    const loginRes = await callAuth("POST", "/sign-in/email", {
      body: { email: account.email, password: account.password },
    });
    expect(loginRes.status).toBe(200);
    const cookie = cookieHeaderFrom(loginRes);

    const passkeyId = `pk-${unique("passkey")}`;
    createdPasskeyIds.add(passkeyId);
    await pool.query(
      `insert into passkeys (id, name, public_key, user_id, credential_id, counter, device_type, backed_up, transports, created_at)
       values ($1, $2, $3, $4, $5, 0, 'singleDevice', false, 'internal', now())`,
      [passkeyId, "Test Touch ID", "cHVibGljLWtleQ==", account.userId, `cred-${unique("pk")}`],
    );

    const listRes = await callAuth("GET", "/passkey/list-user-passkeys", {
      headers: { cookie },
    });
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as Array<{ id: string; name?: string }>;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: passkeyId, name: "Test Touch ID" });

    const renameRes = await callAuth("POST", "/passkey/update-passkey", {
      headers: { cookie },
      body: { id: passkeyId, name: "Renamed Passkey" },
    });
    expect(renameRes.status).toBe(200);
    const renamedRow = await pool.query<{ name: string }>(
      "select name from passkeys where id = $1",
      [passkeyId],
    );
    expect(renamedRow.rows[0]?.name).toBe("Renamed Passkey");

    const deleteRes = await callAuth("POST", "/passkey/delete-passkey", {
      headers: { cookie },
      body: { id: passkeyId },
    });
    expect(deleteRes.status).toBe(200);
    const deletedRow = await pool.query("select id from passkeys where id = $1", [passkeyId]);
    expect(deletedRow.rowCount).toBe(0);
    createdPasskeyIds.delete(passkeyId);
  });

  it("gates Google OAuth on env, enforces signup lock and rejects disabled provider sign-in", async () => {
    const unknownEmail = `${unique("google")}@example.local`;
    createdUserEmails.add(unknownEmail);
    const workspace = await pool.query<{ id: string }>("select id from workspaces limit 1");
    expect(workspace.rows[0]?.id).toBeTruthy();
    const invitationId = `inv-${unique("google")}`;
    createdInvitationIds.add(invitationId);
    await pool.query(
      `insert into invitations (id, workspace_id, email, role, token, expires_at, created_at)
       values ($1, $2, $3, 'member', $4, now() + interval '1 hour', now())`,
      [invitationId, workspace.rows[0]!.id, unknownEmail, unique("invite-token")],
    );

    expect(getGoogleProviderConfig({} as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(
      getGoogleProviderConfig({ GOOGLE_CLIENT_ID: "client-id" } as unknown as NodeJS.ProcessEnv),
    ).toBeNull();
    expect(
      getGoogleProviderConfig({ GOOGLE_CLIENT_SECRET: "secret" } as unknown as NodeJS.ProcessEnv),
    ).toBeNull();
    expect(
      getGoogleProviderConfig({
        GOOGLE_CLIENT_ID: " client-id ",
        GOOGLE_CLIENT_SECRET: " secret ",
      } as unknown as NodeJS.ProcessEnv),
    ).toEqual({ clientId: "client-id", clientSecret: "secret" });

    const noGoogle = buildAuthOptions({
      APP_URL: "http://localhost:3000",
      NODE_ENV: "test",
      BETTER_AUTH_SECRET: "test-secret-123456789012345678901234",
    } as NodeJS.ProcessEnv);
    expect(noGoogle.socialProviders).toBeUndefined();

    const withGoogle = buildAuthOptions({
      APP_URL: "https://homeserver.tail07d4a6.ts.net",
      NODE_ENV: "production",
      BETTER_AUTH_SECRET: "test-secret-123456789012345678901234",
      GOOGLE_CLIENT_ID: "google-id",
      GOOGLE_CLIENT_SECRET: "google-secret",
      AUTH_TRUSTED_ORIGINS:
        "https://openeden.example.com, https://homeserver.tail07d4a6.ts.net/ invalid-origin",
    } as NodeJS.ProcessEnv);
    expect(withGoogle.socialProviders).toEqual({
      google: { clientId: "google-id", clientSecret: "google-secret" },
    });
    expect(withGoogle.trustedOrigins).toEqual([
      "https://homeserver.tail07d4a6.ts.net",
      "https://openeden.example.com",
    ]);
    expect(withGoogle.advanced.defaultCookieAttributes).toEqual({
      sameSite: "lax",
      secure: true,
      httpOnly: true,
      path: "/",
    });
    expect(withGoogle.session).toMatchObject({
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
    });

    const devOptions = buildAuthOptions({
      APP_URL: "http://localhost:3000",
      NODE_ENV: "development",
      BETTER_AUTH_SECRET: "test-secret-123456789012345678901234",
    } as NodeJS.ProcessEnv);
    expect(devOptions.trustedOrigins).toEqual(
      expect.arrayContaining(["http://localhost:3000", "http://localhost:3200"]),
    );
    expect(devOptions.advanced.defaultCookieAttributes.secure).toBe(false);

    expect(resolveTrustedOrigins("https://homeserver.tail07d4a6.ts.net/", "", "production")).toEqual([
      "https://homeserver.tail07d4a6.ts.net",
    ]);
    expect(getCookieAttributes("https://openeden.example.com")).toEqual({
      sameSite: "lax",
      secure: true,
      httpOnly: true,
      path: "/",
    });
    expect(getCookieAttributes("http://localhost:3000").secure).toBe(false);

    expect(
      await validateProvisionedUser({
        user: { email: unknownEmail },
        source: { action: "create-user", method: "oauth" },
      }),
    ).toBeUndefined();
    expect(
      await validateProvisionedUser({
        user: { email: `${unique("google-unknown")}@example.local` },
        source: { action: "create-user", method: "oauth" },
      }),
    ).toMatchObject({ error: "SIGN_UP_DISABLED" });
    expect(
      await validateProvisionedUser({
        user: { email: "existing@example.local" },
        source: { action: "sign-in", method: "oauth" },
      }),
    ).toBeUndefined();

    const disabledGoogle = await withEnv(
      { GOOGLE_CLIENT_ID: undefined, GOOGLE_CLIENT_SECRET: undefined },
      async () => {
        const statusRes = await authStatusGet();
        const status = (await statusRes.json()) as { googleEnabled?: boolean };
        expect(status.googleEnabled).toBe(false);
        return callAuth("POST", "/sign-in/social", {
          body: { provider: "google", callbackURL: "/" },
        });
      },
    );
    expect(disabledGoogle.status).toBe(404);

    const publicStatusOff = getAuthPublicStatus({
      OPENEDEN_DEMO_MODE: "0",
      NODE_ENV: "production",
      APP_URL: "https://openeden.example.com",
    } as NodeJS.ProcessEnv);
    expect(publicStatusOff.demoMode).toBe(false);
    expect(publicStatusOff.demoHint).toBeNull();
    expect(publicStatusOff.googleEnabled).toBe(false);

    const publicStatusOn = getAuthPublicStatus({
      OPENEDEN_DEMO_MODE: "1",
      NODE_ENV: "development",
      APP_URL: "http://localhost:3000",
      GOOGLE_CLIENT_ID: "id",
      GOOGLE_CLIENT_SECRET: "secret",
      SEED_ADMIN_EMAIL: "demo@example.com",
      SEED_ADMIN_PASSWORD: "demo-pass",
    } as NodeJS.ProcessEnv);
    expect(publicStatusOn).toMatchObject({
      demoMode: true,
      demoHint: { email: "demo@example.com", password: "demo-pass" },
      googleEnabled: true,
      emailDelivery: "dev-log",
    });

    const statusRouteRes = await authStatusGet();
    const statusText = await statusRouteRes.text();
    expect(statusText).not.toContain("BETTER_AUTH_SECRET");
    expect(statusText).not.toContain("RESEND_API_KEY");
    expect(statusText).not.toContain("SMTP_PASS");
    expect(statusText).not.toContain("GOOGLE_CLIENT_SECRET");
  });

  it("provides clear auth error copy for wrong code, expired link, missing mail config and disallowed accounts", () => {
    expect(describeAuthError("INVALID_OTP")).toMatch(/code is incorrect or has expired/i);
    expect(describeAuthError("INVALID_TOKEN")).toMatch(/invalid or has expired/i);
    expect(describeAuthError("EMAIL_NOT_CONFIGURED")).toMatch(/Email delivery isn't configured/i);
    expect(describeAuthError("ACCOUNT_NOT_ALLOWED")).toMatch(/isn't allowed to sign in/i);
    expect(describeAuthError("SIGN_UP_DISABLED")).toMatch(/isn't allowed to sign in/i);
    expect(describeAuthError("SOMETHING_ELSE", "Custom message")).toBe("Custom message");
  });
});
