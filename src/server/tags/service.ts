import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { creatorTags, creators, postTags, posts, tags } from "@/db/schema";
import {
  deterministicTagColor,
  isTagColor,
  isTagSource,
  matchesTagToken,
  normalizeTagSlug,
  normalizeTagSource,
  type TagColor,
  type TagSource,
  type TagSummary,
  type TagView,
} from "@/lib/tags";
import { resolveCreatorByHandle } from "@/server/creators/service";
import { listWorkspaceTagsWithUsage, loadCreatorTags, loadPostTags } from "./load";

const MAX_TAG_NAME_LENGTH = 80;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export class TagError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "TagError";
    this.status = status;
    this.code = code;
  }
}

type TagRow = typeof tags.$inferSelect;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

interface TagViewRow extends TagRow {
  creatorCount: number | string;
  postCount: number | string;
}

export function cleanTagName(raw: unknown): string {
  if (typeof raw !== "string") throw new TagError(400, "INVALID_TAG", "Tag name is required.");
  const name = raw.trim();
  if (!name) throw new TagError(400, "INVALID_TAG", "Tag name is required.");
  if (name.length > MAX_TAG_NAME_LENGTH) {
    throw new TagError(
      400,
      "INVALID_TAG",
      `Tag name must be ${MAX_TAG_NAME_LENGTH} characters or fewer.`,
    );
  }
  if (CONTROL_CHARS.test(name)) {
    throw new TagError(400, "INVALID_TAG", "Tag names cannot contain control characters.");
  }
  return name;
}

function toTagSummary(row: Pick<TagRow, "id" | "name" | "slug" | "color" | "source">): TagSummary {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    color: isTagColor(row.color) ? row.color : "gray",
    source: isTagSource(row.source) ? row.source : "user",
  };
}

function toTagView(row: TagViewRow): TagView {
  return {
    ...toTagSummary(row),
    createdAt:
      row.createdAt instanceof Date ? row.createdAt.toISOString() : new Date(row.createdAt).toISOString(),
    creatorCount: Number(row.creatorCount ?? 0),
    postCount: Number(row.postCount ?? 0),
  };
}

const TAG_VIEW_SELECT = {
  id: tags.id,
  workspaceId: tags.workspaceId,
  name: tags.name,
  slug: tags.slug,
  color: tags.color,
  source: tags.source,
  createdAt: tags.createdAt,
  creatorCount: sql<number>`(select count(*)::int from creator_tags ct where ct.tag_id = ${tags.id})`,
  postCount: sql<number>`(select count(*)::int from post_tags pt where pt.tag_id = ${tags.id})`,
};

export async function listTags(
  workspaceId: string,
  opts?: { source?: string | null; q?: string | null },
): Promise<TagView[]> {
  const conditions = [eq(tags.workspaceId, workspaceId)];
  if (opts?.source !== undefined && opts.source !== null && opts.source !== "") {
    if (!isTagSource(opts.source)) {
      throw new TagError(400, "INVALID_SOURCE", "Source must be user or ai.");
    }
    conditions.push(eq(tags.source, opts.source));
  }
  const q = (opts?.q ?? "").trim().toLowerCase();
  if (q) {
    const pattern = `%${q}%`;
    conditions.push(
      or(sql`lower(${tags.name}) like ${pattern}`, sql`lower(${tags.slug}) like ${pattern}`)!,
    );
  }
  return listWorkspaceTagsWithUsage(workspaceId, {
    source: conditions.length > 1 ? (opts?.source as TagSource) : undefined,
    q,
  });
}

async function getTagViewById(workspaceId: string, id: string): Promise<TagView | null> {
  const [row] = await db
    .select(TAG_VIEW_SELECT)
    .from(tags)
    .where(and(eq(tags.workspaceId, workspaceId), eq(tags.id, id)))
    .limit(1);
  return row ? toTagView(row as TagViewRow) : null;
}

