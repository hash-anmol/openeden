import { and, asc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { creatorPlatformAccounts, creators, libraryCreators } from "@/db/schema";
import {
  DEFAULT_CREATOR_LIMIT,
  LIBRARY_PLATFORMS,
  MAX_CREATOR_LIMIT,
  parseDate,
  type LibraryPlatform,
} from "@/lib/library/public";

export interface LibraryCreatorBrowseItem {
  id: string;
  platform: string;
  handle: string;
  name: string;
  avatarUrl: string | null;
  bio: string;
  followers: number;
  publicPostCount: number;
  contributorCount: number;
  actor: string | null;
  updatedAt: string;
  public_posts: number;
  contributing_instances: number;
  actor_slug: string | null;
}

export interface LibraryCreatorsResponse {
  creators: LibraryCreatorBrowseItem[];
  nextCursor?: string;
}

export class CreatorQueryError extends Error {
  readonly status = 400;
  readonly code = "invalid_query";
  constructor(message: string) {
    super(message);
    this.name = "CreatorQueryError";
  }
}

export interface CreatorListParams {
  q?: string;
  platform?: LibraryPlatform;
  cursor?: { updatedAt: Date; id: string };
  limit: number;
}

function encodeCursor(value: { updatedAt: Date; id: string }): string {
  return Buffer.from(
    JSON.stringify({ t: value.updatedAt.toISOString(), i: value.id }),
    "utf8",
  ).toString("base64url");
}

function decodeCursor(raw: string): { updatedAt: Date; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as {
      t?: unknown;
      i?: unknown;
    };
    const date = typeof parsed.t === "string" ? parseDate(parsed.t) : null;
    if (!date || typeof parsed.i !== "string" || !parsed.i) {
      throw new Error("bad cursor");
    }
    return { updatedAt: date, id: parsed.i };
  } catch {
    throw new CreatorQueryError("Invalid cursor");
  }
}

export function parseCreatorListParams(searchParams: URLSearchParams): CreatorListParams {
  const qRaw = searchParams.get("q");
  const q = qRaw ? qRaw.trim() : "";
  const platformRaw = searchParams.get("platform");
  let platform: LibraryPlatform | undefined;
  if (platformRaw !== null && platformRaw.trim() !== "") {
    const normalized = platformRaw.trim().toLowerCase();
    if (!(LIBRARY_PLATFORMS as readonly string[]).includes(normalized)) {
      throw new CreatorQueryError(
        `Invalid platform. Expected one of: ${LIBRARY_PLATFORMS.join(", ")}`,
      );
    }
    platform = normalized as LibraryPlatform;
  }
  const cursorRaw = searchParams.get("cursor");
  let cursor: { updatedAt: Date; id: string } | undefined;
  if (cursorRaw !== null && cursorRaw.trim() !== "") {
    cursor = decodeCursor(cursorRaw.trim());
  }
  const limitRaw = searchParams.get("limit");
  let limit = DEFAULT_CREATOR_LIMIT;
  if (limitRaw !== null && limitRaw.trim() !== "") {
    if (!/^\d+$/.test(limitRaw.trim())) {
      throw new CreatorQueryError("limit must be a positive integer");
    }
    const parsed = Number(limitRaw.trim());
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      throw new CreatorQueryError("limit must be a positive integer");
    }
    limit = Math.min(parsed, MAX_CREATOR_LIMIT);
  }
  return {
    q: q || undefined,
    platform,
    cursor,
    limit,
  };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export async function listLibraryCreators(
  params: CreatorListParams,
): Promise<LibraryCreatorsResponse> {
  const updatedExpr = sql`coalesce(${libraryCreators.lastContributedAt}, ${libraryCreators.createdAt})`;
  const conditions = [];
  if (params.platform) {
    conditions.push(eq(libraryCreators.platform, params.platform));
  }
  if (params.q) {
    const pattern = `%${escapeLike(params.q)}%`;
    conditions.push(
      or(ilike(libraryCreators.name, pattern), ilike(libraryCreators.handle, pattern)),
    );
  }
  if (params.cursor) {
    const cursorDate = params.cursor.updatedAt;
    const cursorId = params.cursor.id;
    conditions.push(
      or(
        sql`${updatedExpr} < ${cursorDate}`,
        and(
          sql`${updatedExpr} = ${cursorDate}`,
          sql`${libraryCreators.id} > ${cursorId}`,
        ),
      ),
    );
  }

  const rows = await db
    .select()
    .from(libraryCreators)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(sql`${updatedExpr} desc`, asc(libraryCreators.id))
    .limit(params.limit + 1);

  const hasMore = rows.length > params.limit;
  const page = rows.slice(0, params.limit);

  const bioById = new Map<string, string>();
  const bioByAccount = new Map<string, string>();
  if (page.length) {
    const creatorIds = page.map((row) => `cr-${row.id}`);
    const seeded = await db
      .select({
        id: creators.id,
        bio: creators.bio,
        profileSnapshot: creators.profileSnapshot,
      })
      .from(creators)
      .where(inArray(creators.id, creatorIds));
    for (const row of seeded) {
      const bio = row.bio || snapshotBio(row.profileSnapshot);
      if (bio) bioById.set(row.id, bio);
    }

    const handles = [...new Set(page.map((row) => row.handle))];
    if (handles.length) {
      const accounts = await db
        .select({
          platform: creatorPlatformAccounts.platform,
          handle: creatorPlatformAccounts.handle,
          bio: creators.bio,
          profileSnapshot: creators.profileSnapshot,
        })
        .from(creatorPlatformAccounts)
        .innerJoin(creators, eq(creatorPlatformAccounts.creatorId, creators.id))
        .where(inArray(creatorPlatformAccounts.handle, handles));
      for (const account of accounts) {
        const bio = account.bio || snapshotBio(account.profileSnapshot);
        if (bio) bioByAccount.set(`${account.platform}|${account.handle}`, bio);
      }
    }
  }

  const result: LibraryCreatorBrowseItem[] = page.map((row) => {
    const updatedAt = row.lastContributedAt ?? row.createdAt;
    return {
      id: row.id,
      platform: row.platform,
      handle: row.handle,
      name: row.name,
      avatarUrl: row.avatarUrl,
      bio:
        bioById.get(`cr-${row.id}`) ??
        bioByAccount.get(`${row.platform}|${row.handle}`) ??
        "",
      followers: row.followers,
      publicPostCount: row.publicPostCount,
      contributorCount: row.contributorCount,
      actor: row.actor,
      updatedAt: updatedAt.toISOString(),
      public_posts: row.publicPostCount,
      contributing_instances: row.contributorCount,
      actor_slug: row.actor,
    };
  });

  const response: LibraryCreatorsResponse = { creators: result };
  if (hasMore && page.length) {
    const last = page[page.length - 1];
    response.nextCursor = encodeCursor({
      updatedAt: last.lastContributedAt ?? last.createdAt,
      id: last.id,
    });
  }
  return response;
}

function snapshotBio(snapshot: unknown): string {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return "";
  const bio = (snapshot as Record<string, unknown>).bio;
  return typeof bio === "string" ? bio : "";
}

export { encodeCursor as encodeCreatorCursor };
