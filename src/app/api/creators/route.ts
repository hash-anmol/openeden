import { NextResponse } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import {
  createCreatorForWorkspace,
  getFilteredDirectoryCreators,
} from "@/server/creators/service";
import {
  creatorErrorResponse,
  parseJsonBody,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/creators/http";
import { createCreatorSchema } from "@/server/creators/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  try {
    const sp = new URL(request.url).searchParams;
    const breakoutX = ctx.workspace.settings.outlierRules?.breakoutX ?? 5;
    const tagsRaw = sp.getAll("tags");
    const tags = tagsRaw.length > 0 ? tagsRaw.join(",") : sp.get("tags");
    const creators = await getFilteredDirectoryCreators(ctx.workspace.id, breakoutX, {
      q: sp.get("q"),
      type: sp.get("type"),
      sort: sp.get("sort"),
      dir: sp.get("dir"),
      tags,
      tagMode: sp.get("tagMode") ?? sp.get("tagMatch") ?? sp.get("match"),
    });
    return NextResponse.json({ creators });
  } catch (error) {
    return creatorErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = createCreatorSchema.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);

  try {
    const result = await createCreatorForWorkspace({
      workspaceId: ctx.workspace.id,
      platform: parsed.data.platform ?? "x",
      handle: parsed.data.handle,
      profileUrl: parsed.data.profileUrl,
      name: parsed.data.name,
      type: parsed.data.type,
      track: parsed.data.track,
      frequency: parsed.data.frequency,
      maxPosts: parsed.data.maxPosts,
      includeReplies: parsed.data.includeReplies,
      includeReposts: parsed.data.includeReposts,
      excludeFromFeed: parsed.data.excludeFromFeed,
      baseline: parsed.data.baseline,
      creatorTypes: ctx.workspace.settings.creatorTypes,
      defaultIncludeReplies: ctx.workspace.settings.defaultIncludeReplies,
      defaultIncludeReposts: ctx.workspace.settings.defaultIncludeReposts,
      syncMetadata: parsed.data.syncMetadata,
      autoScrape: parsed.data.autoScrape,
      pinActive: parsed.data.pinActive,
      requestedBy: ctx.user.id,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return creatorErrorResponse(error);
  }
}