export async function createTag(
  workspaceId: string,
  input: { name: string; color?: string; source?: string },
): Promise<{ tag: TagView; created: boolean }> {
  const name = cleanTagName(input.name);
  const source: TagSource = input.source === undefined ? "user" : isTagSource(input.source) ? input.source : "user";
  if (input.source !== undefined && !isTagSource(input.source)) {
    throw new TagError(400, "INVALID_SOURCE", "Source must be user or ai.");
  }
  if (input.color !== undefined && !isTagColor(input.color)) {
    throw new TagError(400, "INVALID_COLOR", "Choose a valid tag color.");
  }
  const slug = normalizeTagSlug(name);
  const color: TagColor = input.color ?? deterministicTagColor(slug);

  const [existing] = await db
    .select()
    .from(tags)
    .where(
      and(eq(tags.workspaceId, workspaceId), eq(tags.source, source), eq(tags.slug, slug)),
    )
    .limit(1);
  if (existing) {
    const view = await getTagViewById(workspaceId, existing.id);
    if (view) return { tag: view, created: false };
  }

  const [inserted] = await db
    .insert(tags)
    .values({
      id: `tag-${randomUUID()}`,
      workspaceId,
      name,
      slug,
      color,
      source,
    })
    .onConflictDoNothing()
    .returning();

  if (inserted) {
    return {
      tag: {
        ...toTagSummary(inserted),
        createdAt: inserted.createdAt.toISOString(),
        creatorCount: 0,
        postCount: 0,
      },
      created: true,
    };
  }

  const [raced] = await db
    .select()
    .from(tags)
    .where(
      and(eq(tags.workspaceId, workspaceId), eq(tags.source, source), eq(tags.slug, slug)),
    )
    .limit(1);
  if (!raced) throw new TagError(500, "TAG_CREATE_FAILED", "Could not create tag.");
  const view = await getTagViewById(workspaceId, raced.id);
  if (!view) throw new TagError(500, "TAG_CREATE_FAILED", "Could not create tag.");
  return { tag: view, created: false };
}

export async function updateTag(
  workspaceId: string,
  input: { id: string; name?: string; color?: string },
): Promise<TagView> {
  const [row] = await db
    .select()
    .from(tags)
    .where(and(eq(tags.workspaceId, workspaceId), eq(tags.id, input.id)))
    .limit(1);
  if (!row) throw new TagError(404, "NOT_FOUND", "Tag not found in this workspace.");

  const updates: Partial<typeof tags.$inferInsert> = {};
  if (input.name !== undefined) {
    const name = cleanTagName(input.name);
    const slug = normalizeTagSlug(name);
    const [conflict] = await db
      .select({ id: tags.id })
      .from(tags)
      .where(
        and(
          eq(tags.workspaceId, workspaceId),
          eq(tags.source, row.source),
          eq(tags.slug, slug),
        ),
      )
      .limit(1);
    if (conflict && conflict.id !== row.id) {
      throw new TagError(
        409,
        "TAG_EXISTS",
        "Another tag already uses that name. Merge the duplicate tags instead.",
      );
    }
    updates.name = name;
    updates.slug = slug;
  }
  if (input.color !== undefined) {
    if (!isTagColor(input.color)) {
      throw new TagError(400, "INVALID_COLOR", "Choose a valid tag color.");
    }
    updates.color = input.color;
  }
  if (Object.keys(updates).length === 0) {
    throw new TagError(400, "INVALID_PATCH", "Provide a name or color to update.");
  }

  const [updated] = await db
    .update(tags)
    .set(updates)
    .where(and(eq(tags.workspaceId, workspaceId), eq(tags.id, input.id)))
    .returning();
  if (!updated) throw new TagError(404, "NOT_FOUND", "Tag not found in this workspace.");
  const view = await getTagViewById(workspaceId, updated.id);
  if (!view) throw new TagError(404, "NOT_FOUND", "Tag not found in this workspace.");
  return view;
}

export async function mergeTags(
  workspaceId: string,
  input: { sourceIds: string[]; targetId: string },
): Promise<{
  tag: TagView;
  merged: number;
  movedCreators: number;
  movedPosts: number;
}> {
  const targetId = input.targetId.trim();
  const sourceIds = [
    ...new Set(input.sourceIds.map((id) => id.trim()).filter((id) => id && id !== targetId)),
  ];
  if (!targetId) throw new TagError(400, "INVALID_MERGE", "Choose a target tag.");
  if (sourceIds.length === 0) {
    throw new TagError(400, "INVALID_MERGE", "Choose at least one duplicate tag to merge.");
  }

  const rows = await db
    .select()
    .from(tags)
    .where(
      and(
        eq(tags.workspaceId, workspaceId),
        inArray(tags.id, [targetId, ...sourceIds]),
      ),
    );
  const target = rows.find((row) => row.id === targetId);
  if (!target) throw new TagError(404, "NOT_FOUND", "Target tag not found in this workspace.");
  const sourceRows = rows.filter((row) => sourceIds.includes(row.id));
  if (sourceRows.length !== sourceIds.length) {
    throw new TagError(404, "NOT_FOUND", "One or more source tags were not found.");
  }
  for (const sourceRow of sourceRows) {
    if (sourceRow.source !== target.source) {
      throw new TagError(
        400,
        "SOURCE_MISMATCH",
        "Tags can only be merged within the same namespace (user or ai).",
      );
    }
  }

  const result = await db.transaction(async (tx) => {
    const creatorRows = await tx
      .select({ creatorId: creatorTags.creatorId })
      .from(creatorTags)
      .where(inArray(creatorTags.tagId, sourceIds));
    const postRows = await tx
      .select({ postId: postTags.postId })
      .from(postTags)
      .where(inArray(postTags.tagId, sourceIds));

    const creatorIds = [...new Set(creatorRows.map((row) => row.creatorId))];
    const postIds = [...new Set(postRows.map((row) => row.postId))];
    if (creatorIds.length > 0) {
      await tx
        .insert(creatorTags)
        .values(creatorIds.map((creatorId) => ({ creatorId, tagId: target.id })))
        .onConflictDoNothing();
    }
    if (postIds.length > 0) {
      await tx
        .insert(postTags)
        .values(postIds.map((postId) => ({ postId, tagId: target.id })))
        .onConflictDoNothing();
    }
    await tx
      .delete(tags)
      .where(and(eq(tags.workspaceId, workspaceId), inArray(tags.id, sourceIds)));
    return { creatorCount: creatorIds.length, postCount: postIds.length };
  });

  const tag = await getTagViewById(workspaceId, target.id);
  if (!tag) throw new TagError(500, "MERGE_FAILED", "Could not load merged tag.");
  return {
    tag,
    merged: sourceIds.length,
    movedCreators: result.creatorCount,
    movedPosts: result.postCount,
  };
}

