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
  deleteAgentConnection,
  getAgentConnectionRow,
  toPublicAgentConnection,
  updateAgentConnection,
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

const UpdateAgentBody = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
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
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field to update.",
  });

async function routeId(raw: string): Promise<string> {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  try {
    const id = await routeId((await params).id);
    const row = await getAgentConnectionRow(ctx.workspace.id, id);
    if (!row) {
      return NextResponse.json(
        { ok: false, error: "Agent connection not found in this workspace.", code: "NOT_FOUND" },
        { status: 404 },
      );
    }
    const agent = toPublicAgentConnection(row);
    return NextResponse.json({ ok: true, agent, connection: agent });
  } catch (error) {
    return agentErrorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = UpdateAgentBody.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  try {
    const id = await routeId((await params).id);
    const agent = await updateAgentConnection(ctx.workspace.id, id, parsed.data);
    return NextResponse.json({ ok: true, agent, connection: agent });
  } catch (error) {
    return agentErrorResponse(error);
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  try {
    const id = await routeId((await params).id);
    const agent = await deleteAgentConnection(ctx.workspace.id, id);
    return NextResponse.json({ ok: true, deleted: true, agent });
  } catch (error) {
    return agentErrorResponse(error);
  }
}
