import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  creatorPlatformAccounts,
  creators,
  listCreators,
  listPosts,
  lists,
  posts,
  postScores,
  savedPosts,
} from "@/db/schema";
import { loadTagsForCreators, loadTagsForPosts } from "@/server/tags/load";
import type {
  CreatorOption,
  ListApiItem,
  ListCreatorView,
  ListDetailView,
  ListKind,
  ListPostMedia,
  ListPostView,
  ListSummaryView,
} from "./types";

export class ListError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "ListError";
    this.status = status;
  }
}

export const PROTOTYPE_BUILTIN_LIST_IDS = new Set([
  "gtm-engineers",
  "outbound-playbooks",
  "founder-led-sales",
  "content-formats",
  "saved",
]);

const SEEDED_LIST_ORDER = new Map([
  ["gtm-engineers", 0],
  ["outbound-playbooks", 1],
  ["founder-led-sales", 2],
  ["content-formats", 3],
  ["saved", 4],
]);

const MAX_NAME_LENGTH = 80;
const MAX_DESCRIPTION_LENGTH = 280;
export const MAX_USER_NOTE_LENGTH = 2_000;

export function validateUserNoteInput(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string") {
    throw new ListError("userNote must be a string.", 400);
  }
  if (raw.length > MAX_USER_NOTE_LENGTH) {
    throw new ListError(
      `userNote must be ${MAX_USER_NOTE_LENGTH} characters or fewer.`,
      400,
    );
  }
  const trimmed = raw.trim();
  return trimmed ? trimmed : null;
}

type ListRow = typeof lists.$inferSelect;

function normalizeKind(kind: string): ListKind {
  return kind === "creators" ? "creators" : "posts";
}

export function isBuiltinList(row: Pick<ListRow, "id" | "builtin">): boolean {
  return row.builtin || PROTOTYPE_BUILTIN_LIST_IDS.has(row.id);
}

function isSavedList(row: Pick<ListRow, "id">): boolean {
  return row.id === "saved";
}

function validateName(raw: string): string {
  const name = raw.trim();
  if (!name) throw new ListError("List name is required.", 400);
  if (name.length > MAX_NAME_LENGTH) {
    throw new ListError(`List name must be ${MAX_NAME_LENGTH} characters or fewer.`, 400);
  }
  return name;
}

function validateDescription(raw: string): string {
  const description = raw.trim();
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    throw new ListError(
      `Description must be ${MAX_DESCRIPTION_LENGTH} characters or fewer.`,
      400,
    );
  }
  return description;
}

function validateKind(raw: string | undefined): ListKind {
  if (raw === undefined) return "posts";
  if (raw === "creators" || raw === "posts") return raw;
  throw new ListError("List kind must be creators or posts.", 400);
}

function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "list";
}

async function generateListId(name: string): Promise<string> {
  const base = slugify(name);
  let suffix = 2;
  let candidate = PROTOTYPE_BUILTIN_LIST_IDS.has(base) ? `${base}-${suffix++}` : base;
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const [existing] = await db
      .select({ id: lists.id })
      .from(lists)
      .where(eq(lists.id, candidate))
      .limit(1);
    if (!existing) return candidate;
    candidate = `${base}-${suffix++}`;
  }
  return `${base}-${Date.now()}`;
}

async function getListRow(workspaceId: string, id: string): Promise<ListRow | null> {
  const [row] = await db
    .select()
    .from(lists)
    .where(and(eq(lists.workspaceId, workspaceId), eq(lists.id, id)))
    .limit(1);
  return row ?? null;
}

async function getCounts(listId: string): Promise<{ postCount: number; creatorCount: number }> {
  const [postRow] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(listPosts)
    .where(eq(listPosts.listId, listId));
  const [creatorRow] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(listCreators)
    .where(eq(listCreators.listId, listId));
  return {
    postCount: postRow?.n ?? 0,
    creatorCount: creatorRow?.n ?? 0,
  };
}

