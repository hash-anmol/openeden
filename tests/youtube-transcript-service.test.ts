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
import { MockApifyClient } from "@/lib/apify/client";
import { BudgetCapError } from "@/server/scraping/errors";
import {
  TranscriptServiceError,
  fetchPostTranscript,
} from "@/server/youtube/transcripts";

let dbAvailable = false;
const probe = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 1500 });
try {
  await probe.connect();
  await probe.query("select 1 from post_transcripts limit 0");
  await probe.query("select title from posts limit 0");
  await probe.query("select youtube_strategy from workspace_settings limit 0");
  dbAvailable = true;
} catch {
  dbAvailable = false;
} finally {
  await probe.end().catch(() => {});
}

const suffix = randomUUID().slice(0, 8);
const createdWorkspaces = new Set<string>();
const createdUsers = new Set<string>();
const createdPosts = new Set<string>();

async function createWorkspace(input: {
  demoMode?: boolean;
  withApifyKey?: boolean;
  apifyToken?: string;
  apifyCapUsd?: string;
}): Promise<{ workspaceId: string; userId: string }> {
  const idSuffix = randomUUID().slice(0, 8);
  const workspaceId = `ws-yt-trans-${suffix}-${idSuffix}`;
  const userId = `usr-yt-trans-${suffix}-${idSuffix}`;
  createdWorkspaces.add(workspaceId);
  createdUsers.add(userId);
  await pool.query(
    `insert into users (id, name, email, email_verified, role, created_at, updated_at)
     values ($1, 'YouTube Transcript Test', $2, true, 'admin', now(), now())`,
    [userId, `yt-trans-${suffix}-${idSuffix}@openeden.test`],
  );
  await pool.query(
    `insert into workspaces (id, name, slug, owner_id, onboarding_complete, created_at, updated_at)
     values ($1, 'YouTube Transcript Test', $2, $3, true, now(), now())`,
    [workspaceId, `ws-yt-trans-${suffix}-${idSuffix}`, userId],
  );
  await pool.query(
    `insert into workspace_settings
       (workspace_id, timezone, daily_time, max_posts_per_run, budget_cap_usd, demo_mode,
        contributor_opt_in, actor_choices, created_at, updated_at)
     values ($1, 'UTC', '06:00', 200, $2, $3, false, '{}'::jsonb, now(), now())`,
    [workspaceId, input.apifyCapUsd ?? "5", Boolean(input.demoMode)],
  );
  if (input.withApifyKey) {
    const connectionId = `conn-${workspaceId}-apify`;
    const token = input.apifyToken ?? "apify_api_test_youtube_transcript_token_123";
    const encrypted = encryptSecret(token, {
      workspaceId,
      connectionId,
      provider: "apify",
      masterKey: env.OPENEDEN_MASTER_KEY,
    });
    await pool.query(
      `insert into provider_connections
         (id, workspace_id, provider, label, secret_ciphertext, key_version, last4, status,
          budget_cap_usd, actor_config, created_at, updated_at)
       values ($1, $2, 'apify', 'Apify', $3, $4, $5, 'connected', $6, '{}'::jsonb, now(), now())`,
      [
        connectionId,
        workspaceId,
        encrypted.ciphertext,
        encrypted.keyVersion,
        encrypted.last4,
        input.apifyCapUsd ?? "5",
      ],
    );
  }
  return { workspaceId, userId };
}

async function createPost(input: {
  videoId: string;
  title?: string;
  text?: string;
}): Promise<string> {
  const postId = `p-yt-trans-${suffix}-${randomUUID().slice(0, 8)}`;
  createdPosts.add(postId);
  await pool.query(
    `insert into posts
       (id, platform, platform_post_id, url, kind, creator_name, text, title, media_kind,
        posted_at, first_seen_at, last_seen_at, origin, created_at)
     values ($1, 'youtube', $2, $3, 'post', 'Demo Channel', $4, $5, 'video',
             now(), now(), now(), 'local', now())`,
    [
      postId,
      input.videoId,
      `https://www.youtube.com/watch?v=${input.videoId}`,
      input.text ?? "A video description",
      input.title ?? "A video title",
    ],
  );
  return postId;
}

async function cleanup() {
  envState.demoMode = false;
  if (createdPosts.size) {
    await pool.query("delete from post_transcripts where post_id = any($1::text[])", [
      Array.from(createdPosts),
    ]);
    await pool.query("delete from posts where id = any($1::text[])", [Array.from(createdPosts)]);
    createdPosts.clear();
  }
  for (const workspaceId of createdWorkspaces) {
    await pool.query("delete from post_transcripts where post_id like $1", [
      `p-yt-trans-${suffix}-%`,
    ]);
    await pool.query("delete from usage_events where workspace_id = $1", [workspaceId]);
    await pool.query("delete from provider_connections where workspace_id = $1", [workspaceId]);
    await pool.query("delete from workspace_settings where workspace_id = $1", [workspaceId]);
    await pool.query("delete from workspace_members where workspace_id = $1", [workspaceId]);
    await pool.query("delete from workspaces where id = $1", [workspaceId]);
  }
  createdWorkspaces.clear();
  for (const userId of createdUsers) {
    await pool.query("delete from users where id = $1", [userId]);
  }
  createdUsers.clear();
}

afterEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await pool.end().catch(() => {});
});

describe.skipIf(!dbAvailable)("on-demand YouTube transcripts (database)", () => {
  it("returns and caches a deterministic zero-network demo fixture in workspace Demo Mode", async () => {
    const ws = await createWorkspace({ demoMode: true });
    const postId = await createPost({
      videoId: "demoVid0001",
      title: "Demo transcript video",
    });
    const fetchImpl = vi.fn(async () => {
      throw new Error("network forbidden in demo mode");
    });

    const first = await fetchPostTranscript({
      workspaceId: ws.workspaceId,
      postId,
      deps: { fetchImpl: fetchImpl as unknown as typeof fetch, disableYtDlp: true },
    });
    expect(first.cached).toBe(false);
    expect(first.demo).toBe(true);
    expect(first.transcript.source).toBe("youtube_captions");
    expect(first.transcript.costUsd).toBe(0);
    expect(first.transcript.segments.length).toBeGreaterThanOrEqual(5);
    expect(first.transcript.fullText).toContain("Demo transcript video");
    expect(fetchImpl).not.toHaveBeenCalled();

    const second = await fetchPostTranscript({
      workspaceId: ws.workspaceId,
      postId,
      deps: { fetchImpl: fetchImpl as unknown as typeof fetch, disableYtDlp: true },
    });
    expect(second.cached).toBe(true);
    expect(second.demo).toBe(true);
    expect(second.transcript.fullText).toBe(first.transcript.fullText);
    expect(fetchImpl).not.toHaveBeenCalled();

    const rows = await pool.query(
      "select source, full_text, cost_usd from post_transcripts where post_id = $1",
      [postId],
    );
    expect(rows.rows).toHaveLength(1);
    expect(Number(rows.rows[0].cost_usd)).toBe(0);
  });

  it("also treats instance OPENEDEN_DEMO_MODE as zero-network demo mode", async () => {
    envState.demoMode = true;
    try {
      const ws = await createWorkspace({ demoMode: false });
      const postId = await createPost({ videoId: "envDemoVid1" });
      const fetchImpl = vi.fn(async () => {
        throw new Error("network forbidden");
      });
      const result = await fetchPostTranscript({
        workspaceId: ws.workspaceId,
        postId,
        deps: { fetchImpl: fetchImpl as unknown as typeof fetch, disableYtDlp: true },
      });
      expect(result.demo).toBe(true);
      expect(result.transcript.costUsd).toBe(0);
      expect(fetchImpl).not.toHaveBeenCalled();
    } finally {
      envState.demoMode = false;
    }
  });

  it("extracts public caption XML, caches permanently and returns cache hits without network", async () => {
    const ws = await createWorkspace({ demoMode: false });
    const postId = await createPost({ videoId: "captionVid01" });
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/watch")) {
        return new Response(
          `<html><script>var ytInitialPlayerResponse = {"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":[{"baseUrl":"https:\\/\\/www.youtube.com\\/api\\/timedtext?v=captionVid01\\u0026lang=en","languageCode":"en"}]}}};</script></html>`,
          { status: 200, headers: { "content-type": "text/html" } },
        );
      }
      if (url.includes("/api/timedtext")) {
        return new Response(
          `<transcript><text start="0" dur="2">Caption &amp; hello</text></transcript>`,
          { status: 200, headers: { "content-type": "text/xml" } },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const first = await fetchPostTranscript({
      workspaceId: ws.workspaceId,
      postId,
      deps: { fetchImpl: fetchImpl as unknown as typeof fetch, disableYtDlp: true },
    });
    expect(first.cached).toBe(false);
    expect(first.demo).toBe(false);
    expect(first.transcript).toMatchObject({
      source: "youtube_captions",
      language: "en",
      fullText: "Caption & hello",
      costUsd: 0,
      error: null,
    });
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls[0]).toContain("https://www.youtube.com/watch?v=captionVid01");

    const callsBefore = calls.length;
    const second = await fetchPostTranscript({
      workspaceId: ws.workspaceId,
      postId,
      deps: {
        fetchImpl: (() => {
          throw new Error("should not hit network on cache hit");
        }) as unknown as typeof fetch,
        disableYtDlp: true,
      },
    });
    expect(second.cached).toBe(true);
    expect(second.transcript.fullText).toBe("Caption & hello");
    expect(calls.length).toBe(callsBefore);
  });

  it("falls back to the configured Apify transcript actor with budget reserve and settlement", async () => {
    const ws = await createWorkspace({
      demoMode: false,
      withApifyKey: true,
      apifyCapUsd: "5",
    });
    const postId = await createPost({ videoId: "apifyVid001" });
    const fetchImpl = vi.fn(async () => new Response("", { status: 404 }));
    const mock = new MockApifyClient({
      usageTotalUsd: 0.02,
      pollsBeforeComplete: 0,
      items: [
        {
          id: "apifyVid001",
          subtitles: `WEBVTT

00:00:00.000 --> 00:00:02.000
Apify transcript line
`,
        },
      ],
    });

    const result = await fetchPostTranscript({
      workspaceId: ws.workspaceId,
      postId,
      deps: {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        disableYtDlp: true,
        apifyClient: mock,
      },
    });
    expect(result.cached).toBe(false);
    expect(result.transcript).toMatchObject({
      source: "apify",
      fullText: "Apify transcript line",
      costUsd: 0.02,
      error: null,
    });
    expect(result.transcript.segments[0]).toMatchObject({
      startMs: 0,
      durationMs: 2000,
      text: "Apify transcript line",
    });

    const start = mock.getStartParams("demo-run-1");
    expect(start?.actor).toBe("streamers/youtube-scraper");
    expect(start?.maxTotalChargeUsd).toBeCloseTo(0.05, 6);
    expect(start?.input).toMatchObject({
      downloadSubtitles: true,
      maxItems: 1,
    });

    const ledger = await pool.query(
      "select kind, amount_usd from usage_events where workspace_id = $1",
      [ws.workspaceId],
    );
    expect(ledger.rows.map((row) => row.kind).sort()).toEqual(["adjust", "hold", "settle"]);
    const total = ledger.rows.reduce((sum, row) => sum + Number(row.amount_usd), 0);
    expect(total).toBeCloseTo(0.02, 6);
  });

  it("rejects over-budget transcript fallback with BudgetCapError without running the actor", async () => {
    const ws = await createWorkspace({
      demoMode: false,
      withApifyKey: true,
      apifyCapUsd: "0.02",
    });
    const postId = await createPost({ videoId: "overBudget1" });
    const fetchImpl = vi.fn(async () => new Response("", { status: 404 }));
    const mock = new MockApifyClient({ usageTotalUsd: 0.02, pollsBeforeComplete: 0, items: [] });
    const startSpy = vi.spyOn(mock, "startActorRun");

    await expect(
      fetchPostTranscript({
        workspaceId: ws.workspaceId,
        postId,
        deps: {
          fetchImpl: fetchImpl as unknown as typeof fetch,
          disableYtDlp: true,
          apifyClient: mock,
        },
      }),
    ).rejects.toBeInstanceOf(BudgetCapError);
    expect(startSpy).not.toHaveBeenCalled();

    const cached = await pool.query("select 1 from post_transcripts where post_id = $1", [postId]);
    expect(cached.rows).toHaveLength(0);
    const ledger = await pool.query("select 1 from usage_events where workspace_id = $1", [
      ws.workspaceId,
    ]);
    expect(ledger.rows).toHaveLength(0);
  });

  it("fails gracefully with a clear error when no Apify key is connected", async () => {
    const ws = await createWorkspace({ demoMode: false });
    const postId = await createPost({ videoId: "noKeyVid001" });
    const fetchImpl = vi.fn(async () => new Response("", { status: 404 }));

    await expect(
      fetchPostTranscript({
        workspaceId: ws.workspaceId,
        postId,
        deps: { fetchImpl: fetchImpl as unknown as typeof fetch, disableYtDlp: true },
      }),
    ).rejects.toMatchObject({
      code: "APIFY_NOT_CONFIGURED",
      status: 400,
    });
    await expect(
      fetchPostTranscript({
        workspaceId: ws.workspaceId,
        postId,
        deps: { fetchImpl: fetchImpl as unknown as typeof fetch, disableYtDlp: true },
      }),
    ).rejects.toBeInstanceOf(TranscriptServiceError);
  });

  it("rejects non-YouTube posts and missing posts", async () => {
    const ws = await createWorkspace({ demoMode: true });
    const nonYouTubeId = `p-yt-trans-${suffix}-x`;
    createdPosts.add(nonYouTubeId);
    await pool.query(
      `insert into posts
         (id, platform, platform_post_id, kind, creator_name, text, posted_at, origin)
       values ($1, 'x', $2, 'post', 'X Creator', 'x post', now(), 'local')`,
      [nonYouTubeId, `x-${suffix}`],
    );
    await expect(
      fetchPostTranscript({ workspaceId: ws.workspaceId, postId: nonYouTubeId }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_PLATFORM", status: 400 });
    await expect(
      fetchPostTranscript({ workspaceId: ws.workspaceId, postId: "missing-post-id" }),
    ).rejects.toMatchObject({ code: "POST_NOT_FOUND", status: 404 });
  });
});
