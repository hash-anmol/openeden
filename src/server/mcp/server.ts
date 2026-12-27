import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
} from "@modelcontextprotocol/sdk/types.js";
import { invokeTool, toMcpToolDefinitions } from "./tools";
import type { ApiTokenAuth } from "./tokens";

export function createOpenedenMcpServer(auth: ApiTokenAuth): Server {
  const server = new Server(
    { name: "openeden", version: "0.1.0" },
    {
      capabilities: { tools: { listChanged: false } },
      instructions:
        "OpenEden iterated outlier corpus, transcripts, creator analysis, tags, lists, targeted scrapes and OpenBot agent bridge. Tools are filtered by API token scope. Read /api/mcp/skill.md for routing guidance.",
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: toMcpToolDefinitions(auth.scopes),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
    const { envelope, httpStatus } = await invokeTool(
      request.params.name,
      request.params.arguments ?? {},
      auth,
    );
    const isError = !envelope.ok || httpStatus >= 400;
    return {
      content: [{ type: "text", text: JSON.stringify(envelope) }],
      structuredContent: envelope as unknown as Record<string, unknown>,
      ...(isError ? { isError: true } : {}),
    };
  });

  return server;
}
