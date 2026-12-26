import { NextResponse } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import {
  parseJsonBody,
  tagErrorResponse,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/tags/http";
import { loadPostTags } from "@/server/tags/load";
import { replacePostTags } from "@/server/tags/service";
import { replaceTagsSchema } from "@/server/tags/validation";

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

export async function GET(_request: Request, { params }: RouteContext) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  try {
    const { id } = await params;
    const tags = await loadPostTags(ctx.workspace.id, safeDecode(id));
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
    const { id } = await params;
    const result = await replacePostTags(
      ctx.workspace.id,
      safeDecode(id),
      parsed.data,
    );
    return NextResponse.json(result);
  } catch (error) {
    return tagErrorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: RouteContext) {
  return PUT(request, { params });
}
