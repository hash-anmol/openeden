import { NextResponse } from "next/server";
import { z } from "zod";
import { pool } from "@/lib/db";
import { getActiveContext } from "@/server/auth/helpers";
import {
  parseJsonBody,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/settings/http";

export const dynamic = "force-dynamic";

const NoteBody = z
  .object({
    itemType: z.enum(["post", "creator", "list"]),
    itemId: z.string().trim().min(1).max(200),
    note: z.string().max(10_000),
  })
  .strict();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = NoteBody.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  try {
    const rawId = (await params).id;
    let listId = rawId;
    try {
      listId = decodeURIComponent(rawId);
    } catch {
      listId = rawId;
    }
    const listResult = await pool.query<{ id: string }>(
      `select id from lists where workspace_id = $1 and id = $2 limit 1`,
      [ctx.workspace.id, listId],
    );
    if (!listResult.rows[0]) {
      return NextResponse.json(
        { ok: false, error: "List not found in this workspace.", code: "NOT_FOUND" },
        { status: 404 },
      );
    }
    const result = await pool.query<{
      workspace_id: string;
      list_id: string;
      item_type: string;
      item_id: string;
      user_note: string;
      updated_at: Date | string;
    }>(
      `insert into list_item_notes
         (workspace_id, list_id, item_type, item_id, user_note, updated_at)
       values ($1, $2, $3, $4, $5, now())
       on conflict (workspace_id, list_id, item_type, item_id)
       do update set user_note = excluded.user_note, updated_at = now()
       returning workspace_id, list_id, item_type, item_id, user_note, updated_at`,
      [ctx.workspace.id, listId, parsed.data.itemType, parsed.data.itemId, parsed.data.note],
    );
    const row = result.rows[0];
    return NextResponse.json({
      ok: true,
      note: {
        listId: row.list_id,
        itemType: row.item_type,
        itemId: row.item_id,
        userNote: row.user_note,
        updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
      },
    });
  } catch (error) {
    console.error(
      "[api/lists/:id/notes] unexpected error:",
      error instanceof Error ? error.name : "unknown",
    );
    return NextResponse.json(
      { ok: false, error: "Could not save the note.", code: "INTERNAL_ERROR" },
      { status: 500 },
    );
  }
}
