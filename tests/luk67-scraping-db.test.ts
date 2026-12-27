import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "pg";

const envState = vi.hoisted(() => ({ demoMode: false }));
vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return { ...actual, isDemoMode: () => envState.demoMode };
});

import { env } from "@/lib/env";
import { pool } from "@/lib/db";
import { encryptSecret } from "@/lib/crypto";
import { MockApifyClient, type ApifyClient, type StartRunParams } from "@/lib/apify/client";
import { PLATFORMS } from "@/lib/adapters/registry";
import type { NormalizedDatasetItem } from "@/lib/adapters/types";
import { createCreatorForWorkspace } from "@/server/creators/service";
import { upsertNormalizedItems } from "@/server/scraping/post-upsert";
import { createRunForWorkspace, getRun } from "@/server/scraping/run-service";
import { processScrapeRun } from "@/server/jobs/scrape-processor";
import { BudgetCapError } from "@/server/scraping/errors";
import {
  fetchPostTranscript,
  TranscriptServiceError,
} from "@/server/youtube/transcripts";

let dbAvailable = false;
const probe = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 1500 });
try {
  await probe.connect();
  await probe.query("select newest_post_at from creator_platform_accounts limit 0");
  await probe.query("select skipped_duplicates from scrape_runs limit 0");
  await probe.query("select instagram_transcript_actor from workspace_settings limit 0");
  dbAvailable = true;
} catch {
  dbAvailable = false;
} finally {
  await probe.end().catch(() => {});
}

const suffix = randomUUID().slice(0, 8);
const prefix = `luk67-${suffix}`;
const cleanupWorkspaces = new Set<string>();
const cleanupUsers = new Set<string>();
const cleanupHandles = new Set<string>();

function item(input: {
  handle: string;
  platformPostId: string;
  url?: string | null;
  text?: string;
  postedAt: string;
  likes?: number;
  views?: number;
}): NormalizedDatasetItem {
  return {
    creator: {
      handle: input.handle,
      name: `Creator ${input.handle}`,
      bio: "bio",
      followers: 1000,
      profileUrl: `https://x.com/${input.handle}`,
      verified: false,
    },
    account: {
      platform: "x",
      handle: input.handle,
      platformUserId: input.handle,
      profileUrl: `https://x.com/${input.handle}`,
      followers: 1000,
      verified: false,
    },
    post: {
      platform: "x",
      platformPostId: input.platformPostId,
      url: input.url ?? `https://x.com/${input.handle}/status/${input.platformPostId}`,
      kind: "post",
      text: input.text ?? "Original text",
      postedAt: input.postedAt,
      views: input.views ?? 100,
      likes: input.likes ?? 10,
    },
    metrics: {
      views: input.views ?? 100,
      likes: input.likes ?? 10,
      replies: 1,
      comments: 1,
      reposts: 0,
      quotes: 0,
      bookmarks: 0,
      shares: 0,
      saves: 0,
    },
    warnings: [],
  };
}

