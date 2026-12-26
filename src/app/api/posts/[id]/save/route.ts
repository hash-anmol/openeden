import { NextResponse } from "next/server";
import { z } from "zod";
import {
  errorResponse,
  parseJsonBody,
  requireApiContext,
  unauthorized,
} from "@/server/lists/http";
import {
  addSavedPost,
  getSavedPostNote,
  MAX_USER_NOTE_LENGTH,
  updateSavedPostNote,
} from "@/server/lists/service";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const noteValue = z
  .string()
  .max(MAX_USER_NOTE_LENGTH, `Note must be ${MAX_USER_NOTE_LENGTH} characters or fewer.`)
  .nullable();

const NoteBody = z
  .object({
    saved: z.boolean().optional(),
    userNote: noteValue.optional(),
    note: noteValue.optional(),
    user_note: noteValue.optional(),
  })
  .refine(
    (value) =>
      value.userNote !== undefined || value.note !== undefined || value.user_note !== undefined,
    { message: "userNote is required." },
  );

function extractNote(parsed: {
  userNote?: string | null;
  note?: string | null;
  user_note?: string | null;
}): string | null {
  if (parsed.userNote !== undefined) return parsed.userNote;
  if (parsed.note !== undefined) return parsed.note;
  return parsed.user_note ?? null;
}

export async function GET(_request: Request, { params }: RouteContext) {
  const ctx = await requireApiContext();
  if (!ctx) return unauthorized();
  try {
    const { id } = await params;
    const result = await getSavedPostNote(ctx.workspace.id, safeDecode(id));
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const ctx = await requireApiContext();
  if (!ctx) return unauthorized();

  const parsed = NoteBody.safeParse(await parseJsonBody(request));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input." },
      { status: 400 },
    );
  }

  try {
    const { id } = await params;
    const postId = safeDecode(id);
    if (parsed.data.saved === true) {
      await addSavedPost(ctx.workspace.id, postId);
    }
    const result = await updateSavedPostNote(
      ctx.workspace.id,
      postId,
      extractNote(parsed.data),
    );
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
