/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import type { Job } from "pg-boss";
import { POST as createInstanceRoute } from "@/app/api/v1/instances/route";
import { POST as contributeRoute } from "@/app/api/v1/contributions/route";
import { GET as changesRoute } from "@/app/api/v1/changes/route";
import { GET as creatorsRoute } from "@/app/api/v1/creators/route";
import { pool } from "@/lib/db";
import { sha256Hex } from "@/lib/crypto";
import { libraryOutboxHandler, type LibraryOutboxJob } from "@/server/jobs/library-outbox";
import { librarySyncHandler, type LibrarySyncJob } from "@/server/jobs/library-sync";
import { runLibraryOutbox } from "@/server/library/outbox";
import { runLibrarySync } from "@/server/library/sync";

const runId = `${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;
const PREFIX = `luk42${runId}`;
const REGISTER_TOKEN = `luk64-register-token-${runId}-secret`;
let previousRegisterToken: string | undefined;
let previousOpenRegistration: string | undefined;

const track = {
  instances: new Set<string>(),
  seqs: new Set<number>(),
  workspaces: new Set<string>(),
};

let ownerUserId = "";
let server: Server;
let baseUrl = "";
let failContributions = false;

function jsonRequest(url: string, init: RequestInit): Request {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  return new Request(url, { ...init, headers });
}

async function readJson(res: Response): Promise<any> {
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function createInstance(
  body?: Record<string, unknown>,
): Promise<{ status: number; instanceId: string; token: string }> {
  const res = await createInstanceRoute(
    jsonRequest("http://localhost/api/v1/instances", {
      method: "POST",
      headers: { authorization: `Bearer ${REGISTER_TOKEN}` },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
  );
  const json = await readJson(res);
  if (json?.instanceId) track.instances.add(json.instanceId);
  return { status: res.status, instanceId: json?.instanceId, token: json?.token };
}

async function contribute(
  instanceId: string,
  token: string,
  idempotencyKey: string,
  body: unknown,
): Promise<{ status: number; headers: Headers; json: any }> {
  void instanceId;
  const res = await contributeRoute(
    jsonRequest("http://localhost/api/v1/contributions", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "idempotency-key": idempotencyKey,
      },
      body: JSON.stringify(body),
    }),
  );
  const json = await readJson(res);
  if (Array.isArray(json?.changes?.seqs)) {
    for (const seq of json.changes.seqs) track.seqs.add(Number(seq));
  }
  return { status: res.status, headers: res.headers, json };
}

async function getChanges(
  since: number,
  limit = 500,
  ifNoneMatch?: string | null,
): Promise<{ status: number; headers: Headers; json: any }> {
  const res = await changesRoute(
    new Request(`http://localhost/api/v1/changes?since=${since}&limit=${limit}`, {
      method: "GET",
      headers: ifNoneMatch ? { "if-none-match": ifNoneMatch } : undefined,
    }),
  );
  return { status: res.status, headers: res.headers, json: await readJson(res) };
}

async function getCreators(
  query: string,
): Promise<{ status: number; headers: Headers; json: any }> {
  const res = await creatorsRoute(
    new Request(`http://localhost/api/v1/creators${query}`, { method: "GET" }),
  );
  return { status: res.status, headers: res.headers, json: await readJson(res) };
}

async function maxChangeSeq(): Promise<number> {
  const { rows } = await pool.query<{ max: string }>("select coalesce(max(seq), 0) as max from change_log");
  return Number(rows[0]?.max ?? 0);
}

async function createTestWorkspace(
  suffix: string,
  opts: { contributorOptIn?: boolean; demoMode?: boolean } = {},
): Promise<string> {
  const id = `ws-${PREFIX}-${suffix}`;
  await pool.query(
    `insert into workspaces (id, name, slug, owner_id, onboarding_complete)
     values ($1, $2, $3, $4, true)`,
    [id, `Test ${suffix}`, id, ownerUserId],
  );
  await pool.query(
    `insert into workspace_settings (workspace_id, contributor_opt_in, demo_mode)
     values ($1, $2, $3)`,
    [id, opts.contributorOptIn ?? true, opts.demoMode ?? false],
  );
  track.workspaces.add(id);
  return id;
}

async function insertLocalPost(args: {
  instanceId: string;
  handle: string;
  platformPostId: string;
  postedAt: Date;
  lastSeenAt: Date;
  text: string;
  views: number;
  likes: number;
}): Promise<{ creatorId: string; accountId: string; postId: string }> {
  const creatorId = `cr-${args.handle}`;
  const accountId = `acc-${args.handle}`;
  const postId = `local-${args.platformPostId}`;
  await pool.query(
    `insert into creators (id, name, handle, bio, type, origin)
     values ($1, $2, $3, $4, $5, 'local')
     on conflict do nothing`,
    [creatorId, "Outbox Creator", args.handle, "Public local bio", "Founder"],
  );
  await pool.query(
    `insert into creator_platform_accounts
      (id, creator_id, platform, handle, platform_user_id, followers, posts_count, enabled)
     values ($1, $2, 'x', $3, $3, 100, 5, true)
     on conflict do nothing`,
    [accountId, creatorId, args.handle],
  );
  await pool.query(
    `insert into posts
      (id, creator_id, account_id, platform, platform_post_id, url, kind, creator_name,
       text, posted_at, first_seen_at, last_seen_at, views, likes, replies, reposts,
       quotes, bookmarks, shares, saves, origin, collected_by_instance_id)
     values ($1, $2, $3, 'x', $4, $5, 'post', $6, $7, $8, $9, $10, $11, $12, 1, 0, 0, 0, 0, 0, 'local', $13)`,
    [
      postId,
      creatorId,
      accountId,
      args.platformPostId,
      `https://x.com/${args.handle}/status/${args.platformPostId}`,
      "Outbox Creator",
      args.text,
      args.postedAt,
      args.postedAt,
      args.lastSeenAt,
      args.views,
      args.likes,
      args.instanceId,
    ],
  );
  return { creatorId, accountId, postId };
}

