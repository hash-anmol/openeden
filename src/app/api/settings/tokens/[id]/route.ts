import { NextResponse } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import { unauthorizedResponse } from "@/server/settings/http";
import { revokeApiToken, TokenError } from "@/server/mcp/tokens";

export const dynamic = "force-dynamic";

function tokenErrorResponse(error: unknown): NextResponse {
  if (error instanceof TokenError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status },
    );
  }
  console.error(
    "[api/settings/tokens/:id] unexpected error:",
    error instanceof Error ? error.name : "unknown",
  );
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  try {
    const rawId = (await params).id;
    let id: string;
    try {
      id = decodeURIComponent(rawId);
    } catch {
      id = rawId;
    }
    const token = await revokeApiToken(ctx.workspace.id, id);
    return NextResponse.json({ ok: true, token });
  } catch (error) {
    return tokenErrorResponse(error);
  }
}