async function upsert(items: NormalizedDatasetItem[], now: Date, runId: string) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const result = await upsertNormalizedItems(client, {
      workspaceId: `ws-${prefix}`,
      runId,
      items,
      now,
    });
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function insertWorkspace(input: {
  demoMode: boolean;
  apifyToken?: string;
  apifyCapUsd?: string;
}): Promise<{ workspaceId: string; userId: string }> {
  const idSuffix = randomUUID().slice(0, 8);
  const workspaceId = `ws-${prefix}-${idSuffix}`;
  const userId = `usr-${prefix}-${idSuffix}`;
  cleanupWorkspaces.add(workspaceId);
  cleanupUsers.add(userId);
  await pool.query(
    `insert into users (id, name, email, email_verified, role, created_at, updated_at)
     values ($1, 'LUK67 Test', $2, true, 'admin', now(), now())`,
    [userId, `${prefix}-${idSuffix}@openeden.test`],
  );
  await pool.query(
    `insert into workspaces (id, name, slug, owner_id, onboarding_complete, created_at, updated_at)
     values ($1, 'LUK67 Test', $2, $3, true, now(), now())`,
    [workspaceId, `${prefix}-${idSuffix}`, userId],
  );
  await pool.query(
    `insert into workspace_settings
       (workspace_id, timezone, daily_time, max_posts_per_run, budget_cap_usd, demo_mode,
        contributor_opt_in, actor_choices, created_at, updated_at)
     values ($1, 'UTC', '06:00', 50, $2, $3, false, '{}'::jsonb, now(), now())`,
    [workspaceId, input.apifyCapUsd ?? "5", input.demoMode],
  );
  const connectionId = `conn-${workspaceId}-apify`;
  let ciphertext: string | null = null;
  let keyVersion = 1;
  let last4: string | null = null;
  if (input.apifyToken) {
    const encrypted = encryptSecret(input.apifyToken, {
      workspaceId,
      connectionId,
      provider: "apify",
      masterKey: env.OPENEDEN_MASTER_KEY,
    });
    ciphertext = encrypted.ciphertext;
    keyVersion = encrypted.keyVersion;
    last4 = encrypted.last4;
  }
  await pool.query(
    `insert into provider_connections
       (id, workspace_id, provider, label, status, secret_ciphertext, key_version, last4,
        budget_cap_usd, actor_config, created_at, updated_at)
     values ($1, $2, 'apify', 'Apify test', $3, $4, $5, $6, $7, '{}'::jsonb, now(), now())`,
    [
      connectionId,
      workspaceId,
      input.demoMode ? "demo" : "connected",
      ciphertext,
      keyVersion,
      last4,
      input.apifyCapUsd ?? "5",
    ],
  );
  return { workspaceId, userId };
}

async function insertPost(input: {
  id: string;
  platform: string;
  platformPostId: string;
  url?: string | null;
  kind?: string;
  title?: string | null;
  text?: string;
}): Promise<void> {
  await pool.query(
    `insert into posts
       (id, platform, platform_post_id, url, kind, creator_name, text, title, media_kind,
        posted_at, first_seen_at, last_seen_at, origin, created_at)
     values ($1, $2, $3, $4, $5, 'LUK67', $6, $7, $8, now(), now(), now(), 'local', now())`,
    [
      input.id,
      input.platform,
      input.platformPostId,
      input.url ?? null,
      input.kind ?? "post",
      input.text ?? "Caption text",
      input.title ?? null,
      input.platform === "instagram" ? "video" : null,
    ],
  );
}

async function cleanup(): Promise<void> {
  if (cleanupHandles.size) {
    const handles = Array.from(cleanupHandles);
    await pool.query(
      "delete from posts where platform_post_id like $1 or platform_post_id = any($2::text[])",
      [`${prefix}%`, handles],
    );
    await pool.query(
      "delete from creators where handle = any($1::text[]) or handle like $2",
      [handles, `luk67%${suffix}%`],
    );
    cleanupHandles.clear();
  }
  for (const workspaceId of cleanupWorkspaces) {
    await pool.query(
      "delete from post_transcripts where post_id in (select id from posts where id like $1)",
      [`${prefix}%`],
    );
    await pool.query("delete from posts where id like $1", [`${prefix}%`]);
    await pool.query("delete from usage_events where workspace_id = $1", [workspaceId]);
    await pool.query("delete from scrape_runs where workspace_id = $1", [workspaceId]);
    await pool.query("delete from scrape_jobs where workspace_id = $1", [workspaceId]);
    await pool.query("delete from tracking_configs where workspace_id = $1", [workspaceId]);
    await pool.query("delete from provider_connections where workspace_id = $1", [workspaceId]);
    await pool.query("delete from workspace_members where workspace_id = $1", [workspaceId]);
    await pool.query("delete from workspace_settings where workspace_id = $1", [workspaceId]);
    await pool.query("delete from workspaces where id = $1", [workspaceId]);
  }
  cleanupWorkspaces.clear();
  for (const userId of cleanupUsers) {
    await pool.query("delete from users where id = $1", [userId]);
  }
  cleanupUsers.clear();
}

afterEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await pool.end().catch(() => {});
});