async function cleanup(): Promise<void> {
  const like = `${PREFIX}%`;
  const lcRows = await pool.query<{ id: string }>(
    "select id from library_creators where handle like $1",
    [like],
  );
  const lcIds = lcRows.rows.map((r) => r.id);
  const accRows = await pool.query<{ id: string; creator_id: string }>(
    "select id, creator_id from creator_platform_accounts where handle like $1",
    [like],
  );
  const creatorIds = new Set(accRows.rows.map((r) => r.creator_id));
  const creatorRows = await pool.query<{ id: string }>(
    "select id from creators where handle like $1",
    [like],
  );
  for (const row of creatorRows.rows) creatorIds.add(row.id);
  const instanceIds = [...track.instances];
  const workspaceIds = [...track.workspaces];

  if (track.seqs.size) {
    await pool.query("delete from change_log where seq = any($1::bigint[])", [
      [...track.seqs],
    ]);
  }
  await pool.query(
    "delete from change_log where payload->>'platformPostId' like $1 or payload->>'handle' like $1 or payload->>'name' like $1",
    [`%${PREFIX}%`],
  );
  if (workspaceIds.length) {
    await pool.query("delete from library_contributions where workspace_id = any($1::text[])", [
      workspaceIds,
    ]);
    await pool.query("delete from library_sync_state where workspace_id = any($1::text[])", [
      workspaceIds,
    ]);
  }
  await pool.query("delete from library_contributions where platform_post_id like $1", [
    `%${PREFIX}%`,
  ]);
  if (instanceIds.length) {
    await pool.query("delete from ingest_idempotency where instance_id = any($1::text[])", [
      instanceIds,
    ]);
    await pool.query("delete from ingest_instances where instance_id = any($1::text[])", [
      instanceIds,
    ]);
    await pool.query(
      "delete from library_contributor_marks where instance_id = any($1::text[])",
      [instanceIds],
    );
  }
  if (lcIds.length) {
    await pool.query("delete from library_contributor_marks where entity_id = any($1::text[])", [
      lcIds,
    ]);
  }
  await pool.query("delete from posts where platform_post_id like $1", [`${PREFIX}%`]);
  await pool.query("delete from posts where platform_post_id like $1", [`%${PREFIX}%`]);
  if (creatorIds.size) {
    await pool.query("delete from posts where creator_id = any($1::text[])", [
      [...creatorIds],
    ]);
    await pool.query("delete from creator_platform_accounts where creator_id = any($1::text[])", [
      [...creatorIds],
    ]);
    await pool.query("delete from creators where id = any($1::text[])", [[...creatorIds]]);
  }
  await pool.query("delete from library_creators where handle like $1", [like]);
  await pool.query("delete from creator_platform_accounts where handle like $1", [like]);
  await pool.query("delete from creators where handle like $1", [like]);
  if (workspaceIds.length) {
    await pool.query("delete from workspace_settings where workspace_id = any($1::text[])", [
      workspaceIds,
    ]);
    await pool.query("delete from workspaces where id = any($1::text[])", [workspaceIds]);
  }
}

beforeAll(async () => {
  previousRegisterToken = process.env.LIBRARY_REGISTER_TOKEN;
  previousOpenRegistration = process.env.LIBRARY_OPEN_REGISTRATION;
  process.env.LIBRARY_REGISTER_TOKEN = REGISTER_TOKEN;
  delete process.env.LIBRARY_OPEN_REGISTRATION;
  const { rows } = await pool.query<{ id: string }>("select id from users limit 1");
  ownerUserId = rows[0]?.id ?? "usr-seed-admin";
  server = createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const bodyBuf = chunks.length ? Buffer.concat(chunks) : undefined;
      const host = req.headers.host ?? "127.0.0.1";
      const url = `http://${host}${req.url ?? "/"}`;
      const method = req.method ?? "GET";
      const pathname = new URL(url).pathname;
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) value.forEach((v) => headers.append(key, v));
        else headers.set(key, value);
      }
      if (method === "POST" && pathname === "/api/v1/contributions" && failContributions) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: "simulated failure" }));
        return;
      }
      const request = new Request(url, {
        method,
        headers,
        body: method === "GET" || method === "HEAD" ? undefined : bodyBuf,
      });
      let response: Response;
      if (method === "POST" && pathname === "/api/v1/instances") {
        response = await createInstanceRoute(request);
      } else if (method === "POST" && pathname === "/api/v1/contributions") {
        response = await contributeRoute(request);
      } else if (method === "GET" && pathname === "/api/v1/changes") {
        response = await changesRoute(request);
      } else if (method === "GET" && pathname === "/api/v1/creators") {
        response = await creatorsRoute(request);
      } else {
        response = new Response(JSON.stringify({ error: "not found" }), { status: 404 });
      }
      res.statusCode = response.status;
      response.headers.forEach((value, key) => res.setHeader(key, value));
      if (method === "GET" && pathname === "/api/v1/instances" && response.status !== 304) {
        // no-op
      }
      const buf = Buffer.from(await response.arrayBuffer());
      res.end(buf.length ? buf : undefined);
    } catch (err) {
      res.statusCode = 500;
      res.end(err instanceof Error ? err.message : "server error");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    if (previousRegisterToken === undefined) delete process.env.LIBRARY_REGISTER_TOKEN;
    else process.env.LIBRARY_REGISTER_TOKEN = previousRegisterToken;
    if (previousOpenRegistration === undefined) delete process.env.LIBRARY_OPEN_REGISTRATION;
    else process.env.LIBRARY_OPEN_REGISTRATION = previousOpenRegistration;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
    await pool.end();
  }
});

