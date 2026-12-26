import { NextResponse } from "next/server";
import { authorizeApiRequest } from "@/server/mcp/http";
import { listToolsApiPayload } from "@/server/mcp/tools";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const authorized = await authorizeApiRequest(request);
  if (!authorized.ok) return authorized.response;
  const payload = listToolsApiPayload(authorized.auth.scopes);
  return NextResponse.json(
    { ok: true, ...payload },
    { headers: { "Cache-Control": "no-store" } },
  );
}
