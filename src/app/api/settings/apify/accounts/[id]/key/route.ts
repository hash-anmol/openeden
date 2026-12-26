import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import { updateApifyAccount } from "@/server/scraping/apify-accounts";
import {
  parseJsonBody,
  settingsErrorResponse,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/settings/http";

export const dynamic = "force-dynamic";

const Body = z
  .object({
    token: z.string().trim().min(1).max(500),
  })
  .strict();

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  const { id } = await context.params;
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  try {
    const result = await updateApifyAccount({
      workspaceId: ctx.workspace.id,
      accountId: id,
      token: parsed.data.token,
      workspaceDemoMode: Boolean(
        (ctx.workspace.settings as Record<string, unknown> | undefined)?.demoMode,
      ),
    });
    return NextResponse.json({ ok: true, account: result.account, accounts: result.accounts });
  } catch (error) {
    return settingsErrorResponse(error);
  }
}
