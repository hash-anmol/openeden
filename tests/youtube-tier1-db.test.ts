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
import {
  DEFAULT_CREATOR_TYPES,
  DEFAULT_OUTLIER_RULES,
} from "@/server/settings/rules";
import { saveYouTubeSettings } from "@/server/youtube/settings";
import { createRunForWorkspace } from "@/server/scraping/run-service";
import { processScrapeRun } from "@/server/jobs/scrape-processor";

let dbAvailable = false;
const probe = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 1500 });
try {
  await probe.connect();
  await probe.query("select youtube_strategy from workspace_settings limit 0");
  await probe.query("select title from posts limit 0");
  dbAvailable = true;
} catch {
  dbAvailable = false;
} finally {
  await probe.end().catch(() => {});
}

const suffix = randomUUID().slice(0, 8);
const workspaceId = `ws-yt-tier1-${suffix}`;
const userId = `usr-yt-tier1-${suffix}`;
const creatorId = `cr-yt-tier1-${suffix}`;
const accountId = `acc-yt-tier1-${suffix}`;
const postIds: string[] = [];
const channelId = "UCdemo0000000000000001";
const handle = `yt_tier1_${suffix}`;
const videoId = "schedVid001";

async function cleanup() {
  await pool.query("delete from post_transcripts where post_id = any($1::text[])", [postIds]);
  await pool.query("delete from posts where id = any($1::text[])", [postIds]);
  await pool.query("delete from usage_events where workspace_id = $1", [workspaceId]);
  await pool.query("delete from scrape_runs where workspace_id = $1", [workspaceId]);
  await pool.query("delete from scrape_jobs where workspace_id = $1", [workspaceId]);
  await pool.query("delete from tracking_configs where workspace_id = $1", [workspaceId]);
  await pool.query("delete from provider_connections where workspace_id = $1", [workspaceId]);
  await pool.query("delete from workspace_settings where workspace_id = $1", [workspaceId]);
  await pool.query("delete from workspace_members where workspace_id = $1", [workspaceId]);
  await pool.query("delete from workspaces where id = $1", [workspaceId]);
  await pool.query("delete from users where id = $1", [userId]);
  await pool.query("delete from creators where id = $1", [creatorId]);
}

async function setupWorkspace() {
  await pool.query(
    `insert into users (id, name, email, email_verified, role, created_at, updated_at)
     values ($1, 'YT Tier1', $2, true, 'admin', now(), now())`,
    [userId, `yt-tier1-${suffix}@openeden.test`],
  );
  await pool.query(
    `insert into workspaces (id, name, slug, owner_id, onboarding_complete, created_at, updated_at)
     values ($1, 'YT Tier1 Workspace', $2, $3, true, now(), now())`,
    [workspaceId, `ws-yt-tier1-${suffix}`, userId],
  );
  await pool.query(
    `insert into workspace_settings
       (workspace_id, timezone, daily_time, max_posts_per_run, budget_cap_usd, demo_mode,
        outlier_rules, creator_types, actor_choices, created_at, updated_at)
     values ($1, 'UTC', '06:00', 50, '5', false, $2::jsonb, $3::jsonb, '{}'::jsonb, now(), now())`,
    [workspaceId, JSON.stringify(DEFAULT_OUTLIER_RULES), JSON.stringify(DEFAULT_CREATOR_TYPES)],
  );
  await pool.query(
    `insert into creators (id, name, handle, bio, type, origin, created_at, updated_at)
     values ($1, 'Tier1 Creator', $2, '', 'Founder', 'local', now(), now())`,
    [creatorId, handle],
  );
  await pool.query(
    `insert into creator_platform_accounts
       (id, creator_id, platform, platform_user_id, handle, profile_url, followers, enabled,
        raw, created_at, updated_at)
     values ($1, $2, 'youtube', null, $3, $4, 100, true, $5::jsonb, now(), now())`,
    [
      accountId,
      creatorId,
      handle,
      `https://www.youtube.com/@${handle}`,
      JSON.stringify({
        metadata: {
          status: "synced",
          checkedAt: "2026-12-23T00:00:00.000Z",
          handle,
          channelId,
          retryable: false,
          error: null,
          code: null,
        },
      }),
    ],
  );
  await pool.query(
    `insert into tracking_configs
       (id, workspace_id, account_id, platform, target_handle, enabled, cadence, max_items,
        created_at, updated_at)
     values ($1, $2, $3, 'youtube', $4, true, 'Daily', 20, now(), now())`,
    [`tc-yt-tier1-${suffix}`, workspaceId, accountId, handle],
  );
}

