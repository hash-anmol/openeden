import { NextResponse, type NextRequest } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import {
  addCreatorToList,
  getCreatorListsForWorkspace,
  removeCreatorFromList,
} from "@/server/creators/service";
import {
  creatorErrorResponse,
  parseJsonBody,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/creators/http";
import { listIdSchema } from "@/server/creators/validation";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ handle: string }>;
}

export async function GET(_request: NextRequest, { params }: RouteContext) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  try {
    const { handle } = await params;
    const lists = await getCreatorListsForWorkspace(ctx.workspace.id, handle);
    return NextResponse.json({ lists });
  } catch (error) {
    return creatorErrorResponse(error);
  }
}

export async function POST(request: NextRequest, { params }: RouteContext) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = listIdSchema.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);

  try {
    const { handle } = await params;
    const result = await addCreatorToList(ctx.workspace.id, handle, parsed.data.listId);
    return NextResponse.json({ ok: true, ...result }, { status: result.added ? 201 : 200 });
  } catch (error) {
    return creatorErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest, { params }: RouteContext) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();

  let rawListId: unknown = request.nextUrl.searchParams.get("listId") ?? undefined;
  if (rawListId === undefined) {
    try {
      const body = (await request.json()) as Record<string, unknown>;
      rawListId = body?.listId;
    } catch {
      rawListId = undefined;
    }
  }
  const parsed = listIdSchema.safeParse({ listId: rawListId });
  if (!parsed.success) return zodErrorResponse(parsed.error);

  try {
    const { handle } = await params;
    const result = await removeCreatorFromList(ctx.workspace.id, handle, parsed.data.listId);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return creatorErrorResponse(error);
  }
}
