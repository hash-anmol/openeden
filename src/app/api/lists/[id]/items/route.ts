import { NextResponse } from "next/server";
import { z } from "zod";
import {
  errorResponse,
  parseJsonBody,
  requireApiContext,
  unauthorized,
} from "@/server/lists/http";
import {
  addListItem,
  getListDetail,
  MAX_USER_NOTE_LENGTH,
  removeListItem,
  updateListItemNote,
} from "@/server/lists/service";

export const dynamic = "force-dynamic";

const noteValue = z
  .string()
  .max(MAX_USER_NOTE_LENGTH, `Note must be ${MAX_USER_NOTE_LENGTH} characters or fewer.`)
  .nullable();

const ItemNoteBody = z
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

const ItemBody = z
  .object({
    postId: z.string().trim().min(1).optional(),
    creatorId: z.string().trim().min(1).optional(),
  })
  .refine((value) => Boolean(value.postId) !== Boolean(value.creatorId), {
    message: "Provide exactly one of postId or creatorId.",
  });

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requireApiContext();
  if (!ctx) return unauthorized();
  try {
    const { id } = await params;
    const detail = await getListDetail(ctx.workspace.id, id);
    if (!detail) {
      return NextResponse.json({ error: "List not found." }, { status: 404 });
    }
    const items = detail.kind === "posts" ? detail.posts : detail.creators;
    return NextResponse.json({ list: detail, items });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requireApiContext();
  if (!ctx) return unauthorized();
  const { id } = await params;

  const parsed = ItemBody.safeParse(await parseJsonBody(request));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input." },
      { status: 400 },
    );
  }

  try {
    const result = await addListItem(ctx.workspace.id, id, parsed.data);
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requireApiContext();
  if (!ctx) return unauthorized();
  const { id } = await params;

  const url = new URL(request.url);
  const parsed = ItemBody.safeParse({
    postId: url.searchParams.get("postId") ?? undefined,
    creatorId: url.searchParams.get("creatorId") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input." },
      { status: 400 },
    );
  }

  try {
    const result = await removeListItem(ctx.workspace.id, id, parsed.data);
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requireApiContext();
  if (!ctx) return unauthorized();
  const { id } = await params;

  const parsed = ItemNoteBody.safeParse(await parseJsonBody(request));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input." },
      { status: 400 },
    );
  }

  try {
    const result = await updateListItemNote(
      ctx.workspace.id,
      id,
      parsed.data.postId,
      extractNote(parsed.data),
    );
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
