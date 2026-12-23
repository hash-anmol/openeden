import { afterEach, describe, expect, it, vi } from "vitest";
import { and, eq, notInArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { creators, lists, listPosts, posts, savedPosts } from "@/db/schema";
import { getSavedPostIds, removeSavedPost } from "@/server/lists/service";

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

import { GET as getLists, POST as postLists } from "@/app/api/lists/route";
import {
  DELETE as deleteListRoute,
  PATCH as patchListRoute,
} from "@/app/api/lists/[id]/route";
import {
  DELETE as deleteItemRoute,
  POST as postItemRoute,
} from "@/app/api/lists/[id]/items/route";
import {
  DELETE as deleteSavedRoute,
  GET as getSavedRoute,
  POST as postSavedRoute,
} from "@/app/api/saved-posts/route";

const WORKSPACE = "ws-demo";

function demoCtx(): FakeCtx {
  return {
    user: {
      id: "usr-seed-admin",
      name: "Anmol",
      email: "admin@openeden.local",
      role: "admin",
    },
    workspace: {
      id: WORKSPACE,
      name: "Anmol's GTM Lab",
      slug: "anmol-gtm-lab",
      onboardingComplete: true,
      settings: {},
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

function uniqueSuffix() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

afterEach(() => {
  auth.ctx = null;
});

describe("lists API routes", () => {
  it("returns 401 JSON for unauthenticated requests", async () => {
    auth.ctx = null;
    const responses = await Promise.all([
      getLists(),
      postLists(jsonRequest("http://localhost/api/lists", "POST", { name: "x" })),
      patchListRoute(
        jsonRequest("http://localhost/api/lists/saved", "PATCH", { name: "x" }),
        { params: Promise.resolve({ id: "saved" }) },
      ),
      deleteListRoute(
        new Request("http://localhost/api/lists/saved", { method: "DELETE" }),
        { params: Promise.resolve({ id: "saved" }) },
      ),
      postItemRoute(
        jsonRequest("http://localhost/api/lists/saved/items", "POST", {
          postId: "x",
        }),
        { params: Promise.resolve({ id: "saved" }) },
      ),
      getSavedRoute(),
      postSavedRoute(
        jsonRequest("http://localhost/api/saved-posts", "POST", { postId: "x" }),
      ),
      deleteSavedRoute(
        new Request("http://localhost/api/saved-posts?postId=x", { method: "DELETE" }),
      ),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toEqual({ error: "Unauthorized" });
    }
  });

  it("supports the list CRUD contract and rejects builtin edits", async () => {
    auth.ctx = demoCtx();
    const suffix = uniqueSuffix();
    const name = `zz LUK35 API ${suffix}`;
    let createdId: string | null = null;

    try {
      const createResponse = await postLists(
        jsonRequest("http://localhost/api/lists", "POST", {
          name: `  ${name}  `,
          description: "api test",
          kind: "posts",
        }),
      );
      expect(createResponse.status).toBe(201);
      const createdPayload = (await createResponse.json()) as {
        list: {
          id: string;
          slug: string;
          name: string;
          description: string;
          builtin: boolean;
          kind: string;
          postCount: number;
          creatorCount: number;
        };
      };
      expect(createdPayload.list).toMatchObject({
        name,
        description: "api test",
        builtin: false,
        kind: "posts",
        postCount: 0,
        creatorCount: 0,
      });
      expect(createdPayload.list.slug).toBe(createdPayload.list.id);
      createdId = createdPayload.list.id;

      const getResponse = await getLists();
      expect(getResponse.status).toBe(200);
      const getPayload = (await getResponse.json()) as {
        lists: { id: string; slug: string; builtin: boolean; kind: string }[];
      };
      expect(getPayload.lists.some((item) => item.id === createdId)).toBe(true);
      expect(getPayload.lists.some((item) => item.id === "saved" && item.builtin)).toBe(true);

      const invalidCreate = await postLists(
        jsonRequest("http://localhost/api/lists", "POST", { name: "   " }),
      );
      expect(invalidCreate.status).toBe(400);

      const patchResponse = await patchListRoute(
        jsonRequest(`http://localhost/api/lists/${createdId}`, "PATCH", {
          name: `${name} renamed`,
          description: "renamed",
        }),
        { params: Promise.resolve({ id: createdId }) },
      );
      expect(patchResponse.status).toBe(200);
      const patchedPayload = (await patchResponse.json()) as {
        list: { id: string; name: string; description: string };
      };
      expect(patchedPayload.list.id).toBe(createdId);
      expect(patchedPayload.list.name).toBe(`${name} renamed`);
      expect(patchedPayload.list.description).toBe("renamed");

      const emptyPatch = await patchListRoute(
        jsonRequest(`http://localhost/api/lists/${createdId}`, "PATCH", {
          name: "   ",
        }),
        { params: Promise.resolve({ id: createdId }) },
      );
      expect(emptyPatch.status).toBe(400);

      const deleteResponse = await deleteListRoute(
        new Request(`http://localhost/api/lists/${createdId}`, { method: "DELETE" }),
        { params: Promise.resolve({ id: createdId }) },
      );
      expect(deleteResponse.status).toBe(200);
      await expect(deleteResponse.json()).resolves.toEqual({ ok: true });
      createdId = null;

      for (const builtinId of ["saved", "gtm-engineers"]) {
        const builtinDelete = await deleteListRoute(
          new Request(`http://localhost/api/lists/${builtinId}`, { method: "DELETE" }),
          { params: Promise.resolve({ id: builtinId }) },
        );
        expect(builtinDelete.status).toBe(403);
        const builtinDeletePayload = (await builtinDelete.json()) as { error: string };
        expect(builtinDeletePayload.error.length).toBeGreaterThan(0);

        const builtinPatch = await patchListRoute(
          jsonRequest(`http://localhost/api/lists/${builtinId}`, "PATCH", {
            name: "Nope",
          }),
          { params: Promise.resolve({ id: builtinId }) },
        );
        expect(builtinPatch.status).toBe(403);
      }
    } finally {
      if (createdId) await db.delete(lists).where(eq(lists.id, createdId));
    }
  });

  it("adds and removes list items via routes with validation", async () => {
    auth.ctx = demoCtx();
    const suffix = uniqueSuffix();
    const [post] = await db.select({ id: posts.id }).from(posts).limit(1);
    const [creator] = await db.select({ id: creators.id }).from(creators).limit(1);
    let createdId: string | null = null;

    try {
      const createResponse = await postLists(
        jsonRequest("http://localhost/api/lists", "POST", {
          name: `zz LUK35 Items ${suffix}`,
          kind: "posts",
        }),
      );
      expect(createResponse.status).toBe(201);
      const createdPayload = (await createResponse.json()) as { list: { id: string } };
      createdId = createdPayload.list.id;

      const addResponse = await postItemRoute(
        jsonRequest(`http://localhost/api/lists/${createdId}/items`, "POST", {
          postId: post.id,
        }),
        { params: Promise.resolve({ id: createdId }) },
      );
      expect(addResponse.status).toBe(200);
      await expect(addResponse.json()).resolves.toEqual({ ok: true });

      const addAgain = await postItemRoute(
        jsonRequest(`http://localhost/api/lists/${createdId}/items`, "POST", {
          postId: post.id,
        }),
        { params: Promise.resolve({ id: createdId }) },
      );
      expect(addAgain.status).toBe(200);

      const wrongKind = await postItemRoute(
        jsonRequest(`http://localhost/api/lists/${createdId}/items`, "POST", {
          creatorId: creator.id,
        }),
        { params: Promise.resolve({ id: createdId }) },
      );
      expect(wrongKind.status).toBe(400);

      const emptyBody = await postItemRoute(
        jsonRequest(`http://localhost/api/lists/${createdId}/items`, "POST", {}),
        { params: Promise.resolve({ id: createdId }) },
      );
      expect(emptyBody.status).toBe(400);

      const getAfterAdd = await getLists();
      const listPayload = (await getAfterAdd.json()) as {
        lists: { id: string; postCount: number }[];
      };
      expect(listPayload.lists.find((item) => item.id === createdId)?.postCount).toBe(1);

      const removeResponse = await deleteItemRoute(
        new Request(
          `http://localhost/api/lists/${createdId}/items?postId=${encodeURIComponent(post.id)}`,
          { method: "DELETE" },
        ),
        { params: Promise.resolve({ id: createdId }) },
      );
      expect(removeResponse.status).toBe(200);
      await expect(removeResponse.json()).resolves.toEqual({ ok: true });

      const getAfterRemove = await getLists();
      const removePayload = (await getAfterRemove.json()) as {
        lists: { id: string; postCount: number }[];
      };
      expect(removePayload.lists.find((item) => item.id === createdId)?.postCount).toBe(0);

      const missingQuery = await deleteItemRoute(
        new Request(`http://localhost/api/lists/${createdId}/items`, {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: createdId }) },
      );
      expect(missingQuery.status).toBe(400);

      const missingList = await postItemRoute(
        jsonRequest("http://localhost/api/lists/no-such-list-luk35/items", "POST", {
          postId: post.id,
        }),
        { params: Promise.resolve({ id: "no-such-list-luk35" }) },
      );
      expect(missingList.status).toBe(404);
    } finally {
      if (createdId) await db.delete(lists).where(eq(lists.id, createdId));
    }
  });

  it("saves and unsaves posts through the saved-posts routes", async () => {
    auth.ctx = demoCtx();
    const originalRows = await db
      .select({ updatedAt: lists.updatedAt })
      .from(lists)
      .where(eq(lists.id, "saved"))
      .limit(1);
    const originalUpdatedAt = originalRows[0]?.updatedAt;

    const initialSaved = await getSavedPostIds(WORKSPACE);
    const [candidate] = initialSaved.length
      ? await db
          .select({ id: posts.id })
          .from(posts)
          .where(notInArray(posts.id, initialSaved))
          .limit(1)
      : await db.select({ id: posts.id }).from(posts).limit(1);
    const postId = candidate.id;

    try {
      const saveResponse = await postSavedRoute(
        jsonRequest("http://localhost/api/saved-posts", "POST", { postId }),
      );
      expect(saveResponse.status).toBe(200);
      await expect(saveResponse.json()).resolves.toEqual({ ok: true });

      const saveAgain = await postSavedRoute(
        jsonRequest("http://localhost/api/saved-posts", "POST", { postId }),
      );
      expect(saveAgain.status).toBe(200);

      const getResponse = await getSavedRoute();
      expect(getResponse.status).toBe(200);
      const getPayload = (await getResponse.json()) as { postIds: string[] };
      expect(getPayload.postIds.filter((id) => id === postId)).toHaveLength(1);

      const deleteResponse = await deleteSavedRoute(
        new Request(
          `http://localhost/api/saved-posts?postId=${encodeURIComponent(postId)}`,
          { method: "DELETE" },
        ),
      );
      expect(deleteResponse.status).toBe(200);
      await expect(deleteResponse.json()).resolves.toEqual({ ok: true });

      const getAfter = await getSavedRoute();
      const afterPayload = (await getAfter.json()) as { postIds: string[] };
      expect(afterPayload.postIds).not.toContain(postId);

      const badBody = await postSavedRoute(
        jsonRequest("http://localhost/api/saved-posts", "POST", {}),
      );
      expect(badBody.status).toBe(400);

      const missingPost = await postSavedRoute(
        jsonRequest("http://localhost/api/saved-posts", "POST", {
          postId: "missing-post-luk35",
        }),
      );
      expect(missingPost.status).toBe(404);

      const badDelete = await deleteSavedRoute(
        new Request("http://localhost/api/saved-posts", { method: "DELETE" }),
      );
      expect(badDelete.status).toBe(400);
    } finally {
      await removeSavedPost(WORKSPACE, postId);
      await db
        .delete(savedPosts)
        .where(and(eq(savedPosts.workspaceId, WORKSPACE), eq(savedPosts.postId, postId)));
      await db
        .delete(listPosts)
        .where(and(eq(listPosts.listId, "saved"), eq(listPosts.postId, postId)));
      if (originalUpdatedAt) {
        await db
          .update(lists)
          .set({ updatedAt: originalUpdatedAt })
          .where(eq(lists.id, "saved"));
      }
    }
  });
});
