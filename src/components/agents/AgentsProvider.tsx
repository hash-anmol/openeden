"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  AgentThreadSummary,
  PublicAgentConnection,
} from "@/lib/agents/types";

export interface SendToAgentInput {
  connectionId?: string;
  prompt: string;
  actionKey?: string;
  title?: string;
  contextType?: string;
  contextRefs?: unknown;
}

export interface SendToAgentOutcome {
  ok: boolean;
  error?: string;
  result?: Record<string, unknown> | null;
}

interface AgentsContextValue {
  agents: PublicAgentConnection[];
  connectableAgents: PublicAgentConnection[];
  defaultAgent: PublicAgentConnection | null;
  loadingAgents: boolean;
  threads: AgentThreadSummary[];
  activeCount: number;
  unreadCount: number;
  drawerOpen: boolean;
  selectedThreadId: string | null;
  openDrawer: (threadId?: string | null) => void;
  closeDrawer: () => void;
  selectThread: (threadId: string | null) => void;
  refreshAgents: () => Promise<void>;
  refreshThreads: () => Promise<void>;
  markThreadSeen: (threadId: string, updatedAt?: string) => void;
  sendToAgent: (input: SendToAgentInput) => Promise<SendToAgentOutcome>;
}

const FALLBACK: AgentsContextValue = {
  agents: [],
  connectableAgents: [],
  defaultAgent: null,
  loadingAgents: false,
  threads: [],
  activeCount: 0,
  unreadCount: 0,
  drawerOpen: false,
  selectedThreadId: null,
  openDrawer: () => undefined,
  closeDrawer: () => undefined,
  selectThread: () => undefined,
  refreshAgents: async () => undefined,
  refreshThreads: async () => undefined,
  markThreadSeen: () => undefined,
  sendToAgent: async () => ({ ok: false, error: "Agent chat is unavailable." }),
};

const AgentsContext = createContext<AgentsContextValue>(FALLBACK);

const SEEN_STORAGE_KEY = "openeden.agent.seen-threads";

export function useAgents(): AgentsContextValue {
  return useContext(AgentsContext);
}

function loadSeen(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(SEEN_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string") out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function saveSeen(value: Record<string, string>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Ignore storage failures in private browsing / quota-limited contexts.
  }
}

export function AgentsProvider({ children }: { children: ReactNode }) {
  const [agents, setAgents] = useState<PublicAgentConnection[]>([]);
  const [loadingAgents, setLoadingAgents] = useState(true);
  const [threads, setThreads] = useState<AgentThreadSummary[]>([]);
  const [seen, setSeen] = useState<Record<string, string>>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const openRef = useRef(false);
  openRef.current = drawerOpen;

  useEffect(() => {
    setSeen(loadSeen());
  }, []);

  const refreshAgents = useCallback(async () => {
    try {
      const response = await fetch("/api/settings/agents", { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as {
        agents?: PublicAgentConnection[];
      };
      if (!response.ok || !Array.isArray(data.agents)) return;
      setAgents(data.agents);
    } catch {
      // Keep the previous agent list when the network is unavailable.
    } finally {
      setLoadingAgents(false);
    }
  }, []);

  const refreshThreads = useCallback(async () => {
    try {
      const response = await fetch("/api/agents/threads?limit=50", { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as {
        threads?: AgentThreadSummary[];
      };
      if (!response.ok || !Array.isArray(data.threads)) return;
      setThreads(data.threads);
    } catch {
      // Keep the previous thread list when the network is unavailable.
    }
  }, []);

  useEffect(() => {
    void refreshAgents();
    void refreshThreads();
  }, [refreshAgents, refreshThreads]);

  useEffect(() => {
    function onFocus() {
      void refreshAgents();
      void refreshThreads();
    }
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshAgents, refreshThreads]);

  const hasActive = useMemo(
    () => threads.some((thread) => thread.status === "queued" || thread.status === "waiting_reply"),
    [threads],
  );

  useEffect(() => {
    const intervalMs = drawerOpen ? 2500 : hasActive ? 3500 : 9000;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void refreshThreads();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [drawerOpen, hasActive, refreshThreads]);

  useEffect(() => {
    if (!drawerOpen) return;
    void refreshAgents();
  }, [drawerOpen, refreshAgents]);

  const markThreadSeen = useCallback((threadId: string, updatedAt?: string) => {
    setSeen((current) => {
      const stamp = updatedAt ?? new Date().toISOString();
      if (current[threadId] === stamp) return current;
      const next = { ...current, [threadId]: stamp };
      saveSeen(next);
      return next;
    });
  }, []);

  const selectThread = useCallback((threadId: string | null) => {
    setSelectedThreadId(threadId);
  }, []);

  const openDrawer = useCallback((threadId?: string | null) => {
    if (threadId) setSelectedThreadId(threadId);
    setDrawerOpen(true);
    void refreshThreads();
  }, [refreshThreads]);

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
  }, []);

  const sendToAgent = useCallback(
    async (input: SendToAgentInput): Promise<SendToAgentOutcome> => {
      try {
        const response = await fetch("/api/agents/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        const error =
          !response.ok && typeof data.error === "string"
            ? data.error
            : typeof data.error === "string" && data.ok === false
              ? data.error
              : undefined;
        if (typeof data.threadId === "string" && data.threadId) {
          setSelectedThreadId(data.threadId);
          setDrawerOpen(true);
        }
        void refreshThreads();
        return {
          ok: response.ok && data.ok !== false,
          error,
          result: data,
        };
      } catch {
        return { ok: false, error: "Could not reach the server to send this request." };
      }
    },
    [refreshThreads],
  );

  const connectableAgents = useMemo(
    () => agents.filter((agent) => agent.enabled && agent.provider !== "copy_mcp"),
    [agents],
  );
  const defaultAgent = useMemo(
    () =>
      connectableAgents.find((agent) => agent.isDefault) ??
      connectableAgents[0] ??
      null,
    [connectableAgents],
  );
  const activeCount = useMemo(
    () =>
      threads.filter((thread) => thread.status === "queued" || thread.status === "waiting_reply")
        .length,
    [threads],
  );
  const unreadCount = useMemo(
    () =>
      threads.filter((thread) => {
        if (thread.lastMessage?.role !== "assistant") return false;
        return seen[thread.id] !== thread.updatedAt;
      }).length,
    [threads, seen],
  );

  const value = useMemo<AgentsContextValue>(
    () => ({
      agents,
      connectableAgents,
      defaultAgent,
      loadingAgents,
      threads,
      activeCount,
      unreadCount,
      drawerOpen,
      selectedThreadId,
      openDrawer,
      closeDrawer,
      selectThread,
      refreshAgents,
      refreshThreads,
      markThreadSeen,
      sendToAgent,
    }),
    [
      agents,
      connectableAgents,
      defaultAgent,
      loadingAgents,
      threads,
      activeCount,
      unreadCount,
      drawerOpen,
      selectedThreadId,
      openDrawer,
      closeDrawer,
      selectThread,
      refreshAgents,
      refreshThreads,
      markThreadSeen,
      sendToAgent,
    ],
  );

  return <AgentsContext.Provider value={value}>{children}</AgentsContext.Provider>;
}
