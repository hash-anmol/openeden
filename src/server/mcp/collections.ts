import { pool } from "@/lib/db";
import { matchesTagToken, type TagSummary } from "@/lib/tags";
import { listWorkspaceLists, getListDetail, addListItem } from "@/server/lists/service";
import { listTags, replaceCreatorTags, replacePostTags } from "@/server/tags/service";
import { loadCreatorTags, loadPostTags } from "@/server/tags/load";
import { ToolError } from "./errors";
import { findPostByRef } from "./posts";
import { resolveCreatorRef } from "./shared";

export interface ListListsInput {
  kind?: "all" | "posts" | "creators";
  q?: string;
  limit?: number;
  offset?: number;
}

export async function listListsForWorkspace(
  workspaceId: string,
  input: ListListsInput,
): Promise<Record<string, unknown>> {
  const summaries = await listWorkspaceLists(workspaceId);
  const kind = input.kind ?? "all";
  const q = (input.q ?? "").trim().toLowerCase();
  const filtered = summaries.filter((item) => {
    if (kind !== "all" && item.kind !== kind) return false;
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q) ||
      item.id.toLowerCase().includes(q)
    );
  });
  const total = filtered.length;
  const limit = Math.min(200, Math.max(1, Math.floor(input.limit ?? 100)));
  const offset = Math.max(0, Math.floor(input.offset ?? 0));
  const page = filtered.slice(offset, offset + limit);
  return {
    lists: page.map((item) => ({
      id: item.id,
      slug: item.slug,
      name: item.name,
      description: item.description,
      builtin: item.builtin,
      kind: item.kind,
      postCount: item.postCount,
      creatorCount: item.creatorCount,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    })),
    total,
    limit,
    offset,
    hasMore: offset + page.length < total,
  };
}

export interface GetListInput {
  listId?: string;
  id?: string;
  list?: string;
  listName?: string;
  name?: string;
  limit?: number;
  offset?: number;
}

async function resolveWorkspaceList(
  workspaceId: string,
  refs: { id?: string; name?: string },
): Promise<{ id: string; name: string; kind: string; builtin: boolean }> {
  const id = (refs.id ?? "").trim();
  const name = (refs.name ?? "").trim();
  if (!id && !name) throw new ToolError("invalid", "Provide a listId or list name.");
  const result = id
    ? await pool.query<{ id: string; name: string; kind: string; builtin: boolean }>(
        `select id, name, kind, builtin
           from lists
          where workspace_id = $1
            and (id = $2 or lower(name) = lower($3))
          order by (id = $2) desc
          limit 1`,
        [workspaceId, id, name],
      )
    : await pool.query<{ id: string; name: string; kind: string; builtin: boolean }>(
        `select id, name, kind, builtin
           from lists
          where workspace_id = $1 and lower(name) = lower($2)
          limit 1`,
        [workspaceId, name],
      );
  const row = result.rows[0];
  if (!row) throw new ToolError("not-found", "List not found in this workspace.");
  return row;
}

type UserNoteColumns = { posts: boolean; creators: boolean };

let cachedUserNoteColumns: UserNoteColumns | null = null;

async function detectUserNoteColumns(): Promise<UserNoteColumns> {
  if (cachedUserNoteColumns) return cachedUserNoteColumns;
  const result = await pool.query<{ table_name: string }>(
    `select table_name
       from information_schema.columns
      where table_schema = current_schema()
        and column_name = 'user_note'
        and table_name in ('list_posts', 'list_creators')`,
  );
  const names = new Set(result.rows.map((row) => row.table_name));
  cachedUserNoteColumns = {
    posts: names.has("list_posts"),
    creators: names.has("list_creators"),
  };
  return cachedUserNoteColumns;
}

