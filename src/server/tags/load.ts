import { pool } from "@/lib/db";
import {
  normalizeTagColor,
  normalizeTagSource,
  type TagSource,
  type TagSummary,
  type TagView,
} from "@/lib/tags";

interface TagRow {
  id: string;
  name: string;
  slug: string;
  color: string;
  source: string;
}

export function mapTagRow(row: TagRow): TagSummary {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    color: normalizeTagColor(row.color),
    source: normalizeTagSource(row.source),
  };
}

export async function loadTagsForCreators(
  workspaceId: string,
  creatorIds: string[],
): Promise<Map<string, TagSummary[]>> {
  const map = new Map<string, TagSummary[]>();
  const ids = [...new Set(creatorIds.filter(Boolean))];
  if (ids.length === 0) return map;
  const result = await pool.query<{
    creator_id: string;
    id: string;
    name: string;
    slug: string;
    color: string;
    source: string;
  }>(
    `SELECT ct.creator_id, t.id, t.name, t.slug, t.color, t.source
       FROM creator_tags ct
       JOIN tags t ON t.id = ct.tag_id
      WHERE t.workspace_id = $1 AND ct.creator_id = ANY($2::text[])
      ORDER BY t.source ASC, lower(t.name) ASC, t.id ASC`,
    [workspaceId, ids],
  );
  for (const row of result.rows) {
    const bucket = map.get(row.creator_id) ?? [];
    bucket.push(mapTagRow(row));
    map.set(row.creator_id, bucket);
  }
  return map;
}

export async function loadTagsForPosts(
  workspaceId: string,
  postIds: string[],
): Promise<Map<string, TagSummary[]>> {
  const map = new Map<string, TagSummary[]>();
  const ids = [...new Set(postIds.filter(Boolean))];
  if (ids.length === 0) return map;
  const result = await pool.query<{
    post_id: string;
    id: string;
    name: string;
    slug: string;
    color: string;
    source: string;
  }>(
    `SELECT pt.post_id, t.id, t.name, t.slug, t.color, t.source
       FROM post_tags pt
       JOIN tags t ON t.id = pt.tag_id
      WHERE t.workspace_id = $1 AND pt.post_id = ANY($2::text[])
      ORDER BY t.source ASC, lower(t.name) ASC, t.id ASC`,
    [workspaceId, ids],
  );
  for (const row of result.rows) {
    const bucket = map.get(row.post_id) ?? [];
    bucket.push(mapTagRow(row));
    map.set(row.post_id, bucket);
  }
  return map;
}

export async function loadCreatorTags(
  workspaceId: string,
  creatorId: string,
): Promise<TagSummary[]> {
  const map = await loadTagsForCreators(workspaceId, [creatorId]);
  return map.get(creatorId) ?? [];
}

export async function loadPostTags(
  workspaceId: string,
  postId: string,
): Promise<TagSummary[]> {
  const map = await loadTagsForPosts(workspaceId, [postId]);
  return map.get(postId) ?? [];
}

export async function listWorkspaceTagsWithUsage(
  workspaceId: string,
  opts?: { source?: TagSource; q?: string },
): Promise<TagView[]> {
  const values: unknown[] = [workspaceId];
  const conditions = ["t.workspace_id = $1"];
  if (opts?.source) {
    values.push(opts.source);
    conditions.push(`t.source = $${values.length}`);
  }
  const q = (opts?.q ?? "").trim().toLowerCase();
  if (q) {
    values.push(`%${q}%`);
    const placeholder = `$${values.length}`;
    conditions.push(`(lower(t.name) like ${placeholder} or lower(t.slug) like ${placeholder})`);
  }
  const result = await pool.query<{
    id: string;
    name: string;
    slug: string;
    color: string;
    source: string;
    created_at: Date | string;
    creator_count: number;
    post_count: number;
  }>(
    `SELECT t.id, t.name, t.slug, t.color, t.source, t.created_at,
            (SELECT count(*)::int FROM creator_tags ct WHERE ct.tag_id = t.id) AS creator_count,
            (SELECT count(*)::int FROM post_tags pt WHERE pt.tag_id = t.id) AS post_count
       FROM tags t
      WHERE ${conditions.join(" AND ")}
      ORDER BY t.source ASC, lower(t.name) ASC, t.id ASC`,
    values,
  );
  return result.rows.map((row) => ({
    ...mapTagRow(row),
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : new Date(row.created_at).toISOString(),
    creatorCount: Number(row.creator_count ?? 0),
    postCount: Number(row.post_count ?? 0),
  }));
}

export type TagLikeRow = TagSummary & { source: TagSource };
