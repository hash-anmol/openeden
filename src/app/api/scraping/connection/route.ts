import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import { updateConnectionSettings } from "@/server/scraping/settings";
import { apiError, badRequest, unauthorized } from "@/server/scraping/http";

export const dynamic = "force-dynamic";

const Body = z
  .object({
    token: z.string().trim().min(1).max(500).optional(),
    budgetCapUsd: z.number().finite().min(1).max(100).optional(),
    label: z.string().trim().min(1).max(80).optional(),
  })
  .strict()
  .refine((v) => v.token !== undefined || v.budgetCapUsd !== undefined || v.label !== undefined, {
    message: "Nothing to update",
  });

export async function POST(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorized();

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return badRequest("Invalid JSON body");
  }
  const parsed = Body.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return badRequest(issue?.message ?? "Invalid request body");
  }

  try {
    const connection = await updateConnectionSettings({
      workspaceId: ctx.workspace.id,
      token: parsed.data.token,
      budgetCapUsd: parsed.data.budgetCapUsd,
      label: parsed.data.label,
    });
    return NextResponse.json({ connection });
  } catch (err) {
    return apiError(err);
  }
}
