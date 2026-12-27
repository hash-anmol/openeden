import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import { retryCreatorDeadLetter } from "@/server/creators/service";
import {
  creatorErrorResponse,
  parseJsonBody,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/creators/http";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ handle: string }>;
}

const Body = z
  .object({
    action: z.enum(["retry", "clear"]).optional(),
  })
  .strict();

export async function POST(request: NextRequest, { params }: RouteContext) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);

  try {
    const { handle } = await params;
    const result = await retryCreatorDeadLetter(
      ctx.workspace.id,
      handle,
      parsed.data.action ?? "retry",
    );
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return creatorErrorResponse(error);
  }
}
