import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import { testApifyConnection } from "@/server/settings/service";
import {
  parseJsonBody,
  settingsErrorResponse,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/settings/http";

export const dynamic = "force-dynamic";

const Body = z
  .object({
    token: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export async function POST(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);

  try {
    const result = await testApifyConnection({
      workspaceId: ctx.workspace.id,
      token: parsed.data.token,
    });
    return NextResponse.json(result);
  } catch (error) {
    return settingsErrorResponse(error);
  }
}