export async function deleteTag(
  workspaceId: string,
  id: string,
): Promise<{ ok: true; id: string }> {
  const tagId = id.trim();
  if (!tagId) throw new TagError(400, "INVALID_TAG", "Tag id is required.");
  const [row] = await db
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.workspaceId, workspaceId), eq(tags.id, tagId)))
    .limit(1);
  if (!row) throw new TagError(404, "NOT_FOUND", "Tag not found in this workspace.");
  await db.delete(tags).where(and(eq(tags.workspaceId, workspaceId), eq(tags.id, tagId)));
  return { ok: true, id: tagId };
}

export interface ReplaceTagsInput {
  tagIds?: string[];
  ids?: string[];
  tagNames?: string[];
  names?: string[];
  tags?: Array<string | { id?: string; name?: string }>;
  source?: string;
  sources?: string[];
  includeAi?: boolean;
  replaceAll?: boolean;
}

interface NormalizedTagInput {
  ids: string[];
  names: string[];
  ambiguous: string[];
}

function collectReplaceInput(input: ReplaceTagsInput): NormalizedTagInput {
  const ids = [...(input.tagIds ?? []), ...(input.ids ?? [])];
  const names = [...(input.tagNames ?? []), ...(input.names ?? [])];
  const ambiguous: string[] = [];
  for (const entry of input.tags ?? []) {
    if (typeof entry === "string") {
      ambiguous.push(entry);
      continue;
    }
    if (entry.id) ids.push(entry.id);
    if (entry.name) names.push(entry.name);
  }
  return { ids, names, ambiguous };
}

function managedSourcesFor(input: ReplaceTagsInput): TagSource[] {
  if (input.replaceAll || input.includeAi) return ["user", "ai"];
  if (input.sources && input.sources.length > 0) {
    const sources: TagSource[] = [];
    for (const source of input.sources) {
      if (!isTagSource(source)) {
        throw new TagError(400, "INVALID_SOURCE", "Sources must be user or ai.");
      }
      if (!sources.includes(source)) sources.push(source);
    }
    return sources;
  }
  if (input.source !== undefined) {
    if (input.source === "all") return ["user", "ai"];
    if (!isTagSource(input.source)) {
      throw new TagError(400, "INVALID_SOURCE", "Source must be user or ai.");
    }
    return [input.source];
  }
  return ["user"];
}

async function resolveReplaceTags(
  tx: Tx,
  workspaceId: string,
  input: ReplaceTagsInput,
  createSource: TagSource,
): Promise<{ ids: string[]; rows: TagRow[] }> {
  const normalized = collectReplaceInput(input);
  const existing = await tx
    .select()
    .from(tags)
    .where(eq(tags.workspaceId, workspaceId))
    .orderBy(asc(tags.id));
  const byId = new Map(existing.map((row) => [row.id, row]));
  const resolved: string[] = [];
  const seen = new Set<string>();
  const addId = (id: string) => {
    if (!seen.has(id)) {
      seen.add(id);
      resolved.push(id);
    }
  };

  for (const rawId of normalized.ids) {
    const id = rawId.trim();
    if (!id) continue;
    if (!byId.has(id)) {
      throw new TagError(400, "INVALID_TAG", `Unknown tag id: ${id}`);
    }
    addId(id);
  }

  const nameQueue: string[] = [...normalized.names];
  for (const token of normalized.ambiguous) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    if (byId.has(trimmed)) {
      addId(trimmed);
      continue;
    }
    const match = existing.find((row) => matchesTagToken(toTagSummary(row), trimmed));
    if (match) {
      addId(match.id);
      continue;
    }
    nameQueue.push(trimmed);
  }

  for (const rawName of nameQueue) {
    const name = cleanTagName(rawName);
    const slug = normalizeTagSlug(name);
    const existingMatch = existing.find(
      (row) => row.source === createSource && row.slug === slug,
    );
    if (existingMatch) {
      addId(existingMatch.id);
      continue;
    }
    const [inserted] = await tx
      .insert(tags)
      .values({
        id: `tag-${randomUUID()}`,
        workspaceId,
        name,
        slug,
        color: deterministicTagColor(slug),
        source: createSource,
      })
      .returning();
    if (inserted) {
      existing.push(inserted);
      byId.set(inserted.id, inserted);
      addId(inserted.id);
    }
  }

  return { ids: resolved, rows: resolved.map((id) => byId.get(id)).filter((row): row is TagRow => Boolean(row)) };
}

