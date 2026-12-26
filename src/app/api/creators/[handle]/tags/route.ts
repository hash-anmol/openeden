import { NextResponse } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import { resolveCreatorByHandle } from "@/server/creators/service";
import {
  parseJsonBody,
  tagErrorResponse,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/tags/http";
import { loadCreatorTags } from "@/server/tags/load";
import { replaceCreatorTags } from "@/server/tags/service";
import { replaceTagsSchema } from "@/server/tags/validation";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ handle: string }>;
}

export async function GET(_request: Request, { params }: RouteContext) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  try {
    const { handle } = await params;
    const resolved = await resolveCreatorByHandle(handle);
    if (!resolved) {
      return NextResponse.json({ error: "Creator not found." }, { status: 404 });
    }
    const tags = await loadCreatorTags(ctx.workspace.id, resolved.creator.id);
    return NextResponse.json({ tags });
  } catch (error) {
    return tagErrorResponse(error);
  }
}

export async function PUT(request: Request, { params }: RouteContext) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const normalized =
    Array.isArray(body.data)
      ? { tags: body.data }
      : typeof body.data === "string"
        ? { tagNames: [body.data] }
        : body.data;
  const parsed = replaceTagsSchema.safeParse(normalized);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  try {
    const { handle } = await params;
    const result = await replaceCreatorTags(ctx.workspace.id, handle, parsed.data);
    return NextResponse.json(result);
  } catch (error) {
    return tagErrorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: RouteContext) {
  return PUT(request, { params });
}
