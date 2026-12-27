"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { AgentProvider, PublicAgentConnection } from "@/lib/agents/types";
import { CardHead } from "./CardHead";
import { SettingsIcon } from "./icons";
import { useAgents } from "@/components/agents/AgentsProvider";

type Notify = (message: string, tone?: "ok" | "error") => void;

const PROVIDER_LABELS: Record<AgentProvider, string> = {
  openbot_webhook: "OpenBot webhook",
  openai_compat: "OpenAI-compatible",
  copy_mcp: "Copy-MCP fallback",
};

const PROVIDER_HELP: Record<AgentProvider, string> = {
  openbot_webhook:
    "Saves a webhook URL and encrypted signing secret. OpenEden signs requests with X-OpenBot-Signature.",
  openai_compat:
    "Calls a base URL synchronously with your encrypted API key, model and system prompt.",
  copy_mcp:
    "Zero-setup fallback. Sends copy a pre-filled OpenEden MCP prompt for Claude or ChatGPT.",
};

interface FormState {
  name: string;
  slug: string;
  provider: AgentProvider;
  endpointUrl: string;
  secret: string;
  model: string;
  systemPrompt: string;
  avatarColor: string;
  avatarEmoji: string;
  quickActionsJson: string;
  isDefault: boolean;
  enabled: boolean;
}

const EMPTY_FORM: FormState = {
  name: "",
  slug: "",
  provider: "openbot_webhook",
  endpointUrl: "",
  secret: "",
  model: "",
  systemPrompt: "",
  avatarColor: "#8bb6ee",
  avatarEmoji: "🤖",
  quickActionsJson: "",
  isDefault: false,
  enabled: true,
};

interface TestResultState {
  ok: boolean;
  status?: string;
  httpStatus?: number | null;
  latencyMs?: number;
  error?: string;
  lastPingStatus?: string | null;
}

function formatStamp(iso: string | null): string {
  if (!iso) return "Never";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "—";
  return date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "UTC",
  });
}

function buildSetupTemplate(origin: string, agent: PublicAgentConnection | null): string {
  const base = origin || "https://your-openeden-host";
  const callbackUrl = `${base}/api/v1/agent/callbacks`;
  const mcpUrl = `${base}/api/mcp`;
  const webhookUrl = agent?.endpointUrl ?? "https://your-openbot-agent.example/webhook";
  return `OpenBot Webhook Routine setup
eventType: "openeden.agent_request"
Webhook URL: ${webhookUrl}
Callback URL: ${callbackUrl}
MCP server URL: ${mcpUrl}
MCP tools available: openeden_list_pending_agent_requests, openeden_post_agent_reply

Verify incoming requests:
- X-OpenBot-Timestamp: Unix seconds
- X-OpenBot-Delivery-Id: unique ASCII delivery ID (retain on retry)
- X-OpenBot-Signature: sha256=<lowercase hex HMAC-SHA256(secret, timestamp + "." + deliveryId + "." + rawBody)>

Reply either by POSTing to the Callback URL with { "threadId": "...", "replyMd": "...", "status": "completed" }
signed with the same OpenBot headers, or by calling openeden_post_agent_reply over MCP with threadId, replyMd and a stable deliveryId.
Poll pending requests with openeden_list_pending_agent_requests (agents scope).`;
}

