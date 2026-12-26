import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { env } from "@/lib/env";
import { db, pool } from "@/lib/db";
import {
  creatorPlatformAccounts,
  creators,
  posts,
  trackingConfigs,
  users,
  workspaceSettings,
  workspaces,
} from "@/db/schema";
import { deterministicTagColor, normalizeTagSlug } from "@/lib/tags";
import { DEFAULT_OUTLIER_RULES } from "@/server/settings/rules";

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
  DELETE as deleteTagRoute,
  GET as getTagsRoute,
  PATCH as patchTagRoute,
  POST as postTagRoute,
} from "@/app/api/tags/route";
import { POST as postMergeRoute } from "@/app/api/tags/merge/route";
import {
  GET as getCreatorTagsRoute,
  PUT as putCreatorTagsRoute,
} from "@/app/api/creators/[handle]/tags/route";
import {
  GET as getPostTagsRoute,
  PUT as putPostTagsRoute,
} from "@/app/api/posts/[id]/tags/route";
import { GET as getCreatorDetailRoute } from "@/app/api/creators/[handle]/route";
import { GET as getCreatorsRoute } from "@/app/api/creators/route";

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

const suffix = `tagsapi-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const USER_ID = `usr-${suffix}`;
const WORKSPACE_ID = `ws-${suffix}`;
const CREATOR_ID = `cr-${suffix}`;
const ACCOUNT_ID = `acc-${suffix}`;
const CREATOR_HANDLE = `tagapi_${suffix.replace(/[^a-zA-Z0-9_]/g, "_")}`;
const EXTRA_CREATOR_ID = `cr2-${suffix}`;
const EXTRA_ACCOUNT_ID = `acc2-${suffix}`;
const EXTRA_HANDLE = `tagapi2_${suffix.replace(/[^a-zA-Z0-9_]/g, "_")}`;
const postId = `post-${suffix}`;

function ctx(): FakeCtx {
  return {
    user: { id: USER_ID, name: "Tags API", email: `${suffix}@openeden.test`, role: "admin" },
    workspace: {
      id: WORKSPACE_ID,
      name: "Tags API Workspace",
      slug: `${suffix}-ws`,
      onboardingComplete: true,
      settings: {
        outlierRules: DEFAULT_OUTLIER_RULES,
        creatorTypes: ["Founder"],
        defaultIncludeReplies: true,
        defaultIncludeReposts: false,
      },
    },
    instance: {},
  };
}

function jsonRequest(url: string, method: string, body: unknown): Request {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function cleanupFixtures() {
  await pool.query("delete from tracking_configs where workspace_id = $1", [WORKSPACE_ID]);
  await pool.query("delete from creator_platform_accounts where creator_id = ANY($1::text[])", [
    [CREATOR_ID, EXTRA_CREATOR_ID],
  ]);
  await pool.query("delete from creators where id = ANY($1::text[])", [
    [CREATOR_ID, EXTRA_CREATOR_ID],
  ]);
  await pool.query("delete from posts where id = $1", [postId]);
}

async function cleanup() {
  await pool.query("delete from tags where workspace_id = $1", [WORKSPACE_ID]);
  await cleanupFixtures();
}

async function seedFixtures() {
  await cleanupFixtures();
  await db.insert(creators).values([
    { id: CREATOR_ID, name: "Tag API Creator", handle: CREATOR_HANDLE, type: "Founder", origin: "local" },
    { id: EXTRA_CREATOR_ID, name: "Tag API Two", handle: EXTRA_HANDLE, type: "Founder", origin: "local" },
  ]);
  await db.insert(creatorPlatformAccounts).values([
    {
      id: ACCOUNT_ID,
      creatorId: CREATOR_ID,
      platform: "x",
      handle: CREATOR_HANDLE,
      platformUserId: CREATOR_HANDLE,
    },
    {
      id: EXTRA_ACCOUNT_ID,
      creatorId: EXTRA_CREATOR_ID,
      platform: "x",
      handle: EXTRA_HANDLE,
      platformUserId: EXTRA_HANDLE,
    },
  ]);
  await db.insert(trackingConfigs).values([
    { id: `tc-${suffix}-1`, workspaceId: WORKSPACE_ID, accountId: ACCOUNT_ID, platform: "x" },
    { id: `tc-${suffix}-2`, workspaceId: WORKSPACE_ID, accountId: EXTRA_ACCOUNT_ID, platform: "x" },
  ]);
  await db.insert(posts).values({
    id: postId,
    platform: "x",
    platformPostId: postId,
    text: "API taggable post",
    postedAt: new Date("2026-12-20T12:00:00Z"),
    origin: "local",
  });
}

describe.skipIf(!dbAvailable)("tags API routes", () => {
  beforeAll(async () => {
    await cleanup();
    await pool.query("delete from workspace_settings where workspace_id = $1", [WORKSPACE_ID]);
    await pool.query("delete from workspaces where id = $1", [WORKSPACE_ID]);
    await pool.query("delete from users where id = $1", [USER_ID]);
    await db.insert(users).values({
      id: USER_ID,
      name: "Tags API",
      email: `${suffix}@openeden.test`,
      role: "admin",
    });
    await db.insert(workspaces).values({
      id: WORKSPACE_ID,
      name: "Tags API Workspace",
      slug: `${suffix}-ws`,
      ownerId: USER_ID,
      onboardingComplete: true,
    });
    await db.insert(workspaceSettings).values({
      workspaceId: WORKSPACE_ID,
      outlierRules: DEFAULT_OUTLIER_RULES,
    });
  });

  beforeEach(async () => {
    await cleanup();
    await seedFixtures();
  });

  afterEach(async () => {
    await cleanup();
    auth.ctx = null;
  });

  afterAll(async () => {
    await cleanup();
    await pool.query("delete from workspace_settings where workspace_id = $1", [WORKSPACE_ID]);
    await pool.query("delete from workspaces where id = $1", [WORKSPACE_ID]);
    await pool.query("delete from users where id = $1", [USER_ID]);
    await pool.end();
  });

  it("returns 401 JSON for unauthenticated requests", async () => {
    auth.ctx = null;
    const responses = await Promise.all([
      getTagsRoute(new Request("http://localhost/api/tags")),
      postTagRoute(jsonRequest("http://localhost/api/tags", "POST", { name: "x" })),
      patchTagRoute(jsonRequest("http://localhost/api/tags", "PATCH", { id: "x", name: "y" })),
      deleteTagRoute(new Request("http://localhost/api/tags?id=x", { method: "DELETE" })),
      postMergeRoute(jsonRequest("http://localhost/api/tags/merge", "POST", { targetId: "y" })),
      getCreatorTagsRoute(new Request("http://localhost/api/creators/a/tags"), {
        params: Promise.resolve({ handle: CREATOR_HANDLE }),
      }),
      putCreatorTagsRoute(jsonRequest("http://localhost/api/creators/a/tags", "PUT", {}), {
        params: Promise.resolve({ handle: CREATOR_HANDLE }),
      }),
      getPostTagsRoute(new Request(`http://localhost/api/posts/${postId}/tags`), {
        params: Promise.resolve({ id: postId }),
      }),
      putPostTagsRoute(jsonRequest(`http://localhost/api/posts/${postId}/tags`, "PUT", {}), {
        params: Promise.resolve({ id: postId }),
      }),
      getCreatorDetailRoute(new Request("http://localhost/api/creators/a"), {
        params: Promise.resolve({ handle: CREATOR_HANDLE }),
      }),
      getCreatorsRoute(new Request("http://localhost/api/creators")),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toEqual({ error: "Unauthorized" });
    }
  });

  it("supports tag CRUD, dedup, search, usage counts, colors and validation", async () => {
    auth.ctx = ctx();
    const createRes = await postTagRoute(
      jsonRequest("http://localhost/api/tags", "POST", { name: "Great Hook" }),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      tag: { id: string; name: string; slug: string; color: string; source: string };
      created: boolean;
    };
    expect(created.created).toBe(true);
    expect(created.tag.slug).toBe("great-hook");
    expect(created.tag.color).toBe(deterministicTagColor("great-hook"));
    expect(created.tag.source).toBe("user");

    const dupRes = await postTagRoute(
      jsonRequest("http://localhost/api/tags", "POST", { name: "  GREAT HOOK " }),
    );
    expect(dupRes.status).toBe(200);
    const dup = (await dupRes.json()) as { tag: { id: string }; created: boolean };
    expect(dup.created).toBe(false);
    expect(dup.tag.id).toBe(created.tag.id);

    const badName = await postTagRoute(
      jsonRequest("http://localhost/api/tags", "POST", { name: "   " }),
    );
    expect(badName.status).toBe(400);
    const badColor = await postTagRoute(
      jsonRequest("http://localhost/api/tags", "POST", { name: "Nope", color: "rainbow" }),
    );
    expect(badColor.status).toBe(400);

    const recolorRes = await patchTagRoute(
      jsonRequest("http://localhost/api/tags", "PATCH", {
        id: created.tag.id,
        name: "Hook Ideas",
        color: "pink",
      }),
    );
    expect(recolorRes.status).toBe(200);
    const recolored = (await recolorRes.json()) as {
      tag: { name: string; slug: string; color: string };
    };
    expect(recolored.tag).toMatchObject({ name: "Hook Ideas", slug: "hook-ideas", color: "pink" });

    const aiRes = await postTagRoute(
      jsonRequest("http://localhost/api/tags", "POST", { name: "Hook Ideas", source: "ai" }),
    );
    expect(aiRes.status).toBe(201);
    const aiTag = (await aiRes.json()) as { tag: { id: string; source: string } };
    expect(aiTag.tag.source).toBe("ai");

    const listRes = await getTagsRoute(new Request("http://localhost/api/tags?source=ai&q=hook"));
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { tags: Array<{ id: string; source: string }> };
    expect(listed.tags.map((tag) => tag.id)).toEqual([aiTag.tag.id]);

    const deleteRes = await deleteTagRoute(
      new Request(`http://localhost/api/tags?id=${aiTag.tag.id}`, { method: "DELETE" }),
    );
    expect(deleteRes.status).toBe(200);
    await expect(deleteRes.json()).resolves.toEqual({ ok: true, id: aiTag.tag.id });

    const missingDelete = await deleteTagRoute(
      new Request("http://localhost/api/tags?id=missing", { method: "DELETE" }),
    );
    expect(missingDelete.status).toBe(404);
  });

  it("supports inline creator/post tag updates, detail tags and tag filters", async () => {
    auth.ctx = ctx();
    const putCreator = await putCreatorTagsRoute(
      jsonRequest("http://localhost/api/creators/placeholder/tags", "PUT", {
        tagNames: ["Great Hook", "Inline New"],
      }),
      { params: Promise.resolve({ handle: CREATOR_HANDLE }) },
    );
    expect(putCreator.status).toBe(200);
    const creatorPayload = (await putCreator.json()) as {
      tags: Array<{ id: string; name: string; color: string; source: string }>;
    };
    expect(creatorPayload.tags.map((tag) => tag.name).sort()).toEqual([
      "Great Hook",
      "Inline New",
    ]);
    const inline = creatorPayload.tags.find((tag) => tag.name === "Inline New");
    expect(inline?.color).toBe(deterministicTagColor(normalizeTagSlug("Inline New")));

    const lowDup = await putCreatorTagsRoute(
      jsonRequest("http://localhost/api/creators/placeholder/tags", "PUT", {
        tagNames: ["inline new", "Great Hook"],
      }),
      { params: Promise.resolve({ handle: CREATOR_HANDLE }) },
    );
    expect(lowDup.status).toBe(200);

    const detailRes = await getCreatorDetailRoute(
      new Request("http://localhost/api/creators/placeholder"),
      { params: Promise.resolve({ handle: CREATOR_HANDLE }) },
    );
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      creator: { type: string; tags: Array<{ name: string }> };
    };
    expect(["Great Hook", "Inline New"]).toContain(detail.creator.type);
    expect(detail.creator.tags.map((tag) => tag.name).sort()).toEqual([
      "Great Hook",
      "Inline New",
    ]);

    const second = await putCreatorTagsRoute(
      jsonRequest("http://localhost/api/creators/placeholder/tags", "PUT", {
        tagNames: ["Second Tag"],
      }),
      { params: Promise.resolve({ handle: EXTRA_HANDLE }) },
    );
    expect(second.status).toBe(200);
    const extra = await putCreatorTagsRoute(
      jsonRequest("http://localhost/api/creators/placeholder/tags", "PUT", {
        tagNames: ["Second Tag", "Great Hook"],
      }),
      { params: Promise.resolve({ handle: EXTRA_HANDLE }) },
    );
    expect(extra.status).toBe(200);

    const tagsRes = await getTagsRoute(new Request("http://localhost/api/tags"));
    const tagsList = (await tagsRes.json()) as {
      tags: Array<{ id: string; slug: string; creatorCount: number }>;
    };
    const hookTag = tagsList.tags.find((tag) => tag.slug === "great-hook");
    const secondTag = tagsList.tags.find((tag) => tag.slug === "second-tag");
    expect(hookTag?.creatorCount).toBe(2);
    expect(secondTag?.creatorCount).toBe(1);

    const anyRes = await getCreatorsRoute(
      new Request(
        `http://localhost/api/creators?tags=${encodeURIComponent("great-hook,second-tag")}&tagMode=any`,
      ),
    );
    expect(anyRes.status).toBe(200);
    const anyData = (await anyRes.json()) as { creators: Array<{ handle: string }> };
    expect(anyData.creators.map((row) => row.handle).sort()).toEqual(
      [CREATOR_HANDLE, EXTRA_HANDLE].sort(),
    );

    const allRes = await getCreatorsRoute(
      new Request(
        `http://localhost/api/creators?tags=${encodeURIComponent("great-hook,second-tag")}&tagMode=all`,
      ),
    );
    const allData = (await allRes.json()) as { creators: Array<{ handle: string }> };
    expect(allData.creators.map((row) => row.handle)).toEqual([EXTRA_HANDLE]);

    const putPost = await putPostTagsRoute(
      jsonRequest("http://localhost/api/posts/placeholder/tags", "PUT", {
        tagNames: ["Thumbnail Ref", "Thread Idea"],
      }),
      { params: Promise.resolve({ id: postId }) },
    );
    expect(putPost.status).toBe(200);
    const postPayload = (await putPost.json()) as {
      tags: Array<{ id: string; name: string }>;
    };
    expect(postPayload.tags.map((tag) => tag.name).sort()).toEqual([
      "Thread Idea",
      "Thumbnail Ref",
    ]);

    const getPost = await getPostTagsRoute(
      new Request(`http://localhost/api/posts/${postId}/tags`),
      { params: Promise.resolve({ id: postId }) },
    );
    expect(getPost.status).toBe(200);
    const postTagsPayload = (await getPost.json()) as { tags: Array<{ name: string }> };
    expect(postTagsPayload.tags).toHaveLength(2);

    const getCreatorTags = await getCreatorTagsRoute(
      new Request("http://localhost/api/creators/placeholder/tags"),
      { params: Promise.resolve({ handle: CREATOR_HANDLE }) },
    );
    const creatorTagsPayload = (await getCreatorTags.json()) as {
      tags: Array<{ name: string }>;
    };
    expect(creatorTagsPayload.tags).toHaveLength(2);
  });

  it("merges duplicate tags through PATCH and /api/tags/merge and preserves AI tags", async () => {
    auth.ctx = ctx();
    const targetRes = await postTagRoute(
      jsonRequest("http://localhost/api/tags", "POST", { name: "Hooks" }),
    );
    const sourceRes = await postTagRoute(
      jsonRequest("http://localhost/api/tags", "POST", { name: "Hook" }),
    );
    const target = ((await targetRes.json()) as { tag: { id: string } }).tag;
    const source = ((await sourceRes.json()) as { tag: { id: string } }).tag;

    await putCreatorTagsRoute(
      jsonRequest("http://localhost/api/creators/placeholder/tags", "PUT", {
        tagIds: [target.id, source.id],
      }),
      { params: Promise.resolve({ handle: CREATOR_HANDLE }) },
    );
    await putPostTagsRoute(
      jsonRequest("http://localhost/api/posts/placeholder/tags", "PUT", {
        tagIds: [target.id, source.id],
      }),
      { params: Promise.resolve({ id: postId }) },
    );

    const mergeRes = await patchTagRoute(
      jsonRequest("http://localhost/api/tags", "PATCH", {
        id: source.id,
        mergeInto: target.id,
      }),
    );
    expect(mergeRes.status).toBe(200);
    const merged = (await mergeRes.json()) as {
      tag: { id: string; creatorCount: number; postCount: number };
      merged: number;
    };
    expect(merged.merged).toBe(1);
    expect(merged.tag).toMatchObject({ id: target.id, creatorCount: 1, postCount: 1 });

    const secondSource = (
      (await (
        await postTagRoute(jsonRequest("http://localhost/api/tags", "POST", { name: "Hookz" }))
      ).json()) as { tag: { id: string } }
    ).tag;
    const mergeRouteRes = await postMergeRoute(
      jsonRequest("http://localhost/api/tags/merge", "POST", {
        sourceIds: [secondSource.id],
        targetId: target.id,
      }),
    );
    expect(mergeRouteRes.status).toBe(200);

    const aiTag = (
      (await (
        await postTagRoute(
          jsonRequest("http://localhost/api/tags", "POST", { name: "AI Voice", source: "ai" }),
        )
      ).json()) as { tag: { id: string } }
    ).tag;
    await putCreatorTagsRoute(
      jsonRequest("http://localhost/api/creators/placeholder/tags", "PUT", {
        tagIds: [aiTag.id],
      }),
      { params: Promise.resolve({ handle: CREATOR_HANDLE }) },
    );
    const userUpdate = await putCreatorTagsRoute(
      jsonRequest("http://localhost/api/creators/placeholder/tags", "PUT", {
        tagNames: ["User Only"],
      }),
      { params: Promise.resolve({ handle: CREATOR_HANDLE }) },
    );
    const userPayload = (await userUpdate.json()) as {
      tags: Array<{ name: string; source: string }>;
    };
    expect(userPayload.tags.some((tag) => tag.source === "ai" && tag.name === "AI Voice")).toBe(true);
    expect(userPayload.tags.some((tag) => tag.source === "user" && tag.name === "User Only")).toBe(true);
  });
});
