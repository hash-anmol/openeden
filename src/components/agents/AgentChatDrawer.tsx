"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type {
  AgentThreadMessageView,
  AgentThreadView,
} from "@/lib/agents/types";
import { useAgents } from "./AgentsProvider";
import { SafeMarkdown } from "./SafeMarkdown";

interface AgentListOption {
  id: string;
  name: string;
  kind: string;
}

function isPendingStatus(status: string): boolean {
  return status === "queued" || status === "waiting_reply";
}

function latestMessage(thread: AgentThreadView | null): AgentThreadMessageView | null {
  if (!thread || thread.messages.length === 0) return null;
  return thread.messages[thread.messages.length - 1];
}

function contextTarget(thread: AgentThreadView | null): {
  itemType: "post" | "creator" | "list";
  itemId: string;
  listId: string | null;
} | null {
  if (!thread) return null;
  const first = thread.contextRefs.find(
    (entry) => entry && typeof entry === "object" && !Array.isArray(entry),
  ) as Record<string, unknown> | undefined;
  if (!first) return null;
  const listId = typeof first.listId === "string" ? first.listId : null;
  if (typeof first.postId === "string" && first.postId) {
    return { itemType: "post", itemId: first.postId, listId };
  }
  if (typeof first.creatorId === "string" && first.creatorId) {
    return { itemType: "creator", itemId: first.creatorId, listId };
  }
  if (typeof first.creatorHandle === "string" && first.creatorHandle) {
    return { itemType: "creator", itemId: first.creatorHandle, listId };
  }
  if (listId) return { itemType: "list", itemId: listId, listId };
  return null;
}

