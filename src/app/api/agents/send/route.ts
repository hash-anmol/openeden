import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import {
  parseJsonBody,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/settings/http";
import { sendAgentRequest } from "@/server/agents/chat";
import { agentErrorResponse } from "@/server/agents/http";

export const dynamic = "force-dynamic";

const SendBody = z
  .object({
    connectionId: z.string().trim().min(1).max(200).optional(),
    prompt: z.string().trim().min(1).max(20_000),
    actionKey: z.string().trim().min(1).max(80).optional(),
    title: z.string().max(200).optional(),
    contextType: z.string().max(40).optional(),
    contextRefs: z
      .union([
        z.array(z.unknown()).max(20),
        z.record(z.string(), z.unknown()),
      ])
      .optional(),
  })
  .strict();

export async function POST(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = SendBody.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  try {
    const result = await sendAgentRequest({
      workspaceId: ctx.workspace.id,
      userId: ctx.user.id,
      body: parsed.data,
    });
    return NextResponse.json(result, { status: result.ok ? 200 : 502 });
  } catch (error) {
    return agentErrorResponse(error);
  }
}
