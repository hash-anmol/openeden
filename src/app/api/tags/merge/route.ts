import { NextResponse } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import {
  parseJsonBody,
  tagErrorResponse,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/tags/http";
import { mergeTags, TagError } from "@/server/tags/service";
import { mergeTagsSchema } from "@/server/tags/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = mergeTagsSchema.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  try {
    const data = parsed.data;
    const explicitSources = data.sourceIds ?? data.ids;
    const targetId =
      data.targetId ??
      data.targetTagId ??
      data.mergeInto ??
      data.mergeIntoId ??
      data.mergeTarget ??
      data.into ??
      (explicitSources && explicitSources.length > 0 ? data.id : undefined);
    const sourceIds =
      explicitSources ??
      (data.sourceId ? [data.sourceId] : undefined) ??
      (data.sourceTagId ? [data.sourceTagId] : undefined) ??
      (data.id ? [data.id] : []);
    if (!targetId) throw new TagError(400, "INVALID_MERGE", "Choose a target tag.");
    const result = await mergeTags(ctx.workspace.id, { sourceIds, targetId });
    return NextResponse.json(result);
  } catch (error) {
    return tagErrorResponse(error);
  }
}
