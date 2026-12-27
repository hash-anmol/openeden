import { describe, expect, it } from "vitest";
import { and, eq, notInArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { creators, lists, listPosts, postScores, posts, savedPosts } from "@/db/schema";
import {
  addListItem,
  addSavedPost,
  createList,
  deleteList,
  getListDetail,
  getSavedPostIds,
  listWorkspaceListsForApi,
  removeListItem,
  removeSavedPost,
  updateList,
} from "@/server/lists/service";

const WORKSPACE = "ws-demo";

function uniqueSuffix() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

describe("lists service", () => {
  it("returns seeded builtin lists with API shape and computed counts", async () => {
    const rows = await listWorkspaceListsForApi(WORKSPACE);
    expect(rows.length).toBeGreaterThanOrEqual(5);

    const gtm = rows.find((row) => row.id === "gtm-engineers");
    expect(gtm).toBeDefined();
    expect(gtm?.slug).toBe("gtm-engineers");
    expect(gtm?.builtin).toBe(true);
    expect(gtm?.kind).toBe("creators");
    expect(gtm?.creatorCount).toBeGreaterThan(0);
    expect(gtm?.postCount).toBeGreaterThan(0);
    expect(Object.keys(gtm ?? {}).sort()).toEqual(
      ["builtin", "creatorCount", "description", "id", "kind", "name", "postCount", "slug"].sort(),
    );

    const saved = rows.find((row) => row.id === "saved");
    expect(saved).toBeDefined();
    expect(saved?.builtin).toBe(true);
    expect(saved?.kind).toBe("posts");
    expect(saved?.postCount).toBeGreaterThan(0);

    for (const row of rows) {
      expect(row.slug).toBe(row.id);
      expect(row.name.length).toBeGreaterThan(0);
      expect(row.postCount).toBeGreaterThanOrEqual(0);
      expect(row.creatorCount).toBeGreaterThanOrEqual(0);
    }
  });

  it("creates, updates, scopes and deletes a custom list", async () => {
    const suffix = uniqueSuffix();
    const name = `zz LUK35 Create ${suffix}`;
    const createdIds: string[] = [];
    try {
      const created = await createList(WORKSPACE, {
        name: `  ${name}  `,
        description: "  custom list  ",
      });
      createdIds.push(created.id);
      expect(created.name).toBe(name);
      expect(created.description).toBe("custom list");
      expect(created.builtin).toBe(false);
      expect(created.kind).toBe("posts");
      expect(created.slug).toBe(created.id);
      expect(created.postCount).toBe(0);
      expect(created.creatorCount).toBe(0);

      const duplicateName = await createList(WORKSPACE, { name });
      createdIds.push(duplicateName.id);
      expect(duplicateName.id).not.toBe(created.id);
      expect(duplicateName.id.startsWith(`${created.id}-`)).toBe(true);

      const updated = await updateList(WORKSPACE, created.id, {
        name: `${name} renamed`,
        description: "updated desc",
      });
      expect(updated.id).toBe(created.id);
      expect(updated.name).toBe(`${name} renamed`);
      expect(updated.description).toBe("updated desc");

      const detail = await getListDetail(WORKSPACE, created.id);
      expect(detail?.name).toBe(`${name} renamed`);
      expect(detail?.posts).toEqual([]);
      expect(detail?.creators).toEqual([]);

      expect(await getListDetail("ws-not-this-workspace", created.id)).toBeNull();
      await expect(
        updateList("ws-not-this-workspace", created.id, { name: "nope" }),
      ).rejects.toMatchObject({ name: "ListError", status: 404 });

      await expect(deleteList(WORKSPACE, created.id)).resolves.toEqual({ ok: true });
      createdIds.splice(createdIds.indexOf(created.id), 1);
      expect(await getListDetail(WORKSPACE, created.id)).toBeNull();
      await expect(deleteList(WORKSPACE, created.id)).rejects.toMatchObject({
        name: "ListError",
        status: 404,
      });
    } finally {
      for (const id of createdIds) {
        await db.delete(lists).where(eq(lists.id, id));
      }
    }
  });

  it("rejects editing and deleting builtin lists including Saved", async () => {
    await expect(
      updateList(WORKSPACE, "saved", { name: "Not allowed" }),
    ).rejects.toMatchObject({ name: "ListError", status: 403 });
    await expect(deleteList(WORKSPACE, "saved")).rejects.toMatchObject({
      name: "ListError",
      status: 403,
    });
    await expect(deleteList(WORKSPACE, "gtm-engineers")).rejects.toMatchObject({
      name: "ListError",
      status: 403,
    });
    await expect(
      updateList(WORKSPACE, "outbound-playbooks", { description: "nope" }),
    ).rejects.toMatchObject({ name: "ListError", status: 403 });

    const saved = await getListDetail(WORKSPACE, "saved");
    expect(saved?.name).toBe("Saved posts");
    expect(saved?.kind).toBe("posts");
    expect(saved?.builtin).toBe(true);
    expect(saved).not.toBeNull();
  });

  it("adds and removes list items with kind and existence validation", async () => {
    const suffix = uniqueSuffix();
    const [post] = await db
      .select({ id: posts.id })
      .from(posts)
      .innerJoin(postScores, eq(postScores.postId, posts.id))
      .where(sql`${postScores.multiple} is not null`)
      .limit(1);
    const [creator] = await db.select({ id: creators.id }).from(creators).limit(1);
    expect(post).toBeDefined();
    expect(creator).toBeDefined();

    let postsListId: string | null = null;
    let creatorsListId: string | null = null;
    try {
      const postsList = await createList(WORKSPACE, {
        name: `zz LUK35 Posts ${suffix}`,
        kind: "posts",
      });
      postsListId = postsList.id;

      await expect(
        addListItem(WORKSPACE, postsList.id, { creatorId: creator.id }),
      ).rejects.toMatchObject({ name: "ListError", status: 400 });
      await expect(
        addListItem(WORKSPACE, postsList.id, { postId: "missing-post-luk35" }),
      ).rejects.toMatchObject({ name: "ListError", status: 404 });
      await expect(addListItem(WORKSPACE, postsList.id, {})).rejects.toMatchObject({
        name: "ListError",
        status: 400,
      });
      await expect(
        addListItem(WORKSPACE, postsList.id, {
          postId: post.id,
          creatorId: creator.id,
        }),
      ).rejects.toMatchObject({ name: "ListError", status: 400 });

      await expect(
        addListItem(WORKSPACE, postsList.id, { postId: post.id }),
      ).resolves.toEqual({ ok: true });
      await expect(
        addListItem(WORKSPACE, postsList.id, { postId: post.id }),
      ).resolves.toEqual({ ok: true });

      let detail = await getListDetail(WORKSPACE, postsList.id);
      expect(detail?.posts).toHaveLength(1);
      expect(detail?.postCount).toBe(1);
      expect(detail?.posts[0]?.id).toBe(post.id);
      expect(detail?.posts[0]?.multiple).not.toBeNull();

      await expect(
        removeListItem(WORKSPACE, postsList.id, { postId: post.id }),
      ).resolves.toEqual({ ok: true });
      await expect(
        removeListItem(WORKSPACE, postsList.id, { postId: post.id }),
      ).resolves.toEqual({ ok: true });
      detail = await getListDetail(WORKSPACE, postsList.id);
      expect(detail?.posts).toHaveLength(0);
      expect(detail?.postCount).toBe(0);

      const creatorsList = await createList(WORKSPACE, {
        name: `zz LUK35 Creators ${suffix}`,
        kind: "creators",
      });
      creatorsListId = creatorsList.id;

      await expect(
        addListItem(WORKSPACE, creatorsList.id, { postId: post.id }),
      ).rejects.toMatchObject({ name: "ListError", status: 400 });
      await expect(
        addListItem(WORKSPACE, creatorsList.id, { creatorId: "missing-creator-luk35" }),
      ).rejects.toMatchObject({ name: "ListError", status: 404 });
      await expect(
        addListItem(WORKSPACE, creatorsList.id, { creatorId: creator.id }),
      ).resolves.toEqual({ ok: true });
      await expect(
        addListItem(WORKSPACE, creatorsList.id, { creatorId: creator.id }),
      ).resolves.toEqual({ ok: true });

      detail = await getListDetail(WORKSPACE, creatorsList.id);
      expect(detail?.creators).toHaveLength(1);
      expect(detail?.creatorCount).toBe(1);
      expect(detail?.creators[0]?.id).toBe(creator.id);
      expect(detail?.creators[0]?.postCount).toBeGreaterThan(0);

      await expect(
        removeListItem(WORKSPACE, creatorsList.id, { creatorId: creator.id }),
      ).resolves.toEqual({ ok: true });
      detail = await getListDetail(WORKSPACE, creatorsList.id);
      expect(detail?.creators).toHaveLength(0);
      expect(detail?.creatorCount).toBe(0);
    } finally {
      if (postsListId) await db.delete(lists).where(eq(lists.id, postsListId));
      if (creatorsListId) await db.delete(lists).where(eq(lists.id, creatorsListId));
    }
  });

  it("adds and removes saved posts idempotently and syncs the Saved list", async () => {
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
    expect(candidate).toBeDefined();
    const postId = candidate.id;

    try {
      await expect(addSavedPost(WORKSPACE, postId)).resolves.toEqual({ ok: true });
      await expect(addSavedPost(WORKSPACE, postId)).resolves.toEqual({ ok: true });

      let savedIds = await getSavedPostIds(WORKSPACE);
      expect(savedIds.filter((id) => id === postId)).toHaveLength(1);

      let detail = await getListDetail(WORKSPACE, "saved");
      expect(detail?.posts.some((p) => p.id === postId)).toBe(true);
      expect(detail?.posts.filter((p) => p.id === postId)).toHaveLength(1);

      await expect(addSavedPost(WORKSPACE, "missing-post-luk35")).rejects.toMatchObject({
        name: "ListError",
        status: 404,
      });
      await expect(addSavedPost(WORKSPACE, "   ")).rejects.toMatchObject({
        name: "ListError",
        status: 400,
      });

      await expect(removeSavedPost(WORKSPACE, postId)).resolves.toEqual({ ok: true });
      await expect(removeSavedPost(WORKSPACE, postId)).resolves.toEqual({ ok: true });

      savedIds = await getSavedPostIds(WORKSPACE);
      expect(savedIds).not.toContain(postId);
      detail = await getListDetail(WORKSPACE, "saved");
      expect(detail?.posts.some((p) => p.id === postId)).toBe(false);

      await expect(addListItem(WORKSPACE, "saved", { postId })).resolves.toEqual({
        ok: true,
      });
      expect(await getSavedPostIds(WORKSPACE)).toContain(postId);
      await expect(removeListItem(WORKSPACE, "saved", { postId })).resolves.toEqual({
        ok: true,
      });
      expect(await getSavedPostIds(WORKSPACE)).not.toContain(postId);
    } finally {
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