function toApiItem(row: ListRow, counts: { postCount: number; creatorCount: number }): ListApiItem {
  return {
    id: row.id,
    slug: row.id,
    name: row.name,
    description: row.description,
    builtin: isBuiltinList(row),
    kind: normalizeKind(row.kind),
    postCount: counts.postCount,
    creatorCount: counts.creatorCount,
  };
}

async function loadSummaries(workspaceId: string): Promise<ListSummaryView[]> {
  const rows = await db
    .select({
      id: lists.id,
      workspaceId: lists.workspaceId,
      name: lists.name,
      description: lists.description,
      builtin: lists.builtin,
      kind: lists.kind,
      createdAt: lists.createdAt,
      updatedAt: lists.updatedAt,
      postCount: sql<number>`(select count(*)::int from list_posts lp where lp.list_id = ${lists.id})`,
      creatorCount: sql<number>`(select count(*)::int from list_creators lc where lc.list_id = ${lists.id})`,
    })
    .from(lists)
    .where(eq(lists.workspaceId, workspaceId));

  const sorted = [...rows].sort((a, b) => {
    const rankDiff =
      (SEEDED_LIST_ORDER.get(a.id) ?? 100) - (SEEDED_LIST_ORDER.get(b.id) ?? 100);
    if (rankDiff !== 0) return rankDiff;
    const createdDiff = a.createdAt.getTime() - b.createdAt.getTime();
    if (createdDiff !== 0) return createdDiff;
    return a.name.localeCompare(b.name);
  });

  const creatorListIds = sorted
    .filter((row) => normalizeKind(row.kind) === "creators")
    .map((row) => row.id);

  const avatarRows = creatorListIds.length
    ? await db
        .select({
          listId: listCreators.listId,
          id: creators.id,
          handle: creators.handle,
          name: creators.name,
          avatarUrl: creators.avatarUrl,
          addedAt: listCreators.addedAt,
        })
        .from(listCreators)
        .innerJoin(creators, eq(creators.id, listCreators.creatorId))
        .where(inArray(listCreators.listId, creatorListIds))
        .orderBy(asc(listCreators.addedAt))
    : [];

  const avatarsByList = new Map<string, ListSummaryView["creatorAvatars"]>();
  for (const row of avatarRows) {
    const bucket = avatarsByList.get(row.listId) ?? [];
    if (bucket.length < 5) {
      bucket.push({
        id: row.id,
        handle: row.handle,
        name: row.name,
        avatarUrl: row.avatarUrl,
      });
    }
    avatarsByList.set(row.listId, bucket);
  }

  return sorted.map((row) => {
    const builtin = isBuiltinList(row);
    const counts = { postCount: row.postCount, creatorCount: row.creatorCount };
    return {
      ...toApiItem(
        {
          id: row.id,
          workspaceId: row.workspaceId,
          name: row.name,
          description: row.description,
          builtin: row.builtin,
          kind: row.kind,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        },
        counts,
      ),
      builtin,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      creatorAvatars: avatarsByList.get(row.id) ?? [],
    };
  });
}

export async function listWorkspaceLists(workspaceId: string): Promise<ListSummaryView[]> {
  return loadSummaries(workspaceId);
}

export async function listWorkspaceListsForApi(workspaceId: string): Promise<ListApiItem[]> {
  const summaries = await loadSummaries(workspaceId);
  return summaries.map(({ id, slug, name, description, builtin, kind, postCount, creatorCount }) => ({
    id,
    slug,
    name,
    description,
    builtin,
    kind,
    postCount,
    creatorCount,
  }));
}

export async function createList(
  workspaceId: string,
  input: { name: string; description?: string; kind?: string },
): Promise<ListApiItem> {
  const name = validateName(input.name);
  const description = validateDescription(input.description ?? "");
  const kind = validateKind(input.kind);

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const id = await generateListId(name);
    try {
      const [row] = await db
        .insert(lists)
        .values({
          id,
          workspaceId,
          name,
          description,
          builtin: false,
          kind,
        })
        .returning();
      return toApiItem(row, { postCount: 0, creatorCount: 0 });
    } catch (err) {
      lastError = err;
      if (attempt === 2) throw err;
    }
  }
  throw lastError instanceof Error ? lastError : new ListError("Could not create list.", 500);
}