async function loadNotes(
  workspaceId: string,
  listId: string,
): Promise<Map<string, string>> {
  const notes = new Map<string, string>();
  try {
    const fallback = await pool.query<{ item_type: string; item_id: string; user_note: string }>(
      `select item_type, item_id, user_note
         from list_item_notes
        where workspace_id = $1 and list_id = $2`,
      [workspaceId, listId],
    );
    for (const row of fallback.rows) {
      if (row.user_note) notes.set(`${row.item_type}:${row.item_id}`, row.user_note);
    }
  } catch {
    // Older databases before migration 0006 may not have the fallback table yet.
  }
  const columns = await detectUserNoteColumns().catch(() => ({ posts: false, creators: false }));
  if (columns.posts) {
    const result = await pool.query<{ post_id: string; user_note: string | null }>(
      `select lp.post_id, lp.user_note
         from list_posts lp
        where lp.list_id = $1 and lp.user_note is not null and lp.user_note <> ''`,
      [listId],
    ).catch(() => ({ rows: [] }));
    for (const row of result.rows) {
      if (row.user_note) notes.set(`post:${row.post_id}`, row.user_note);
    }
  }
  if (columns.creators) {
    const result = await pool.query<{ creator_id: string; user_note: string | null }>(
      `select lc.creator_id, lc.user_note
         from list_creators lc
        where lc.list_id = $1 and lc.user_note is not null and lc.user_note <> ''`,
      [listId],
    ).catch(() => ({ rows: [] }));
    for (const row of result.rows) {
      if (row.user_note) notes.set(`creator:${row.creator_id}`, row.user_note);
    }
  }
  return notes;
}

export async function getListForWorkspace(
  workspaceId: string,
  input: GetListInput,
): Promise<Record<string, unknown>> {
  const list = await resolveWorkspaceList(workspaceId, {
    id: input.listId ?? input.id ?? input.list,
    name: input.listName ?? input.name,
  });
  const detail = await getListDetail(workspaceId, list.id);
  if (!detail) throw new ToolError("not-found", "List not found in this workspace.");
  const notes = await loadNotes(workspaceId, detail.id);
  let creators = detail.creators.map((creator) => ({
    ...creator,
    userNote: notes.get(`creator:${creator.id}`) ?? null,
  }));
  let posts = detail.posts.map((post) => ({
    ...post,
    userNote: notes.get(`post:${post.id}`) ?? null,
  }));
  if (typeof input.limit === "number" || typeof input.offset === "number") {
    const limit = Math.min(500, Math.max(1, Math.floor(input.limit ?? 100)));
    const offset = Math.max(0, Math.floor(input.offset ?? 0));
    creators = creators.slice(offset, offset + limit);
    posts = posts.slice(offset, offset + limit);
  }
  return {
    list: {
      ...detail,
      creators,
      posts,
    },
  };
}

export interface SaveToListInput {
  listId?: string;
  list?: string;
  listName?: string;
  postIds?: string | string[];
  posts?: string | string[];
  postId?: string;
  post?: string;
  creatorIds?: string | string[];
  creators?: string | string[];
  creatorId?: string;
  creator?: string;
  userNote?: string | null;
  note?: string | null;
}

