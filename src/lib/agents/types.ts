export const AGENT_PROVIDERS = ["openbot_webhook", "openai_compat", "copy_mcp"] as const;

export type AgentProvider = (typeof AGENT_PROVIDERS)[number];

export const AGENT_CONTEXT_TYPES = [
  "short_post",
  "long_youtube",
  "long_piece",
  "creator",
  "list",
  "general",
] as const;

export type AgentContextType = (typeof AGENT_CONTEXT_TYPES)[number];

export interface AgentQuickAction {
  key: string;
  label: string;
  prompt: string;
}

export interface AgentContextRefs {
  postId?: string;
  postUrl?: string;
  creatorHandle?: string;
  creatorName?: string;
  profileUrl?: string;
  listId?: string;
  listName?: string;
  listUrl?: string;
  platform?: string;
  kind?: string;
  title?: string;
  excerpt?: string;
  [key: string]: unknown;
}

export interface AgentActionContext {
  type: AgentContextType;
  refs: AgentContextRefs;
}

export interface PublicAgentConnection {
  id: string;
  name: string;
  slug: string;
  provider: AgentProvider;
  endpointUrl: string | null;
  hasSecret: boolean;
  secretLast4: string | null;
  maskedSecret: string;
  model: string | null;
  systemPrompt: string;
  avatarColor: string;
  avatarEmoji: string;
  quickActions: AgentQuickAction[];
  isDefault: boolean;
  enabled: boolean;
  lastPingAt: string | null;
  lastPingStatus: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentThreadMessageView {
  id: string;
  threadId: string;
  role: string;
  actionKey: string | null;
  contentMd: string;
  deliveryId: string | null;
  status: string;
  error: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AgentThreadView {
  id: string;
  workspaceId?: string;
  connectionId: string | null;
  title: string;
  status: string;
  contextType: string;
  contextRefs: unknown[];
  createdAt: string;
  updatedAt: string;
  connection: PublicAgentConnection | null;
  messages: AgentThreadMessageView[];
}

export interface AgentThreadSummary {
  id: string;
  connectionId: string | null;
  title: string;
  status: string;
  contextType: string;
  contextRefs: unknown[];
  createdAt: string;
  updatedAt: string;
  connection: PublicAgentConnection | null;
  lastMessage: AgentThreadMessageView | null;
  messageCount: number;
  pending: boolean;
}