describe.skipIf(!dbAvailable)("LUK-67 post upsert dedupe and watermarks", () => {
  it("skips unchanged old content/metric snapshots, refreshes changed counters and dedupes canonical URLs", async () => {
    const handle = `luk67u_${suffix}`;
    const canonicalHandle = `luk67c_${suffix}`;
    cleanupHandles.add(handle);
    cleanupHandles.add(canonicalHandle);
    const now = new Date("2026-12-27T00:00:00.000Z");
    const postId = `${prefix}-old-post`;
    const base = item({
      handle,
      platformPostId: postId,
      postedAt: "2026-12-01T00:00:00.000Z",
      text: "Original text",
    });

    const first = await upsert([base], now, `${prefix}-run-1`);
    expect(first).toMatchObject({ scanned: 1, created: 1, updated: 0, skippedDuplicates: 0 });

    const account = await pool.query(
      "select id, last_scraped_at, newest_post_at, newest_post_id from creator_platform_accounts where platform = 'x' and handle = $1",
      [handle],
    );
    expect(account.rows[0].newest_post_id).toBe(postId);
    expect(new Date(account.rows[0].newest_post_at).toISOString()).toBe(
      "2026-12-01T00:00:00.000Z",
    );
    expect(new Date(account.rows[0].last_scraped_at).toISOString()).toBe(now.toISOString());

    const second = await upsert(
      [{ ...base, post: { ...base.post, text: "Changed text should be ignored" } }],
      now,
      `${prefix}-run-2`,
    );
    expect(second).toMatchObject({
      scanned: 1,
      created: 0,
      updated: 0,
      skippedDuplicates: 1,
    });
    const stored = await pool.query("select id, text, likes from posts where platform_post_id = $1", [
      postId,
    ]);
    expect(stored.rows[0].text).toBe("Original text");
    const metricsAfterSecond = await pool.query(
      "select count(*)::int as n from post_metrics where post_id = $1",
      [stored.rows[0].id],
    );
    expect(metricsAfterSecond.rows[0].n).toBe(1);

    const third = await upsert(
      [{ ...base, metrics: { ...base.metrics, likes: 25 } }],
      now,
      `${prefix}-run-3`,
    );
    expect(third).toMatchObject({ created: 0, updated: 1, skippedDuplicates: 0 });
    const metricsAfterThird = await pool.query(
      "select count(*)::int as n from post_metrics where post_id = $1",
      [stored.rows[0].id],
    );
    expect(metricsAfterThird.rows[0].n).toBe(2);
    const storedAfterThird = await pool.query("select text, likes from posts where id = $1", [
      stored.rows[0].id,
    ]);
    expect(storedAfterThird.rows[0].text).toBe("Original text");
    expect(Number(storedAfterThird.rows[0].likes)).toBe(25);

    const rssA = item({
      handle: canonicalHandle,
      platformPostId: `${prefix}-rss-a`,
      url: "https://example.com/article/?utm_source=newsletter&s=20&t=abc",
      postedAt: "2026-12-02T00:00:00.000Z",
    });
    const rssB = item({
      handle: canonicalHandle,
      platformPostId: `${prefix}-rss-b`,
      url: "https://example.com/article",
      postedAt: "2026-12-02T00:00:00.000Z",
    });
    const rssFirst = await upsert([rssA], now, `${prefix}-run-4`);
    expect(rssFirst.created).toBe(1);
    const rssSecond = await upsert([rssB], now, `${prefix}-run-5`);
    expect(rssSecond).toMatchObject({ created: 0, updated: 0, skippedDuplicates: 1 });
    const rssPosts = await pool.query(
      "select count(*)::int as n from posts where platform_post_id like $1",
      [`${prefix}-rss-%`],
    );
    expect(rssPosts.rows[0].n).toBe(1);
  });
});

