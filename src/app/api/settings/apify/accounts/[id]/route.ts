import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import {
  deleteApifyAccount,
  listPublicApifyAccounts,
  updateApifyAccount,
} from "@/server/scraping/apify-accounts";
import {
  parseJsonBody,
  settingsErrorResponse,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/settings/http";

export const dynamic = "force-dynamic";

const UpdateBody = z
  .object({
    label: z.string().trim().min(1).max(80).optional(),
    budgetCapUsd: z.number().finite().positive().max(1000).nullable().optional(),
    enabled: z.boolean().optional(),
    token: z.string().trim().min(1).max(500).optional(),
    priority: z.number().int().positive().max(1000).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.label !== undefined ||
      value.budgetCapUsd !== undefined ||
      value.enabled !== undefined ||
      value.token !== undefined ||
      value.priority !== undefined,
    { message: "Provide at least one account field to update." },
  );

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  const { id } = await context.params;
  try {
    const accounts = await listPublicApifyAccounts(ctx.workspace.id);
    const account = accounts.find((entry) => entry.id === id);
    if (!account) {
      return NextResponse.json(
        { error: "Apify account not found.", code: "NOT_FOUND" },
        { status: 404 },
      );
    }
    return NextResponse.json({ ok: true, account, accounts });
  } catch (error) {
    return settingsErrorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  const { id } = await context.params;
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = UpdateBody.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  try {
    const result = await updateApifyAccount({
      workspaceId: ctx.workspace.id,
      accountId: id,
      label: parsed.data.label,
      budgetCapUsd: parsed.data.budgetCapUsd,
      enabled: parsed.data.enabled,
      token: parsed.data.token,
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

export const PUT = PATCH;

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  const { id } = await context.params;
  try {
    const result = await deleteApifyAccount({
      workspaceId: ctx.workspace.id,
      accountId: id,
    });
    return NextResponse.json({ ok: true, deleted: result.deleted, accounts: result.accounts });
  } catch (error) {
    return settingsErrorResponse(error);
  }
}
