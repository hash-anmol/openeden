import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import {
  parseJsonBody,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/settings/http";
import { AGENT_PROVIDERS } from "@/lib/agents/types";
import {
  createAgentConnection,
  listAgentConnections,
} from "@/server/agents/connections";
import { agentErrorResponse } from "@/server/agents/http";

export const dynamic = "force-dynamic";

const QuickActionSchema = z
  .object({
    key: z.string().trim().min(1).max(60),
    label: z.string().trim().min(1).max(80),
    prompt: z.string().max(2000).optional(),
  })
  .strict();

const CreateAgentBody = z
  .object({
    name: z.string().trim().min(1).max(60),
    slug: z.string().trim().max(60).optional(),
    provider: z.enum(AGENT_PROVIDERS).optional(),
    endpointUrl: z.string().trim().max(2048).nullable().optional(),
    secret: z.string().max(4096).optional(),
    apiKey: z.string().max(4096).optional(),
    model: z.string().trim().max(120).nullable().optional(),
    systemPrompt: z.string().max(8000).optional(),
    avatarColor: z.string().trim().max(20).optional(),
    avatarEmoji: z.string().trim().max(16).optional(),
    quickActions: z.array(QuickActionSchema).max(20).optional(),
    isDefault: z.boolean().optional(),
    enabled: z.boolean().optional(),
  })
  .strict();

export async function GET() {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  try {
    const agents = await listAgentConnections(ctx.workspace.id);
    return NextResponse.json({
      ok: true,
      agents,
      connections: agents,
      count: agents.length,
    });
  } catch (error) {
    return agentErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = CreateAgentBody.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  try {
    const agent = await createAgentConnection(ctx.workspace.id, parsed.data);
    return NextResponse.json(
      { ok: true, agent, connection: agent },
      { status: 201 },
    );
  } catch (error) {
    return agentErrorResponse(error);
  }
}
