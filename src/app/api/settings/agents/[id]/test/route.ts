import { NextResponse } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import { unauthorizedResponse } from "@/server/settings/http";
import { testAgentConnection } from "@/server/agents/connections";
import { agentErrorResponse } from "@/server/agents/http";

export const dynamic = "force-dynamic";

export async function POST(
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
    const result = await testAgentConnection(ctx.workspace.id, id);
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    return agentErrorResponse(error);
  }
}
