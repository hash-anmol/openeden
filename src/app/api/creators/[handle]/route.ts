import { NextResponse } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import {
  resolveCreatorByHandle,
  updateCreatorTracking,
  type UpdateCreatorParams,
} from "@/server/creators/service";
import {
  creatorErrorResponse,
  parseJsonBody,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/creators/http";
import { updateCreatorSchema } from "@/server/creators/validation";
import { loadCreatorTags } from "@/server/tags/load";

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
      return NextResponse.json({ error: `Creator @${handle} was not found.`, code: "NOT_FOUND" }, { status: 404 });
    }
    const tags = await loadCreatorTags(ctx.workspace.id, resolved.creator.id);
    return NextResponse.json({
      creator: { ...resolved.creator, tags },
      tags,
      account: resolved.account,
      accounts: resolved.accounts,
    });
  } catch (error) {
    return creatorErrorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = updateCreatorSchema.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);

  try {
    const { handle } = await params;
    const result = await updateCreatorTracking(
      ctx.workspace.id,
      handle,
      parsed.data as UpdateCreatorParams,
      { creatorTypes: ctx.workspace.settings.creatorTypes },
    );
    return NextResponse.json(result);
  } catch (error) {
    return creatorErrorResponse(error);
  }
}
