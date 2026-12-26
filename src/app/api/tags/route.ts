import { NextResponse } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import {
  parseJsonBody,
  tagErrorResponse,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/tags/http";
import {
  createTag,
  deleteTag,
  listTags,
  mergeTags,
  TagError,
  updateTag,
} from "@/server/tags/service";
import { createTagSchema, patchTagSchema } from "@/server/tags/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  try {
    const url = new URL(request.url);
    const tags = await listTags(ctx.workspace.id, {
      source: url.searchParams.get("source"),
      q: url.searchParams.get("q") ?? url.searchParams.get("search"),
    });
    return NextResponse.json({ tags });
  } catch (error) {
    return tagErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = createTagSchema.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  try {
    const result = await createTag(ctx.workspace.id, parsed.data);
    return NextResponse.json(result, { status: result.created ? 201 : 200 });
  } catch (error) {
    return tagErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = patchTagSchema.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  try {
    const data = parsed.data;
    const id = data.id ?? data.tagId;
    let mergeTarget =
      data.targetId ??
      data.targetTagId ??
      data.mergeInto ??
      data.mergeIntoId ??
      data.mergeTargetId ??
      data.mergeTarget ??
      data.into ??
      null;
    const explicitSources = data.sourceIds ?? data.ids;

    if (!mergeTarget && explicitSources && explicitSources.length > 0 && id) {
      mergeTarget = id;
    }

    if (mergeTarget || data.action === "merge" || explicitSources) {
      const sourceIds =
        explicitSources ??
        (data.sourceId ? [data.sourceId] : undefined) ??
        (data.sourceTagId ? [data.sourceTagId] : undefined) ??
        (id ? [id] : []);
      if (!mergeTarget) throw new TagError(400, "INVALID_MERGE", "Choose a target tag.");
      if (sourceIds.length === 0) {
        throw new TagError(400, "INVALID_MERGE", "Choose at least one duplicate tag to merge.");
      }
      const result = await mergeTags(ctx.workspace.id, {
        sourceIds,
        targetId: mergeTarget,
      });
      return NextResponse.json(result);
    }

    if (!id) throw new TagError(400, "INVALID_PATCH", "Tag id is required.");
    if (data.name === undefined && data.color === undefined) {
      throw new TagError(400, "INVALID_PATCH", "Provide a name or color to update.");
    }
    const tag = await updateTag(ctx.workspace.id, {
      id,
      name: data.name,
      color: data.color,
    });
    return NextResponse.json({ tag });
  } catch (error) {
    return tagErrorResponse(error);
  }
}

export async function DELETE(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  try {
    const url = new URL(request.url);
    let id =
      url.searchParams.get("id") ??
      url.searchParams.get("tagId") ??
      url.searchParams.get("tag") ??
      undefined;
    let ids: string[] | undefined;
    if (!id) {
      try {
        const text = await request.text();
        if (text) {
          const body = JSON.parse(text) as Record<string, unknown>;
          if (typeof body.id === "string") id = body.id;
          else if (typeof body.tagId === "string") id = body.tagId;
          else if (typeof body.tag === "string") id = body.tag;
          else if (Array.isArray(body.ids)) {
            ids = body.ids.filter((value): value is string => typeof value === "string");
          }
        }
      } catch {
        // Fall through to validation error below.
      }
    }
    if (!id && (!ids || ids.length === 0)) {
      throw new TagError(400, "INVALID_TAG", "Tag id is required.");
    }
    if (ids && ids.length > 0) {
      for (const item of ids) await deleteTag(ctx.workspace.id, item);
      return NextResponse.json({ ok: true, ids });
    }
    const result = await deleteTag(ctx.workspace.id, id as string);
    return NextResponse.json(result);
  } catch (error) {
    return tagErrorResponse(error);
  }
}
