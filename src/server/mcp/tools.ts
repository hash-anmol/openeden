import { z } from "zod";
import { toJsonSchemaCompat } from "@modelcontextprotocol/sdk/server/zod-json-schema-compat.js";
import { env } from "@/lib/env";
import { API_TOKEN_SCOPES, type ApiTokenScope } from "@/lib/mcp/scopes";
import { ToolError, toFailureEnvelope, type ToolEnvelope } from "./errors";
import type { ApiTokenAuth } from "./tokens";
import { searchPosts, getPostDetail, getTranscriptForPost, studyTopTitles } from "./posts";
import { listCreators, analyzeCreator, addCreators } from "./creators";
import {
  listListsForWorkspace,
  getListForWorkspace,
  saveToList,
  listTagsForWorkspace,
  updateTags,
} from "./collections";
import { openedenStatus, triggerScrape, getRunForTool } from "./scraping";
import { listPendingAgentRequests, postAgentReply } from "./agents";

const StringOrArray = z.union([z.string(), z.array(z.string())]);
const StringOrArrayOptional = StringOrArray.optional();

const SearchPostsSchema = z.object({
  q: z.string().max(200).optional(),
  scope: z.enum(["global", "creator", "list", "saved"]).optional().default("global"),
  creator: z.string().max(500).optional(),
  creatorHandle: z.string().max(200).optional(),
  listId: z.string().max(200).optional(),
  list: z.string().max(200).optional(),
  listName: z.string().max(200).optional(),
  platforms: StringOrArrayOptional,
  kind: z.enum(["video", "short", "post", "reply"]).optional(),
  tags: StringOrArrayOptional,
  tagMode: z.enum(["any", "all"]).optional(),
  minMultiple: z.number().finite().min(0).optional(),
  minPercentile: z.number().finite().min(0).max(100).optional(),
  minFollowers: z.number().finite().min(0).optional(),
  maxFollowers: z.number().finite().min(0).optional(),
  dateRange: z
    .union([
      z.string(),
      z.number().finite(),
      z.object({
        from: z.string().optional(),
        to: z.string().optional(),
        days: z.number().finite().optional(),
      }),
    ])
    .optional(),
  sort: z.enum(["outlier", "views", "likes", "newest"]).optional(),
  limit: z.number().int().min(1).max(100).optional(),
  offset: z.number().int().min(0).optional(),
});

const GetPostSchema = z.object({
  id: z.string().max(500).optional(),
  postId: z.string().max(500).optional(),
  url: z.string().max(2000).optional(),
  post: z.string().max(2000).optional(),
  postUrl: z.string().max(2000).optional(),
  link: z.string().max(2000).optional(),
  fetchTranscript: z.boolean().optional(),
});

const GetTranscriptSchema = z.object({
  id: z.string().max(500).optional(),
  postId: z.string().max(500).optional(),
  url: z.string().max(2000).optional(),
  post: z.string().max(2000).optional(),
  postUrl: z.string().max(2000).optional(),
  refresh: z.boolean().optional(),
});

const ListCreatorsSchema = z.object({
  q: z.string().max(200).optional(),
  platform: z.string().max(40).optional(),
  tags: StringOrArrayOptional,
  tagMode: z.enum(["any", "all"]).optional(),
  minFollowers: z.number().finite().min(0).optional(),
  maxFollowers: z.number().finite().min(0).optional(),
  tracking: z.union([z.boolean(), z.string().max(40)]).optional(),
  trackingStatus: z.string().max(40).optional(),
  tracked: z.boolean().optional(),
  status: z.string().max(40).optional(),
  sort: z.enum(["name", "followers", "posts", "outliers"]).optional(),
  limit: z.number().int().min(1).max(100).optional(),
  offset: z.number().int().min(0).optional(),
});

const AnalyzeCreatorSchema = z
  .object({
    creator: z.string().max(500).optional(),
    creatorId: z.string().max(500).optional(),
    handle: z.string().max(500).optional(),
    id: z.string().max(500).optional(),
    url: z.string().max(2000).optional(),
    profileUrl: z.string().max(2000).optional(),
    platform: z.string().max(40).optional(),
    days: z.number().int().min(1).max(3650).optional(),
  })
  .refine(
    (value) =>
      Boolean(
        value.creator || value.creatorId || value.handle || value.id || value.url || value.profileUrl,
      ),
    { message: "Provide a creator handle, id or profile URL." },
  );

