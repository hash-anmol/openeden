import { NextResponse } from "next/server";
import { handleAgentCallback } from "@/server/agents/callbacks";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  let rawBody = "";
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Could not read callback body.", code: "INVALID_BODY" },
      { status: 400 },
    );
  }
  const result = await handleAgentCallback({ headers: request.headers, rawBody });
  return NextResponse.json(result.body, {
    status: result.status,
    headers: { "Cache-Control": "no-store" },
  });
}
