import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { pool } from "@/lib/db";
import { env } from "@/lib/env";
import { decryptSecret } from "@/lib/crypto";
import type { ActiveContext } from "@/server/auth/helpers";
import type { ScrapeRunQueueMessage } from "@/server/scraping/run-service";

interface FakeCtx {
  user: { id: string; name: string; email: string; role: string };
  workspace: {
    id: string;
    name: string;
    slug: string;
    onboardingComplete: boolean;
    settings: Record<string, unknown>;
  };
  instance: Record<string, unknown>;
}

const auth = vi.hoisted(() => ({ ctx: null as FakeCtx | null }));

vi.mock("@/server/auth/helpers", () => ({
  getActiveContext: async () => auth.ctx,
  requireActiveContext: async () => auth.ctx,
}));

import { POST as apifyTestRoute } from "@/app/api/apify/test/route";
import {
  GET as onboardingGetRoute,
  PATCH as onboardingPatchRoute,
} from "@/app/api/onboarding/route";
import { POST as connectionRoute } from "@/app/api/onboarding/connection/route";
import { POST as finishRoute } from "@/app/api/onboarding/finish/route";
import { POST as skipRoute } from "@/app/api/onboarding/skip/route";
import { GET as libraryRoute } from "@/app/api/onboarding/library/route";
import { testApifyToken } from "@/server/onboarding/apify";
import { listOnboardingLibrary } from "@/server/onboarding/library";
import { OnboardingError } from "@/server/onboarding/errors";
import {
  finishOnboarding,
  getOnboardingBootstrap,
  saveOnboardingConnection,
  saveOnboardingDraft,
} from "@/server/onboarding/service";

interface TempFixture {
  suffix: string;
  userId: string;
  workspaceId: string;
  connectionId: string;
  handle: string;
  creatorId: string;
  accountId: string;
  addedHandle: string;
  tempLibraryId: string;
  tempLibraryHandle: string;
  ctx: ActiveContext;
  cleanup: () => Promise<void>;
}