const StudyTopTitlesSchema = z.object({
  platform: z.string().max(40).optional(),
  minMultiple: z.number().finite().min(0).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

const ListListsSchema = z.object({
  kind: z.enum(["all", "posts", "creators"]).optional(),
  q: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(200).optional(),
  offset: z.number().int().min(0).optional(),
});

const GetListSchema = z.object({
  listId: z.string().max(200).optional(),
  id: z.string().max(200).optional(),
  list: z.string().max(200).optional(),
  listName: z.string().max(200).optional(),
  name: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(500).optional(),
  offset: z.number().int().min(0).optional(),
});

const SaveToListSchema = z
  .object({
    listId: z.string().max(200).optional(),
    list: z.string().max(200).optional(),
    listName: z.string().max(200).optional(),
    postIds: StringOrArrayOptional,
    posts: StringOrArrayOptional,
    postId: z.string().max(2000).optional(),
    post: z.string().max(2000).optional(),
    creatorIds: StringOrArrayOptional,
    creators: StringOrArrayOptional,
    creatorId: z.string().max(500).optional(),
    creator: z.string().max(500).optional(),
    userNote: z.string().max(2000).nullable().optional(),
    note: z.string().max(2000).nullable().optional(),
  })
  .refine(
    (value) =>
      Boolean(
        value.postId ||
          value.post ||
          value.postIds ||
          value.posts ||
          value.creatorId ||
          value.creator ||
          value.creatorIds ||
          value.creators,
      ),
    { message: "Provide at least one post or creator to save." },
  );

const AddCreatorsSchema = z.object({
  creators: z
    .array(
      z.union([
        z.string().max(2000),
        z.object({
          input: z.string().max(2000).optional(),
          handle: z.string().max(500).optional(),
          profileUrl: z.string().max(2000).optional(),
          url: z.string().max(2000).optional(),
          platform: z.string().max(40).optional(),
          name: z.string().max(200).optional(),
          tags: z.array(z.string().max(80)).optional(),
          tagNames: z.array(z.string().max(80)).optional(),
        }),
      ]),
    )
    .max(50)
    .optional(),
  profiles: z.array(z.string().max(2000)).max(50).optional(),
  handles: z.array(z.string().max(500)).max(50).optional(),
  urls: z.array(z.string().max(2000)).max(50).optional(),
  creatorUrls: z.array(z.string().max(2000)).max(50).optional(),
  profileUrls: z.array(z.string().max(2000)).max(50).optional(),
  handle: z.string().max(500).optional(),
  profileUrl: z.string().max(2000).optional(),
  url: z.string().max(2000).optional(),
  platform: z.string().max(40).optional(),
  name: z.string().max(200).optional(),
  tags: z.array(z.string().max(80)).max(100).optional(),
  tagNames: z.array(z.string().max(80)).max(100).optional(),
  listId: z.string().max(200).optional(),
  listName: z.string().max(200).optional(),
  track: z.boolean().optional(),
  syncMetadata: z.boolean().optional(),
  preview: z.boolean().optional(),
});

const ListTagsSchema = z.object({
  q: z.string().max(200).optional(),
  source: z.string().max(40).optional(),
});

const UpdateTagsSchema = z.object({
  target: z.enum(["creator", "post"]).optional(),
  targetType: z.enum(["creator", "post"]).optional(),
  creator: z.string().max(2000).optional(),
  creatorId: z.string().max(500).optional(),
  handle: z.string().max(500).optional(),
  postId: z.string().max(500).optional(),
  post: z.string().max(2000).optional(),
  postUrl: z.string().max(2000).optional(),
  url: z.string().max(2000).optional(),
  add: StringOrArrayOptional,
  addTags: StringOrArrayOptional,
  remove: StringOrArrayOptional,
  removeTags: StringOrArrayOptional,
  set: StringOrArrayOptional,
  tags: StringOrArrayOptional,
});

const TriggerScrapeSchema = z.object({
  scope: z.enum(["workspace", "creator"]).optional(),
  mode: z.enum(["workspace", "creator"]).optional(),
  creator: z.string().max(2000).optional(),
  creatorId: z.string().max(500).optional(),
  creatorHandle: z.string().max(500).optional(),
  handle: z.string().max(500).optional(),
  url: z.string().max(2000).optional(),
  profileUrl: z.string().max(2000).optional(),
  platform: z.string().max(40).optional(),
  note: z.string().max(280).optional(),
});

const GetRunSchema = z.object({
  runId: z.string().max(200).optional(),
  id: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

const ListPendingAgentRequestsSchema = z.object({
  limit: z.number().int().min(1).max(100).optional(),
  connectionId: z.string().max(200).optional(),
});

const PostAgentReplySchema = z.object({
  threadId: z.string().trim().min(1).max(200),
  replyMd: z.string().min(1).max(100000),
  deliveryId: z.string().trim().min(1).max(200).optional(),
  status: z.enum(["completed", "failed", "waiting_reply"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface ToolDefinition {
  name: string;
  scope: ApiTokenScope;
  description: string;
  schema: z.ZodTypeAny;
  annotations?: ToolAnnotations;
  run: (
    args: Record<string, unknown>,
    auth: ApiTokenAuth,
  ) => Promise<Record<string, unknown>>;
}

function defineTool<S extends z.ZodTypeAny>(definition: {
  name: string;
  scope: ApiTokenScope;
  description: string;
  schema: S;
  annotations?: ToolAnnotations;
  handler: (args: z.infer<S>, auth: ApiTokenAuth) => Promise<Record<string, unknown>>;
}): ToolDefinition {
  return {
    name: definition.name,
    scope: definition.scope,
    description: definition.description,
    schema: definition.schema,
    annotations: definition.annotations,
    run: (args, auth) =>
      definition.handler(args as z.infer<S>, auth),
  };
}

export const TOOL_REGISTRY: ToolDefinition[] = [
  defineTool({
    name: "openeden_status",
    scope: "read",
    description:
      "Workspace summary: demo vs live mode, creator and indexed post counts, active runs, and the latest scrape run.",
    schema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (_args, auth) => openedenStatus(auth.workspaceId),
  }),
  defineTool({
    name: "openeden_search_posts",
    scope: "read",
    description:
      "Search the indexed Discover outlier corpus. Scope is explicit: global (full indexed corpus), creator, list (workspace list), or saved (workspace saved items). Supports q, platforms, kind, tags, outlier thresholds, follower ranges, dateRange and sorting.",
    schema: SearchPostsSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (args, auth) => searchPosts(auth.workspaceId, args),
  }),
  defineTool({
    name: "openeden_get_post",
    scope: "read",
    description:
      "Fetch one indexed post by id or pasted URL (X, YouTube, LinkedIn, Instagram) with outlier math breakdown, metrics history, creator baseline and cached transcript. Set fetchTranscript: true to trigger an on-demand YouTube transcript lookup (also requires the transcripts scope).",
    schema: GetPostSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (args, auth) => getPostDetail(auth.workspaceId, args, auth.scopes),
  }),
  defineTool({
    name: "openeden_get_transcript",
    scope: "transcripts",
    description:
      "Return a cached YouTube transcript (plain text plus timestamped segments) or trigger the Tier-2 on-demand fetch when allowed. Demo Mode stays network-zero and generates a local placeholder transcript.",
    schema: GetTranscriptSchema,
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: (args, auth) => getTranscriptForPost(auth.workspaceId, args),
  }),
  defineTool({
    name: "openeden_list_creators",
    scope: "read",
    description:
      "List and filter tracked creators in this workspace by platform, tags, follower range and tracking status.",
    schema: ListCreatorsSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (args, auth) => listCreators(auth.workspaceId, args),
  }),
  defineTool({
    name: "openeden_analyze_creator",
    scope: "read",
    description:
      "Analyze a creator: baseline median, breakout rate, posting cadence, best formats and top outlier posts/videos.",
    schema: AnalyzeCreatorSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (args, auth) => analyzeCreator(auth.workspaceId, args),
  }),
  defineTool({
    name: "openeden_study_top_titles",
    scope: "read",
    description:
      "Study top outlier YouTube titles (and article titles) with reusable frame skeletons (slots like [Number], [Tool], [Timeframe]), verbatim source attribution and doNotReuse facts.",
    schema: StudyTopTitlesSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (args, auth) => studyTopTitles(auth.workspaceId, args),
  }),
  defineTool({
    name: "openeden_list_lists",
    scope: "read",
    description: "Browse saved creator/post lists in this workspace.",
    schema: ListListsSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (args, auth) => listListsForWorkspace(auth.workspaceId, args),
  }),
  defineTool({
    name: "openeden_get_list",
    scope: "read",
    description:
      "Read one workspace list and its items (creators and/or posts), including notes and tags.",
    schema: GetListSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (args, auth) => getListForWorkspace(auth.workspaceId, args),
  }),
  defineTool({
    name: "openeden_save_to_list",
    scope: "write",
    description:
      "Save one or more posts or creators to a workspace list, with an optional userNote stored safely for the workspace.",
    schema: SaveToListSchema,
    annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: false },
    handler: (args, auth) => saveToList(auth.workspaceId, args),
  }),
  defineTool({
    name: "openeden_add_creators",
    scope: "write",
    description:
      "Add mixed profile URLs/handles with automatic platform detection, tags and an optional list. Set preview: true for a dry run that writes zero rows.",
    schema: AddCreatorsSchema,
    annotations: { readOnlyHint: false, openWorldHint: false },
    handler: (args, auth) => addCreators(auth.workspaceId, args),
  }),
  defineTool({
    name: "openeden_list_tags",
    scope: "read",
    description: "List tags in this workspace with usage counts.",
    schema: ListTagsSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (args, auth) => listTagsForWorkspace(auth.workspaceId, args),
  }),
  defineTool({
    name: "openeden_update_tags",
    scope: "write",
    description:
      "Add, remove or replace tags on creators or posts in this workspace using the multi-tag system.",
    schema: UpdateTagsSchema,
    annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: false },
    handler: (args, auth) => updateTags(auth.workspaceId, args),
  }),
  defineTool({
    name: "openeden_trigger_scrape",
    scope: "scrape",
    description:
      "Queue a targeted scrape run for a single creator or the whole workspace, honoring Demo Mode and budget rules. Returns the queued run.",
    schema: TriggerScrapeSchema,
    annotations: { readOnlyHint: false, openWorldHint: false },
    handler: (args, auth) => triggerScrape(auth.workspaceId, auth.userId, args),
  }),
  defineTool({
    name: "openeden_get_run",
    scope: "scrape",
    description:
      "Inspect a scrape run's status, cost and platform breakdown, or list recent workspace runs.",
    schema: GetRunSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (args, auth) => getRunForTool(auth.workspaceId, args),
  }),
  defineTool({
    name: "openeden_list_pending_agent_requests",
    scope: "agents",
    description:
      "List workspace agent_threads / agent_messages awaiting a reply, including threadId, connectionId, actionKey, contextType, contextRefs and prompt.",
    schema: ListPendingAgentRequestsSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: (args, auth) => listPendingAgentRequests(auth.workspaceId, args),
  }),
  defineTool({
    name: "openeden_post_agent_reply",
    scope: "agents",
    description:
      "Append an assistant reply to an agent thread in this workspace with deliveryId idempotency and update the thread status.",
    schema: PostAgentReplySchema,
    annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: false },
    handler: (args, auth) => postAgentReply(auth.workspaceId, args),
  }),
];

const TOOL_BY_NAME = new Map(TOOL_REGISTRY.map((tool) => [tool.name, tool]));

export function getToolDefinition(name: string): ToolDefinition | null {
  return TOOL_BY_NAME.get(name) ?? null;
}

export function hasToolScope(scopes: readonly string[], scope: ApiTokenScope): boolean {
  return scopes.includes(scope);
}

export function listToolsForScopes(scopes: readonly string[]): ToolDefinition[] {
  return TOOL_REGISTRY.filter((tool) => hasToolScope(scopes, tool.scope));
}

export function listAuthorizedTools(scopes: readonly string[]): ToolDefinition[] {
  return listToolsForScopes(scopes);
}

export function listAllTools(): ToolDefinition[] {
  return TOOL_REGISTRY;
}

function formatZodError(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "Invalid tool arguments.";
  const path = issue.path.length ? `${issue.path.join(".")}: ` : "";
  return `${path}${issue.message}`.trim();
}

function toJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  return toJsonSchemaCompat(
    schema as Parameters<typeof toJsonSchemaCompat>[0],
    { strictUnions: true, pipeStrategy: "input" },
  ) as Record<string, unknown>;
}

function stripSchemaMeta(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSchemaMeta);
  if (!value || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(record)) {
    if (key === "$schema") continue;
    out[key] = stripSchemaMeta(entry);
  }
  return out;
}

export function toolInputJsonSchema(tool: ToolDefinition): Record<string, unknown> {
  return stripSchemaMeta(toJsonSchema(tool.schema)) as Record<string, unknown>;
}

export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: ToolAnnotations;
}

export function toMcpToolDefinitions(scopes: readonly string[]): McpToolDescriptor[] {
  return listToolsForScopes(scopes).map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: toolInputJsonSchema(tool),
    ...(tool.annotations ? { annotations: tool.annotations } : {}),
  }));
}

