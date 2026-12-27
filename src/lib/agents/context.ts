import { resolveAgentContextType } from "./presets";
import type { AgentActionContext } from "./types";

export function postAgentContext(input: {
  postId: string;
  postUrl?: string | null;
  platform?: string | null;
  kind?: string | null;
  mediaKind?: string | null;
  creatorHandle?: string | null;
  creatorName?: string | null;
  title?: string | null;
  excerpt?: string | null;
  appUrl?: string;
}): AgentActionContext {
  const appUrl = (input.appUrl ?? process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
  const postUrl = input.postUrl ?? null;
  return {
    type: resolveAgentContextType({
      platform: input.platform,
      kind: input.kind,
      url: postUrl,
      mediaKind: input.mediaKind,
    }),
    refs: {
      postId: input.postId,
      postUrl: postUrl ?? `${appUrl}/discover?post=${encodeURIComponent(input.postId)}`,
      platform: input.platform ?? undefined,
      kind: input.kind ?? undefined,
      creatorHandle: input.creatorHandle ?? undefined,
      creatorName: input.creatorName ?? undefined,
      title: input.title ?? undefined,
      excerpt: input.excerpt?.slice(0, 500) ?? undefined,
    },
  };
}

export function creatorAgentContext(input: {
  creatorHandle?: string | null;
  creatorName?: string | null;
  profileUrl?: string | null;
  platform?: string | null;
  appUrl?: string;
}): AgentActionContext {
  const appUrl = (input.appUrl ?? process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
  const profileUrl =
    input.profileUrl ??
    (input.creatorHandle
      ? `${appUrl}/creators/${encodeURIComponent(input.creatorHandle)}`
      : undefined);
  return {
    type: "creator",
    refs: {
      creatorHandle: input.creatorHandle ?? undefined,
      creatorName: input.creatorName ?? undefined,
      profileUrl,
      platform: input.platform ?? undefined,
    },
  };
}

export function listAgentContext(input: {
  listId: string;
  listName?: string | null;
  listUrl?: string | null;
  appUrl?: string;
}): AgentActionContext {
  const appUrl = (input.appUrl ?? process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
  return {
    type: "list",
    refs: {
      listId: input.listId,
      listName: input.listName ?? undefined,
      listUrl: input.listUrl ?? `${appUrl}/lists/${encodeURIComponent(input.listId)}`,
    },
  };
}