describe.skipIf(!dbAvailable)("LUK-67 scrape pipeline since windows and duplicate reporting", () => {
  it("splits backfill vs incremental batches, passes since/includeReposts and reports skippedDuplicates", async () => {
    const { workspaceId } = await insertWorkspace({ demoMode: true });
    const owner = (
      await pool.query("select owner_id from workspaces where id = $1", [workspaceId])
    ).rows[0].owner_id as string;
    const incHandle = `luk67inc_${suffix}`;
    const newHandle = `luk67new_${suffix}`;
    cleanupHandles.add(incHandle);
    cleanupHandles.add(newHandle);
    const connection = (
      await pool.query("select id from provider_connections where workspace_id = $1", [workspaceId])
    ).rows[0].id as string;
    const incCreator = `cr-${prefix}-inc`;
    const newCreator = `cr-${prefix}-new`;
    const incAccount = `acc-${prefix}-inc`;
    const newAccount = `acc-${prefix}-new`;
    await pool.query(
      "insert into creators (id, name, handle, bio, type, origin, created_at, updated_at) values ($1, $2, $3, '', 'Founder', 'local', now(), now())",
      [incCreator, "Incremental", incHandle],
    );
    await pool.query(
      "insert into creators (id, name, handle, bio, type, origin, created_at, updated_at) values ($1, $2, $3, '', 'Founder', 'local', now(), now())",
      [newCreator, "New", newHandle],
    );
    await pool.query(
      `insert into creator_platform_accounts
         (id, creator_id, platform, platform_user_id, handle, followers, posts_count, enabled, created_at, updated_at)
       values ($1, $2, 'x', $3, $3, 1000, 1, true, now(), now())`,
      [incAccount, incCreator, incHandle],
    );
    await pool.query(
      `insert into creator_platform_accounts
         (id, creator_id, platform, platform_user_id, handle, followers, posts_count, enabled, created_at, updated_at)
       values ($1, $2, 'x', $3, $3, 1000, 0, true, now(), now())`,
      [newAccount, newCreator, newHandle],
    );
    await pool.query(
      `insert into tracking_configs
         (id, workspace_id, account_id, connection_id, platform, target_handle, enabled, cadence, actor, max_items, created_at, updated_at)
       values ($1, $2, $3, $4, 'x', $5, true, 'Daily', $6, 25, now(), now())`,
      [`tc-${prefix}-inc`, workspaceId, incAccount, connection, incHandle, PLATFORMS.x.actor],
    );
    await pool.query(
      `insert into tracking_configs
         (id, workspace_id, account_id, connection_id, platform, target_handle, enabled, cadence, actor, max_items, created_at, updated_at)
       values ($1, $2, $3, $4, 'x', $5, true, 'Daily', $6, 25, now(), now())`,
      [`tc-${prefix}-new`, workspaceId, newAccount, connection, newHandle, PLATFORMS.x.actor],
    );
    const existingPostId = `${prefix}-existing`;
    await pool.query(
      `insert into posts
         (id, creator_id, account_id, platform, platform_post_id, url, kind, creator_name, text,
          posted_at, first_seen_at, last_seen_at, origin, created_at)
       values ($1, $2, $3, 'x', $1, $4, 'post', 'Incremental', 'old', '2026-12-26T12:00:00Z', now(), now(), 'local', now())`,
      [existingPostId, incCreator, incAccount, `https://x.com/${incHandle}/status/${existingPostId}`],
    );
    await pool.query(
      "update creator_platform_accounts set last_scraped_at = '2026-12-26T12:00:00Z', newest_post_at = '2026-12-26T12:00:00Z', newest_post_id = $1 where id = $2",
      [existingPostId, incAccount],
    );

    const startCalls: StartRunParams[] = [];
    const datasets = new Map<string, Record<string, unknown>[]>();
    const fakeClient = (): ApifyClient => {
      let counter = 0;
      return {
        mode: "demo",
        async testConnection() {
          return { ok: true, username: "fake", plan: "fake" };
        },
        async startActorRun(params: StartRunParams) {
          counter += 1;
          const id = `fake-${prefix}-${randomUUID().slice(0, 6)}-${counter}`;
          const datasetId = `ds-${id}`;
          startCalls.push(params);
          const input = params.input as { urls?: string[] };
          const urls = Array.isArray(input.urls) ? input.urls : [];
          const items = urls.map((url) => {
            const handle = String(url).split("/").pop() ?? "";
            const isInc = handle.toLowerCase() === incHandle.toLowerCase();
            return {
              id: isInc ? `${prefix}-new-inc` : `${prefix}-new-new`,
              handle,
              authorName: handle,
              createdAt: "2026-12-26T18:00:00.000Z",
              text: `new post ${handle}`,
              views: 100,
              likes: 10,
              replies: 1,
              reposts: 0,
              quotes: 0,
              bookmarks: 0,
            };
          });
          datasets.set(datasetId, items);
          return { id, status: "SUCCEEDED", datasetId, usageTotalUsd: 0.01 };
        },
        async getRun(runId: string) {
          return { id: runId, status: "SUCCEEDED", usageTotalUsd: 0.01 };
        },
        async fetchDatasetItems(datasetId: string) {
          return datasets.get(datasetId) ?? [];
        },
      };
    };

    const fixedNow = new Date("2026-12-27T00:00:00.000Z");
    const run1 = await createRunForWorkspace(
      { workspaceId, trigger: "manual", now: fixedNow },
      { enqueueJob: async () => "job-luk67-1" },
    );
    const result1 = await processScrapeRun(
      { workspaceId, runId: run1.id },
      { apifyClient: fakeClient(), now: () => fixedNow, sleep: async () => undefined, skipReenqueue: true, useClientDataset: true },
    );
    expect(result1.status).toBe("succeeded");
    expect(result1.postsNew).toBe(2);
    expect(startCalls).toHaveLength(2);
    const incCall = startCalls.find((call) => {
      const urls = (call.input as { urls?: string[] }).urls ?? [];
      return urls.some((url) => String(url).toLowerCase().includes(incHandle.toLowerCase()));
    });
    const backfillCall = startCalls.find((call) => {
      const urls = (call.input as { urls?: string[] }).urls ?? [];
      return urls.some((url) => String(url).toLowerCase().includes(newHandle.toLowerCase()));
    });
    expect(incCall?.input).toMatchObject({
      since: "2026-12-25T12:00:00.000Z",
      includeReposts: false,
    });
    expect(backfillCall?.input).not.toHaveProperty("since");
    expect(backfillCall?.input).toMatchObject({ includeReposts: false });

    const run2 = await createRunForWorkspace(
      { workspaceId, trigger: "manual", now: fixedNow },
      { enqueueJob: async () => "job-luk67-2" },
    );
    const result2 = await processScrapeRun(
      { workspaceId, runId: run2.id },
      { apifyClient: fakeClient(), now: () => fixedNow, sleep: async () => undefined, skipReenqueue: true, useClientDataset: true },
    );
    expect(result2.status).toBe("succeeded");
    expect(result2.postsNew).toBe(0);
    expect(result2.skippedDuplicates).toBe(2);
    const storedRun = await getRun(workspaceId, run2.id);
    expect(storedRun?.postsNew).toBe(0);
    expect(storedRun?.skippedDuplicates).toBe(2);
    const newPosts = await pool.query(
      "select count(*)::int as n from posts where platform_post_id like $1",
      [`${prefix}-new-%`],
    );
    expect(newPosts.rows[0].n).toBe(2);
    const ownerExists = await pool.query("select 1 from users where id = $1", [owner]);
    expect(ownerExists.rows).toHaveLength(1);
  });

  it("preserves LinkedIn company profile_url when creating a creator end-to-end", async () => {
    const { workspaceId } = await insertWorkspace({ demoMode: true });
    const handle = `luk67li_${suffix}`;
    cleanupHandles.add(handle);
    const created = await createCreatorForWorkspace({
      workspaceId,
      platform: "linkedin",
      profileUrl: `https://www.linkedin.com/company/${handle}/about/`,
      name: "Acme Co",
      track: false,
      syncMetadata: false,
    });
    expect(created.account.profileUrl).toBe(`https://www.linkedin.com/company/${handle}`);
  });
});