export function listToolsApiPayload(scopes: readonly string[]): {
  tools: Array<{
    name: string;
    description: string;
    scope: ApiTokenScope;
    inputSchema: Record<string, unknown>;
    annotations?: ToolAnnotations;
  }>;
  scopes: ApiTokenScope[];
  count: number;
} {
  const tools = listToolsForScopes(scopes).map((tool) => ({
    name: tool.name,
    description: tool.description,
    scope: tool.scope,
    inputSchema: toolInputJsonSchema(tool),
    ...(tool.annotations ? { annotations: tool.annotations } : {}),
  }));
  return {
    tools,
    scopes: API_TOKEN_SCOPES.filter((scope) => scopes.includes(scope)),
    count: tools.length,
  };
}

export async function executeTool(
  name: string,
  rawArgs: unknown,
  auth: ApiTokenAuth,
): Promise<Record<string, unknown>> {
  const tool = getToolDefinition(name);
  if (!tool) throw new ToolError("not-found", `Unknown tool: ${name}.`);
  if (!hasToolScope(auth.scopes, tool.scope)) {
    throw new ToolError(
      "forbidden",
      `The '${tool.scope}' scope is required to call ${tool.name}.`,
    );
  }
  const args =
    rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
      ? (rawArgs as Record<string, unknown>)
      : {};
  const parsed = tool.schema.safeParse(args);
  if (!parsed.success) {
    throw new ToolError("invalid", formatZodError(parsed.error));
  }
  const result = await tool.run(parsed.data as Record<string, unknown>, auth);
  return { ok: true, ...result };
}

