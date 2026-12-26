import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import {
  createApifyAccount,
  listPublicApifyAccounts,
  reorderApifyAccounts,
} from "@/server/scraping/apify-accounts";
import {
  parseJsonBody,
  settingsErrorResponse,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/settings/http";

export const dynamic = "force-dynamic";

const AddBody = z
  .object({
    token: z.string().trim().min(1).max(500),
    label: z.string().trim().min(1).max(80).optional(),
    budgetCapUsd: z.number().finite().positive().max(1000).nullable().optional(),
    enabled: z.boolean().optional(),
    priority: z.number().int().positive().max(1000).optional(),
  })
  .strict();

const ReorderBody = z
  .object({
    accountIds: z.array(z.string().trim().min(1).max(120)).min(1).optional(),
    order: z.array(z.string().trim().min(1).max(120)).min(1).optional(),
    ids: z.array(z.string().trim().min(1).max(120)).min(1).optional(),
  })
  .strict()
  .refine((value) => Boolean(value.accountIds ?? value.order ?? value.ids), {
    message: "Provide an ordered list of account ids.",
  });

export async function GET() {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  try {
    const accounts = await listPublicApifyAccounts(ctx.workspace.id);
    return NextResponse.json({ ok: true, accounts });
  } catch (error) {
    return settingsErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = AddBody.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  try {
    const result = await createApifyAccount({
      workspaceId: ctx.workspace.id,
      token: parsed.data.token,
      label: parsed.data.label,
      budgetCapUsd: parsed.data.budgetCapUsd,
      enabled: parsed.data.enabled,
      priority: parsed.data.priority,
      workspaceDemoMode: Boolean(
        (ctx.workspace.settings as Record<string, unknown> | undefined)?.demoMode,
      ),
    });
    return NextResponse.json({ ok: true, account: result.account, accounts: result.accounts });
  } catch (error) {
    return settingsErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = ReorderBody.safeParse(body.data);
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