export function AgentChatDrawer() {
  const {
    drawerOpen,
    closeDrawer,
    threads,
    selectedThreadId,
    selectThread,
    refreshThreads,
    refreshAgents,
    markThreadSeen,
    defaultAgent,
  } = useAgents();
  const [thread, setThread] = useState<AgentThreadView | null>(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [lists, setLists] = useState<AgentListOption[]>([]);
  const [noteListId, setNoteListId] = useState("");
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteStatus, setNoteStatus] = useState<string | null>(null);
  const activeThreadRef = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const activeId = selectedThreadId ?? threads[0]?.id ?? null;

  useEffect(() => {
    if (!drawerOpen) return;
    if (!selectedThreadId && threads.length > 0) {
      selectThread(threads[0].id);
    }
  }, [drawerOpen, selectedThreadId, threads, selectThread]);

  useEffect(() => {
    if (!drawerOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [drawerOpen]);

  const loadThread = useCallback(
    async (threadId: string, showLoading = false) => {
      if (showLoading) setLoadingThread(true);
      try {
        const response = await fetch(`/api/agents/threads/${encodeURIComponent(threadId)}`, {
          cache: "no-store",
        });
        const data = (await response.json().catch(() => ({}))) as {
          ok?: boolean;
          thread?: AgentThreadView;
          error?: string;
        };
        if (activeThreadRef.current !== threadId) return;
        if (!response.ok || !data.thread) {
          setThreadError(data.error ?? "Could not load this agent thread.");
          return;
        }
        setThreadError(null);
        setThread(data.thread);
        markThreadSeen(data.thread.id, data.thread.updatedAt);
      } catch {
        if (activeThreadRef.current === threadId) {
          setThreadError("Could not load this agent thread.");
        }
      } finally {
        if (showLoading) setLoadingThread(false);
      }
    },
    [markThreadSeen],
  );

  useEffect(() => {
    activeThreadRef.current = activeId;
    if (!drawerOpen || !activeId) {
      setThread(null);
      return;
    }
    setThread(null);
    setThreadError(null);
    setActionError(null);
    setNoteFor(null);
    setNoteStatus(null);
    void loadThread(activeId, true);
  }, [drawerOpen, activeId, loadThread]);

  const threadPending =
    Boolean(thread) &&
    drawerOpen &&
    activeId !== null &&
    (isPendingStatus(thread?.status ?? "") ||
      latestMessage(thread)?.status === "pending" ||
      latestMessage(thread)?.status === "sent");

  useEffect(() => {
    if (!threadPending || !activeId) return;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void loadThread(activeId, false);
    }, 2000);
    return () => clearInterval(timer);
  }, [threadPending, activeId, loadThread]);

  useEffect(() => {
    if (!drawerOpen) return;
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [drawerOpen, thread?.messages.length, thread?.updatedAt]);

  const pending = threadPending;
  const last = latestMessage(thread);
  const deliveryFailed =
    thread?.status === "failed" ||
    (last?.role === "user" && last.status === "failed");
  const agentName =
    thread?.connection?.name ??
    defaultAgent?.name ??
    "Agent";
  const agentEmoji = thread?.connection?.avatarEmoji ?? defaultAgent?.avatarEmoji ?? "✨";

  async function reloadAll(threadId: string) {
    await Promise.all([
      loadThread(threadId),
      refreshThreads(),
      refreshAgents(),
    ]);
  }

  async function submitReply() {
    const prompt = replyText.trim();
    if (!prompt || !activeId || sending) return;
    setSending(true);
    setActionError(null);
    try {
      const response = await fetch(`/api/agents/threads/${encodeURIComponent(activeId)}/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        thread?: AgentThreadView;
      };
      if (data.thread) {
        setThread(data.thread);
        markThreadSeen(data.thread.id, data.thread.updatedAt);
      }
      if (!response.ok && data.error) setActionError(data.error);
      if (!response.ok) {
        await reloadAll(activeId);
        return;
      }
      setReplyText("");
      await reloadAll(activeId);
    } catch {
      setActionError("Could not send your follow-up.");
    } finally {
      setSending(false);
    }
  }

  async function retryDelivery() {
    if (!activeId || sending) return;
    setSending(true);
    setActionError(null);
    try {
      const response = await fetch(`/api/agents/threads/${encodeURIComponent(activeId)}/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ retry: true }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        thread?: AgentThreadView;
      };
      if (!response.ok && data.error) setActionError(data.error);
      if (data.thread) setThread(data.thread);
      await reloadAll(activeId);
    } catch {
      setActionError("Could not retry this agent delivery.");
    } finally {
      setSending(false);
    }
  }

  async function regenerate(message: AgentThreadMessageView) {
    if (!thread || !activeId || sending) return;
    const index = thread.messages.findIndex((item) => item.id === message.id);
    let previousUser: AgentThreadMessageView | null = null;
    for (let i = index - 1; i >= 0; i -= 1) {
      if (thread.messages[i].role === "user") {
        previousUser = thread.messages[i];
        break;
      }
    }
    if (!previousUser) {
      setActionError("No earlier prompt found to regenerate.");
      return;
    }
    setSending(true);
    setActionError(null);
    try {
      const response = await fetch(`/api/agents/threads/${encodeURIComponent(activeId)}/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: previousUser.contentMd,
          actionKey: previousUser.actionKey ?? undefined,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        thread?: AgentThreadView;
      };
      if (!response.ok && data.error) setActionError(data.error);
      if (data.thread) setThread(data.thread);
      await reloadAll(activeId);
    } catch {
      setActionError("Could not regenerate a reply.");
    } finally {
      setSending(false);
    }
  }

  async function copyMessage(message: AgentThreadMessageView) {
    try {
      await navigator.clipboard.writeText(message.contentMd);
      setCopiedId(message.id);
      setTimeout(() => setCopiedId((current) => (current === message.id ? null : current)), 1600);
    } catch {
      setActionError("Could not copy to clipboard.");
    }
  }

  async function openNotePicker(messageId: string) {
    setNoteStatus(null);
    if (noteFor === messageId) {
      setNoteFor(null);
      return;
    }
    setNoteFor(messageId);
    const target = contextTarget(thread);
    if (target?.listId) setNoteListId(target.listId);
    if (lists.length > 0) return;
    try {
      const response = await fetch("/api/lists", { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as { lists?: AgentListOption[] };
      if (response.ok && Array.isArray(data.lists)) {
        setLists(data.lists);
        if (!target?.listId && data.lists[0]) setNoteListId(data.lists[0].id);
      }
    } catch {
      setNoteStatus("Could not load lists.");
    }
  }

  async function saveNote(message: AgentThreadMessageView) {
    const target = contextTarget(thread);
    if (!target) {
      setNoteStatus("No linked post or list on this thread.");
      return;
    }
    if (!noteListId) {
      setNoteStatus("Choose a list first.");
      return;
    }
    setNoteSaving(true);
    setNoteStatus(null);
    try {
      const response = await fetch(`/api/lists/${encodeURIComponent(noteListId)}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemType: target.itemType,
          itemId: target.itemId,
          note: message.contentMd,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setNoteStatus(data.error ?? "Could not save note.");
        return;
      }
      setNoteStatus("Note saved to list.");
      setNoteFor(null);
    } catch {
      setNoteStatus("Could not save note.");
    } finally {
      setNoteSaving(false);
    }
  }

  const noteListOptions = useMemo(() => {
    const target = contextTarget(thread);
    if (!target?.listId) return lists;
    const exists = lists.some((list) => list.id === target.listId);
    if (exists) return lists;
    return [
      ...lists,
      { id: target.listId, name: "Current list", kind: "posts" },
    ];
  }, [lists, thread]);

  if (!drawerOpen) return null;

  return (
    <div
      className="overlay drawer-overlay agent-drawer-overlay"
      id="agent-drawer-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeDrawer();
      }}
    >
      <aside
        className="drawer agent-drawer"
        id="agent-chat-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Agent chat"
      >
        <div className="agent-drawer-head">
          <div>
            <h2 className="drawer-title">Agent chat</h2>
            <div className="drawer-sub">
              <span>{threads.length} thread{threads.length === 1 ? "" : "s"}</span>
              <span>· built-in OpenBot bridge</span>
            </div>
          </div>
          <div className="agent-drawer-head-actions">
            <Link href="/settings#set-agents" className="btn xs" onClick={closeDrawer}>
              Manage agents
            </Link>
            <button
              type="button"
              className="close-x"
              id="agent-drawer-close"
              onClick={closeDrawer}
              aria-label="Close agent chat"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="agent-drawer-body">
          <div className="agent-thread-list" aria-label="Agent threads">
            {threads.length === 0 ? (
              <div className="agent-thread-empty">
                No threads yet. Use <strong>Send to Agent</strong> on any post, creator or list.
              </div>
            ) : (
              threads.map((item) => {
                const active = item.id === activeId;
                const pendingThread =
                  item.status === "queued" || item.status === "waiting_reply";
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`agent-thread-item ${active ? "active" : ""}`.trim()}
                    onClick={() => selectThread(item.id)}
                  >
                    <span className="agent-thread-emoji">
                      {item.connection?.avatarEmoji ?? "✨"}
                    </span>
                    <span className="agent-thread-main">
                      <strong>{item.title || "Untitled request"}</strong>
                      <span>
                        {item.connection?.name ?? "Agent"}
                        {pendingThread ? " · working…" : ""}
                        {item.status === "failed" ? " · failed" : ""}
                      </span>
                    </span>
                    {pendingThread ? <span className="agent-pending-dot" /> : null}
                  </button>
                );
              })
            )}
          </div>

          <div className="agent-chat-pane">
            {!activeId ? (
              <div className="agent-chat-empty">
                <h3>No agent conversation selected</h3>
                <p>
                  Connect Cora or another OpenBot agent in Settings → Agents, then send any
                  post, creator or list here to start a thread.
                </p>
                <Link href="/settings#set-agents" className="btn sm primary" onClick={closeDrawer}>
                  Open Settings → Agents
                </Link>
              </div>
            ) : loadingThread && !thread ? (
              <div className="agent-chat-loading">Loading thread…</div>
            ) : threadError && !thread ? (
              <div className="agent-chat-empty">
                <h3>Could not load thread</h3>
                <p>{threadError}</p>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => void loadThread(activeId, true)}
                >
                  Try again
                </button>
              </div>
            ) : thread ? (
              <>
                <div className="agent-chat-head">
                  <div className="agent-chat-agent">
                    <span className="agent-chat-avatar">
                      {thread.connection?.avatarEmoji ?? agentEmoji}
                    </span>
                    <div>
                      <strong>{thread.connection?.name ?? agentName}</strong>
                      <span>{thread.title || "Agent thread"}</span>
                    </div>
                  </div>
                  {pending ? (
                    <span className="pill amber agent-working-pill" id="agent-working-pill">
                      <span className="agent-spinner" /> {`${agentName}'s on it…`}
                    </span>
                  ) : thread.status === "failed" || deliveryFailed ? (
                    <span className="pill red">Delivery failed</span>
                  ) : (
                    <span className="pill green">Reply ready</span>
                  )}
                </div>

                <div className="agent-chat-scroll" ref={scrollRef}>
                  {thread.messages.map((message) => {
                    const isAssistant = message.role === "assistant";
                    const failed = message.status === "failed";
                    return (
                      <div
                        key={message.id}
                        className={`agent-msg ${isAssistant ? "assistant" : "user"} ${failed ? "failed" : ""}`.trim()}
                      >
                        <div className="agent-msg-meta">
                          <span>{isAssistant ? thread.connection?.name ?? agentName : "You"}</span>
                          {message.actionKey ? <span className="agent-msg-action">{message.actionKey}</span> : null}
                          {message.status === "pending" || message.status === "sent" ? (
                            <span>· sending…</span>
                          ) : null}
                          {failed ? <span>· failed</span> : null}
                        </div>
                        <div className="agent-msg-body">
                          {isAssistant ? (
                            <SafeMarkdown content={message.contentMd} />
                          ) : (
                            <p>{message.contentMd}</p>
                          )}
                        </div>
                        {failed && message.error ? (
                          <div className="agent-msg-error">{message.error}</div>
                        ) : null}
                        {isAssistant ? (
                          <div className="agent-msg-actions">
                            <button
                              type="button"
                              className="agent-msg-action-btn"
                              onClick={() => void copyMessage(message)}
                            >
                              {copiedId === message.id ? "Copied" : "Copy"}
                            </button>
                            <button
                              type="button"
                              className="agent-msg-action-btn"
                              disabled={sending}
                              onClick={() => void regenerate(message)}
                            >
                              Regenerate / follow-up
                            </button>
                            <button
                              type="button"
                              className="agent-msg-action-btn"
                              onClick={() => void openNotePicker(message.id)}
                            >
                              Save note to post/list
                            </button>
                          </div>
                        ) : null}
                        {isAssistant && noteFor === message.id ? (
                          <div className="agent-note-row">
                            <select
                              className="agent-switcher"
                              aria-label="Choose list for note"
                              value={noteListId}
                              onChange={(event) => setNoteListId(event.target.value)}
                            >
                              <option value="">Choose list…</option>
                              {noteListOptions.map((list) => (
                                <option key={list.id} value={list.id}>
                                  {list.name}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="btn xs primary"
                              disabled={noteSaving || !noteListId}
                              onClick={() => void saveNote(message)}
                            >
                              {noteSaving ? "Saving…" : "Save note"}
                            </button>
                            {noteStatus ? <span className="agent-note-status">{noteStatus}</span> : null}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                {deliveryFailed ? (
                  <div className="agent-delivery-error" role="alert">
                    <span>
                      {last?.error
                        ? `Delivery failed: ${last.error}`
                        : "The last request could not be delivered."}
                    </span>
                    <button
                      type="button"
                      className="btn xs"
                      id="agent-retry-btn"
                      disabled={sending}
                      onClick={() => void retryDelivery()}
                    >
                      {sending ? "Retrying…" : "Retry delivery"}
                    </button>
                  </div>
                ) : null}

                {actionError ? (
                  <div className="agent-delivery-error" role="alert">
                    <span>{actionError}</span>
                  </div>
                ) : null}

                <div className="agent-composer">
                  <textarea
                    className="agent-custom-input"
                    id="agent-reply-input"
                    rows={2}
                    value={replyText}
                    maxLength={20_000}
                    placeholder={
                      pending
                        ? `Reply is on the way from ${agentName}. You can queue a follow-up…`
                        : `Ask ${agentName} a follow-up…`
                    }
                    onChange={(event) => setReplyText(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        void submitReply();
                      }
                    }}
                    disabled={sending}
                  />
                  <button
                    type="button"
                    className="btn sm primary"
                    id="agent-reply-send"
                    disabled={sending || !replyText.trim()}
                    onClick={() => void submitReply()}
                  >
                    {sending ? "Sending…" : "Send"}
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </div>
      </aside>
    </div>
  );
}