export async function invokeTool(
  name: string,
  rawArgs: unknown,
  auth: ApiTokenAuth,
): Promise<{ envelope: ToolEnvelope; httpStatus: number }> {
  try {
    const envelope = await executeTool(name, rawArgs, auth);
    return { envelope: envelope as ToolEnvelope, httpStatus: 200 };
  } catch (error) {
    return toFailureEnvelope(error);
  }
}

export function buildOpenApiDocument(): Record<string, unknown> {
  const baseUrl = env.APP_URL.replace(/\/+$/, "");
  const errorSchema = {
    type: "object",
    required: ["ok", "status", "message"],
    properties: {
      ok: { const: false },
      status: {
        type: "string",
        enum: [
          "auth-expired",
          "invalid",
          "forbidden",
          "not-found",
          "conflict",
          "rate-limited",
          "unreachable",
        ],
      },
      message: { type: "string" },
    },
  };
  const paths: Record<string, unknown> = {};
  for (const tool of TOOL_REGISTRY) {
    paths[`/api/v1/tools/${tool.name}`] = {
      post: {
        operationId: `call_${tool.name}`,
        summary: tool.name,
        description: tool.description,
        tags: [tool.scope],
        security: [{ bearerAuth: [] }, { apiKeyAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: toolInputJsonSchema(tool),
            },
          },
        },
        responses: {
          "200": {
            description: "Structured success envelope",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["ok"],
                  properties: { ok: { const: true } },
                  additionalProperties: true,
                },
              },
            },
          },
          "400": { description: "Invalid arguments", content: { "application/json": { schema: errorSchema } } },
          "401": { description: "Missing, invalid, revoked or expired token", content: { "application/json": { schema: errorSchema } } },
          "403": { description: "Token lacks the required scope", content: { "application/json": { schema: errorSchema } } },
          "429": { description: "Rate limit exceeded", content: { "application/json": { schema: errorSchema } } },
        },
      },
    };
  }
  paths["/api/v1/tools"] = {
    get: {
      operationId: "list_authorized_tools",
      summary: "List authorized tools for the API token scopes",
      security: [{ bearerAuth: [] }, { apiKeyAuth: [] }],
      responses: {
        "200": {
          description: "Authorized tool registry with JSON Schemas",
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["ok", "tools"],
                properties: {
                  ok: { const: true },
                  tools: { type: "array", items: { type: "object" } },
                },
              },
            },
          },
        },
        "401": { description: "Unauthorized", content: { "application/json": { schema: errorSchema } } },
        "429": { description: "Rate limit exceeded", content: { "application/json": { schema: errorSchema } } },
      },
    },
  };
  paths["/api/mcp"] = {
    post: {
      operationId: "mcp_streamable_http",
      summary: "Stateless Streamable HTTP MCP server",
      description:
        "Send MCP JSON-RPC requests (initialize, tools/list, tools/call). POST only; no sticky sessions.",
      security: [{ bearerAuth: [] }, { apiKeyAuth: [] }],
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: { type: "object", additionalProperties: true },
          },
        },
      },
      responses: {
        "200": { description: "MCP JSON-RPC response" },
        "401": { description: "Unauthorized", content: { "application/json": { schema: errorSchema } } },
        "405": { description: "Method not allowed for stateless MCP" },
        "429": { description: "Rate limit exceeded", content: { "application/json": { schema: errorSchema } } },
      },
    },
  };
  paths["/api/mcp/skill.md"] = {
    get: {
      operationId: "mcp_skill_markdown",
      summary: "Agent routing guide (Markdown)",
      responses: {
        "200": {
          description: "SKILL.md routing guide",
          content: { "text/markdown": { schema: { type: "string" } } },
        },
      },
    },
  };
  return {
    openapi: "3.1.0",
    info: {
      title: "OpenEden Tools API",
      version: "0.1.0",
      description:
        "REST mirror of the OpenEden MCP tool registry. Every tool returns { ok: true, ...data } on success or { ok: false, status, message } on failure.",
    },
    servers: [{ url: baseUrl }],
    tags: API_TOKEN_SCOPES.map((scope) => ({ name: scope })),
    paths,
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", description: "Personal API token: oe_pat_..." },
        apiKeyAuth: { type: "apiKey", in: "header", name: "x-api-key" },
      },
    },
  };
}

