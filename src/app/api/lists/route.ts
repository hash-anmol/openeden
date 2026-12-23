import { NextResponse } from "next/server";
import { z } from "zod";
import {
  errorResponse,
  parseJsonBody,
  requireApiContext,
  unauthorized,
} from "@/server/lists/http";
import { createList, listWorkspaceListsForApi } from "@/server/lists/service";

export const dynamic = "force-dynamic";

const CreateListBody = z.object({
  name: z.string().trim().min(1, "List name is required.").max(80),
  description: z.string().max(280).optional(),
  kind: z.enum(["creators", "posts"]).optional(),
});

export async function GET() {
  const ctx = await requireApiContext();
  if (!ctx) return unauthorized();
  try {
    const lists = await listWorkspaceListsForApi(ctx.workspace.id);
    return NextResponse.json({ lists });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request) {
  const ctx = await requireApiContext();
  if (!ctx) return unauthorized();

  const parsed = CreateListBody.safeParse(await parseJsonBody(request));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input." },
      { status: 400 },
    );
  }

  try {
    const list = await createList(ctx.workspace.id, parsed.data);
    return NextResponse.json({ list }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