export async function updateList(
  workspaceId: string,
  id: string,
  input: { name?: string; description?: string },
): Promise<ListApiItem> {
  const row = await getListRow(workspaceId, id);
  if (!row) throw new ListError("List not found.", 404);
  if (isBuiltinList(row)) throw new ListError("Built-in lists cannot be edited.", 403);

  const patch: Partial<typeof lists.$inferInsert> = { updatedAt: new Date() };
  if (input.name !== undefined) patch.name = validateName(input.name);
  if (input.description !== undefined) {
    patch.description = validateDescription(input.description);
  }

  const [updated] = await db
    .update(lists)
    .set(patch)
    .where(and(eq(lists.workspaceId, workspaceId), eq(lists.id, id)))
    .returning();
  const counts = await getCounts(updated.id);
  return toApiItem(updated, counts);
}

export async function deleteList(workspaceId: string, id: string): Promise<{ ok: true }> {
  const row = await getListRow(workspaceId, id);
  if (!row) throw new ListError("List not found.", 404);
  if (isBuiltinList(row)) throw new ListError("Built-in lists cannot be deleted.", 403);

  await db.delete(lists).where(and(eq(lists.workspaceId, workspaceId), eq(lists.id, id)));
  return { ok: true };
}

function validateItemInput(input: { postId?: string; creatorId?: string }): {
  postId?: string;
  creatorId?: string;
} {
  const postId = input.postId?.trim() || undefined;
  const creatorId = input.creatorId?.trim() || undefined;
  if ((postId && creatorId) || (!postId && !creatorId)) {
    throw new ListError("Provide exactly one of postId or creatorId.", 400);
  }
  return { postId, creatorId };
}

export async function addListItem(
  workspaceId: string,
  listId: string,
  input: { postId?: string; creatorId?: string },
): Promise<{ ok: true }> {
  const { postId, creatorId } = validateItemInput(input);
  const row = await getListRow(workspaceId, listId);
  if (!row) throw new ListError("List not found.", 404);
  const kind = normalizeKind(row.kind);

  if (postId) {
    if (kind !== "posts") {
      throw new ListError("Cannot add a post to a creator list.", 400);
    }
    const [post] = await db
      .select({ id: posts.id })
      .from(posts)
      .where(eq(posts.id, postId))
      .limit(1);
    if (!post) throw new ListError("Post not found.", 404);
    await db.insert(listPosts).values({ listId, postId }).onConflictDoNothing();
    if (isSavedList(row)) {
      await db
        .insert(savedPosts)
        .values({ workspaceId, postId })
        .onConflictDoNothing();
    }
  }

  if (creatorId) {
    if (kind !== "creators") {
      throw new ListError("Cannot add a creator to a post list.", 400);
    }
    const [creator] = await db
      .select({ id: creators.id })
      .from(creators)
      .where(eq(creators.id, creatorId))
      .limit(1);
    if (!creator) throw new ListError("Creator not found.", 404);
    await db
      .insert(listCreators)
      .values({ listId, creatorId })
      .onConflictDoNothing();
  }

  await db
    .update(lists)
    .set({ updatedAt: new Date() })
    .where(and(eq(lists.workspaceId, workspaceId), eq(lists.id, listId)));
  return { ok: true };
}

