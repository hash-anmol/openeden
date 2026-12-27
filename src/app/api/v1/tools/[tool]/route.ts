import { NextResponse } from "next/server";
import { authorizeApiRequest, invalidBodyResponse } from "@/server/mcp/http";
import { invokeTool } from "@/server/mcp/tools";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ tool: string }> },
) {
  const authorized = await authorizeApiRequest(request);
  if (!authorized.ok) return authorized.response;

  let toolName: string;
  try {
    toolName = decodeURIComponent((await params).tool).trim();
  } catch {
    toolName = (await params).tool.trim();
  }
  if (!toolName) return invalidBodyResponse("Tool name is required.");

  let rawArgs: unknown = {};
  try {
    const text = await request.text();
    if (text.trim()) rawArgs = JSON.parse(text) as unknown;
  } catch {
    return invalidBodyResponse("Invalid JSON body.");
  }
  if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
    return invalidBodyResponse("Tool arguments must be a JSON object.");
  }

  const { envelope, httpStatus } = await invokeTool(toolName, rawArgs, authorized.auth);
  return NextResponse.json(envelope, {
    status: httpStatus,
    headers: { "Cache-Control": "no-store" },
  });
}
