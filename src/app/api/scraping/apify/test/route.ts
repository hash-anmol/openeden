import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import { testApifyConnection } from "@/server/scraping/settings";
import { apiError, badRequest, unauthorized } from "@/server/scraping/http";

export const dynamic = "force-dynamic";

const Body = z
  .object({
    token: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export async function POST(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorized();

  let raw: unknown = {};
  try {
    const text = await request.text();
    raw = text ? JSON.parse(text) : {};
  } catch {
    return badRequest("Invalid JSON body");
  }
  const parsed = Body.safeParse(raw);
  if (!parsed.success) return badRequest("Invalid request body");

  try {
    const result = await testApifyConnection({
      workspaceId: ctx.workspace.id,
      token: parsed.data.token,
    });
    return NextResponse.json(result);
  } catch (err) {
    return apiError(err);
  }
}
