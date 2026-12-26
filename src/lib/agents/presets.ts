import type {
  AgentActionContext,
  AgentContextRefs,
  AgentContextType,
  AgentQuickAction,
} from "./types";

export const AGENT_QUICK_ACTIONS: Record<AgentContextType, AgentQuickAction[]> = {
  short_post: [
    {
      key: "write_my_version",
      label: "Write my version",
      prompt:
        "Write my own version of this post in my voice. Keep the hook, structure lessons and pacing that made it work, but use fresh wording and do not copy it verbatim.",
    },
    {
      key: "give_variations",
      label: "Give me variations",
      prompt:
        "Give me 5 strong variations of this post with different hooks and angles. Explain briefly why each variation works.",
    },
    {
      key: "reverse_engineer",
      label: "Reverse engineer it",
      prompt:
        "Reverse engineer this post: break down its hook, structure, pacing, psychological triggers and why it likely outperformed the creator baseline.",
    },
    {
      key: "make_longform",
      label: "Make it longform",
      prompt:
        "Turn this post into a longer piece with a clear opening hook, a structured body, concrete examples and a crisp takeaway.",
    },
    {
      key: "just_save",
      label: "Just save it",
      prompt:
        "Just save this post to my workspace for later and give me a two-sentence note on why it is worth keeping.",
    },
  ],
  long_youtube: [
    {
      key: "write_my_version",
      label: "Write my version",
      prompt:
        "Write my own version of this YouTube video as a script outline. Keep the proven structure and topic angle, but use fresh framing and original examples.",
    },
    {
      key: "reverse_engineer",
      label: "Reverse engineer it",
      prompt:
        "Reverse engineer this longform video: break down the promise, hook, structure, open loops, pacing and the moments that likely drive retention.",
    },
    {
      key: "title_ideas",
      label: "Give me title ideas",
      prompt:
        "Give me 10 title and thumbnail ideas for a similar longform video, without copying the source title or unverified claims.",
    },
    {
      key: "break_into_posts",
      label: "Break it into posts",
      prompt:
        "Break this longform video into a week of short social posts. For each post give the hook, main point and call to action.",
    },
    {
      key: "just_save",
      label: "Just save it",
      prompt:
        "Just save this video to my workspace for later and give me a two-sentence note on why it is worth keeping.",
    },
  ],
  long_piece: [
    {
      key: "write_my_version",
      label: "Write my version",
      prompt:
        "Write my own version of this long-form piece in my voice. Keep the core argument, structure and pacing that made it work, but use fresh framing and original examples without copying it verbatim.",
    },
    {
      key: "reverse_engineer",
      label: "Reverse engineer it",
      prompt:
        "Reverse engineer this long-form piece: break down its hook, promise, section structure, argument flow, examples and takeaway.",
    },
    {
      key: "headline_ideas",
      label: "Give me headline ideas",
      prompt:
        "Give me 10 headline and subtitle ideas for a similar long-form piece, without copying the source title or unverified claims.",
    },
    {
      key: "break_into_posts",
      label: "Break it into posts",
      prompt:
        "Break this long-form piece into a week of short social posts. For each post give the hook, main point and call to action.",
    },
    {
      key: "just_save",
      label: "Just save it",
      prompt:
        "Just save this piece to my workspace for later and give me a two-sentence note on why it is worth keeping.",
    },
  ],
  creator: [
    {
      key: "analyze_voice_hooks",
      label: "Analyze voice & hooks",
      prompt:
        "Analyze this creator's voice, recurring themes and hook patterns. Show concrete examples and explain what makes their best posts travel.",
    },
    {
      key: "summarize_top_outliers",
      label: "Summarize top outliers",
      prompt:
        "Summarize this creator's top outlier posts and explain the shared patterns across them, including format, hook and topic.",
    },
    {
      key: "draft_in_their_style",
      label: "Draft posts in their style",
      prompt:
        "Draft 5 posts in this creator's style. Match their voice and structure but use original wording and do not copy any source post.",
    },
  ],
  list: [
    {
      key: "post_ideas",
      label: "Give me post ideas",
      prompt:
        "Give me 10 post ideas inspired by the patterns across this list. For each idea include a hook and a clear angle.",
    },
    {
      key: "write_posts_like_these",
      label: "Write posts like these",
      prompt:
        "Write 3 original posts modeled on the recurring structure and themes of this list. Do not copy any post verbatim.",
    },
    {
      key: "hooks",
      label: "Give me hooks",
      prompt:
        "Give me 15 strong opening hooks based on the patterns in this list, grouped by angle.",
    },
    {
      key: "outline_longform",
      label: "Outline a longform piece",
      prompt:
        "Outline a longform piece that synthesizes the strongest themes and examples from this list, with a hook, sections and takeaway.",
    },
  ],
  general: [
    {
      key: "write_my_version",
      label: "Write my version",
      prompt: "Write my own original version based on this context.",
    },
    {
      key: "summarize",
      label: "Summarize",
      prompt: "Summarize this context and highlight the most useful takeaways.",
    },
  ],
};

export function getQuickActionsForContext(contextType: AgentContextType): AgentQuickAction[] {
  return AGENT_QUICK_ACTIONS[contextType] ?? AGENT_QUICK_ACTIONS.general;
}