export async function removeListItem(
  workspaceId: string,
  listId: string,
  input: { postId?: string; creatorId?: string },
): Promise<{ ok: true }> {
  const { postId, creatorId } = validateItemInput(input);
  const row = await getListRow(workspaceId, listId);
  if (!row) throw new ListError("List not found.", 404);

  if (postId) {
    await db
      .delete(listPosts)
      .where(and(eq(listPosts.listId, listId), eq(listPosts.postId, postId)));
    if (isSavedList(row)) {
      await db
        .delete(savedPosts)
        .where(and(eq(savedPosts.workspaceId, workspaceId), eq(savedPosts.postId, postId)));
    }
  }

  if (creatorId) {
    await db
      .delete(listCreators)
      .where(and(eq(listCreators.listId, listId), eq(listCreators.creatorId, creatorId)));
  }

  await db
    .update(lists)
    .set({ updatedAt: new Date() })
    .where(and(eq(lists.workspaceId, workspaceId), eq(lists.id, listId)));
  return { ok: true };
}

export async function getSavedPostIds(workspaceId: string): Promise<string[]> {
  const rows = await db
    .select({ postId: savedPosts.postId })
    .from(savedPosts)
    .where(eq(savedPosts.workspaceId, workspaceId))
    .orderBy(desc(savedPosts.createdAt));
  return rows.map((row) => row.postId);
}

export async function getSavedPostsWithNotes(workspaceId: string): Promise<
  Array<{ postId: string; userNote: string | null; createdAt: string }>
> {
  const rows = await db
    .select({
      postId: savedPosts.postId,
      userNote: savedPosts.userNote,
      createdAt: savedPosts.createdAt,
    })
    .from(savedPosts)
    .where(eq(savedPosts.workspaceId, workspaceId))
    .orderBy(desc(savedPosts.createdAt));
  return rows.map((row) => ({
    postId: row.postId,
    userNote: row.userNote ?? null,
    createdAt:
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : new Date(row.createdAt).toISOString(),
  }));
}

export async function getSavedPostNote(
  workspaceId: string,
  postIdRaw: string,
): Promise<{ postId: string; saved: boolean; userNote: string | null }> {
  const postId = postIdRaw.trim();
  if (!postId) throw new ListError("postId is required.", 400);
  const [row] = await db
    .select({ postId: savedPosts.postId, userNote: savedPosts.userNote })
    .from(savedPosts)
    .where(and(eq(savedPosts.workspaceId, workspaceId), eq(savedPosts.postId, postId)))
    .limit(1);
  return {
    postId,
    saved: Boolean(row),
    userNote: row?.userNote ?? null,
  };
}

export async function updateSavedPostNote(
  workspaceId: string,
  postIdRaw: string,
  rawNote: unknown,
): Promise<{ ok: true; postId: string; userNote: string | null }> {
  const postId = postIdRaw.trim();
  if (!postId) throw new ListError("postId is required.", 400);
  const userNote = validateUserNoteInput(rawNote);
  const [updated] = await db
    .update(savedPosts)
    .set({ userNote })
    .where(and(eq(savedPosts.workspaceId, workspaceId), eq(savedPosts.postId, postId)))
    .returning({ postId: savedPosts.postId });
  if (!updated) throw new ListError("Saved post not found.", 404);

  const [savedList] = await db
    .select({ id: lists.id })
    .from(lists)
    .where(and(eq(lists.workspaceId, workspaceId), eq(lists.id, "saved")))
    .limit(1);
  if (savedList) {
    await db
      .update(listPosts)
      .set({ userNote })
      .where(and(eq(listPosts.listId, savedList.id), eq(listPosts.postId, postId)));
  }
  return { ok: true, postId, userNote };
}

