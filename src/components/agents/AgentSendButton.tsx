"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type {
  AgentActionContext,
  AgentQuickAction,
} from "@/lib/agents/types";
import {
  buildCopyMcpPrompt,
  composeActionPrompt,
  getQuickActionsForContext,
} from "@/lib/agents/presets";
import { useAgents } from "./AgentsProvider";

export interface AgentSendButtonProps {
  context: AgentActionContext;
  label?: string;
  iconOnly?: boolean;
  className?: string;
  id?: string;
  title?: string;
}

function SparkleIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3l1.8 4.8L18.5 9.6l-4.7 1.8L12 16.2l-1.8-4.8L5.5 9.6l4.7-1.8L12 3z" />
      <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z" />
    </svg>
  );
}

export function AgentSendButton({
  context,
  label,
  iconOnly = false,
  className = "",
  id,
  title,
}: AgentSendButtonProps) {
  const {
    agents,
    connectableAgents,
    defaultAgent,
    sendToAgent,
  } = useAgents();
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ tone: "ok" | "error" | "info"; message: string } | null>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const chosen =
    connectableAgents.find((agent) => agent.id === selectedId) ??
    defaultAgent;
  const isFallback = !chosen;

  const actions = useMemo(() => {
    const builtIn = getQuickActionsForContext(context.type);
    const custom = chosen?.quickActions ?? [];
    const seen = new Set(builtIn.map((action) => action.key));
    return [...builtIn, ...custom.filter((action) => !seen.has(action.key))];
  }, [context.type, chosen]);

  const positionPopover = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger || typeof window === "undefined") return;
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(380, Math.max(280, window.innerWidth - 16));
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    let top = rect.bottom + 8;
    if (top + 380 > window.innerHeight) {
      top = Math.max(8, window.innerHeight - 390);
    }
    setPosition({ top, left });
  }, []);

  const openPopover = useCallback(() => {
    if (!chosen) {
      const initial = defaultAgent ?? connectableAgents[0] ?? null;
      setSelectedId(initial?.id ?? "");
    } else {
      setSelectedId(chosen.id);
    }
    setStatus(null);
    positionPopover();
    setOpen((value) => !value);
  }, [chosen, connectableAgents, defaultAgent, positionPopover]);

  useEffect(() => {
    if (!open) return;
    positionPopover();
    function onPointerDown(event: MouseEvent | TouchEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      if (wrapRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    function onResize() {
      positionPopover();
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onResize, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onResize, true);
    };
  }, [open, positionPopover]);

  useEffect(() => {
    if (!chosen && connectableAgents.length > 0) {
      setSelectedId(connectableAgents.find((agent) => agent.isDefault)?.id ?? connectableAgents[0].id);
    }
  }, [chosen, connectableAgents]);

  async function copyPrompt(prompt: string, successMessage: string) {
    try {
      await navigator.clipboard.writeText(prompt);
      setStatus({ tone: "ok", message: successMessage });
    } catch {
      setStatus({
        tone: "error",
        message: "Could not copy to clipboard. Select the prompt text and copy manually.",
      });
    }
  }

  async function send(prompt: string, actionKey?: string) {
    if (!chosen || busy) return;
    setBusy(true);
    setStatus({ tone: "info", message: `Sending to ${chosen.name}…` });
    const outcome = await sendToAgent({
      connectionId: chosen.id,
      prompt,
      actionKey,
      title:
        context.refs.title ??
        context.refs.listName ??
        context.refs.creatorName ??
        undefined,
      contextType: context.type,
      contextRefs: [context.refs],
    });
    setBusy(false);
    if (outcome.ok) {
      setStatus({ tone: "ok", message: `Sent to ${chosen.name}` });
      setText("");
      setOpen(false);
      return;
    }
    setStatus({
      tone: "error",
      message: outcome.error ?? `Could not send to ${chosen.name}.`,
    });
  }

  async function handleAction(action: AgentQuickAction) {
    if (busy) return;
    if (isFallback) {
      const prompt = buildCopyMcpPrompt({
        context,
        action,
        customPrompt: text,
      });
      await copyPrompt(prompt, "MCP prompt copied");
      return;
    }
    await send(composeActionPrompt(action, text), action.key);
  }

  async function handleCustomSubmit() {
    const custom = text.trim();
    if (!custom || busy) return;
    if (isFallback) {
      const prompt = buildCopyMcpPrompt({ context, customPrompt: custom });
      await copyPrompt(prompt, "MCP prompt copied");
      return;
    }
    await send(custom);
  }

  async function askClaudeOrChatGPT() {
    if (busy) return;
    const prompt = buildCopyMcpPrompt({
      context,
      customPrompt: text.trim() || null,
    });
    await copyPrompt(prompt, "MCP prompt copied — paste it into Claude or ChatGPT");
  }

  const buttonLabel =
    label ??
    (isFallback ? "Copy MCP Prompt" : `Send to ${chosen?.name ?? "Agent"}`);
  const titleText =
    title ??
    (isFallback
      ? "Copy an OpenEden MCP prompt for Claude or ChatGPT"
      : `Send this to ${chosen?.name ?? "your agent"}`);

  const popover =
    open && position && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={popoverRef}
            className="agent-popover"
            id={id ? `${id}-popover` : undefined}
            role="dialog"
            aria-label={isFallback ? "Copy MCP prompt" : `Send to ${chosen?.name ?? "agent"}`}
            style={{ top: position.top, left: position.left, width: Math.min(380, typeof window !== "undefined" ? Math.max(280, window.innerWidth - 16) : 380) }}
          >
            <div className="agent-popover-head">
              <div>
                <strong>
                  {isFallback ? "Copy MCP prompt" : `Send to ${chosen?.name ?? "Agent"}`}
                </strong>
                <span>
                  {isFallback
                    ? "No webhook agent connected yet"
                    : chosen?.provider === "openai_compat"
                      ? "OpenAI-compatible agent"
                      : "OpenBot webhook agent"}
                </span>
              </div>
              {connectableAgents.length > 0 ? (
                <select
                  className="agent-switcher"
                  aria-label="Choose agent"
                  value={chosen?.id ?? ""}
                  onChange={(event) => {
                    setSelectedId(event.target.value);
                    setStatus(null);
                  }}
                >
                  {connectableAgents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.avatarEmoji} {agent.name}
                      {agent.isDefault ? " · Default" : ""}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="pill gray">{agents.length > 0 ? "Copy MCP" : "No agent"}</span>
              )}
            </div>

            <div className="agent-quick-chips">
              {actions.map((action) => (
                <button
                  key={action.key}
                  type="button"
                  className="agent-quick-chip"
                  disabled={busy}
                  onClick={() => void handleAction(action)}
                >
                  {action.label}
                </button>
              ))}
            </div>

            <div className="agent-custom-row">
              <textarea
                className="agent-custom-input"
                value={text}
                rows={2}
                maxLength={4000}
                placeholder={
                  isFallback
                    ? "Optional extra direction to include in the copied prompt…"
                    : `Add a note for ${chosen?.name ?? "your agent"}…`
                }
                onChange={(event) => {
                  setText(event.target.value);
                  setStatus(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void handleCustomSubmit();
                  }
                }}
                disabled={busy}
              />
              <button
                type="button"
                className="btn sm primary"
                disabled={busy || !text.trim()}
                onClick={() => void handleCustomSubmit()}
              >
                {busy ? "Sending…" : isFallback ? "Copy" : "Send"}
              </button>
            </div>
            <div className="agent-popover-hint">
              Enter sends · Shift+Enter adds a line · clicking a chip sends your note too
            </div>

            {status ? (
              <div className={`agent-popover-status ${status.tone}`} role="status">
                {status.message}
              </div>
            ) : null}

            <div className="agent-popover-foot">
              <button
                type="button"
                className="agent-mcp-tab"
                disabled={busy}
                onClick={() => void askClaudeOrChatGPT()}
              >
                <SparkleIcon /> Ask Claude or ChatGPT instead
              </button>
              <span>Copies a pre-filled OpenEden MCP prompt</span>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div className="agent-send-wrap" ref={wrapRef} onClick={(event) => event.stopPropagation()}>
      <button
        ref={triggerRef}
        type="button"
        id={id}
        className={`${className || "btn"} agent-send-btn ${iconOnly ? "agent-send-icon" : ""}`.trim()}
        title={titleText}
        aria-label={buttonLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={openPopover}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <SparkleIcon />
        {iconOnly ? null : <span>{buttonLabel}</span>}
      </button>
      {popover}
    </div>
  );
}
