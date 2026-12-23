import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import { getRun } from "@/server/scraping/run-service";
import { apiError, badRequest, unauthorized } from "@/server/scraping/http";

export const dynamic = "force-dynamic";

const IdSchema = z.string().min(1).max(120);

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorized();

  const { id } = await params;
  const parsed = IdSchema.safeParse(id);
  if (!parsed.success) return badRequest("Invalid run id");

  try {
    const run = await getRun(ctx.workspace.id, parsed.data);
    if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
    return NextResponse.json({ run });
  } catch (err) {
    return apiError(err);
  }
}