function jsonRequest(url: string, method: string, body: unknown): Request {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function createFixture(_label: string): Promise<TempFixture> {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 8);
  const userId = `usr-onb-${suffix}`;
  const workspaceId = `ws-onb-${suffix}`;
  const connectionId = `conn-onb-${suffix}`;
  const handle = `tx${suffix}`;
  const addedHandle = `ad${suffix}`;
  const creatorId = `cr-${handle}`;
  const accountId = `acc-x-${handle}`;
  const tempLibraryId = `libtest-${suffix}`;
  const tempLibraryHandle = `testlib.${suffix}`;
  const tempLibraryCreatorHandle = `${tempLibraryHandle}-linkedin`;

  await pool.query(
    `insert into users (id, name, email, email_verified, role, created_at, updated_at)
     values ($1, 'Onboarding Test', $2, true, 'admin', now(), now())`,
    [userId, `${userId}@example.local`],
  );
  await pool.query(
    `insert into workspaces (id, name, slug, owner_id, onboarding_complete, created_at, updated_at)
     values ($1, $2, $3, $4, false, now(), now())`,
    [workspaceId, `Onboarding Test ${suffix}`, `ws-onb-${suffix}`, userId],
  );
  await pool.query(
    `insert into workspace_members (id, workspace_id, user_id, role, created_at)
     values ($1, $2, $3, 'owner', now())`,
    [`mem-onb-${suffix}`, workspaceId, userId],
  );
  await pool.query(
    `insert into workspace_settings
       (workspace_id, timezone, daily_time, max_posts_per_run, budget_cap_usd, demo_mode,
        contributor_opt_in, actor_choices, created_at, updated_at)
     values ($1, 'Asia/Kolkata', '06:00', 200, '5', true, false, '{}'::jsonb, now(), now())`,
    [workspaceId],
  );
  await pool.query(
    `insert into provider_connections
       (id, workspace_id, provider, label, status, last4, key_version, budget_cap_usd,
        actor_config, created_at, updated_at)
     values ($1, $2, 'apify', 'Apify Test', 'demo', null, 1, '5', '{}'::jsonb, now(), now())`,
    [connectionId, workspaceId],
  );
  await pool.query(
    `insert into creators (id, name, handle, bio, avatar_url, type, origin, created_at, updated_at)
     values ($1, 'Temp X Creator', $2, '', null, 'Founder', 'local', now(), now())`,
    [creatorId, handle],
  );
  await pool.query(
    `insert into creator_platform_accounts
       (id, creator_id, platform, platform_user_id, handle, followers, posts_count, enabled,
        created_at, updated_at)
     values ($1, $2, 'x', $3, $3, 1000, 10, true, now(), now())`,
    [accountId, creatorId, handle],
  );
  await pool.query(
    `insert into library_creators
       (id, platform, handle, name, avatar_url, followers, public_post_count,
        contributor_count, actor, last_contributed_at, created_at)
     values ($1, 'linkedin', $2, $3, null, 1234, 56, 2,
             'harvestapi/linkedin-profile-posts', now() - interval '2 hours', now())`,
    [tempLibraryId, tempLibraryHandle, `Test Lib ${suffix}`],
  );

  const ctx = {
    user: {
      id: userId,
      name: "Onboarding Test",
      email: `${userId}@example.local`,
      role: "admin",
    },
    workspace: {
      id: workspaceId,
      name: `Onboarding Test ${suffix}`,
      slug: `ws-onb-${suffix}`,
      onboardingComplete: false,
      settings: { demoMode: true },
    },
    instance: {},
  } as unknown as ActiveContext;

  const cleanup = async () => {
    const handles = [handle, addedHandle, tempLibraryHandle];
    const creatorHandles = [handle, addedHandle, tempLibraryCreatorHandle];
    await pool.query("delete from usage_events where workspace_id = $1", [workspaceId]);
    await pool.query("delete from scrape_runs where workspace_id = $1", [workspaceId]);
    await pool.query("delete from scrape_jobs where workspace_id = $1", [workspaceId]);
    await pool.query("delete from tracking_configs where workspace_id = $1", [workspaceId]);
    await pool.query("delete from provider_connections where workspace_id = $1", [workspaceId]);
    await pool.query("delete from workspace_members where workspace_id = $1", [workspaceId]);
    await pool.query("delete from workspace_settings where workspace_id = $1", [workspaceId]);
    await pool.query("delete from workspaces where id = $1", [workspaceId]);
    await pool.query("delete from users where id = $1", [userId]);
    await pool.query("delete from library_creators where id = $1", [tempLibraryId]);
    await pool.query("delete from creator_platform_accounts where handle = any($1::text[])", [
      handles,
    ]);
    await pool.query(
      "delete from creators where id = $1 or id = $2 or handle = any($3::text[])",
      [creatorId, `cr-${tempLibraryId}`, creatorHandles],
    );
  };

  return {
    suffix,
    userId,
    workspaceId,
    connectionId,
    handle,
    creatorId,
    accountId,
    addedHandle,
    tempLibraryId,
    tempLibraryHandle,
    ctx,
    cleanup,
  };
}

async function withFixture(label: string, fn: (fx: TempFixture) => Promise<void>) {
  const fx = await createFixture(label);
  try {
    await fn(fx);
  } finally {
    auth.ctx = null;
    await fx.cleanup();
  }
}

