import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import { getLibrarySummary, updateLibraryOptIn } from "@/server/scraping/settings";
import { apiError, badRequest, unauthorized } from "@/server/scraping/http";

export const dynamic = "force-dynamic";

const Body = z
  .object({
    contributorOptIn: z.boolean(),
  })
  .strict();

export async function GET() {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorized();
  try {
    const library = await getLibrarySummary(ctx.workspace.id);
    return NextResponse.json({ contributorOptIn: library.contributorOptIn, library });
  } catch (err) {
    return apiError(err);
  }
}

export async function PATCH(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorized();

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return badRequest("Invalid JSON body");
  }
  const parsed = Body.safeParse(raw);
  if (!parsed.success) return badRequest("contributorOptIn must be a boolean");

  try {
    const library = await updateLibraryOptIn(ctx.workspace.id, parsed.data.contributorOptIn);
    return NextResponse.json({ contributorOptIn: library.contributorOptIn, library });
  } catch (err) {
    return apiError(err);
  }
}