export function isAgentContextType(value: unknown): value is AgentContextType {
  return (
    value === "short_post" ||
    value === "long_youtube" ||
    value === "long_piece" ||
    value === "creator" ||
    value === "list" ||
    value === "general"
  );
}

export function resolveAgentContextType(input: {
  type?: string | null;
  platform?: string | null;
  kind?: string | null;
  url?: string | null;
  mediaKind?: string | null;
}): AgentContextType {
  const explicit = input.type?.trim().toLowerCase();
  if (
    explicit === "creator" ||
    explicit === "list" ||
    explicit === "short_post" ||
    explicit === "long_youtube" ||
    explicit === "long_piece" ||
    explicit === "general"
  ) {
    return explicit;
  }
  const platform = input.platform?.trim().toLowerCase() ?? "";
  const kind = input.kind?.trim().toLowerCase() ?? "";
  const url = input.url ?? "";
  const mediaKind = input.mediaKind?.trim().toLowerCase() ?? "";
  if (platform === "substack" || /substack\.com/i.test(url)) {
    return "long_piece";
  }
  if (platform === "youtube" || /youtube\.com|youtu\.be/i.test(url)) {
    if (
      kind === "short" ||
      mediaKind === "short" ||
      /\/shorts\//i.test(url)
    ) {
      return "short_post";
    }
    return "long_youtube";
  }
  return "short_post";
}

export function composeActionPrompt(
  action: AgentQuickAction | null | undefined,
  customPrompt?: string | null,
): string {
  const custom = customPrompt?.trim() ?? "";
  if (!action) return custom;
  if (!custom) return action.prompt;
  return `${action.prompt}\n\nAdditional direction from me: ${custom}`;
}

function contextTargetUrl(context: AgentActionContext, appUrl: string): string | null {
  const refs = context.refs ?? {};
  if (context.type === "creator") {
    if (refs.profileUrl) return refs.profileUrl;
    if (refs.creatorHandle) return `${appUrl}/creators/${encodeURIComponent(refs.creatorHandle)}`;
  }
  if (context.type === "list") {
    if (refs.listUrl) return refs.listUrl;
    if (refs.listId) return `${appUrl}/lists/${encodeURIComponent(refs.listId)}`;
  }
  if (refs.postUrl) return refs.postUrl;
  if (refs.postId) return `${appUrl}/discover?post=${encodeURIComponent(refs.postId)}`;
  return null;
}

function describeRefs(refs: AgentContextRefs): string[] {
  const lines: string[] = [];
  if (refs.postId) lines.push(`Post ID: ${refs.postId}`);
  if (refs.postUrl) lines.push(`Post URL: ${refs.postUrl}`);
  if (refs.creatorHandle) lines.push(`Creator handle: @${refs.creatorHandle}`);
  if (refs.creatorName) lines.push(`Creator name: ${refs.creatorName}`);
  if (refs.profileUrl) lines.push(`Creator profile URL: ${refs.profileUrl}`);
  if (refs.listId) lines.push(`List ID: ${refs.listId}`);
  if (refs.listName) lines.push(`List name: ${refs.listName}`);
  if (refs.listUrl) lines.push(`List URL: ${refs.listUrl}`);
  if (refs.platform) lines.push(`Platform: ${refs.platform}`);
  if (refs.kind) lines.push(`Post kind: ${refs.kind}`);
  if (refs.title) lines.push(`Title: ${refs.title}`);
  if (refs.excerpt) lines.push(`Excerpt: ${refs.excerpt.slice(0, 500)}`);
  return lines;
}

export function buildCopyMcpPrompt(input: {
  context: AgentActionContext;
  action?: AgentQuickAction | null;
  customPrompt?: string | null;
  appUrl?: string;
  mcpUrl?: string;
}): string {
  const appUrl = (input.appUrl ?? process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
  const mcpUrl = input.mcpUrl ?? `${appUrl}/api/mcp`;
  const targetUrl = contextTargetUrl(input.context, appUrl);
  const task = composeActionPrompt(input.action, input.customPrompt) ||
    "Use this context to help me with the content.";
  const refLines = describeRefs(input.context.refs ?? {});
  const targetLines = [
    targetUrl ? `Target URL: ${targetUrl}` : null,
    ...refLines,
  ].filter(Boolean);

  return [
    "Use OpenEden MCP to help with this content task.",
    "",
    `Task: ${task}`,
    "",
    "Context:",
    ...(targetLines.length ? targetLines.map((line) => `- ${line}`) : ["- Workspace OpenEden library context"]),
    "",
    "OpenEden MCP instructions:",
    `- Connect to the OpenEden MCP server at ${mcpUrl} using a Personal Access Token (oe_pat_...) from Settings → API & MCP.`,
    `- Use openeden_get_post for posts, openeden_analyze_creator for creator profiles, openeden_get_list for lists, and openeden_search_posts for related outlier context.`,
    `- Include the source URL above when asked for context. The REST mirror is ${appUrl}/api/v1/tools if MCP is unavailable.`,
    "- Do not copy source posts verbatim; use them as structural inspiration and write original content.",
  ].join("\n");
}