afterEach(() => {
  auth.ctx = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterAll(async () => {
  try {
    await pool.end();
  } catch {
    // ignore
  }
});

describe("Apify token test (BYO key)", () => {
  it("returns demo success offline for demo-prefixed tokens without calling fetch", async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("network must not be called in demo mode");
    });
    const result = await testApifyToken({
      token: "apify_api_demo_abcdef123456",
      envDemo: false,
      workspaceDemo: false,
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      ok: true,
      mode: "demo",
      last4: "3456",
      accountLabel: "demo account",
    });
    expect(result.plan).toBeTruthy();
  });

  it("accepts short demo tokens in demo workspaces and rejects too-short tokens", async () => {
    const fetchSpy = vi.fn();
    const demoOk = await testApifyToken({
      token: "abc123",
      envDemo: true,
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });
    expect(demoOk.ok).toBe(true);
    expect(demoOk.mode).toBe("demo");
    expect(fetchSpy).not.toHaveBeenCalled();

    const tooShort = await testApifyToken({
      token: "abc",
      envDemo: true,
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });
    expect(tooShort.ok).toBe(false);
    expect(tooShort.error).toContain("6+");
  });

  it("live path handles fetch rejection without network and never leaks the token", async () => {
    const token = "apify_api_live1234567890";
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      throw new Error("network down");
    });
    const result = await testApifyToken({
      token,
      envDemo: false,
      workspaceDemo: false,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.apify.com/v2/users/me");
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${token}`);
    expect(result.ok).toBe(false);
    expect(result.mode).toBe("live");
    expect(result.last4).toBe("7890");
    expect(result.error).toContain("Could not reach Apify");
    expect(result.error).not.toContain(token);
  });

  it("live path parses Apify account + plan when fetch succeeds", async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ data: { username: "nadia", plan: { name: "Starter" } } }),
    }));
    const result = await testApifyToken({
      token: "apify_api_live1234567890",
      envDemo: false,
      workspaceDemo: false,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result).toMatchObject({
      ok: true,
      mode: "live",
      last4: "7890",
      accountLabel: "nadia",
      plan: "Starter plan",
    });
  });

  it("validates live token format on the server", async () => {
    const fetchImpl = vi.fn();
    const result = await testApifyToken({
      token: "not_an_apify_token",
      envDemo: false,
      workspaceDemo: false,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("apify_api_");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("serves POST /api/apify/test for demo tokens without network and 401 when signed out", async () => {
    auth.ctx = null;
    const unauth = await apifyTestRoute(
      jsonRequest("http://localhost/api/apify/test", "POST", { token: "apify_api_demo_abc123" }),
    );
    expect(unauth.status).toBe(401);
    await expect(unauth.json()).resolves.toEqual({ error: "Unauthorized" });

    await withFixture("apitest", async (fx) => {
      auth.ctx = fx.ctx as unknown as FakeCtx;
      const fetchSpy = vi.fn(() => {
        throw new Error("no network expected");
      });
      vi.stubGlobal("fetch", fetchSpy);
      const res = await apifyTestRoute(
        jsonRequest("http://localhost/api/apify/test", "POST", {
          token: "apify_api_demo_abc123",
        }),
      );
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        ok: boolean;
        mode: string;
        last4: string;
        accountLabel?: string;
      };
      expect(data.ok).toBe(true);
      expect(data.mode).toBe("demo");
      expect(data.last4).toBe("c123");
      expect(data.accountLabel).toBe("demo account");
      expect(fetchSpy).not.toHaveBeenCalled();

      const bad = await apifyTestRoute(
        jsonRequest("http://localhost/api/apify/test", "POST", { token: "abc" }),
      );
      expect(bad.status).toBe(200);
      const badData = (await bad.json()) as { ok: boolean; error?: string };
      expect(badData.ok).toBe(false);
      expect(badData.error).toContain("6+");
    });
  });
});

describe("onboarding draft and connection persistence", () => {
  it("persists draft fields, workspace profile and survives reload", async () => {
    await withFixture("draft", async (fx) => {
      auth.ctx = fx.ctx as unknown as FakeCtx;
      const res = await onboardingPatchRoute(
        jsonRequest("http://localhost/api/onboarding", "PATCH", {
          step: 2,
          workspaceName: "Onboard Draft Lab",
          role: "Marketer",
          goal: "Track competitors",
          budget: 9,
          platforms: { x: true, linkedin: true, instagram: false, youtube: false },
          selected: [fx.handle],
          addedHandles: [fx.addedHandle],
          libraryAdded: [fx.tempLibraryId],
          time: "07:00",
          maxPosts: 500,
          contribute: false,
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; draft: Record<string, unknown> };
      expect(body.ok).toBe(true);
      expect(body.draft.step).toBe(2);
      expect(body.draft.workspaceName).toBe("Onboard Draft Lab");

      const ws = await pool.query(
        "select name, role, goal, onboarding_complete from workspaces where id = $1",
        [fx.workspaceId],
      );
      expect(ws.rows[0]).toMatchObject({
        name: "Onboard Draft Lab",
        role: "Marketer",
        goal: "Track competitors",
        onboarding_complete: false,
      });

      const conn = await pool.query(
        "select actor_config from provider_connections where id = $1",
        [fx.connectionId],
      );
      const stored = conn.rows[0].actor_config as Record<string, Record<string, unknown>>;
      expect(stored._onboarding).toMatchObject({
        step: 2,
        workspaceName: "Onboard Draft Lab",
        selected: [fx.handle],
        addedHandles: [fx.addedHandle],
        libraryAdded: [fx.tempLibraryId],
        time: "07:00",
        maxPosts: 500,
        contribute: false,
      });

      const bootstrap = await getOnboardingBootstrap(fx.ctx, { replay: false });
      expect(bootstrap.draft.step).toBe(2);
      expect(bootstrap.draft.workspaceName).toBe("Onboard Draft Lab");
      expect(bootstrap.draft.role).toBe("Marketer");
      expect(bootstrap.draft.goal).toBe("Track competitors");
      expect(bootstrap.draft.budget).toBe(9);
      expect(bootstrap.draft.platforms).toEqual({
        x: true,
        linkedin: true,
        instagram: false,
        youtube: false,
        substack: true,
      });
      expect(bootstrap.draft.selected).toEqual([fx.handle]);
      expect(bootstrap.draft.addedHandles).toEqual([fx.addedHandle]);
      expect(bootstrap.draft.libraryAdded).toEqual([fx.tempLibraryId]);
      expect(bootstrap.draft.time).toBe("07:00");
      expect(bootstrap.draft.maxPosts).toBe(500);
      expect(bootstrap.draft.contribute).toBe(false);
      expect(bootstrap.xCreators.some((c) => c.handle === fx.handle)).toBe(true);
      expect(bootstrap.libraryIndex.some((l) => l.id === fx.tempLibraryId)).toBe(true);

      const getRes = await onboardingGetRoute(
        new Request("http://localhost/api/onboarding"),
      );
      expect(getRes.status).toBe(200);
      const getBody = (await getRes.json()) as { ok: boolean; draft: { step: number } };
      expect(getBody.ok).toBe(true);
      expect(getBody.draft.step).toBe(2);
    });
  });

  it("stores the token encrypted (AES-256-GCM) and never returns plaintext or ciphertext", async () => {
    await withFixture("crypto", async (fx) => {
      auth.ctx = fx.ctx as unknown as FakeCtx;
      const token = "apify_api_demo_encrypt1234";
      const res = await connectionRoute(
        jsonRequest("http://localhost/api/onboarding/connection", "POST", {
          token,
          budgetCapUsd: 12,
        }),
      );
      expect(res.status).toBe(200);
      const text = await res.text();
      const body = JSON.parse(text) as {
        ok: boolean;
        connection: { status: string; last4: string; maskedKey: string; hasKey: boolean };
        draft: { tokenTested: boolean; last4: string; budget: number };
      };
      expect(body.ok).toBe(true);
      expect(body.connection).toMatchObject({
        status: "demo",
        last4: "1234",
        hasKey: true,
      });
      expect(body.connection.maskedKey).toContain("1234");
      expect(body.draft.tokenTested).toBe(true);
      expect(body.draft.last4).toBe("1234");
      expect(text).not.toContain(token);

      const rowRes = await pool.query(
        `select secret_ciphertext, key_version, last4, status, tested_at, budget_cap_usd
           from provider_connections where id = $1`,
        [fx.connectionId],
      );
      const row = rowRes.rows[0];
      expect(row.secret_ciphertext).toBeTruthy();
      expect(row.secret_ciphertext).not.toContain(token);
      expect(row.last4).toBe("1234");
      expect(row.status).toBe("demo");
      expect(row.key_version).toBe(1);
      expect(row.tested_at).not.toBeNull();
      expect(Number(row.budget_cap_usd)).toBe(12);
      expect(text).not.toContain(row.secret_ciphertext);

      const decrypted = decryptSecret(row.secret_ciphertext, {
        workspaceId: fx.workspaceId,
        connectionId: fx.connectionId,
        provider: "apify",
        masterKey: env.OPENEDEN_MASTER_KEY,
      });
      expect(decrypted).toBe(token);

      const settingsRes = await pool.query(
        "select budget_cap_usd from workspace_settings where workspace_id = $1",
        [fx.workspaceId],
      );
      expect(Number(settingsRes.rows[0].budget_cap_usd)).toBe(12);

      const stored = await pool.query(
        "select actor_config from provider_connections where id = $1",
        [fx.connectionId],
      );
      const draft = (stored.rows[0].actor_config as Record<string, Record<string, unknown>>)
        ._onboarding;
      expect(draft).toMatchObject({
        tokenTested: true,
        last4: "1234",
        connectionMode: "demo",
        budget: 12,
      });
      expect(JSON.stringify(draft)).not.toContain(token);
    });
  });

  it("skip and reset update draft state without deleting a stored key", async () => {
    await withFixture("skipreset", async (fx) => {
      const token = "apify_api_demo_skipreset99";
      await saveOnboardingConnection(fx.ctx, { token, budgetCapUsd: 6 });
      const skipped = await saveOnboardingConnection(fx.ctx, { action: "skip" });
      expect(skipped.draft.tokenSkipped).toBe(true);
      expect(skipped.draft.tokenTested).toBe(false);
      const afterSkip = await pool.query(
        "select secret_ciphertext from provider_connections where id = $1",
        [fx.connectionId],
      );
      expect(afterSkip.rows[0].secret_ciphertext).toBeTruthy();

      const reset = await saveOnboardingConnection(fx.ctx, { action: "reset" });
      expect(reset.draft.tokenTested).toBe(false);
      expect(reset.draft.tokenSkipped).toBe(false);
      expect(reset.draft.last4).toBeNull();
      const afterReset = await pool.query(
        "select secret_ciphertext from provider_connections where id = $1",
        [fx.connectionId],
      );
      expect(afterReset.rows[0].secret_ciphertext).toBeTruthy();
    });
  });
});

describe("OpenEden Library endpoint (LUK-45)", () => {
  it("searches and filters seeded library_creators rows", async () => {
    await withFixture("libapi", async (fx) => {
      auth.ctx = fx.ctx as unknown as FakeCtx;
      const res = await libraryRoute(
        new Request("http://localhost/api/onboarding/library?q=maya&platform=linkedin"),
      );
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        creators: {
          id: string;
          name: string;
          platform: string;
          handle: string;
          followers: number;
          publicPostCount: number;
          contributorCount: number;
          actor: string | null;
          updatedAt: string;
        }[];
      };
      expect(data.creators.length).toBeGreaterThanOrEqual(1);
      const maya = data.creators.find((item) => item.id === "lib-1");
      expect(maya).toMatchObject({
        id: "lib-1",
        name: "Maya Chen",
        platform: "linkedin",
        handle: "maya-chen-gtm",
        followers: 28400,
        publicPostCount: 312,
        contributorCount: 12,
        actor: "harvestapi/linkedin-profile-posts",
      });
      expect(Number.isNaN(new Date(maya!.updatedAt).getTime())).toBe(false);

      const instagram = await listOnboardingLibrary({ platform: "instagram" });
      expect(instagram.creators.length).toBeGreaterThanOrEqual(2);
      expect(instagram.creators.every((item) => item.platform === "instagram")).toBe(true);

      const none = await listOnboardingLibrary({ q: "zzzz-no-such-creator" });
      expect(none.creators).toEqual([]);

      const invalid = await libraryRoute(
        new Request("http://localhost/api/onboarding/library?platform=tiktok"),
      );
      expect(invalid.status).toBe(400);
    });
  });

  it("returns 401 JSON when unauthenticated", async () => {
    auth.ctx = null;
    const res = await libraryRoute(new Request("http://localhost/api/onboarding/library"));
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ error: "Unauthorized" });
  });
});

describe("finish onboarding", () => {
  it("rejects finishing without a tested key or explicit skip", async () => {
    await withFixture("notready", async (fx) => {
      await saveOnboardingDraft(fx.ctx, {
        step: 4,
        workspaceName: "No Key Lab",
        role: "Founder / GTM",
        goal: "Find outlier posts",
      });
      await expect(finishOnboarding(fx.ctx, { replay: false })).rejects.toBeInstanceOf(
        OnboardingError,
      );
      try {
        await finishOnboarding(fx.ctx, { replay: false });
      } catch (err) {
        expect((err as OnboardingError).status).toBe(422);
        expect((err as Error).message).toContain("Test your key");
      }
      const ws = await pool.query(
        "select onboarding_complete from workspaces where id = $1",
        [fx.workspaceId],
      );
      expect(ws.rows[0].onboarding_complete).toBe(false);
      const runs = await pool.query("select count(*)::int as n from scrape_runs where workspace_id = $1", [
        fx.workspaceId,
      ]);
      expect(runs.rows[0].n).toBe(0);
    });
  });

  it("persists settings, encrypted key, creators, library origin and queues the first run", async () => {
    await withFixture("finish", async (fx) => {
      auth.ctx = fx.ctx as unknown as FakeCtx;
      const token = "apify_api_demo_finishkey1234";

      const patchRes = await onboardingPatchRoute(
        jsonRequest("http://localhost/api/onboarding", "PATCH", {
          step: 4,
          workspaceName: "Onboard Finish Lab",
          role: "Marketer",
          goal: "Track competitors",
          budget: 9,
          platforms: { x: true, linkedin: true, instagram: false, youtube: false },
          selected: [fx.handle],
          addedHandles: [fx.addedHandle],
          libraryAdded: [fx.tempLibraryId],
          time: "07:00",
          maxPosts: 500,
          contribute: false,
        }),
      );
      expect(patchRes.status).toBe(200);

      const connRes = await connectionRoute(
        jsonRequest("http://localhost/api/onboarding/connection", "POST", {
          token,
          budgetCapUsd: 9,
        }),
      );
      expect(connRes.status).toBe(200);

      const bootBefore = await getOnboardingBootstrap(fx.ctx, { replay: false });
      expect(bootBefore.draft.tokenTested).toBe(true);
      expect(bootBefore.draft.last4).toBe("1234");

      const enqueued: ScrapeRunQueueMessage[] = [];
      const result = await finishOnboarding(
        fx.ctx,
        { replay: false },
        {
          enqueueJob: async (data) => {
            enqueued.push(data);
            return "boss-test-job";
          },
        },
      );
      expect(result.ok).toBe(true);
      expect(result.redirectTo).toBe("/scraping");
      expect(result.runId).toBeTruthy();
      expect(enqueued).toHaveLength(1);
      expect(enqueued[0]).toEqual({
        workspaceId: fx.workspaceId,
        runId: result.runId,
        requestedBy: fx.userId,
      });

      const ws = await pool.query(
        "select name, role, goal, onboarding_complete from workspaces where id = $1",
        [fx.workspaceId],
      );
      expect(ws.rows[0]).toEqual({
        name: "Onboard Finish Lab",
        role: "Marketer",
        goal: "Track competitors",
        onboarding_complete: true,
      });

      const settings = await pool.query(
        `select daily_time, max_posts_per_run, budget_cap_usd, contributor_opt_in,
                actor_choices, timezone
           from workspace_settings where workspace_id = $1`,
        [fx.workspaceId],
      );
      expect(settings.rows[0]).toMatchObject({
        daily_time: "07:00",
        max_posts_per_run: 500,
        contributor_opt_in: false,
        timezone: "Asia/Kolkata",
      });
      expect(Number(settings.rows[0].budget_cap_usd)).toBe(9);
      const actorChoices = settings.rows[0].actor_choices as Record<
        string,
        { enabled?: boolean }
      >;
      expect(actorChoices.x?.enabled).toBe(true);
      expect(actorChoices.linkedin?.enabled).toBe(true);
      expect(actorChoices.instagram?.enabled).toBe(false);
      expect(actorChoices.youtube?.enabled).toBe(false);

      const connection = await pool.query(
        "select secret_ciphertext, actor_config, status, last4, budget_cap_usd from provider_connections where id = $1",
        [fx.connectionId],
      );
      expect(connection.rows[0].secret_ciphertext).toBeTruthy();
      expect(connection.rows[0].secret_ciphertext).not.toContain(token);
      expect(connection.rows[0].status).toBe("demo");
      expect(connection.rows[0].last4).toBe("1234");
      expect(Number(connection.rows[0].budget_cap_usd)).toBe(9);
      const actorConfig = connection.rows[0].actor_config as Record<string, unknown>;
      expect(actorConfig._onboarding).toBeUndefined();

      const configRes = await pool.query(
        `select tc.id, tc.enabled, tc.platform, tc.max_items, tc.actor, tc.target_handle,
                a.handle as account_handle, a.enabled as account_enabled,
                c.origin as creator_origin, c.name as creator_name
           from tracking_configs tc
           join creator_platform_accounts a on a.id = tc.account_id
           join creators c on c.id = a.creator_id
          where tc.workspace_id = $1
          order by tc.platform, tc.target_handle`,
        [fx.workspaceId],
      );
      expect(configRes.rows).toHaveLength(3);
      const byHandle = new Map(
        configRes.rows.map((row) => [String(row.account_handle), row] as const),
      );

      const xConfig = byHandle.get(fx.handle);
      expect(xConfig).toMatchObject({
        platform: "x",
        enabled: true,
        max_items: 500,
        actor: "altimis/scweet",
        account_enabled: true,
      });

      const addedConfig = byHandle.get(fx.addedHandle);
      expect(addedConfig).toMatchObject({
        platform: "x",
        enabled: true,
        max_items: 500,
        account_handle: fx.addedHandle,
      });

      const libConfig = byHandle.get(fx.tempLibraryHandle);
      expect(libConfig).toMatchObject({
        platform: "linkedin",
        enabled: true,
        max_items: 500,
        account_enabled: true,
        creator_origin: "library",
        creator_name: `Test Lib ${fx.suffix}`,
      });

      const libCreator = await pool.query(
        "select id, name, handle, origin from creators where id = $1",
        [`cr-${fx.tempLibraryId}`],
      );
      expect(libCreator.rows[0]).toMatchObject({
        id: `cr-${fx.tempLibraryId}`,
        name: `Test Lib ${fx.suffix}`,
        handle: `${fx.tempLibraryHandle}-linkedin`,
        origin: "library",
      });

      const libAccount = await pool.query(
        "select platform, handle, followers, posts_count, enabled from creator_platform_accounts where platform = 'linkedin' and handle = $1",
        [fx.tempLibraryHandle],
      );
      expect(libAccount.rows[0]).toMatchObject({
        platform: "linkedin",
        handle: fx.tempLibraryHandle,
        followers: 1234,
        posts_count: 56,
        enabled: true,
      });

      const addedCreator = await pool.query(
        `select c.origin, a.enabled, a.platform
           from creator_platform_accounts a
           join creators c on c.id = a.creator_id
          where a.platform = 'x' and a.handle = $1`,
        [fx.addedHandle],
      );
      expect(addedCreator.rows[0]).toMatchObject({
        origin: "local",
        enabled: true,
        platform: "x",
      });

      const runRes = await pool.query(
        `select id, workspace_id, trigger, status, creators
           from scrape_runs where id = $1`,
        [result.runId],
      );
      expect(runRes.rows[0]).toMatchObject({
        id: result.runId,
        workspace_id: fx.workspaceId,
        trigger: "onboarding",
        status: "queued",
        creators: 3,
      });

      const jobRes = await pool.query(
        `select workspace_id, trigger, status, boss_job_id
           from scrape_jobs where workspace_id = $1`,
        [fx.workspaceId],
      );
      expect(jobRes.rows[0]).toEqual({
        workspace_id: fx.workspaceId,
        trigger: "onboarding",
        status: "queued",
        boss_job_id: "boss-test-job",
      });

      const replayBootstrap = await getOnboardingBootstrap(fx.ctx, { replay: true });
      expect(replayBootstrap.draft.workspaceName).toBe("Onboard Finish Lab");
      expect(replayBootstrap.draft.role).toBe("Marketer");
      expect(replayBootstrap.draft.goal).toBe("Track competitors");
      expect(replayBootstrap.draft.time).toBe("07:00");
      expect(replayBootstrap.draft.maxPosts).toBe(500);
      expect(replayBootstrap.draft.budget).toBe(9);
      expect(replayBootstrap.draft.contribute).toBe(false);
      expect(replayBootstrap.draft.platforms).toEqual({
        x: true,
        linkedin: true,
        instagram: false,
        youtube: false,
        substack: true,
      });
      expect(replayBootstrap.draft.tokenTested).toBe(true);
      expect(replayBootstrap.draft.last4).toBe("1234");
      expect(replayBootstrap.draft.selected).toEqual(
        expect.arrayContaining([fx.handle, fx.addedHandle]),
      );
      expect(replayBootstrap.draft.libraryAdded).toEqual([fx.tempLibraryId]);

      const finishAgain = await finishOnboarding(
        fx.ctx,
        { replay: false },
        { enqueueJob: async () => "unused" },
      ).catch((err: unknown) => err);
      expect(finishAgain).toBeInstanceOf(OnboardingError);
      expect((finishAgain as OnboardingError).status).toBe(409);
    });
  });

  it("can finish after skipping the Apify key and creates a pending run", async () => {
    await withFixture("finishskip", async (fx) => {
      await saveOnboardingDraft(fx.ctx, {
        step: 4,
        workspaceName: "Skipped Key Lab",
        role: "Engineer",
        goal: "Source content ideas",
        budget: 5,
        platforms: { x: true, linkedin: false, instagram: false, youtube: false },
        selected: [fx.handle],
        addedHandles: [],
        libraryAdded: [],
        time: "06:00",
        maxPosts: 200,
        contribute: true,
      });
      const skipped = await saveOnboardingConnection(fx.ctx, { action: "skip" });
      expect(skipped.draft.tokenSkipped).toBe(true);

      const enqueued: ScrapeRunQueueMessage[] = [];
      const result = await finishOnboarding(
        fx.ctx,
        { replay: false },
        {
          enqueueJob: async (data) => {
            enqueued.push(data);
            return "boss-skip-job";
          },
        },
      );
      expect(result.ok).toBe(true);
      expect(result.runId).toBeTruthy();
      expect(enqueued).toHaveLength(1);

      const ws = await pool.query(
        "select onboarding_complete, name, role, goal from workspaces where id = $1",
        [fx.workspaceId],
      );
      expect(ws.rows[0]).toEqual({
        onboarding_complete: true,
        name: "Skipped Key Lab",
        role: "Engineer",
        goal: "Source content ideas",
      });

      const conn = await pool.query(
        "select secret_ciphertext, status from provider_connections where id = $1",
        [fx.connectionId],
      );
      expect(conn.rows[0].secret_ciphertext).toBeNull();

      const configs = await pool.query(
        "select count(*)::int as n from tracking_configs where workspace_id = $1",
        [fx.workspaceId],
      );
      expect(configs.rows[0].n).toBe(1);

      const run = await pool.query(
        "select trigger, status from scrape_runs where id = $1",
        [result.runId],
      );
      expect(run.rows[0]).toEqual({ trigger: "onboarding", status: "queued" });
    });
  });

  it("skip-to-app marks onboarding complete without wiping existing settings", async () => {
    await withFixture("skipapp", async (fx) => {
      const before = await pool.query(
        "select daily_time, max_posts_per_run, budget_cap_usd, contributor_opt_in from workspace_settings where workspace_id = $1",
        [fx.workspaceId],
      );
      await saveOnboardingDraft(fx.ctx, {
        workspaceName: "Skipped Onboarding Lab",
        role: "Investor / VC",
        goal: "Grow my own account",
        step: 2,
      });
      auth.ctx = fx.ctx as unknown as FakeCtx;
      const res = await skipRoute();
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toEqual({ ok: true, redirectTo: "/discover" });

      const ws = await pool.query(
        "select onboarding_complete, name, role, goal from workspaces where id = $1",
        [fx.workspaceId],
      );
      expect(ws.rows[0]).toEqual({
        onboarding_complete: true,
        name: "Skipped Onboarding Lab",
        role: "Investor / VC",
        goal: "Grow my own account",
      });

      const after = await pool.query(
        "select daily_time, max_posts_per_run, budget_cap_usd, contributor_opt_in from workspace_settings where workspace_id = $1",
        [fx.workspaceId],
      );
      expect(after.rows[0]).toEqual(before.rows[0]);
    });
  });
});

describe("onboarding API auth guards", () => {
  it("returns 401 JSON without an active context", async () => {
    auth.ctx = null;
    const responses = await Promise.all([
      onboardingGetRoute(new Request("http://localhost/api/onboarding")),
      onboardingPatchRoute(
        jsonRequest("http://localhost/api/onboarding", "PATCH", { step: 2 }),
      ),
      connectionRoute(
        jsonRequest("http://localhost/api/onboarding/connection", "POST", {
          token: "apify_api_demo_abc123",
        }),
      ),
      finishRoute(
        jsonRequest("http://localhost/api/onboarding/finish", "POST", { replay: false }),
      ),
      skipRoute(),
      libraryRoute(new Request("http://localhost/api/onboarding/library")),
      apifyTestRoute(
        jsonRequest("http://localhost/api/apify/test", "POST", {
          token: "apify_api_demo_abc123",
        }),
      ),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toEqual({ error: "Unauthorized" });
    }
  });
});