export async function updateListItemNote(
  workspaceId: string,
  listId: string,
  postIdRaw: string,
  rawNote: unknown,
): Promise<{ ok: true; listId: string; postId: string; userNote: string | null }> {
  const postId = postIdRaw.trim();
  if (!postId) throw new ListError("postId is required.", 400);
  const userNote = validateUserNoteInput(rawNote);
  const row = await getListRow(workspaceId, listId);
  if (!row) throw new ListError("List not found.", 404);
  if (normalizeKind(row.kind) !== "posts") {
    throw new ListError("Only post lists can have item notes.", 400);
  }
  const [updated] = await db
    .update(listPosts)
    .set({ userNote })
    .where(and(eq(listPosts.listId, listId), eq(listPosts.postId, postId)))
    .returning({ postId: listPosts.postId });
  if (!updated) throw new ListError("List item not found.", 404);

  if (isSavedList(row)) {
    await db
      .update(savedPosts)
      .set({ userNote })
      .where(and(eq(savedPosts.workspaceId, workspaceId), eq(savedPosts.postId, postId)));
  }
  await db
    .update(lists)
    .set({ updatedAt: new Date() })
    .where(and(eq(lists.workspaceId, workspaceId), eq(lists.id, listId)));
  return { ok: true, listId, postId, userNote };
}

export async function addSavedPost(
  workspaceId: string,
  postIdRaw: string,
): Promise<{ ok: true }> {
  const postId = postIdRaw.trim();
  if (!postId) throw new ListError("postId is required.", 400);
  const [post] = await db
    .select({ id: posts.id })
    .from(posts)
    .where(eq(posts.id, postId))
    .limit(1);
  if (!post) throw new ListError("Post not found.", 404);

  await db.insert(savedPosts).values({ workspaceId, postId }).onConflictDoNothing();

  const [savedList] = await db
    .select()
    .from(lists)
    .where(and(eq(lists.workspaceId, workspaceId), eq(lists.id, "saved")))
    .limit(1);
  if (savedList) {
    await db.insert(listPosts).values({ listId: savedList.id, postId }).onConflictDoNothing();
    await db
      .update(lists)
      .set({ updatedAt: new Date() })
      .where(and(eq(lists.workspaceId, workspaceId), eq(lists.id, savedList.id)));
  }
  return { ok: true };
}

export async function removeSavedPost(
  workspaceId: string,
  postIdRaw: string,
): Promise<{ ok: true }> {
  const postId = postIdRaw.trim();
  if (!postId) throw new ListError("postId is required.", 400);

  await db
    .delete(savedPosts)
    .where(and(eq(savedPosts.workspaceId, workspaceId), eq(savedPosts.postId, postId)));

  const [savedList] = await db
    .select()
    .from(lists)
    .where(and(eq(lists.workspaceId, workspaceId), eq(lists.id, "saved")))
    .limit(1);
  if (savedList) {
    await db
      .delete(listPosts)
      .where(and(eq(listPosts.listId, savedList.id), eq(listPosts.postId, postId)));
    await db
      .update(lists)
      .set({ updatedAt: new Date() })
      .where(and(eq(lists.workspaceId, workspaceId), eq(lists.id, savedList.id)));
  }
  return { ok: true };
}

function pickAccount<T extends { enabled: boolean; platform: string }>(accounts: T[]): T | undefined {
  if (!accounts.length) return undefined;
  return (
    accounts.find((a) => a.enabled) ??
    accounts.find((a) => a.platform === "x") ??
    accounts[0]
  );
}

export async function listCreatorOptions(): Promise<CreatorOption[]> {
  const rows = await db
    .select({
      id: creators.id,
      name: creators.name,
      handle: creators.handle,
      type: creators.type,
      bio: creators.bio,
      avatarUrl: creators.avatarUrl,
    })
    .from(creators)
    .orderBy(asc(creators.name));

  const accountRows = rows.length
    ? await db
        .select({
          creatorId: creatorPlatformAccounts.creatorId,
          followers: creatorPlatformAccounts.followers,
          verified: creatorPlatformAccounts.verified,
          enabled: creatorPlatformAccounts.enabled,
          platform: creatorPlatformAccounts.platform,
        })
        .from(creatorPlatformAccounts)
        .where(
          inArray(
            creatorPlatformAccounts.creatorId,
            rows.map((row) => row.id),
          ),
        )
    : [];

  const accountsByCreator = new Map<string, typeof accountRows>();
  for (const account of accountRows) {
    const bucket = accountsByCreator.get(account.creatorId) ?? [];
    bucket.push(account);
    accountsByCreator.set(account.creatorId, bucket);
  }

  return rows.map((row) => {
    const account = pickAccount(accountsByCreator.get(row.id) ?? []);
    return {
      id: row.id,
      name: row.name,
      handle: row.handle,
      type: row.type,
      bio: row.bio,
      avatarUrl: row.avatarUrl,
      followers: account ? account.followers : null,
      verified: account ? account.verified : false,
    };
  });
}

function toNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeMedia(media: unknown): ListPostMedia | null {
  if (!media) return null;
  if (Array.isArray(media)) {
    for (const item of media) {
      const normalized = normalizeMedia(item);
      if (normalized) return normalized;
    }
    return null;
  }
  if (typeof media === "object") {
    const obj = media as Record<string, unknown>;
    const src =
      typeof obj.src === "string"
        ? obj.src
        : typeof obj.url === "string"
          ? obj.url
          : null;
    if (!src) return null;
    return {
      type: typeof obj.type === "string" ? obj.type : undefined,
      src,
    };
  }
  return null;
}

export async function getListDetail(
  workspaceId: string,
  id: string,
): Promise<ListDetailView | null> {
  const summaries = await loadSummaries(workspaceId);
  const summary = summaries.find((item) => item.id === id);
  if (!summary) return null;

  const row = await getListRow(workspaceId, id);
  if (!row) return null;

  const listCreatorRows = await db
    .select({
      id: creators.id,
      name: creators.name,
      handle: creators.handle,
      type: creators.type,
      bio: creators.bio,
      avatarUrl: creators.avatarUrl,
      addedAt: listCreators.addedAt,
    })
    .from(listCreators)
    .innerJoin(creators, eq(creators.id, listCreators.creatorId))
    .where(eq(listCreators.listId, id))
    .orderBy(asc(listCreators.addedAt));

  const creatorIds = listCreatorRows.map((c) => c.id);
  const creatorTagsMap = await loadTagsForCreators(workspaceId, creatorIds);
  const accountRows = creatorIds.length
    ? await db
        .select({
          creatorId: creatorPlatformAccounts.creatorId,
          followers: creatorPlatformAccounts.followers,
          medianViews: creatorPlatformAccounts.medianViews,
          verified: creatorPlatformAccounts.verified,
          enabled: creatorPlatformAccounts.enabled,
          platform: creatorPlatformAccounts.platform,
        })
        .from(creatorPlatformAccounts)
        .where(inArray(creatorPlatformAccounts.creatorId, creatorIds))
    : [];

  const accountsByCreator = new Map<string, typeof accountRows>();
  for (const account of accountRows) {
    const bucket = accountsByCreator.get(account.creatorId) ?? [];
    bucket.push(account);
    accountsByCreator.set(account.creatorId, bucket);
  }

  const creatorStats = new Map<string, { postCount: number; best: number | null }>();
  if (creatorIds.length) {
    const statRows = await db
      .select({
        creatorId: posts.creatorId,
        postCount: sql<number>`count(distinct ${posts.id})::int`,
        best: sql<string | null>`max(${postScores.multiple})`,
      })
      .from(posts)
      .leftJoin(postScores, eq(postScores.postId, posts.id))
      .where(inArray(posts.creatorId, creatorIds))
      .groupBy(posts.creatorId);
    for (const stat of statRows) {
      if (!stat.creatorId) continue;
      creatorStats.set(stat.creatorId, {
        postCount: stat.postCount,
        best: toNumberOrNull(stat.best),
      });
    }
  }

  const creatorViews: ListCreatorView[] = listCreatorRows.map((c) => {
    const account = pickAccount(accountsByCreator.get(c.id) ?? []);
    const stats = creatorStats.get(c.id);
    return {
      id: c.id,
      name: c.name,
      handle: c.handle,
      type: c.type,
      bio: c.bio,
      avatarUrl: c.avatarUrl,
      followers: account ? account.followers : null,
      verified: account ? account.verified : false,
      addedAt: c.addedAt.toISOString(),
      postCount: stats?.postCount ?? 0,
      medianViews: account ? account.medianViews : null,
      bestMultiple: stats?.best ?? null,
      tags: creatorTagsMap.get(c.id) ?? [],
    };
  });

  const postRows = await db
    .select({
      id: posts.id,
      text: posts.text,
      url: posts.url,
      platform: posts.platform,
      kind: posts.kind,
      postedAt: posts.postedAt,
      addedAt: listPosts.addedAt,
      views: posts.views,
      likes: posts.likes,
      replies: posts.replies,
      reposts: posts.reposts,
      quotes: posts.quotes,
      bookmarks: posts.bookmarks,
      media: posts.media,
      listUserNote: listPosts.userNote,
      savedUserNote: savedPosts.userNote,
      creatorId: posts.creatorId,
      fallbackCreatorName: posts.creatorName,
      creatorName: creators.name,
      handle: creators.handle,
      avatarUrl: creators.avatarUrl,
      creatorType: creators.type,
      verified: creatorPlatformAccounts.verified,
      followers: creatorPlatformAccounts.followers,
      medianViews: creatorPlatformAccounts.medianViews,
      positiveMetric: postScores.metric,
      multiple: postScores.multiple,
      percentile: postScores.percentile,
    })
    .from(listPosts)
    .innerJoin(posts, eq(listPosts.postId, posts.id))
    .leftJoin(creators, eq(posts.creatorId, creators.id))
    .leftJoin(creatorPlatformAccounts, eq(posts.accountId, creatorPlatformAccounts.id))
    .leftJoin(postScores, eq(postScores.postId, posts.id))
    .leftJoin(
      savedPosts,
      and(eq(savedPosts.postId, posts.id), eq(savedPosts.workspaceId, workspaceId)),
    )
    .where(eq(listPosts.listId, id))
    .orderBy(desc(listPosts.addedAt));

  const postsById = new Map<
    string,
    ListPostView & { _metric: string | null }
  >();
  for (const p of postRows) {
    const multiple = toNumberOrNull(p.multiple);
    const percentile = toNumberOrNull(p.percentile);
    const existing = postsById.get(p.id);
    if (existing) {
      const replace =
        (existing.multiple === null && multiple !== null) ||
        (existing._metric !== "views" && p.positiveMetric === "views");
      if (replace) {
        existing.multiple = multiple;
        existing.percentile = percentile;
        existing._metric = p.positiveMetric;
      }
      continue;
    }
    postsById.set(p.id, {
      id: p.id,
      text: p.text,
      url: p.url,
      platform: p.platform,
      kind: p.kind,
      postedAt: p.postedAt.toISOString(),
      addedAt: p.addedAt.toISOString(),
      views: p.views,
      likes: p.likes,
      replies: p.replies,
      reposts: p.reposts,
      quotes: p.quotes,
      bookmarks: p.bookmarks,
      media: normalizeMedia(p.media),
      creatorId: p.creatorId,
      creatorName: p.creatorName ?? p.fallbackCreatorName ?? "Unknown creator",
      handle: p.handle,
      avatarUrl: p.avatarUrl,
      creatorType: p.creatorType,
      verified: p.verified ?? false,
      followers: p.followers,
      medianViews: p.medianViews,
      multiple,
      percentile,
      userNote: p.listUserNote ?? p.savedUserNote ?? null,
      tags: [],
      _metric: p.positiveMetric,
    });
  }

  const postTagMap = await loadTagsForPosts(workspaceId, [...postsById.keys()]);
  const postViews: ListPostView[] = [...postsById.values()].map(
    ({ _metric, ...rest }) => {
      void _metric;
      return { ...rest, tags: postTagMap.get(rest.id) ?? [] };
    },
  );

  return {
    ...summary,
    creators: creatorViews,
    posts: postViews,
  };
}
