import { NextResponse } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import { unauthorizedResponse } from "@/server/settings/http";
import { listAgentThreads } from "@/server/agents/chat";
import { agentErrorResponse } from "@/server/agents/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  try {
    const sp = new URL(request.url).searchParams;
    const rawLimit = Number(sp.get("limit") ?? "50");
    const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 50;
    const result = await listAgentThreads(ctx.workspace.id, { limit });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return agentErrorResponse(error);
  }
}
