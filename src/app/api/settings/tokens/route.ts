import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import { API_TOKEN_SCOPES } from "@/lib/mcp/scopes";
import {
  parseJsonBody,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/settings/http";
import {
  createApiToken,
  listApiTokens,
  TokenError,
} from "@/server/mcp/tokens";

export const dynamic = "force-dynamic";

const CreateTokenBody = z
  .object({
    name: z.string().trim().min(1, "Token name is required.").max(80),
    scopes: z
      .array(z.enum(API_TOKEN_SCOPES))
      .min(1, "Select at least one scope.")
      .max(API_TOKEN_SCOPES.length),
    expiresAt: z.string().trim().min(1).nullable().optional(),
  })
  .strict();

function tokenErrorResponse(error: unknown): NextResponse {
  if (error instanceof TokenError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status },
    );
  }
  console.error(
    "[api/settings/tokens] unexpected error:",
    error instanceof Error ? error.name : "unknown",
  );
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}

export async function GET() {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  try {
    const tokens = await listApiTokens(ctx.workspace.id);
    return NextResponse.json({ ok: true, tokens });
  } catch (error) {
    return tokenErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = CreateTokenBody.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);

  let expiresAt: string | null = null;
  if (parsed.data.expiresAt) {
    const date = new Date(parsed.data.expiresAt);
    if (!Number.isFinite(date.getTime())) {
      return NextResponse.json(
        { error: "Expiration must be a valid ISO date.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }
    if (date.getTime() <= Date.now()) {
      return NextResponse.json(
        { error: "Expiration must be in the future.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }
    expiresAt = date.toISOString();
  }

  try {
    const created = await createApiToken({
      workspaceId: ctx.workspace.id,
      userId: ctx.user.id,
      name: parsed.data.name,
      scopes: parsed.data.scopes,
      expiresAt,
    });
    return NextResponse.json(
      {
        ok: true,
        token: created.token,
        plaintext: created.plaintext,
        plaintextToken: created.plaintext,
      },
      { status: 201 },
    );
  } catch (error) {
    return tokenErrorResponse(error);
  }
}
