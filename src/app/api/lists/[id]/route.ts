import { NextResponse } from "next/server";
import { z } from "zod";
import {
  errorResponse,
  parseJsonBody,
  requireApiContext,
  unauthorized,
} from "@/server/lists/http";
import { deleteList, updateList } from "@/server/lists/service";

export const dynamic = "force-dynamic";

const UpdateListBody = z
  .object({
    name: z.string().trim().min(1, "List name is required.").max(80).optional(),
    description: z.string().max(280).optional(),
  })
  .refine((value) => value.name !== undefined || value.description !== undefined, {
    message: "Provide a name or description to update.",
  });

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requireApiContext();
  if (!ctx) return unauthorized();
  const { id } = await params;

  const parsed = UpdateListBody.safeParse(await parseJsonBody(request));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input." },
      { status: 400 },
    );
  }

  try {
    const list = await updateList(ctx.workspace.id, id, parsed.data);
    return NextResponse.json({ list });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requireApiContext();
  if (!ctx) return unauthorized();
  const { id } = await params;

  try {
    const result = await deleteList(ctx.workspace.id, id);
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
