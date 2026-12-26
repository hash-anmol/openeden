import { NextResponse } from "next/server";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createOpenedenMcpServer } from "@/server/mcp/server";
import { authorizeApiRequest } from "@/server/mcp/http";
import { failureEnvelope } from "@/server/mcp/errors";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const authorized = await authorizeApiRequest(request);
  if (!authorized.ok) return authorized.response;

  const headers = new Headers(request.headers);
  const accept = headers.get("accept") ?? "";
  if (!accept.includes("application/json") || !accept.includes("text/event-stream")) {
    headers.set("accept", "application/json, text/event-stream");
  }
  let body = "";
  try {
    body = await request.text();
  } catch {
    return NextResponse.json(failureEnvelope("invalid", "Could not read MCP request body."), {
      status: 400,
    });
  }
  const normalized = new Request(request.url, { method: "POST", headers, body });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  const server = createOpenedenMcpServer(authorized.auth);
  try {
    await server.connect(transport);
    const response = await transport.handleRequest(normalized);
    return response;
  } catch (error) {
    console.error(
      "[mcp] transport error:",
      error instanceof Error ? error.name : "unknown",
    );
    return NextResponse.json(failureEnvelope("invalid", "Invalid MCP request."), {
      status: 400,
    });
  } finally {
    await server.close().catch(() => undefined);
  }
}

async function methodNotAllowed(request: Request): Promise<Response> {
  const authorized = await authorizeApiRequest(request);
  if (!authorized.ok) return authorized.response;
  return NextResponse.json(
    failureEnvelope("invalid", "The stateless MCP endpoint only accepts POST requests."),
    { status: 405, headers: { Allow: "POST" } },
  );
}

export async function GET(request: Request) {
  return methodNotAllowed(request);
}

export async function DELETE(request: Request) {
  return methodNotAllowed(request);
}
