import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import { replaceApifyConnection } from "@/server/settings/service";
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
    budgetCapUsd: z.number().finite().optional(),
  })
  .strict()
  .refine((value) => value.token !== undefined || value.budgetCapUsd !== undefined, {
    message: "Provide an Apify token or budget cap to update.",
  });

export async function POST(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);

  try {
    const result = await replaceApifyConnection({
      workspaceId: ctx.workspace.id,
      token: parsed.data.token,
      budgetCapUsd: parsed.data.budgetCapUsd,
    });
    return NextResponse.json({ ok: true, connection: result.connection });
  } catch (error) {
    return settingsErrorResponse(error);
  }
}
