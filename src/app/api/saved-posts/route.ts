import { NextResponse } from "next/server";
import { z } from "zod";
import {
  errorResponse,
  parseJsonBody,
  requireApiContext,
  unauthorized,
} from "@/server/lists/http";
import { addSavedPost, getSavedPostIds, removeSavedPost } from "@/server/lists/service";

export const dynamic = "force-dynamic";

const SaveBody = z.object({
  postId: z.string().trim().min(1, "postId is required."),
});

export async function GET() {
  const ctx = await requireApiContext();
  if (!ctx) return unauthorized();
  try {
    const postIds = await getSavedPostIds(ctx.workspace.id);
    return NextResponse.json({ postIds });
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
