import type { AgentProvider, AgentQuickAction } from "@/lib/agents/types";

export interface AgentConnectionRow {
  id: string;
  workspace_id: string;
  name: string;
  slug: string;
  provider: string;
  endpoint_url: string | null;
  secret_ciphertext: string | null;
  secret_last4: string | null;
  model: string | null;
  system_prompt: string;
  avatar_color: string;
  avatar_emoji: string;
  quick_actions: AgentQuickAction[] | null;
  is_default: boolean;
  enabled: boolean;
  last_ping_at: Date | string | null;
  last_ping_status: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface AgentThreadRow {
  id: string;
  workspace_id: string;
  connection_id: string | null;
  title: string;
  status: string;
  context_type: string;
  context_refs: unknown;
  created_by_user_id: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface AgentMessageRow {
  id: string;
  thread_id: string;
  role: string;
  action_key: string | null;
  content_md: string;
  delivery_id: string | null;
  status: string;
  error: string | null;
  metadata: Record<string, unknown> | null;
  created_at: Date | string;
}

export type { AgentProvider, AgentQuickAction };
