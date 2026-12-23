import { db } from "@/lib/db";
import { changeLog } from "@/db/schema";

export interface ChangeEntry {
  entity: string;
  entityId: string;
  op: "upsert" | "delete";
  payload?: Record<string, unknown> | null;
  changedAt?: Date;
}

type Insertable = Pick<typeof db, "insert">;

function isTx(value: unknown): value is Insertable {
  return !!value && typeof (value as Insertable).insert === "function";
}

/**
 * Append one or more public change-log entries. Used by hosted Library merges,
 * local write paths (creators/posts/metrics) and the local demo Library shim.
 * Accepts either a transaction or the default db handle.
 */
export async function appendChangeLog(
  entries: ChangeEntry | ChangeEntry[],
  executor?: Insertable,
): Promise<number[]> {
  const dbOrTx = isTx(executor) ? executor : db;
  const list = Array.isArray(entries) ? entries : [entries];
  if (!list.length) return [];
  const rows = await dbOrTx
    .insert(changeLog)
    .values(
      list.map((e) => ({
        entity: e.entity,
        entityId: e.entityId,
        op: e.op,
        payload: e.payload ?? null,
        changedAt: e.changedAt ?? new Date(),
      })),
    )
    .returning({ seq: changeLog.seq });
  return rows.map((r) => Number(r.seq));
}

export async function appendPostChange(
  post: { id: string; platform: string; platformPostId: string },
  op: "upsert" | "delete",
  payload?: Record<string, unknown>,
  executor?: Insertable,
): Promise<number[]> {
  return appendChangeLog(
    { entity: "post", entityId: post.id, op, payload, },
    executor,
  );
}

export async function appendCreatorChange(
  creator: { id: string; platform: string; handle: string },
  op: "upsert" | "delete",
  payload?: Record<string, unknown>,
  executor?: Insertable,
): Promise<number[]> {
  return appendChangeLog(
    { entity: "creator", entityId: `${creator.platform}:${creator.handle}`, op, payload },
    executor,
  );
}
