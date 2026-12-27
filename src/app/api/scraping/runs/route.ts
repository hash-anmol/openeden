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

const CreateRunBody = z
  .object({
    targetConfigIds: z.array(z.string().trim().min(1)).max(500).optional(),
    dueOnly: z.boolean().optional(),
    platforms: z.array(z.enum(["x", "linkedin", "instagram", "youtube", "substack"])).optional(),
    scrapeKind: z.enum(["backfill", "ongoing"]).optional(),
  })
  .strict();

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

export async function POST(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorized();
  let parsedBody: z.infer<typeof CreateRunBody> = {};
  const rawBody = await request.text().catch(() => "");
  if (rawBody.trim()) {
    let json: unknown;
    try {
      json = JSON.parse(rawBody);
    } catch {
      return badRequest("Invalid JSON body.");
    }
    const parsed = CreateRunBody.safeParse(json);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const path = issue?.path?.length ? `${issue.path.join(".")}: ` : "";
      return badRequest(issue?.message ? `${path}${issue.message}` : "Invalid request body.");
    }
    parsedBody = parsed.data;
  }
  try {
    const run = await createRunForWorkspace({
      workspaceId: ctx.workspace.id,
      trigger: "manual",
      requestedBy: ctx.user.id,
      targetConfigIds: parsedBody.targetConfigIds,
      dueOnly: parsedBody.dueOnly,
      platforms: parsedBody.platforms,
      scrapeKind: parsedBody.scrapeKind,
    });
    return NextResponse.json({ run }, { status: 201 });
  } catch (err) {
    return apiError(err);
  }
}