export function AgentsCard({ notify }: { notify: Notify }) {
  const { refreshAgents } = useAgents();
  const [agents, setAgents] = useState<PublicAgentConnection[]>([]);
  const [loading, setLoading] = useState(true);
  const [origin, setOrigin] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, TestResultState>>({});
  const [copiedHelper, setCopiedHelper] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") setOrigin(window.location.origin);
  }, []);

  const loadAgents = useCallback(async () => {
    try {
      const response = await fetch("/api/settings/agents", { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as {
        agents?: PublicAgentConnection[];
        error?: string;
      };
      if (!response.ok || !Array.isArray(data.agents)) {
        throw new Error(data.error ?? "Could not load agents.");
      }
      setAgents(data.agents);
    } catch (error) {
      notify(
        error instanceof Error && error.message ? error.message : "Could not load agents.",
        "error",
      );
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadAgents();
  }, [loadAgents]);

  const defaultAgent = useMemo(
    () =>
      agents.find((agent) => agent.isDefault) ??
      agents.find((agent) => agent.enabled) ??
      agents[0] ??
      null,
    [agents],
  );

  const setupTemplate = useMemo(() => {
    const openbotAgent = defaultAgent?.endpointUrl
      ? defaultAgent
      : agents.find((agent) => agent.provider === "openbot_webhook" && agent.endpointUrl) ?? null;
    return buildSetupTemplate(origin, openbotAgent);
  }, [agents, defaultAgent, origin]);

  function openAddForm() {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setFormError(null);
    setFormOpen(true);
  }

  function openEditForm(agent: PublicAgentConnection) {
    setForm({
      name: agent.name,
      slug: agent.slug,
      provider: agent.provider,
      endpointUrl: agent.endpointUrl ?? "",
      secret: "",
      model: agent.model ?? "",
      systemPrompt: agent.systemPrompt ?? "",
      avatarColor: agent.avatarColor || "#8bb6ee",
      avatarEmoji: agent.avatarEmoji || "🤖",
      quickActionsJson:
        agent.quickActions.length > 0 ? JSON.stringify(agent.quickActions, null, 2) : "",
      isDefault: agent.isDefault,
      enabled: agent.enabled,
    });
    setEditingId(agent.id);
    setFormError(null);
    setFormOpen(true);
  }

  function patchForm(patch: Partial<FormState>) {
    setForm((current) => ({ ...current, ...patch }));
    setFormError(null);
  }

  async function submitForm(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const name = form.name.trim();
    if (!name) {
      setFormError("Agent name is required.");
      return;
    }
    if (form.provider !== "copy_mcp" && !form.endpointUrl.trim()) {
      setFormError(form.provider === "openai_compat" ? "Base URL is required." : "Webhook URL is required.");
      return;
    }
    if (!editingId && form.provider !== "copy_mcp" && !form.secret.trim()) {
      setFormError(form.provider === "openai_compat" ? "API key is required." : "Signing secret is required.");
      return;
    }
    let quickActions: unknown[] = [];
    if (form.quickActionsJson.trim()) {
      try {
        const parsed = JSON.parse(form.quickActionsJson) as unknown;
        if (!Array.isArray(parsed)) throw new Error("not-array");
        quickActions = parsed;
      } catch {
        setFormError("Quick actions must be a JSON array of { key, label, prompt } objects.");
        return;
      }
    }
    const payload: Record<string, unknown> = {
      name,
      provider: form.provider,
      endpointUrl: form.endpointUrl.trim() || null,
      model: form.model.trim() || null,
      systemPrompt: form.systemPrompt,
      avatarColor: form.avatarColor.trim() || "#8bb6ee",
      avatarEmoji: form.avatarEmoji.trim() || "🤖",
      quickActions,
      isDefault: form.isDefault,
      enabled: form.enabled,
    };
    if (form.slug.trim()) payload.slug = form.slug.trim();
    if (form.secret.trim()) payload.secret = form.secret.trim();
    setSaving(true);
    setFormError(null);
    try {
      const response = await fetch(
        editingId ? `/api/settings/agents/${encodeURIComponent(editingId)}` : "/api/settings/agents",
        {
          method: editingId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const data = (await response.json().catch(() => ({}))) as {
        agent?: PublicAgentConnection;
        error?: string;
      };
      if (!response.ok || !data.agent) {
        const message = data.error ?? "Could not save the agent.";
        setFormError(message);
        notify(message, "error");
        return;
      }
      setForm(EMPTY_FORM);
      setFormOpen(false);
      setEditingId(null);
      notify(editingId ? `Updated ${data.agent.name}` : `Connected ${data.agent.name}`);
      await loadAgents();
      await refreshAgents();
    } catch {
      setFormError("Could not reach the server to save the agent.");
    } finally {
      setSaving(false);
    }
  }

  async function setDefault(agent: PublicAgentConnection) {
    if (busyId) return;
    setBusyId(`default-${agent.id}`);
    try {
      const response = await fetch(`/api/settings/agents/${encodeURIComponent(agent.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isDefault: true }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        notify(data.error ?? "Could not set the default agent.", "error");
        return;
      }
      notify(`${agent.name} is now the default agent`);
      await loadAgents();
      await refreshAgents();
    } catch {
      notify("Could not reach the server to set the default agent.", "error");
    } finally {
      setBusyId(null);
    }
  }

  async function toggleEnabled(agent: PublicAgentConnection) {
    if (busyId) return;
    setBusyId(`toggle-${agent.id}`);
    try {
      const response = await fetch(`/api/settings/agents/${encodeURIComponent(agent.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !agent.enabled }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        notify(data.error ?? "Could not update the agent.", "error");
        return;
      }
      notify(`${agent.name} ${agent.enabled ? "disabled" : "enabled"}`);
      await loadAgents();
      await refreshAgents();
    } catch {
      notify("Could not reach the server to update the agent.", "error");
    } finally {
      setBusyId(null);
    }
  }

  async function removeAgent(agent: PublicAgentConnection) {
    if (busyId) return;
    if (typeof window !== "undefined" && !window.confirm(`Delete ${agent.name}?`)) return;
    setBusyId(`delete-${agent.id}`);
    try {
      const response = await fetch(`/api/settings/agents/${encodeURIComponent(agent.id)}`, {
        method: "DELETE",
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        notify(data.error ?? "Could not delete the agent.", "error");
        return;
      }
      setAgents((current) => current.filter((item) => item.id !== agent.id));
      if (editingId === agent.id) {
        setEditingId(null);
        setFormOpen(false);
      }
      notify(`Deleted ${agent.name}`);
      await loadAgents();
      await refreshAgents();
    } catch {
      notify("Could not reach the server to delete the agent.", "error");
    } finally {
      setBusyId(null);
    }
  }

  async function testAgent(agent: PublicAgentConnection) {
    if (busyId) return;
    setBusyId(`test-${agent.id}`);
    setTestResults((current) => ({ ...current, [agent.id]: { ok: true, status: "testing" } }));
    try {
      const response = await fetch(
        `/api/settings/agents/${encodeURIComponent(agent.id)}/test`,
        { method: "POST" },
      );
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        status?: string;
        httpStatus?: number | null;
        latencyMs?: number;
        error?: string;
        lastPingStatus?: string | null;
        connection?: PublicAgentConnection;
      };
      const result: TestResultState = {
        ok: Boolean(data.ok),
        status: data.status,
        httpStatus: data.httpStatus,
        latencyMs: data.latencyMs,
        error: data.error,
        lastPingStatus: data.lastPingStatus,
      };
      setTestResults((current) => ({ ...current, [agent.id]: result }));
      if (data.connection) {
        setAgents((current) =>
          current.map((item) => (item.id === agent.id ? (data.connection as PublicAgentConnection) : item)),
        );
      }
      if (data.ok) {
        notify(
          `${agent.name} accepted${data.httpStatus ? ` HTTP ${data.httpStatus}` : ""} in ${data.latencyMs ?? 0} ms`,
        );
      } else {
        notify(data.error ?? `${agent.name} connection test failed.`, "error");
      }
    } catch {
      const message = "Could not reach the server to test this agent.";
      setTestResults((current) => ({ ...current, [agent.id]: { ok: false, error: message } }));
      notify(message, "error");
    } finally {
      setBusyId(null);
    }
  }

  async function copyHelper() {
    try {
      await navigator.clipboard.writeText(setupTemplate);
      setCopiedHelper(true);
      notify("OpenBot setup instructions copied");
      setTimeout(() => setCopiedHelper(false), 1800);
    } catch {
      notify("Could not copy to clipboard. Select the text and copy manually.", "error");
    }
  }

  return (
    <section className="settings-card" id="set-agents">
      <CardHead
        icon="zap"
        title="Agents"
        aside={<span className="pill gray">{agents.length} configured</span>}
      />
      <p className="sc-sub">
        Connect Cora or your own OpenBot agents through signed webhooks, or bring an
        OpenAI-compatible endpoint. Signing secrets and API keys are encrypted at rest with
        AES-256-GCM and only identified by their last 4 characters.
      </p>

      <div className="agents-default-row">
        <label htmlFor="agents-default-select" className="form-label">
          Default agent
        </label>
        <select
          id="agents-default-select"
          className="agent-switcher agents-default-select"
          value={defaultAgent && defaultAgent.isDefault ? defaultAgent.id : ""}
          disabled={agents.length === 0 || Boolean(busyId)}
          onChange={(event) => {
            const next = agents.find((agent) => agent.id === event.target.value);
            if (next) void setDefault(next);
          }}
        >
          {agents.length === 0 ? <option value="">No agents configured</option> : null}
          {defaultAgent && !defaultAgent.isDefault ? (
            <option value="">Choose a default agent…</option>
          ) : null}
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.avatarEmoji} {agent.name}
              {agent.isDefault ? " · Default" : ""}
            </option>
          ))}
        </select>
        <button type="button" className="btn sm" id="agents-add-btn" onClick={openAddForm}>
          <SettingsIcon name="plus" size={14} /> Add agent
        </button>
      </div>

      {loading ? (
        <div className="api-mcp-empty">Loading agents…</div>
      ) : agents.length === 0 ? (
        <div className="api-mcp-empty">
          No agents connected yet. Add an OpenBot webhook agent (for example Cora) or use the
          copy-MCP fallback everywhere.
        </div>
      ) : (
        <div className="agent-connection-list">
          {agents.map((agent) => {
            const testResult = testResults[agent.id];
            const rowBusy = busyId?.endsWith(`-${agent.id}`) ?? false;
            return (
              <div key={agent.id} className="agent-connection-row" id={`agent-connection-${agent.id}`}>
                <span
                  className="agent-connection-avatar"
                  style={{ background: `${agent.avatarColor}26`, borderColor: `${agent.avatarColor}55` }}
                >
                  {agent.avatarEmoji}
                </span>
                <div className="agent-connection-main">
                  <div className="agent-connection-title">
                    <strong>{agent.name}</strong>
                    <code>@{agent.slug}</code>
                    <span className="pill blue">{PROVIDER_LABELS[agent.provider]}</span>
                    {agent.isDefault ? <span className="pill green">Default</span> : null}
                    {!agent.enabled ? <span className="pill gray">Disabled</span> : null}
                  </div>
                  {agent.endpointUrl ? (
                    <div className="agent-connection-url" title={agent.endpointUrl}>
                      {agent.endpointUrl}
                    </div>
                  ) : null}
                  <div className="agent-connection-meta">
                    <span>
                      Secret: <b>{agent.hasSecret ? `••••••••${agent.secretLast4 ?? ""}` : "None"}</b>
                    </span>
                    {agent.model ? <span>Model: <b>{agent.model}</b></span> : null}
                    <span>Last ping: <b>{formatStamp(agent.lastPingAt)}</b></span>
                    {agent.lastPingStatus ? (
                      <span>Status: <b>{agent.lastPingStatus}</b></span>
                    ) : null}
                  </div>
                  {testResult && testResult.status !== "testing" ? (
                    <div
                      className={`agent-test-result ${testResult.ok ? "ok" : "error"}`}
                      role="status"
                    >
                      {testResult.ok
                        ? `${testResult.status === "accepted" ? "Accepted" : testResult.status === "skipped" ? "No network test needed" : "OK"}${testResult.httpStatus ? ` · HTTP ${testResult.httpStatus}` : ""}${typeof testResult.latencyMs === "number" ? ` · ${testResult.latencyMs} ms` : ""}`
                        : testResult.error ?? "Connection test failed."}
                    </div>
                  ) : null}
                </div>
                <div className="agent-connection-actions">
                  <button
                    type="button"
                    className="btn xs"
                    disabled={rowBusy}
                    onClick={() => void testAgent(agent)}
                  >
                    {testResult?.status === "testing" ? "Testing…" : "Test connection"}
                  </button>
                  <button
                    type="button"
                    className="btn xs"
                    disabled={rowBusy}
                    onClick={() => openEditForm(agent)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn xs"
                    disabled={rowBusy}
                    onClick={() => void toggleEnabled(agent)}
                  >
                    {agent.enabled ? "Disable" : "Enable"}
                  </button>
                  {!agent.isDefault && agent.enabled ? (
                    <button
                      type="button"
                      className="btn xs"
                      disabled={rowBusy}
                      onClick={() => void setDefault(agent)}
                    >
                      Make default
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn xs danger"
                    disabled={rowBusy}
                    onClick={() => void removeAgent(agent)}
                  >
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {formOpen ? (
        <form className="agent-form" onSubmit={(event) => void submitForm(event)}>
          <div className="api-mcp-section-head">
            <h3>{editingId ? "Edit agent" : "Add agent"}</h3>
            <span className="form-help">{PROVIDER_HELP[form.provider]}</span>
          </div>
          <div className="agent-form-grid">
            <div className="field-block">
              <label htmlFor="agent-form-name">Name</label>
              <input
                id="agent-form-name"
                className="text-input"
                value={form.name}
                onChange={(event) => patchForm({ name: event.target.value })}
                placeholder="Cora"
                maxLength={60}
                disabled={saving}
              />
            </div>
            <div className="field-block">
              <label htmlFor="agent-form-provider">Provider</label>
              <select
                id="agent-form-provider"
                className="agent-switcher"
                value={form.provider}
                onChange={(event) => patchForm({ provider: event.target.value as AgentProvider })}
                disabled={saving}
              >
                {(Object.keys(PROVIDER_LABELS) as AgentProvider[]).map((provider) => (
                  <option key={provider} value={provider}>
                    {PROVIDER_LABELS[provider]}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-block">
              <label htmlFor="agent-form-slug">Slug (optional)</label>
              <input
                id="agent-form-slug"
                className="text-input"
                value={form.slug}
                onChange={(event) => patchForm({ slug: event.target.value })}
                placeholder="cora"
                maxLength={60}
                disabled={saving}
              />
            </div>
            <div className="field-block">
              <label htmlFor="agent-form-emoji">Avatar emoji / color</label>
              <div className="agent-form-inline">
                <input
                  id="agent-form-emoji"
                  className="text-input agent-emoji-input"
                  value={form.avatarEmoji}
                  onChange={(event) => patchForm({ avatarEmoji: event.target.value })}
                  maxLength={16}
                  disabled={saving}
                />
                <input
                  id="agent-form-color"
                  className="text-input"
                  value={form.avatarColor}
                  onChange={(event) => patchForm({ avatarColor: event.target.value })}
                  placeholder="#8bb6ee"
                  maxLength={7}
                  disabled={saving}
                />
              </div>
            </div>
            <div className="field-block agent-form-wide">
              <label htmlFor="agent-form-endpoint">
                {form.provider === "openai_compat" ? "Base URL" : "Webhook URL"}
                {form.provider === "copy_mcp" ? " (not needed for copy-MCP)" : ""}
              </label>
              <input
                id="agent-form-endpoint"
                className="text-input"
                value={form.endpointUrl}
                onChange={(event) => patchForm({ endpointUrl: event.target.value })}
                placeholder={
                  form.provider === "openai_compat"
                    ? "https://api.openai.com/v1"
                    : "https://your-openbot-agent.example/webhook"
                }
                disabled={saving || form.provider === "copy_mcp"}
              />
            </div>
            <div className="field-block">
              <label htmlFor="agent-form-secret">
                {form.provider === "openai_compat" ? "API key" : "Signing secret"}
                {editingId ? " (leave blank to keep)" : ""}
              </label>
              <input
                id="agent-form-secret"
                className="text-input"
                type="password"
                value={form.secret}
                onChange={(event) => patchForm({ secret: event.target.value })}
                placeholder={
                  editingId ? "•••••••• (unchanged)" : "Paste secret — encrypted at rest"
                }
                autoComplete="new-password"
                disabled={saving || form.provider === "copy_mcp"}
              />
            </div>
            <div className="field-block">
              <label htmlFor="agent-form-model">Model (OpenAI-compatible)</label>
              <input
                id="agent-form-model"
                className="text-input"
                value={form.model}
                onChange={(event) => patchForm({ model: event.target.value })}
                placeholder="gpt-4o-mini"
                maxLength={120}
                disabled={saving || form.provider !== "openai_compat"}
              />
            </div>
            <div className="field-block agent-form-wide">
              <label htmlFor="agent-form-system">System prompt</label>
              <textarea
                id="agent-form-system"
                className="text-input agent-textarea"
                value={form.systemPrompt}
                onChange={(event) => patchForm({ systemPrompt: event.target.value })}
                rows={3}
                maxLength={8000}
                placeholder="You are Cora, a content strategy assistant for OpenEden…"
                disabled={saving}
              />
            </div>
            <div className="field-block agent-form-wide">
              <label htmlFor="agent-form-quick-actions">Custom quick actions (JSON array, optional)</label>
              <textarea
                id="agent-form-quick-actions"
                className="text-input agent-textarea agent-mono"
                value={form.quickActionsJson}
                onChange={(event) => patchForm({ quickActionsJson: event.target.value })}
                rows={2}
                placeholder='[{"key":"hook_ideas","label":"Hook ideas","prompt":"Give me 10 hooks"}]'
                disabled={saving}
              />
            </div>
          </div>
          <div className="agent-form-toggles">
            <label className="agent-check-label">
              <input
                type="checkbox"
                checked={form.isDefault}
                onChange={(event) => patchForm({ isDefault: event.target.checked })}
                disabled={saving}
              />
              Default agent
            </label>
            <label className="agent-check-label">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(event) => patchForm({ enabled: event.target.checked })}
                disabled={saving}
              />
              Enabled
            </label>
          </div>
          {formError ? (
            <div className="validation" role="alert">
              <SettingsIcon name="alert" size={13} /> {formError}
            </div>
          ) : null}
          <div className="agent-form-actions">
            <button type="submit" className="btn sm primary" id="agent-form-save" disabled={saving}>
              {saving ? "Saving…" : editingId ? "Save agent" : "Connect agent"}
            </button>
            <button
              type="button"
              className="btn sm"
              disabled={saving}
              onClick={() => {
                setFormOpen(false);
                setEditingId(null);
                setFormError(null);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      <div className="api-mcp-section-head">
        <h3>OpenBot setup helper</h3>
        <button type="button" className="btn xs" id="agent-copy-setup" onClick={() => void copyHelper()}>
          {copiedHelper ? "Copied" : "Copy setup instructions"}
        </button>
      </div>
      <p className="form-help">
        Paste this into your OpenBot agent routine so it verifies signatures and replies through
        the callback URL or the OpenEden MCP tools.
      </p>
      <pre className="agent-setup-template" id="agent-setup-template">
        <code>{setupTemplate}</code>
      </pre>
    </section>
  );
}