describe.skipIf(!dbAvailable)("LUK-67 on-demand Instagram Reel transcripts", () => {
  it("serves a deterministic zero-network demo fixture and caches it", async () => {
    const { workspaceId } = await insertWorkspace({ demoMode: true });
    const postId = `${prefix}-ig-demo`;
    await insertPost({
      id: postId,
      platform: "instagram",
      platformPostId: `${prefix}-reel-demo`,
      url: `https://www.instagram.com/reel/${prefix}-reel-demo/`,
      kind: "reel",
      title: "LUK67 Reel Demo",
    });
    const fetchImpl = async () => {
      throw new Error("network forbidden in demo mode");
    };
    const first = await fetchPostTranscript({
      workspaceId,
      postId,
      deps: { fetchImpl: fetchImpl as unknown as typeof fetch },
    });
    expect(first).toMatchObject({ cached: false, demo: true });
    expect(first.transcript.source).toBe("apify");
    expect(first.transcript.costUsd).toBe(0);
    expect(first.transcript.segments.length).toBeGreaterThanOrEqual(4);
    expect(first.transcript.fullText).toContain("LUK67 Reel Demo");
    const second = await fetchPostTranscript({
      workspaceId,
      postId,
      deps: { fetchImpl: fetchImpl as unknown as typeof fetch },
    });
    expect(second).toMatchObject({ cached: true, demo: true });
    expect(second.transcript.fullText).toBe(first.transcript.fullText);
  });

  it("budget-checks the configured BYO Apify transcript fallback and never calls it on over-budget", async () => {
    const token = `apify_api_luk67_${suffix}_token_12345`;
    const { workspaceId } = await insertWorkspace({
      demoMode: false,
      apifyToken: token,
      apifyCapUsd: "5",
    });
    const postId = `${prefix}-ig-fallback`;
    await insertPost({
      id: postId,
      platform: "instagram",
      platformPostId: `${prefix}-reel-fallback`,
      url: `https://www.instagram.com/reel/${prefix}-reel-fallback/`,
      kind: "reel",
      text: "Reel caption",
    });
    const mock = new MockApifyClient({
      usageTotalUsd: 0.02,
      pollsBeforeComplete: 0,
      items: [
        {
          transcript: "Hello from the Instagram Reel transcript.",
          segments: [
            { startMs: 0, durationMs: 2000, text: "Hello from the Instagram Reel transcript." },
          ],
        },
      ],
    });
    const result = await fetchPostTranscript({
      workspaceId,
      postId,
      deps: { apifyClient: mock },
    });
    expect(result).toMatchObject({ cached: false, demo: false });
    expect(result.transcript).toMatchObject({
      source: "apify",
      fullText: "Hello from the Instagram Reel transcript.",
      costUsd: 0.02,
      error: null,
    });
    const start = mock.getStartParams("demo-run-1");
    expect(start?.actor).toBe("firsthand/instagram-reel-transcripts");
    expect(start?.maxTotalChargeUsd).toBeCloseTo(0.05, 6);
    expect(start?.input).toMatchObject({
      reelUrls: [`https://www.instagram.com/reel/${prefix}-reel-fallback/`],
      maxItems: 1,
    });
    const ledger = await pool.query(
      "select kind, amount_usd from usage_events where workspace_id = $1 order by kind",
      [workspaceId],
    );
    expect(ledger.rows.map((row) => row.kind).sort()).toEqual(["adjust", "hold", "settle"]);
    const total = ledger.rows.reduce((sum, row) => sum + Number(row.amount_usd), 0);
    expect(total).toBeCloseTo(0.02, 6);

    const tight = await insertWorkspace({
      demoMode: false,
      apifyToken: token,
      apifyCapUsd: "0.02",
    });
    const overPostId = `${prefix}-ig-over`;
    await insertPost({
      id: overPostId,
      platform: "instagram",
      platformPostId: `${prefix}-reel-over`,
      kind: "reel",
    });
    const overMock = new MockApifyClient({
      usageTotalUsd: 0.02,
      pollsBeforeComplete: 0,
      items: [],
    });
    const startSpy = vi.spyOn(overMock, "startActorRun");
    await expect(
      fetchPostTranscript({
        workspaceId: tight.workspaceId,
        postId: overPostId,
        deps: { apifyClient: overMock },
      }),
    ).rejects.toBeInstanceOf(BudgetCapError);
    expect(startSpy).not.toHaveBeenCalled();
    const cached = await pool.query("select 1 from post_transcripts where post_id = $1", [
      overPostId,
    ]);
    expect(cached.rows).toHaveLength(0);
    const rows = await pool.query("select 1 from usage_events where workspace_id = $1", [
      tight.workspaceId,
    ]);
    expect(rows.rows).toHaveLength(0);

    const tightNoKey = await insertWorkspace({ demoMode: false });
    const noKeyPostId = `${prefix}-ig-nokey`;
    await insertPost({
      id: noKeyPostId,
      platform: "instagram",
      platformPostId: `${prefix}-reel-nokey`,
      kind: "reel",
    });
    await expect(
      fetchPostTranscript({ workspaceId: tightNoKey.workspaceId, postId: noKeyPostId }),
    ).rejects.toMatchObject({ code: "APIFY_NOT_CONFIGURED", status: 400 });
    await expect(
      fetchPostTranscript({ workspaceId: tightNoKey.workspaceId, postId: noKeyPostId }),
    ).rejects.toBeInstanceOf(TranscriptServiceError);
  });
});

