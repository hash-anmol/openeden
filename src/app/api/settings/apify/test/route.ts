import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import { testApifyConnection } from "@/server/settings/service";
import { testStoredApifyAccount } from "@/server/scraping/apify-accounts";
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
    accountId: z.string().trim().min(1).max(120).optional(),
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
    if (parsed.data.accountId) {
      const result = await testStoredApifyAccount({
        workspaceId: ctx.workspace.id,
        accountId: parsed.data.accountId,
        token: parsed.data.token,
        workspaceDemoMode: Boolean(
          (ctx.workspace.settings as Record<string, unknown> | undefined)?.demoMode,
        ),
      });
      return NextResponse.json(result);
    }
    const result = await testApifyConnection({
      workspaceId: ctx.workspace.id,
      token: parsed.data.token,
    });
    return NextResponse.json(result);
  } catch (error) {
    return settingsErrorResponse(error);
  }
}
