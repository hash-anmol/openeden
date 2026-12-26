import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import {
  parseJsonBody,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/settings/http";
import { replyToAgentThread } from "@/server/agents/chat";
import { agentErrorResponse } from "@/server/agents/http";

export const dynamic = "force-dynamic";

const ReplyBody = z
  .object({
    prompt: z.string().trim().min(1).max(20_000).optional(),
    actionKey: z.string().trim().min(1).max(80).optional(),
    retry: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Boolean(value.prompt) || value.retry === true, {
    message: "Provide a prompt or set retry: true.",
  });

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = ReplyBody.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  try {
    const rawId = (await params).id;
    let id = rawId;
    try {
      id = decodeURIComponent(rawId);
    } catch {
      id = rawId;
    }
    const result = await replyToAgentThread({
      workspaceId: ctx.workspace.id,
      threadId: id,
      body: parsed.data,
    });
    return NextResponse.json(result, { status: result.ok ? 200 : 502 });
  } catch (error) {
    return agentErrorResponse(error);
  }
}
