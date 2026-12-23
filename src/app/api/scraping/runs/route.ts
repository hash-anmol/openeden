import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import { createRunForWorkspace, listRuns } from "@/server/scraping/run-service";
import { apiError, badRequest, unauthorized } from "@/server/scraping/http";

export const dynamic = "force-dynamic";

const LimitQuery = z.object({
  limit: z
    .string()
    .regex(/^\d+$/)
    .optional(),
});

export async function GET(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorized();

  const url = new URL(request.url);
  const limitRaw = url.searchParams.get("limit") ?? undefined;
  const parsed = LimitQuery.safeParse({ limit: limitRaw });
  if (!parsed.success) return badRequest("Invalid limit (expected an integer between 1 and 100)");
  const limit = parsed.data.limit ? Number(parsed.data.limit) : 25;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return badRequest("Invalid limit (expected an integer between 1 and 100)");
  }

  try {
    const runs = await listRuns(ctx.workspace.id, limit);
    return NextResponse.json({ runs });
  } catch (err) {
    return apiError(err);
  }
}

export async function POST() {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorized();
  try {
    const run = await createRunForWorkspace({
      workspaceId: ctx.workspace.id,
      trigger: "manual",
      requestedBy: ctx.user.id,
    });
    return NextResponse.json({ run }, { status: 201 });
  } catch (err) {
    return apiError(err);
  }
}
