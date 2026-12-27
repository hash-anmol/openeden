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
  getSavedPostIds,
  getSavedPostsWithNotes,
  MAX_USER_NOTE_LENGTH,
  removeSavedPost,
  updateSavedPostNote,
} from "@/server/lists/service";

export const dynamic = "force-dynamic";

const SaveBody = z.object({
  postId: z.string().trim().min(1, "postId is required."),
});

const noteValue = z
  .string()
  .max(MAX_USER_NOTE_LENGTH, `Note must be ${MAX_USER_NOTE_LENGTH} characters or fewer.`)
  .nullable();

const SavedNoteBody = z
  .object({
    postId: z.string().trim().min(1, "postId is required."),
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

export async function GET() {
  const ctx = await requireApiContext();
  if (!ctx) return unauthorized();
  try {
    const [postIds, savedPosts] = await Promise.all([
      getSavedPostIds(ctx.workspace.id),
      getSavedPostsWithNotes(ctx.workspace.id),
    ]);
    const notes = Object.fromEntries(savedPosts.map((item) => [item.postId, item.userNote]));
    return NextResponse.json({ postIds, savedPosts, items: savedPosts, notes });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request) {
  const ctx = await requireApiContext();
  if (!ctx) return unauthorized();

  const parsed = SaveBody.safeParse(await parseJsonBody(request));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input." },
      { status: 400 },
    );
  }

  try {
    const result = await addSavedPost(ctx.workspace.id, parsed.data.postId);
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(request: Request) {
  const ctx = await requireApiContext();
  if (!ctx) return unauthorized();

  const url = new URL(request.url);
  const parsed = SaveBody.safeParse({
    postId: url.searchParams.get("postId") ?? "",
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input." },
      { status: 400 },
    );
  }

  try {
    const result = await removeSavedPost(ctx.workspace.id, parsed.data.postId);
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(request: Request) {
  const ctx = await requireApiContext();
  if (!ctx) return unauthorized();

  const parsed = SavedNoteBody.safeParse(await parseJsonBody(request));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input." },
      { status: 400 },
    );
  }

  try {
    const result = await updateSavedPostNote(
      ctx.workspace.id,
      parsed.data.postId,
      extractNote(parsed.data),
    );
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
