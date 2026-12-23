import { NextResponse } from "next/server";
import { z } from "zod";
import {
  errorResponse,
  parseJsonBody,
  requireApiContext,
  unauthorized,
} from "@/server/lists/http";
import { addListItem, removeListItem } from "@/server/lists/service";

export const dynamic = "force-dynamic";

const ItemBody = z
  .object({
    postId: z.string().trim().min(1).optional(),
    creatorId: z.string().trim().min(1).optional(),
  })
  .refine((value) => Boolean(value.postId) !== Boolean(value.creatorId), {
    message: "Provide exactly one of postId or creatorId.",
  });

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
