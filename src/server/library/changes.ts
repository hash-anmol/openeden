import { asc, gt } from "drizzle-orm";
import { db } from "@/lib/db";
import { changeLog } from "@/db/schema";
import { sha256Hex } from "@/lib/crypto";
import {
  MAX_CHANGES_LIMIT,
  stableStringify,
  stripPrivateFields,
} from "@/lib/library/public";

const PUBLIC_ENTITIES = new Set([
  "library_creator",
  "creator",
  "post",
  "metric",
  "library_post",
  "score",
]);

export interface ChangeItem {
  seq: number;
  entity: string;
  entityId: string;
  op: string;
  payload: Record<string, unknown> | null;
  changedAt: string;
}

export interface ChangesResponseBody {
  items: ChangeItem[];
  tombstones: ChangeItem[];
  nextSeq: number;
  hasMore: boolean;
}

export class ChangesQueryError extends Error {
  readonly status = 400;
  readonly code = "invalid_query";
  constructor(message: string) {
    super(message);
    this.name = "ChangesQueryError";
  }
}

export function parseChangesQuery(searchParams: URLSearchParams): {
  since: number;
  limit: number;
} {
  const rawSince = searchParams.get("since");
  let since = 0;
  if (rawSince !== null && rawSince.trim() !== "") {
    if (!/^\d+$/.test(rawSince.trim())) {
      throw new ChangesQueryError("since must be a non-negative integer");
    }
    since = Number(rawSince.trim());
    if (!Number.isSafeInteger(since)) {
      throw new ChangesQueryError("since is out of range");
    }
  }
  const rawLimit = searchParams.get("limit");
  let limit = MAX_CHANGES_LIMIT;
  if (rawLimit !== null && rawLimit.trim() !== "") {
    if (!/^\d+$/.test(rawLimit.trim())) {
      throw new ChangesQueryError("limit must be a positive integer");
    }
    const parsed = Number(rawLimit.trim());
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      throw new ChangesQueryError("limit must be between 1 and 500");
    }
    limit = Math.min(parsed, MAX_CHANGES_LIMIT);
  }
  return { since, limit };
}

function publicPayload(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const cleaned = stripPrivateFields(value);
  if (!cleaned || typeof cleaned !== "object" || Array.isArray(cleaned)) return null;
  return cleaned as Record<string, unknown>;
}

export async function getChanges(
  since: number,
  limit: number,
): Promise<ChangesResponseBody> {
  const safeLimit = Math.min(Math.max(1, Math.floor(limit)), MAX_CHANGES_LIMIT);
  const rows = await db
    .select()
    .from(changeLog)
    .where(gt(changeLog.seq, since))
    .orderBy(asc(changeLog.seq))
    .limit(safeLimit + 1);

  const hasMore = rows.length > safeLimit;
  const page = rows.slice(0, safeLimit);
  const nextSeq = page.length ? Number(page[page.length - 1].seq) : since;

  const items: ChangeItem[] = [];
  const tombstones: ChangeItem[] = [];
  for (const row of page) {
    if (!PUBLIC_ENTITIES.has(row.entity)) continue;
    const item: ChangeItem = {
      seq: Number(row.seq),
      entity: row.entity,
      entityId: row.entityId,
      op: row.op === "delete" ? "delete" : "upsert",
      payload: publicPayload(row.payload),
      changedAt: row.changedAt.toISOString(),
    };
    if (item.op === "delete") tombstones.push(item);
    else items.push(item);
  }

  return { items, tombstones, nextSeq, hasMore };
}

export function computeChangesEtag(body: ChangesResponseBody): string {
  return `"${sha256Hex(stableStringify(body)).slice(0, 32)}"`;
}

export function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const normalize = (value: string) => value.trim().replace(/^W\//i, "");
  const target = normalize(etag);
  return ifNoneMatch
    .split(",")
    .map((part) => part.trim())
    .some((part) => part === "*" || normalize(part) === target);
}