export function buildSkillMarkdown(): string {
  const baseUrl = env.APP_URL.replace(/\/+$/, "");
  const toolLines = TOOL_REGISTRY.map(
    (tool) => `| \`${tool.name}\` | \`${tool.scope}\` | ${tool.description.replace(/\|/g, "\\|")} |`,
  ).join("\n");
  return `# OpenEden MCP Skill (SKILL.md)

OpenEden's agent surface exposes the indexed Discover outlier corpus, YouTube transcripts, creator analysis, tags, lists, targeted scrapes and the OpenBot agent bridge. Use the same tool registry through **MCP** or the **REST mirror**.

## Endpoints

- MCP Streamable HTTP (stateless, POST only): \`${baseUrl}/api/mcp\`
- REST tool list: \`GET ${baseUrl}/api/v1/tools\`
- REST tool call: \`POST ${baseUrl}/api/v1/tools/{tool}\`
- OpenAPI 3.1: \`${baseUrl}/api/v1/openapi.json\`
- This guide: \`${baseUrl}/api/mcp/skill.md\`

## Authentication

Create a Personal API Token in **Settings → API & MCP**. Tokens look like \`oe_pat_...\` and are shown once. Send either:

\`\`\`http
Authorization: Bearer oe_pat_...
\`\`\`

or the fallback header:

\`\`\`http
x-api-key: oe_pat_...
\`\`\`

Tokens are SHA-256 hashed at rest, bound to one workspace, and rate limited to **120 requests/minute/token**. Never paste tokens into prompts or source files.

## Scopes

| Scope | What it unlocks |
| --- | --- |
${API_TOKEN_SCOPES.map((scope) => `| \`${scope}\` | ${scopeDescription(scope)} |`).join("\n")}