describe.sequential("OpenEden shared library API", () => {
  it("browses seeded library creators with search, platform filter and cursor pagination", async () => {
    const maya = await getCreators("?q=maya&platform=linkedin");
    expect(maya.status).toBe(200);
    expect(Array.isArray(maya.json.creators)).toBe(true);
    const mayaRow = maya.json.creators.find((c: any) => c.name === "Maya Chen");
    expect(mayaRow).toBeTruthy();
    expect(mayaRow).toMatchObject({
      id: "lib-1",
      platform: "linkedin",
      handle: "maya-chen-gtm",
      name: "Maya Chen",
      publicPostCount: 312,
      contributorCount: 12,
      public_posts: 312,
      contributing_instances: 12,
    });
    expect(typeof mayaRow.bio).toBe("string");
    expect(Number.isNaN(Date.parse(mayaRow.updatedAt))).toBe(false);
    expect("avatarUrl" in mayaRow).toBe(true);
    expect("actor" in mayaRow).toBe(true);

    const upper = await getCreators("?q=MAYA&platform=linkedin");
    expect(upper.status).toBe(200);
    expect(upper.json.creators.some((c: any) => c.id === "lib-1")).toBe(true);

    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page += 1) {
      const res = await getCreators(
        `?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
      expect(res.status).toBe(200);
      expect(res.json.creators.length).toBeLessThanOrEqual(2);
      for (const c of res.json.creators) {
        expect(seen).not.toContain(c.id);
        seen.push(c.id);
      }
      cursor = res.json.nextCursor;
      if (!cursor) break;
    }
    for (const id of ["lib-1", "lib-2", "lib-3", "lib-4", "lib-5", "lib-6"]) {
      expect(seen).toContain(id);
    }

    const badPlatform = await getCreators("?platform=tiktok");
    expect(badPlatform.status).toBe(400);
    const badCursor = await getCreators("?cursor=not-a-cursor");
    expect(badCursor.status).toBe(400);
  });

  it("creates ingest instances, stores only a token hash and enforces auth", async () => {
    const created = await createInstance();
    expect(created.status).toBe(201);
    expect(created.instanceId).toMatch(/^inst_/);
    expect(created.token).toMatch(/^oe_lib_/);
    const { rows } = await pool.query(
      "select instance_id, token_hash, status, rate_limit from ingest_instances where instance_id = $1",
      [created.instanceId],
    );
    expect(rows[0].token_hash).toBe(sha256Hex(created.token));
    expect(rows[0].token_hash).not.toBe(created.token);
    expect(rows[0].status).toBe("active");
    expect(rows[0].rate_limit).toBe(500);

    const sameAgain = await createInstance({ instanceId: created.instanceId, token: created.token });
    expect(sameAgain.status).toBe(200);
    const conflict = await createInstance({
      instanceId: created.instanceId,
      token: `${created.token}-different`,
    });
    expect(conflict.status).toBe(409);

    const unauth = await contributeRoute(
      jsonRequest("http://localhost/api/v1/contributions", {
        method: "POST",
        headers: { "idempotency-key": "k" },
        body: JSON.stringify({ items: [] }),
      }),
    );
    expect(unauth.status).toBe(401);
    const badToken = await contribute(created.instanceId, "oe_lib_wrong_token_value", "k", {
      items: [],
    });
    expect(badToken.status).toBe(401);
    const noKey = await contributeRoute(
      jsonRequest("http://localhost/api/v1/contributions", {
        method: "POST",
        headers: { authorization: `Bearer ${created.token}` },
        body: JSON.stringify({ items: [] }),
      }),
    );
    expect(noKey.status).toBe(400);
  });

  it("merges contributions with dedupe, idempotent retries and newest-wins rules", async () => {
    const a = await createInstance();
    const b = await createInstance();
    const creatorHandle = `${PREFIX}-creator`;
    const postId = `${PREFIX}-post`;
    const t0 = new Date(Date.now() - 60 * 60 * 1000);
    const t1 = new Date(Date.now() - 30 * 60 * 1000);
    const t2 = new Date(t1.getTime() + 60_000);
    const t3 = new Date(t2.getTime() + 60_000);

    const payload1 = {
      schemaVersion: 1,
      collectedAt: t1.toISOString(),
      items: [
        {
          type: "creator",
          platform: "linkedin",
          handle: creatorHandle,
          name: "Merge Tester",
          bio: "Public bio",
          followers: 1234,
          publicPostCount: 9,
          actor: "harvestapi/linkedin-profile-posts",
          collectedAt: t1.toISOString(),
        },
        {
          type: "post",
          platform: "linkedin",
          platformPostId: postId,
          url: `https://www.linkedin.com/posts/${postId}`,
          kind: "post",
          text: "Initial library text",
          media: [{ type: "image", url: "https://example.com/a.jpg" }],
          postedAt: t0.toISOString(),
          firstSeenAt: t0.toISOString(),
          collectedAt: t1.toISOString(),
          author: {
            platform: "linkedin",
            handle: creatorHandle,
            name: "Merge Tester",
            bio: "Public bio",
            followers: 1234,
            publicPostCount: 9,
            actor: "harvestapi/linkedin-profile-posts",
          },
          metrics: { views: 100, likes: 20, replies: 3, comments: 5 },
          actor: "harvestapi/linkedin-profile-posts",
        },
      ],
    };

    const first = await contribute(a.instanceId, a.token, "key-1", payload1);
    expect(first.status).toBe(200);
    expect(first.json).toMatchObject({ ok: true, accepted: 2 });
    expect(first.json.posts.created).toBe(1);
    expect(first.json.metrics.appended).toBe(1);

    const postRows = await pool.query(
      "select * from posts where platform = 'linkedin' and platform_post_id = $1",
      [postId],
    );
    expect(postRows.rowCount).toBe(1);
    const postRow = postRows.rows[0];
    expect(postRow.origin).toBe("library");
    expect(postRow.origin).toBe("library");
    expect(postRow.text).toBe("Initial library text");
    expect(postRow.views).toBe(100);
    expect(postRow.likes).toBe(20);
    expect(postRow.replies).toBe(3);
    expect(new Date(postRow.first_seen_at).toISOString()).toBe(t0.toISOString());
    expect(new Date(postRow.last_seen_at).toISOString()).toBe(t1.toISOString());

    const lcRows = await pool.query(
      "select * from library_creators where platform = 'linkedin' and handle = $1",
      [creatorHandle],
    );
    expect(lcRows.rowCount).toBe(1);
    const lc = lcRows.rows[0];
    expect(lc.name).toBe("Merge Tester");
    expect(lc.followers).toBe(1234);
    expect(lc.contributor_count).toBe(1);
    expect(new Date(lc.last_contributed_at).toISOString()).toBe(t1.toISOString());

    const metricRows = await pool.query(
      "select * from post_metrics where post_id = $1",
      [postRow.id],
    );
    expect(metricRows.rowCount).toBe(1);
    expect(metricRows.rows[0].source).toBe("library");

    const markRows = await pool.query(
      "select * from library_contributor_marks where entity_type = 'creator' and entity_id = $1 and instance_id = $2",
      [lc.id, a.instanceId],
    );
    expect(markRows.rowCount).toBe(1);

    const changesBeforeRetry = await pool.query(
      "select count(*)::int as n from change_log where payload->>'platformPostId' = $1",
      [postId],
    );

    // Idempotent retry returns the same response and writes nothing new.
    const retry = await contribute(a.instanceId, a.token, "key-1", payload1);
    expect(retry.status).toBe(200);
    expect(retry.json).toEqual(first.json);
    expect(retry.headers.get("idempotent-replayed")).toBe("true");
    const postAfterRetry = await pool.query(
      "select count(*)::int as n from posts where platform_post_id = $1",
      [postId],
    );
    expect(postAfterRetry.rows[0].n).toBe(1);
    const metricsAfterRetry = await pool.query(
      "select count(*)::int as n from post_metrics where post_id = $1",
      [postRow.id],
    );
    expect(metricsAfterRetry.rows[0].n).toBe(1);
    const changesAfterRetry = await pool.query(
      "select count(*)::int as n from change_log where payload->>'platformPostId' = $1",
      [postId],
    );
    expect(changesAfterRetry.rows[0].n).toBe(changesBeforeRetry.rows[0].n);

    // Same key, different payload conflicts.
    const conflict = await contribute(a.instanceId, a.token, "key-1", {
      ...payload1,
      items: [],
    });
    expect(conflict.status).toBe(409);

    // Second instance dedupes by (platform, platformPostId) and counts as a contributor.
    const second = await contribute(b.instanceId, b.token, "key-b-1", {
      collectedAt: t1.toISOString(),
      items: [
        {
          type: "post",
          platform: "linkedin",
          platformPostId: postId,
          url: `https://www.linkedin.com/posts/${postId}`,
          kind: "post",
          text: "Initial library text",
          media: [{ type: "image", url: "https://example.com/a.jpg" }],
          postedAt: t0.toISOString(),
          firstSeenAt: t0.toISOString(),
          collectedAt: t1.toISOString(),
          author: {
            platform: "linkedin",
            handle: creatorHandle,
            name: "Merge Tester",
            followers: 1234,
            publicPostCount: 9,
          },
          metrics: { views: 100, likes: 20, replies: 3, comments: 5 },
        },
      ],
    });
    expect(second.status).toBe(200);
    expect(second.json.posts.created).toBe(0);
    const dedupePosts = await pool.query(
      "select count(*)::int as n from posts where platform = 'linkedin' and platform_post_id = $1",
      [postId],
    );
    expect(dedupePosts.rows[0].n).toBe(1);
    const dedupeMetrics = await pool.query(
      "select count(*)::int as n from post_metrics where post_id = $1",
      [postRow.id],
    );
    expect(dedupeMetrics.rows[0].n).toBe(1);
    const lcAfterSecond = await pool.query(
      "select contributor_count from library_creators where id = $1",
      [lc.id],
    );
    expect(lcAfterSecond.rows[0].contributor_count).toBe(2);

    // Newer collection wins content + counters and appends a metric snapshot.
    const newer = await contribute(b.instanceId, b.token, "key-b-2", {
      collectedAt: t2.toISOString(),
      items: [
        {
          type: "post",
          platform: "linkedin",
          platformPostId: postId,
          url: `https://www.linkedin.com/posts/${postId}`,
          kind: "post",
          text: "Updated library text",
          postedAt: t0.toISOString(),
          collectedAt: t2.toISOString(),
          author: {
            platform: "linkedin",
            handle: creatorHandle,
            name: "Merge Tester",
            followers: 1500,
            publicPostCount: 9,
          },
          metrics: { views: 250, likes: 30, replies: 4 },
        },
      ],
    });
    expect(newer.status).toBe(200);
    const postAfterNewer = await pool.query("select * from posts where id = $1", [postRow.id]);
    expect(postAfterNewer.rows[0].text).toBe("Updated library text");
    expect(postAfterNewer.rows[0].views).toBe(250);
    expect(postAfterNewer.rows[0].likes).toBe(30);
    expect(new Date(postAfterNewer.rows[0].last_seen_at).toISOString()).toBe(t2.toISOString());
    expect(new Date(postAfterNewer.rows[0].first_seen_at).toISOString()).toBe(t0.toISOString());
    const metricsAfterNewer = await pool.query(
      "select count(*)::int as n from post_metrics where post_id = $1",
      [postRow.id],
    );
    expect(metricsAfterNewer.rows[0].n).toBe(2);
    expect(newer.json.changes.count).toBeGreaterThan(0);
    const updatedCreator = await pool.query(
      "select followers from library_creators where id = $1",
      [lc.id],
    );
    expect(updatedCreator.rows[0].followers).toBe(1500);

    // Older collection must not overwrite newer content/counters, but firstSeenAt = LEAST.
    const staleT = new Date(t0.getTime() - 60_000);
    const stale = await contribute(a.instanceId, a.token, "key-a-stale", {
      collectedAt: staleT.toISOString(),
      items: [
        {
          type: "post",
          platform: "linkedin",
          platformPostId: postId,
          url: `https://www.linkedin.com/posts/${postId}`,
          kind: "post",
          text: "Stale text",
          postedAt: t0.toISOString(),
          firstSeenAt: staleT.toISOString(),
          collectedAt: staleT.toISOString(),
          metrics: { views: 1, likes: 0 },
        },
      ],
    });
    expect(stale.status).toBe(200);
    const postAfterStale = await pool.query("select * from posts where id = $1", [postRow.id]);
    expect(postAfterStale.rows[0].text).toBe("Updated library text");
    expect(postAfterStale.rows[0].views).toBe(250);
    expect(new Date(postAfterStale.rows[0].first_seen_at).toISOString()).toBe(
      staleT.toISOString(),
    );

    // Metric-only items share the same newest-wins rule.
    const metricOnly = await contribute(a.instanceId, a.token, "key-a-metric", {
      collectedAt: t3.toISOString(),
      items: [
        {
          type: "metric",
          platform: "linkedin",
          platformPostId: postId,
          metrics: { views: 400, likes: 50 },
          capturedAt: t3.toISOString(),
        },
      ],
    });
    expect(metricOnly.status).toBe(200);
    expect(metricOnly.json.metrics.updated).toBe(1);
    const postAfterMetric = await pool.query("select * from posts where id = $1", [postRow.id]);
    expect(postAfterMetric.rows[0].views).toBe(400);
    expect(postAfterMetric.rows[0].likes).toBe(50);
    const metricsAfterMetric = await pool.query(
      "select count(*)::int as n from post_metrics where post_id = $1",
      [postRow.id],
    );
    expect(metricsAfterMetric.rows[0].n).toBe(4);

    // Batches over 500 items are rejected.
    const tooMany = await contribute(a.instanceId, a.token, "key-too-many", {
      items: Array.from({ length: 501 }, () => ({ type: "post" })),
    });
    expect(tooMany.status).toBe(400);
    expect(tooMany.json.code).toBe("batch_too_large");
  });

  it("rejects private fields and strips them from raw payloads and change log", async () => {
    const inst = await createInstance();
    const creatorHandle = `${PREFIX}-private`;
    const postId = `${PREFIX}-private-post`;

    const withTopLevelPrivate = await contribute(inst.instanceId, inst.token, "priv-1", {
      workspaceId: "ws-secret",
      email: "leak@example.com",
      items: [],
    });
    expect(withTopLevelPrivate.status).toBe(400);

    const withItemPrivate = await contribute(inst.instanceId, inst.token, "priv-2", {
      items: [
        {
          type: "post",
          platform: "x",
          platformPostId: postId,
          text: "Should fail",
          postedAt: new Date().toISOString(),
          email: "leak@example.com",
          notes: "private notes",
          author: { platform: "x", handle: creatorHandle, name: "Private Test" },
        },
      ],
    });
    expect(withItemPrivate.status).toBe(400);
    const noPrivatePost = await pool.query("select * from posts where platform_post_id = $1", [
      postId,
    ]);
    expect(noPrivatePost.rowCount).toBe(0);

    const withMediaBytes = await contribute(inst.instanceId, inst.token, "priv-3", {
      items: [
        {
          type: "post",
          platform: "x",
          platformPostId: postId,
          text: "Should fail media",
          postedAt: new Date().toISOString(),
          media: [{ type: "image", url: "https://example.com/x.jpg", bytes: "rawbytes" }],
        },
      ],
    });
    expect(withMediaBytes.status).toBe(400);

    const t = new Date();
    const validWithRaw = await contribute(inst.instanceId, inst.token, "priv-4", {
      collectedAt: t.toISOString(),
      items: [
        {
          type: "post",
          platform: "x",
          platformPostId: postId,
          url: `https://x.com/${creatorHandle}/status/1`,
          text: "Public post with raw",
          postedAt: t.toISOString(),
          author: { platform: "x", handle: creatorHandle, name: "Private Test" },
          metrics: { views: 10, likes: 2 },
          raw: {
            publicThing: "ok",
            nested: { keep: 1 },
            email: "leak@example.com",
            workspaceId: "ws-secret",
            api_key: "sk-secret",
            notes: "private note",
            secret: "hidden",
            mediaBytes: "base64blob",
          },
        },
      ],
    });
    expect(validWithRaw.status).toBe(200);
    const postRows = await pool.query("select * from posts where platform_post_id = $1", [postId]);
    expect(postRows.rowCount).toBe(1);
    const raw = postRows.rows[0].raw;
    expect(raw.publicThing).toBe("ok");
    expect(raw.nested).toEqual({ keep: 1 });
    const rawStr = JSON.stringify(raw);
    expect(rawStr).not.toContain("leak@example.com");
    expect(rawStr).not.toContain("ws-secret");
    expect(rawStr).not.toContain("sk-secret");
    expect(rawStr).not.toContain("private note");
    expect(rawStr).not.toContain("base64blob");
    expect(Object.keys(raw)).not.toContain("email");
    expect(Object.keys(raw)).not.toContain("workspaceId");
    expect(Object.keys(raw)).not.toContain("notes");

    const changeRows = await pool.query(
      "select payload from change_log where payload->>'platformPostId' = $1",
      [postId],
    );
    expect(changeRows.rowCount).toBeGreaterThan(0);
    for (const row of changeRows.rows) {
      const payloadStr = JSON.stringify(row.payload);
      expect(payloadStr).not.toContain("leak@example.com");
      expect(payloadStr).not.toContain("ws-secret");
      expect(payloadStr).not.toContain("sk-secret");
      expect(payloadStr).not.toContain("private note");
    }

    const changes = await getChanges(0, 500);
    expect(changes.status).toBe(200);
    const allPublic = JSON.stringify(changes.json);
    expect(allPublic).not.toContain("leak@example.com");
    expect(allPublic).not.toContain("ws-secret");
    expect(allPublic).not.toContain("ws-demo");
    expect(changes.json.items.every((i: any) => i.entity !== "workspace")).toBe(true);
  });

  it("serves cursor changes with ETag/304 and public payload filtering", async () => {
    const inst = await createInstance();
    const baseline = await maxChangeSeq();
    const creatorHandle = `${PREFIX}-changes`;
    const postId = `${PREFIX}-changes-post`;
    const t = new Date();
    const contribution = await contribute(inst.instanceId, inst.token, "changes-1", {
      collectedAt: t.toISOString(),
      items: [
        {
          type: "post",
          platform: "x",
          platformPostId: postId,
          text: "Changes feed post",
          postedAt: t.toISOString(),
          author: { platform: "x", handle: creatorHandle, name: "Changes Tester" },
          metrics: { views: 42, likes: 4 },
          actor: "altimis/scweet",
        },
      ],
    });
    expect(contribution.status).toBe(200);

    const page = await getChanges(baseline, 500);
    expect(page.status).toBe(200);
    const etag = page.headers.get("etag");
    expect(etag).toBeTruthy();
    expect(page.json.items.some((i: any) => i.payload?.platformPostId === postId)).toBe(true);
    expect(page.json.tombstones).toEqual([]);
    expect(page.json.nextSeq).toBeGreaterThanOrEqual(baseline);
    expect(page.json.hasMore).toBe(false);
    const changeItem = page.json.items.find((i: any) => i.payload?.platformPostId === postId);
    expect(changeItem.op).toBe("upsert");
    expect(changeItem.payload.text).toBe("Changes feed post");
    expect(changeItem.payload.views).toBe(42);

    const notModified = await getChanges(baseline, 500, etag);
    expect(notModified.status).toBe(304);
    expect(notModified.headers.get("etag")).toBe(etag);

    const secondPost = `${PREFIX}-changes-post-2`;
    await contribute(inst.instanceId, inst.token, "changes-2", {
      collectedAt: new Date(t.getTime() + 1000).toISOString(),
      items: [
        {
          type: "post",
          platform: "x",
          platformPostId: secondPost,
          text: "Second changes feed post",
          postedAt: new Date(t.getTime() + 1000).toISOString(),
          author: { platform: "x", handle: creatorHandle, name: "Changes Tester" },
          metrics: { views: 7, likes: 1 },
        },
      ],
    });
    const updatedPage = await getChanges(baseline, 500, etag);
    expect(updatedPage.status).toBe(200);
    const newEtag = updatedPage.headers.get("etag");
    expect(newEtag).not.toBe(etag);
    expect(
      updatedPage.json.items.some((i: any) => i.payload?.platformPostId === secondPost),
    ).toBe(true);

    const limited = await getChanges(0, 2);
    expect(limited.status).toBe(200);
    expect(limited.json.items.length + limited.json.tombstones.length).toBeLessThanOrEqual(2);
    expect(limited.json.hasMore).toBe(true);
    const next = await getChanges(limited.json.nextSeq, 2);
    expect(next.status).toBe(200);
    const seqs1 = [
      ...limited.json.items.map((i: any) => i.seq),
      ...limited.json.tombstones.map((i: any) => i.seq),
    ];
    const seqs2 = [
      ...next.json.items.map((i: any) => i.seq),
      ...next.json.tombstones.map((i: any) => i.seq),
    ];
    expect(Math.min(...seqs2)).toBeGreaterThan(Math.max(...seqs1));

    const badSince = await changesRoute(
      new Request("http://localhost/api/v1/changes?since=abc"),
    );
    expect(badSince.status).toBe(400);
  });

  it("enforces per-instance rate limits while allowing idempotent replays", async () => {
    const inst = await createInstance({ rateLimit: 1 });
    expect(inst.status).toBe(201);
    const creatorHandle = `${PREFIX}-rate`;
    const t = new Date();
    const payload = {
      collectedAt: t.toISOString(),
      items: [
        {
          type: "post",
          platform: "x",
          platformPostId: `${PREFIX}-rate-post-1`,
          text: "Rate limited post",
          postedAt: t.toISOString(),
          author: { platform: "x", handle: creatorHandle, name: "Rate Tester" },
          metrics: { views: 5, likes: 1 },
        },
      ],
    };
    const first = await contribute(inst.instanceId, inst.token, "rate-1", payload);
    expect(first.status).toBe(200);
    const second = await contribute(inst.instanceId, inst.token, "rate-2", {
      ...payload,
      items: [
        {
          ...payload.items[0],
          platformPostId: `${PREFIX}-rate-post-2`,
        },
      ],
    });
    expect(second.status).toBe(429);
    expect(second.headers.get("retry-after")).toBeTruthy();
    const replay = await contribute(inst.instanceId, inst.token, "rate-1", payload);
    expect(replay.status).toBe(200);
    expect(replay.headers.get("idempotent-replayed")).toBe("true");
  });

  it("enqueues and sends local outbox batches with failure retry, and skips in demo mode", async () => {
    const ws = await createTestWorkspace("outbox");
    const instanceId = `inst_${PREFIX}_outbox`;
    track.instances.add(instanceId);
    const token = `oe_lib_${PREFIX}_outbox_token_123456`;
    const handle = `${PREFIX}_outbox`;
    const post1 = `${PREFIX}-outbox-post-1`;
    const post2 = `${PREFIX}-outbox-post-2`;
    const t1 = new Date(Date.now() - 3 * 60_000);
    const t2 = new Date(Date.now() - 2 * 60_000);
    const t3 = new Date(Date.now() - 60_000);

    await insertLocalPost({
      instanceId,
      handle,
      platformPostId: post1,
      postedAt: t1,
      lastSeenAt: t2,
      text: "Local outbox post one",
      views: 50,
      likes: 5,
    });
    const echoPostId = `${PREFIX}-echo-post`;
    await pool.query(
      `insert into posts
        (id, platform, platform_post_id, kind, text, posted_at, first_seen_at, last_seen_at,
         views, origin, collected_by_instance_id)
       values ($1, 'x', $2, 'post', 'Library echo post', $3, $3, $3, 5, 'library', $4)`,
      [`post-lib-echo-${PREFIX}`, echoPostId, t1, instanceId],
    );

    const sinceBefore = await maxChangeSeq();
    const summary = await runLibraryOutbox({
      workspaceId: ws,
      baseUrl,
      instanceId,
      token,
      demoMode: false,
      now: t2,
    });
    expect(summary.skipped).toBeUndefined();
    expect(summary.enqueued).toBeGreaterThanOrEqual(2);
    expect(summary.sent).toBeGreaterThanOrEqual(2);
    expect(summary.failed).toBe(0);
    expect(summary.batches).toBe(1);

    const outboxRows = await pool.query(
      "select * from library_contributions where workspace_id = $1 order by platform_post_id",
      [ws],
    );
    expect(outboxRows.rows.length).toBeGreaterThanOrEqual(2);
    expect(
      outboxRows.rows.some((r) => r.platform_post_id === echoPostId),
    ).toBe(false);
    const post1Row = await pool.query(
      "select origin from posts where platform = 'x' and platform_post_id = $1",
      [post1],
    );
    expect(post1Row.rows[0].origin).toBe("local");
    for (const row of outboxRows.rows) {
      expect(row.status).toBe("sent");
      expect(row.attempts).toBe(1);
      expect(row.sent_at).toBeTruthy();
      expect(JSON.stringify(row.payload)).not.toContain("workspaceId");
      expect(JSON.stringify(row.payload)).not.toContain("workspace_id");
      expect(JSON.stringify(row.payload)).not.toContain("email");
    }
    const instRow = await pool.query(
      "select token_hash from ingest_instances where instance_id = $1",
      [instanceId],
    );
    expect(instRow.rowCount).toBe(1);
    expect(instRow.rows[0].token_hash).toBe(sha256Hex(token));

    const newChanges = await pool.query(
      "select seq, entity, payload from change_log where seq > $1 order by seq asc",
      [sinceBefore],
    );
    for (const row of newChanges.rows) track.seqs.add(Number(row.seq));
    expect(
      newChanges.rows.some((r) => r.payload?.platformPostId === post1),
    ).toBe(true);

    // Add a second local post; simulate remote 500, then retry successfully.
    await insertLocalPost({
      instanceId,
      handle,
      platformPostId: post2,
      postedAt: t2,
      lastSeenAt: t3,
      text: "Local outbox post two",
      views: 12,
      likes: 2,
    });
    failContributions = true;
    const failedRun = await runLibraryOutbox({
      workspaceId: ws,
      baseUrl,
      instanceId,
      token,
      demoMode: false,
      now: t3,
    });
    expect(failedRun.failed).toBeGreaterThanOrEqual(1);
    expect(failedRun.sent).toBe(0);
    const failedRows = await pool.query(
      "select * from library_contributions where workspace_id = $1 and status = 'failed'",
      [ws],
    );
    expect(failedRows.rowCount).toBeGreaterThanOrEqual(1);
    expect(failedRows.rows[0].attempts).toBe(1);
    expect(failedRows.rows[0].last_error).toContain("HTTP 500");

    failContributions = false;
    const retryRun = await runLibraryOutbox({
      workspaceId: ws,
      baseUrl,
      instanceId,
      token,
      demoMode: false,
      now: t3,
    });
    expect(retryRun.sent).toBeGreaterThanOrEqual(1);
    expect(retryRun.failed).toBe(0);
    const sentRows = await pool.query(
      "select * from library_contributions where workspace_id = $1 and platform_post_id = $2",
      [ws, post2],
    );
    expect(sentRows.rows[0].status).toBe("sent");
    expect(sentRows.rows[0].attempts).toBe(2);
    const post2Rows = await pool.query(
      "select count(*)::int as n from posts where platform = 'x' and platform_post_id = $1",
      [post2],
    );
    expect(post2Rows.rows[0].n).toBe(1);
    // New change-log entries from the retry are tracked for cleanup.
    const afterRetryChanges = await pool.query(
      "select seq, payload from change_log where seq > $1",
      [sinceBefore],
    );
    for (const row of afterRetryChanges.rows) {
      if (JSON.stringify(row.payload ?? {}).includes(PREFIX)) track.seqs.add(Number(row.seq));
    }

    // Demo mode makes no network calls and writes no outbox rows.
    const demoWs = await createTestWorkspace("outbox-demo", {
      contributorOptIn: true,
      demoMode: true,
    });
    const demoFetch: typeof fetch = async () => {
      throw new Error("network should not be called in demo mode");
    };
    const demoSummary = await runLibraryOutbox({
      workspaceId: demoWs,
      baseUrl,
      instanceId,
      token,
      demoMode: true,
      fetchImpl: demoFetch,
    });
    expect(demoSummary.skipped).toBe("demo_mode");
    expect(demoSummary.enqueued).toBe(0);
    const demoOutbox = await pool.query(
      "select count(*)::int as n from library_contributions where workspace_id = $1",
      [demoWs],
    );
    expect(demoOutbox.rows[0].n).toBe(0);
  });

  it("pulls changes atomically, handles tombstones, skips opted-out/demo workspaces", async () => {
    const ws = await createTestWorkspace("sync");
    const a = await createInstance();
    const handle = `${PREFIX}-sync`;
    const postId = `${PREFIX}-sync-post`;
    const baseline = await maxChangeSeq();
    const t = new Date();
    const contribution = await contribute(a.instanceId, a.token, "sync-1", {
      collectedAt: t.toISOString(),
      items: [
        {
          type: "creator",
          platform: "linkedin",
          handle,
          name: "Sync Tester",
          bio: "Sync public bio",
          followers: 777,
          publicPostCount: 1,
          actor: "harvestapi/linkedin-profile-posts",
          collectedAt: t.toISOString(),
        },
        {
          type: "post",
          platform: "linkedin",
          platformPostId: postId,
          url: `https://www.linkedin.com/posts/${postId}`,
          kind: "post",
          text: "Pulled library post",
          media: [{ type: "image", url: "https://example.com/sync.jpg" }],
          postedAt: t.toISOString(),
          firstSeenAt: t.toISOString(),
          collectedAt: t.toISOString(),
          author: {
            platform: "linkedin",
            handle,
            name: "Sync Tester",
            bio: "Sync public bio",
            followers: 777,
            publicPostCount: 1,
          },
          metrics: { views: 88, likes: 9, replies: 2 },
          actor: "harvestapi/linkedin-profile-posts",
        },
      ],
    });
    expect(contribution.status).toBe(200);
    const contributedPost = await pool.query(
      "select * from posts where platform = 'linkedin' and platform_post_id = $1",
      [postId],
    );
    expect(contributedPost.rowCount).toBe(1);
    const originalPostId = contributedPost.rows[0].id;
    const lcRows = await pool.query(
      "select * from library_creators where platform = 'linkedin' and handle = $1",
      [handle],
    );
    const originalLcId = lcRows.rows[0].id;
    const accountRow = await pool.query(
      "select id, creator_id from creator_platform_accounts where platform = 'linkedin' and handle = $1",
      [handle],
    );
    const originalCreatorId = accountRow.rows[0].creator_id;

    // Simulate a local instance that has not pulled these rows yet.
    await pool.query("delete from posts where id = $1", [originalPostId]);
    await pool.query("delete from library_contributor_marks where entity_id = $1", [originalLcId]);
    await pool.query("delete from library_creators where id = $1", [originalLcId]);
    await pool.query("delete from creator_platform_accounts where id = $1", [accountRow.rows[0].id]);
    await pool.query("delete from creators where id = $1", [originalCreatorId]);
    await pool.query(
      "insert into library_sync_state (workspace_id, cursor, updated_at) values ($1, $2, now())",
      [ws, baseline],
    );

    const firstPull = await runLibrarySync({
      workspaceId: ws,
      baseUrl,
      demoMode: false,
    });
    expect(firstPull.skipped).toBeUndefined();
    expect(firstPull.pulled).toBeGreaterThan(0);
    expect(firstPull.applied.postsCreated).toBeGreaterThanOrEqual(1);
    expect(firstPull.applied.creatorsCreated).toBeGreaterThanOrEqual(1);
    expect(firstPull.cursor).toBeGreaterThan(baseline);

    const stateRow = await pool.query(
      "select cursor from library_sync_state where workspace_id = $1",
      [ws],
    );
    expect(Number(stateRow.rows[0].cursor)).toBe(firstPull.cursor);

    const pulledPost = await pool.query("select * from posts where id = $1", [originalPostId]);
    expect(pulledPost.rowCount).toBe(1);
    expect(pulledPost.rows[0].origin).toBe("library");
    expect(pulledPost.rows[0].views).toBe(88);
    expect(pulledPost.rows[0].likes).toBe(9);
    expect(pulledPost.rows[0].text).toBe("Pulled library post");
    const pulledMetrics = await pool.query(
      "select count(*)::int as n from post_metrics where post_id = $1 and source = 'library'",
      [originalPostId],
    );
    expect(pulledMetrics.rows[0].n).toBeGreaterThanOrEqual(1);
    const pulledLc = await pool.query("select * from library_creators where id = $1", [
      originalLcId,
    ]);
    expect(pulledLc.rowCount).toBe(1);
    expect(pulledLc.rows[0].name).toBe("Sync Tester");
    expect(pulledLc.rows[0].followers).toBe(777);

    // Second pull is a no-op at the current cursor.
    const secondPull = await runLibrarySync({
      workspaceId: ws,
      baseUrl,
      demoMode: false,
    });
    expect(secondPull.pulled).toBe(0);
    expect(secondPull.cursor).toBe(firstPull.cursor);
    const postCount = await pool.query(
      "select count(*)::int as n from posts where platform_post_id = $1",
      [postId],
    );
    expect(postCount.rows[0].n).toBe(1);

    // Tombstone pull removes origin=library rows.
    const tombstone = await contribute(a.instanceId, a.token, "sync-tombstone-1", {
      collectedAt: new Date(t.getTime() + 2000).toISOString(),
      items: [
        {
          type: "tombstone",
          entity: "post",
          platform: "linkedin",
          platformPostId: postId,
        },
      ],
    });
    expect(tombstone.status).toBe(200);
    // Hosted tombstone removed its copy; simulate a local previously-pulled copy.
    await pool.query(
      `insert into posts
        (id, platform, platform_post_id, kind, text, posted_at, first_seen_at, last_seen_at, origin)
       values ($1, 'linkedin', $2, 'post', 'Pulled library post', $3, $3, $3, 'library')
       on conflict (platform, platform_post_id) do nothing`,
      [originalPostId, postId, t],
    );
    const tombPull = await runLibrarySync({ workspaceId: ws, baseUrl, demoMode: false });
    expect(tombPull.cursor).toBeGreaterThan(firstPull.cursor);
    const afterTomb = await pool.query(
      "select * from posts where platform = 'linkedin' and platform_post_id = $1",
      [postId],
    );
    expect(afterTomb.rowCount).toBe(0);

    // A tombstone must not delete local-origin copies.
    await pool.query(
      `insert into posts
        (id, platform, platform_post_id, kind, text, posted_at, first_seen_at, last_seen_at, origin)
       values ($1, 'linkedin', $2, 'post', 'Local protected copy', $3, $3, $3, 'local')`,
      [`local-${PREFIX}-sync-local`, postId, t],
    );
    const tombstone2 = await contribute(a.instanceId, a.token, "sync-tombstone-2", {
      collectedAt: new Date(t.getTime() + 3000).toISOString(),
      items: [
        {
          type: "tombstone",
          entity: "post",
          platform: "linkedin",
          platformPostId: postId,
        },
      ],
    });
    expect(tombstone2.status).toBe(200);
    await runLibrarySync({ workspaceId: ws, baseUrl, demoMode: false });
    const localCopy = await pool.query(
      "select * from posts where id = $1",
      [`local-${PREFIX}-sync-local`],
    );
    expect(localCopy.rowCount).toBe(1);
    expect(localCopy.rows[0].origin).toBe("local");

    // Opt-out stops future pulls and writes; already pulled data stays.
    const cursorBeforeOptOut = await pool.query(
      "select cursor from library_sync_state where workspace_id = $1",
      [ws],
    );
    const postId2 = `${PREFIX}-sync-post-2`;
    const beforeContrib2 = await maxChangeSeq();
    await contribute(a.instanceId, a.token, "sync-2", {
      collectedAt: new Date(t.getTime() + 4000).toISOString(),
      items: [
        {
          type: "post",
          platform: "linkedin",
          platformPostId: postId2,
          text: "Should not be pulled",
          postedAt: new Date(t.getTime() + 4000).toISOString(),
          author: { platform: "linkedin", handle, name: "Sync Tester" },
          metrics: { views: 1, likes: 0 },
        },
      ],
    });
    await pool.query("delete from posts where platform_post_id = $1", [postId2]);
    const newerSeqs = await pool.query(
      "select seq, payload from change_log where seq > $1",
      [beforeContrib2],
    );
    for (const row of newerSeqs.rows) {
      if (JSON.stringify(row.payload ?? {}).includes(PREFIX)) track.seqs.add(Number(row.seq));
    }
    await pool.query(
      "update workspace_settings set contributor_opt_in = false where workspace_id = $1",
      [ws],
    );
    let optOutFetches = 0;
    const countingFetch: typeof fetch = async (...args) => {
      optOutFetches += 1;
      return fetch(...args);
    };
    const optOutSync = await runLibrarySync({
      workspaceId: ws,
      baseUrl,
      demoMode: false,
      fetchImpl: countingFetch,
    });
    expect(optOutSync.skipped).toBe("opted_out");
    expect(optOutFetches).toBe(0);
    const cursorAfterOptOut = await pool.query(
      "select cursor from library_sync_state where workspace_id = $1",
      [ws],
    );
    expect(String(cursorAfterOptOut.rows[0].cursor)).toBe(
      String(cursorBeforeOptOut.rows[0].cursor),
    );
    const skippedPost = await pool.query(
      "select count(*)::int as n from posts where platform_post_id = $1",
      [postId2],
    );
    expect(skippedPost.rows[0].n).toBe(0);
    expect(localCopy.rowCount).toBe(1);

    const optOutOutbox = await runLibraryOutbox({
      workspaceId: ws,
      baseUrl,
      instanceId: a.instanceId,
      token: a.token,
      demoMode: false,
      fetchImpl: countingFetch,
    });
    expect(optOutOutbox.skipped).toBe("opted_out");
    expect(optOutFetches).toBe(0);

    // Demo mode stops pulls without network calls.
    const demoWs = await createTestWorkspace("sync-demo", {
      contributorOptIn: true,
      demoMode: true,
    });
    const demoPull = await runLibrarySync({
      workspaceId: demoWs,
      baseUrl,
      demoMode: true,
      fetchImpl: countingFetch,
    });
    expect(demoPull.skipped).toBe("demo_mode");
    expect(optOutFetches).toBe(0);
  });

  it("keeps job handler signatures and makes no network calls under OPENEDEN_DEMO_MODE=1", async () => {
    const ws = await createTestWorkspace("handlers", {
      contributorOptIn: true,
      demoMode: true,
    });
    const prevDemo = process.env.OPENEDEN_DEMO_MODE;
    const prevBase = process.env.LIBRARY_BASE_URL;
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    process.env.OPENEDEN_DEMO_MODE = "1";
    process.env.LIBRARY_BASE_URL = baseUrl;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("network forbidden in demo mode");
    }) as typeof fetch;
    try {
      await libraryOutboxHandler({
        data: { workspaceId: ws },
      } as unknown as Job<LibraryOutboxJob>);
      await librarySyncHandler({
        data: { workspaceId: ws },
      } as unknown as Job<LibrarySyncJob>);
    } finally {
      globalThis.fetch = originalFetch;
      if (prevDemo === undefined) delete process.env.OPENEDEN_DEMO_MODE;
      else process.env.OPENEDEN_DEMO_MODE = prevDemo;
      if (prevBase === undefined) delete process.env.LIBRARY_BASE_URL;
      else process.env.LIBRARY_BASE_URL = prevBase;
    }
    expect(fetchCalls).toBe(0);
    const outbox = await pool.query(
      "select count(*)::int as n from library_contributions where workspace_id = $1",
      [ws],
    );
    expect(outbox.rows[0].n).toBe(0);
    const sync = await pool.query(
      "select count(*)::int as n from library_sync_state where workspace_id = $1",
      [ws],
    );
    expect(sync.rows[0].n).toBe(0);
  });
});
