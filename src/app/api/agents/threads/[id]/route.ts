import { NextResponse } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import { unauthorizedResponse } from "@/server/settings/http";
import { getAgentThread } from "@/server/agents/chat";
import { agentErrorResponse } from "@/server/agents/http";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  try {
    const rawId = (await params).id;
    let id = rawId;
    try {
      id = decodeURIComponent(rawId);
    } catch {
      id = rawId;
    }
    const thread = await getAgentThread(ctx.workspace.id, id);
    return NextResponse.json({ ok: true, thread });
  } catch (error) {
    return agentErrorResponse(error);
  }
}