Tools outside the token's scopes are omitted from MCP \`tools/list\` and \`GET /api/v1/tools\`, and direct calls fail with \`{ "ok": false, "status": "forbidden" }\`. \`openeden_get_post\` with \`fetchTranscript: true\` additionally requires the \`transcripts\` scope.

## Response envelope

Success: \`{ "ok": true, ...data }\`.
Error: \`{ "ok": false, "status": "auth-expired" | "invalid" | "forbidden" | "not-found" | "conflict" | "rate-limited" | "unreachable", "message": "..." }\`.

## Saved vs full indexed corpus

Never blur saved swipe-file items with the full indexed corpus:

- \`scope: "saved"\` reads only items saved in this workspace.
- \`scope: "global"\` searches the full indexed outlier corpus across tracked creators.
- \`scope: "creator"\` narrows the global corpus to one creator.
- \`scope: "list"\` reads posts or creators from a workspace list.

Use \`openeden_search_posts\` with an explicit scope, and never rank saved items as if they were global outliers.

## Tool routing

| Tool | Scope | Use it for |
| --- | --- | --- |
${toolLines}

### Study top titles (\`openeden_study_top_titles\`)

Ask for top YouTube titles (or article titles) when the user wants hooks and packaging patterns. Each result returns:

- \`skeleton\`: a reusable frame with slots such as \`[Number]\`, \`[Tool]\` and \`[Timeframe]\`.
- \`source\`: verbatim title, platform, creator attribution, URL and performance.
- \`doNotReuse\`: facts and claims that must not be copied verbatim.

Write new titles from the skeleton and your own verified facts; never copy the source title or its claims.

### OpenBot NAT agent bridge

Workspace agents queue work in \`agent_threads\` / \`agent_messages\`. Use:

1. \`openeden_list_pending_agent_requests\` to poll threads awaiting a reply (\`queued\`, \`waiting_reply\`, or a pending user message).
2. \`openeden_post_agent_reply\` with \`threadId\`, \`replyMd\` and a stable \`deliveryId\` to append the assistant reply idempotently and update the thread status.

Both tools require the \`agents\` scope and are strictly workspace-isolated.

## Safety and Demo Mode

- Demo Mode is network-zero: scrapes use mocked data and transcripts use local placeholders; no paid Apify or live scraping calls are made.
- Never expose API keys, provider secrets, master keys, password hashes or token hashes. Tool responses omit secrets.
- Only queue scrapes with \`openeden_trigger_scrape\` when the user asked for a refresh; inspect runs with \`openeden_get_run\`.

## Example

\`\`\`bash
curl -sS -X POST ${baseUrl}/api/v1/tools/openeden_search_posts \\
  -H "Authorization: Bearer oe_pat_..." \\
  -H "Content-Type: application/json" \\
  -d '{"q":"outbound","scope":"global","limit":10}'
\`\`\`
`;
}

function scopeDescription(scope: ApiTokenScope): string {
  switch (scope) {
    case "read":
      return "Search the indexed corpus, read posts, creators, titles, lists and tags.";
    case "write":
      return "Save items to lists, add creators and update creator/post tags.";
    case "transcripts":
      return "Fetch and read YouTube transcripts.";
    case "scrape":
      return "Queue targeted scrapes and inspect runs/cost.";
    case "agents":
      return "Poll pending OpenBot agent requests and post replies.";
  }
}
