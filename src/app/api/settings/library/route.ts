import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import { getLibrarySettings, updateLibraryOptIn } from "@/server/settings/service";
import {
  parseJsonBody,
  settingsErrorResponse,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/settings/http";

export const dynamic = "force-dynamic";

const Body = z
  .object({
    contributorOptIn: z.boolean(),
  })
  .strict();

export async function GET() {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  try {
    const library = await getLibrarySettings(ctx.workspace.id);
    return NextResponse.json({ ok: true, contributorOptIn: library.contributorOptIn, library });
  } catch (error) {
    return settingsErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);

  try {
    const result = await updateLibraryOptIn(ctx.workspace.id, parsed.data.contributorOptIn);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return settingsErrorResponse(error);
  }
}