function longFeedXml(): string {
  return `<?xml version="1.0"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <yt:videoId>${videoId}</yt:videoId>
    <yt:channelId>${channelId}</yt:channelId>
    <title>RSS discovered title</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=${videoId}"/>
    <published>2026-12-23T10:00:00Z</published>
    <media:group>
      <media:description>RSS description only</media:description>
      <media:statistics views="12"/>
    </media:group>
  </entry>
</feed>`;
}

function shortsFeedXml(): string {
  return `<?xml version="1.0"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom"></feed>`;
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function mockTier1Fetch() {
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes("playlist_id=UULF")) return new Response(longFeedXml(), { status: 200 });
    if (url.includes("playlist_id=UUSH")) return new Response(shortsFeedXml(), { status: 200 });
    if (url.includes("/youtube/v3/videos")) {
      return jsonResponse({
        items: [
          {
            id: videoId,
            snippet: {
              title: "API enriched title",
              description: "API enriched description",
              channelId,
              publishedAt: "2026-12-23T10:00:00.000Z",
              thumbnails: { high: { url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` } },
            },
            statistics: { viewCount: "5000", likeCount: "250", commentCount: "12" },
            contentDetails: { duration: "PT1M30S" },
          },
        ],
      });
    }
    if (url.includes("/youtube/v3/channels")) {
      return jsonResponse({
        items: [
          {
            id: channelId,
            snippet: { title: "Tier1 Creator" },
            statistics: { subscriberCount: "7777", viewCount: "123456", videoCount: "90" },
          },
        ],
      });
    }
    if (url.includes("channel_id=")) return new Response(longFeedXml(), { status: 200 });
    return new Response("not found", { status: 404 });
  });
}

afterEach(async () => {
  await cleanup();
  postIds.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await cleanup();
  await pool.end().catch(() => {});
});

describe.skipIf(!dbAvailable)("YouTube Tier 1 scheduled ingestion (database)", () => {
  it("discovers through RSS, enriches via Data API and persists posts without an Apify actor run", async () => {
    await setupWorkspace();
    const saved = await saveYouTubeSettings({
      workspaceId,
      apiKey: "AIza-test-tier1-api-key-123456",
      strategy: "auto",
    });
    expect(saved.activeStrategy).toBe("RSS + YouTube API");

    const fetchImpl = mockTier1Fetch();
    vi.stubGlobal("fetch", fetchImpl);

    const run = await createRunForWorkspace(
      { workspaceId, trigger: "scheduled" },
      { enqueueJob: async () => "job-yt-tier1" },
    );
    const result = await processScrapeRun(
      { workspaceId, runId: run.id },
      { skipReenqueue: true },
    );
    expect(result.status).toBe("succeeded");
    expect(result.error).toBeUndefined();

    const runRow = await pool.query("select * from scrape_runs where id = $1", [run.id]);
    expect(runRow.rows[0].status).toBe("succeeded");
    expect(Number(runRow.rows[0].posts_scanned)).toBe(1);
    expect(Number(runRow.rows[0].posts_new)).toBe(1);
    expect(Number(runRow.rows[0].cost_usd)).toBe(0);
    expect(runRow.rows[0].apify_run_id).toBeNull();

    const posts = await pool.query(
      `select id, title, text, thumbnail_url, duration_seconds, media_kind, views, likes, replies,
              search::text as search
         from posts
        where platform = 'youtube' and platform_post_id = $1`,
      [videoId],
    );
    expect(posts.rows).toHaveLength(1);
    postIds.push(String(posts.rows[0].id));
    expect(posts.rows[0]).toMatchObject({
      title: "API enriched title",
      text: "API enriched description",
      thumbnail_url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      duration_seconds: 90,
      media_kind: "video",
      views: 5000,
      likes: 250,
      replies: 12,
    });
    expect(posts.rows[0].search).toContain("enrich");

    const account = await pool.query(
      "select followers from creator_platform_accounts where id = $1",
      [accountId],
    );
    expect(Number(account.rows[0].followers)).toBe(7777);

    const urls = fetchImpl.mock.calls.map((call) => String(call[0]));
    expect(urls.some((url) => url.includes("UULF"))).toBe(true);
    expect(urls.some((url) => url.includes("/youtube/v3/videos"))).toBe(true);
    expect(urls.some((url) => url.includes("/youtube/v3/channels"))).toBe(true);
  });
});