export async function replaceCreatorTags(
  workspaceId: string,
  rawHandle: string,
  input: ReplaceTagsInput,
): Promise<{ ok: true; tags: TagSummary[]; creatorId: string }> {
  const resolved = await resolveCreatorByHandle(rawHandle);
  if (!resolved) {
    throw new TagError(404, "NOT_FOUND", "Creator not found in this workspace.");
  }
  const managedSources = managedSourcesFor(input);
  const createSource: TagSource = managedSources.includes("user") ? "user" : managedSources[0] ?? "user";

  await db.transaction(async (tx) => {
    const workspaceTags = await tx
      .select()
      .from(tags)
      .where(eq(tags.workspaceId, workspaceId));
    const managedTagIds = workspaceTags
      .filter((row) => managedSources.includes(normalizeTagSource(row.source)))
      .map((row) => row.id);
    if (managedTagIds.length > 0) {
      await tx
        .delete(creatorTags)
        .where(
          and(
            eq(creatorTags.creatorId, resolved.creator.id),
            inArray(creatorTags.tagId, managedTagIds),
          ),
        );
    }

    const { ids, rows } = await resolveReplaceTags(tx, workspaceId, input, createSource);
    if (ids.length > 0) {
      await tx
        .insert(creatorTags)
        .values(ids.map((tagId) => ({ creatorId: resolved.creator.id, tagId })))
        .onConflictDoNothing();
    }

    const userTag = rows.find((row) => row.source === "user");
    if (userTag) {
      await tx
        .update(creators)
        .set({ type: userTag.name, updatedAt: new Date() })
        .where(eq(creators.id, resolved.creator.id));
    }
  });

  const attached = await loadCreatorTags(workspaceId, resolved.creator.id);
  return { ok: true, tags: attached, creatorId: resolved.creator.id };
}

export async function replacePostTags(
  workspaceId: string,
  postId: string,
  input: ReplaceTagsInput,
): Promise<{ ok: true; tags: TagSummary[]; postId: string }> {
  const cleanPostId = postId.trim();
  if (!cleanPostId) throw new TagError(400, "INVALID_POST", "Post id is required.");
  const [post] = await db
    .select({ id: posts.id })
    .from(posts)
    .where(eq(posts.id, cleanPostId))
    .limit(1);
  if (!post) throw new TagError(404, "NOT_FOUND", "Post not found.");

  const managedSources = managedSourcesFor(input);
  const createSource: TagSource = managedSources.includes("user") ? "user" : managedSources[0] ?? "user";

  await db.transaction(async (tx) => {
    const workspaceTags = await tx
      .select()
      .from(tags)
      .where(eq(tags.workspaceId, workspaceId));
    const managedTagIds = workspaceTags
      .filter((row) => managedSources.includes(normalizeTagSource(row.source)))
      .map((row) => row.id);
    if (managedTagIds.length > 0) {
      await tx
        .delete(postTags)
        .where(and(eq(postTags.postId, cleanPostId), inArray(postTags.tagId, managedTagIds)));
    }

    const { ids } = await resolveReplaceTags(tx, workspaceId, input, createSource);
    if (ids.length > 0) {
      await tx
        .insert(postTags)
        .values(ids.map((tagId) => ({ postId: cleanPostId, tagId })))
        .onConflictDoNothing();
    }
  });

  const attached = await loadPostTags(workspaceId, cleanPostId);
  return { ok: true, tags: attached, postId: cleanPostId };
}

export async function getTagUsageCounts(
  workspaceId: string,
): Promise<{ total: number; user: number; ai: number }> {
  const rows = await db
    .select({ source: tags.source, count: sql<number>`count(*)::int` })
    .from(tags)
    .where(eq(tags.workspaceId, workspaceId))
    .groupBy(tags.source);
  let user = 0;
  let ai = 0;
  for (const row of rows) {
    if (row.source === "ai") ai += Number(row.count ?? 0);
    else user += Number(row.count ?? 0);
  }
  return { total: user + ai, user, ai };
}
