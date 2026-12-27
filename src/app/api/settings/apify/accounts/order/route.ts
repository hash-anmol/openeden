import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import { reorderApifyAccounts } from "@/server/scraping/apify-accounts";
import {
  parseJsonBody,
  settingsErrorResponse,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/settings/http";

export const dynamic = "force-dynamic";

const Body = z
  .object({
    accountIds: z.array(z.string().trim().min(1).max(120)).min(1).optional(),
    order: z.array(z.string().trim().min(1).max(120)).min(1).optional(),
    ids: z.array(z.string().trim().min(1).max(120)).min(1).optional(),
  })
  .strict()
  .refine((value) => Boolean(value.accountIds ?? value.order ?? value.ids), {
    message: "Provide an ordered list of account ids.",
  });

export async function POST(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  try {
    const accounts = await reorderApifyAccounts({
      workspaceId: ctx.workspace.id,
      accountIds: parsed.data.accountIds ?? parsed.data.order ?? parsed.data.ids ?? [],
    });
    return NextResponse.json({ ok: true, accounts });
  } catch (error) {
    return settingsErrorResponse(error);
  }
}

export const PUT = POST;