function toStringArray(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  const input = Array.isArray(value) ? value : [value];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

async function saveUserNote(
  workspaceId: string,
  listId: string,
  itemType: "post" | "creator",
  itemId: string,
  note: string,
): Promise<void> {
  const columns = await detectUserNoteColumns();
  if (itemType === "post" && columns.posts) {
    await pool.query(
      `update list_posts set user_note = $1 where list_id = $2 and post_id = $3`,
      [note, listId, itemId],
    );
    return;
  }
  if (itemType === "creator" && columns.creators) {
    await pool.query(
      `update list_creators set user_note = $1 where list_id = $2 and creator_id = $3`,
      [note, listId, itemId],
    );
    return;
  }
  if (note === "") {
    await pool.query(
      `delete from list_item_notes
        where workspace_id = $1 and list_id = $2 and item_type = $3 and item_id = $4`,
      [workspaceId, listId, itemType, itemId],
    );
    return;
  }
  await pool.query(
    `insert into list_item_notes (workspace_id, list_id, item_type, item_id, user_note, updated_at)
     values ($1, $2, $3, $4, $5, now())
     on conflict (workspace_id, list_id, item_type, item_id)
     do update set user_note = excluded.user_note, updated_at = now()`,
    [workspaceId, listId, itemType, itemId, note],
  );
}

export async function saveToList(
  workspaceId: string,
  input: SaveToListInput,
): Promise<Record<string, unknown>> {
  const postRefs = [
    ...toStringArray(input.postIds),
    ...toStringArray(input.posts),
    ...toStringArray(input.postId),
    ...toStringArray(input.post),
  ];
  const creatorRefs = [
    ...toStringArray(input.creatorIds),
    ...toStringArray(input.creators),
    ...toStringArray(input.creatorId),
    ...toStringArray(input.creator),
  ];
  if (postRefs.length === 0 && creatorRefs.length === 0) {
    throw new ToolError("invalid", "Provide at least one post or creator to save.");
  }
  const listRef = input.listId ?? input.list ?? input.listName;
  let list: { id: string; name: string; kind: string; builtin: boolean };
  if (!listRef) {
    if (postRefs.length === 0) {
      throw new ToolError("invalid", "listId or listName is required for creator lists.");
    }
    const saved = await pool.query<{ id: string; name: string; kind: string; builtin: boolean }>(
      `select id, name, kind, builtin from lists
        where workspace_id = $1 and id = 'saved'
        limit 1`,
      [workspaceId],
    );
    if (!saved.rows[0]) throw new ToolError("not-found", "Saved list not found in this workspace.");
    list = saved.rows[0];
  } else {
    list = await resolveWorkspaceList(workspaceId, {
      id: input.listId ?? input.list,
      name: input.listName,
    });
  }

  const userNoteRaw = input.userNote ?? input.note;
  const userNote =
    userNoteRaw === undefined || userNoteRaw === null ? undefined : String(userNoteRaw).trim();
  if (userNote !== undefined && userNote.length > 2000) {
    throw new ToolError("invalid", "userNote must be 2000 characters or fewer.");
  }

  if (list.kind === "posts" && creatorRefs.length > 0) {
    throw new ToolError("invalid", "This list accepts posts, not creators.");
  }
  if (list.kind === "creators" && postRefs.length > 0) {
    throw new ToolError("invalid", "This list accepts creators, not posts.");
  }

  const items: Record<string, unknown>[] = [];

  if (postRefs.length > 0) {
    const resolvedPosts: { id: string; ref: string }[] = [];
    for (const ref of postRefs) {
      const post = await findPostByRef({ id: ref, url: ref });
      if (!post) throw new ToolError("not-found", `Post not found: ${ref}`);
      resolvedPosts.push({ id: post.id, ref });
    }
    const existingResult = await pool.query<{ post_id: string }>(
      `select post_id from list_posts where list_id = $1 and post_id = any($2::text[])`,
      [list.id, resolvedPosts.map((post) => post.id)],
    );
    const existing = new Set(existingResult.rows.map((row) => row.post_id));
    for (const post of resolvedPosts) {
      await addListItem(workspaceId, list.id, { postId: post.id });
      if (userNote !== undefined) {
        await saveUserNote(workspaceId, list.id, "post", post.id, userNote);
      }
      items.push({
        type: "post",
        id: post.id,
        ref: post.ref,
        alreadyPresent: existing.has(post.id),
        added: !existing.has(post.id),
        userNote: userNote ?? null,
      });
    }
  }

  if (creatorRefs.length > 0) {
    const resolvedCreators: { id: string; handle: string; ref: string }[] = [];
    for (const ref of creatorRefs) {
      const creator = await resolveCreatorRef(ref);
      if (!creator) throw new ToolError("not-found", `Creator not found: ${ref}`);
      resolvedCreators.push({
        id: creator.creator.id,
        handle: creator.creator.handle,
        ref,
      });
    }
    const existingResult = await pool.query<{ creator_id: string }>(
      `select creator_id from list_creators where list_id = $1 and creator_id = any($2::text[])`,
      [list.id, resolvedCreators.map((creator) => creator.id)],
    );
    const existing = new Set(existingResult.rows.map((row) => row.creator_id));
    for (const creator of resolvedCreators) {
      await addListItem(workspaceId, list.id, { creatorId: creator.id });
      if (userNote !== undefined) {
        await saveUserNote(workspaceId, list.id, "creator", creator.id, userNote);
      }
      items.push({
        type: "creator",
        id: creator.id,
        handle: creator.handle,
        ref: creator.ref,
        alreadyPresent: existing.has(creator.id),
        added: !existing.has(creator.id),
        userNote: userNote ?? null,
      });
    }
  }

  return {
    listId: list.id,
    listName: list.name,
    kind: list.kind,
    items,
    addedCount: items.filter((item) => item.added).length,
    alreadyPresent: items.filter((item) => item.alreadyPresent).length,
    saved: true,
    userNote: userNote ?? null,
  };
}

export interface ListTagsInput {
  q?: string;
  source?: string;
}

export async function listTagsForWorkspace(
  workspaceId: string,
  input: ListTagsInput,
): Promise<Record<string, unknown>> {
  const tags = await listTags(workspaceId, {
    source: input.source ?? null,
    q: input.q ?? null,
  });
  return { tags, total: tags.length };
}

export interface UpdateTagsInput {
  target?: "creator" | "post";
  targetType?: "creator" | "post";
  creator?: string;
  creatorId?: string;
  handle?: string;
  postId?: string;
  post?: string;
  postUrl?: string;
  url?: string;
  add?: string | string[];
  addTags?: string | string[];
  remove?: string | string[];
  removeTags?: string | string[];
  set?: string | string[];
  tags?: string | string[];
}

function matchesAnyToken(tag: TagSummary, tokens: string[]): boolean {
  return tokens.some((token) => matchesTagToken(tag, token));
}

export async function updateTags(
  workspaceId: string,
  input: UpdateTagsInput,
): Promise<Record<string, unknown>> {
  const set = toStringArray(input.set ?? input.tags);
  const add = toStringArray(input.add ?? input.addTags);
  const remove = toStringArray(input.remove ?? input.removeTags);
  const hasSet = input.set !== undefined || input.tags !== undefined;
  if (!hasSet && add.length === 0 && remove.length === 0) {
    throw new ToolError("invalid", "Provide tags to add, remove or set.");
  }
  const targetType =
    input.targetType ??
    input.target ??
    (input.postId || input.post || input.postUrl || input.url ? "post" : "creator");
  if (targetType !== "creator" && targetType !== "post") {
    throw new ToolError("invalid", "target must be creator or post.");
  }

  const buildFinalTokens = (current: TagSummary[]): string[] => {
    const currentUser = current.filter((tag) => tag.source === "user");
    const baseTokens = hasSet ? [...set] : currentUser.map((tag) => tag.id);
    const effective = baseTokens.filter((token) => {
      if (remove.length === 0) return true;
      const matchingCurrent = currentUser.find((tag) => matchesTagToken(tag, token));
      if (matchingCurrent && matchesAnyToken(matchingCurrent, remove)) return false;
      return !remove.some((removal) => removal.toLowerCase() === token.toLowerCase());
    });
    for (const token of add) {
      if (!effective.some((existing) => existing.toLowerCase() === token.toLowerCase())) {
        effective.push(token);
      }
    }
    return effective;
  };

  if (targetType === "creator") {
    const ref = (input.creator ?? input.handle ?? input.creatorId ?? "").trim();
    if (!ref) throw new ToolError("invalid", "Provide a creator handle, id or profile URL.");
    const resolved = await resolveCreatorRef(ref);
    if (!resolved) throw new ToolError("not-found", "Creator not found.");
    const current = await loadCreatorTags(workspaceId, resolved.creator.id);
    const finalTokens = buildFinalTokens(current);
    const result = await replaceCreatorTags(workspaceId, resolved.creator.handle, {
      tags: finalTokens,
    });
    const previousNames = new Set(current.filter((tag) => tag.source === "user").map((tag) => tag.name.toLowerCase()));
    const nextNames = new Set(result.tags.filter((tag) => tag.source === "user").map((tag) => tag.name.toLowerCase()));
    return {
      targetType: "creator",
      targetId: resolved.creator.id,
      handle: resolved.creator.handle,
      tags: result.tags,
      added: result.tags.filter((tag) => !previousNames.has(tag.name.toLowerCase())).map((tag) => tag.name),
      removed: current
        .filter((tag) => tag.source === "user" && !nextNames.has(tag.name.toLowerCase()))
        .map((tag) => tag.name),
    };
  }

  const postRef = (input.postId ?? input.post ?? input.url ?? input.postUrl ?? "").trim();
  if (!postRef) throw new ToolError("invalid", "Provide a postId or post URL.");
  const post = await findPostByRef({
    id: input.postId ?? input.post,
    url: input.postUrl ?? input.url ?? input.post,
  });
  if (!post) throw new ToolError("not-found", "Post not found.");
  const current = await loadPostTags(workspaceId, post.id);
  const finalTokens = buildFinalTokens(current);
  const result = await replacePostTags(workspaceId, post.id, {
    tags: finalTokens,
  });
  const previousNames = new Set(current.filter((tag) => tag.source === "user").map((tag) => tag.name.toLowerCase()));
  const nextNames = new Set(result.tags.filter((tag) => tag.source === "user").map((tag) => tag.name.toLowerCase()));
  return {
    targetType: "post",
    targetId: post.id,
    postId: post.id,
    tags: result.tags,
    added: result.tags.filter((tag) => !previousNames.has(tag.name.toLowerCase())).map((tag) => tag.name),
    removed: current
      .filter((tag) => tag.source === "user" && !nextNames.has(tag.name.toLowerCase()))
      .map((tag) => tag.name),
  };
}

