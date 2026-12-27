"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  API_TOKEN_SCOPES,
  API_TOKEN_SCOPE_DESCRIPTIONS,
  API_TOKEN_SCOPE_LABELS,
  type ApiTokenScope,
} from "@/lib/mcp/scopes";
import { CardHead } from "./CardHead";
import { SettingsIcon } from "./icons";

interface ApiTokenView {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiTokenScope[];
  lastUsedAt: string | null;
  revokedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  status: "active" | "revoked" | "expired";
}

interface CreatedTokenResponse {
  ok?: boolean;
  token?: ApiTokenView;
  plaintext?: string;
  plaintextToken?: string;
  error?: string;
}

function formatStamp(iso: string | null): string {
  if (!iso) return "Never";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "—";
  return date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "UTC",
  });
}

function statusLabel(token: ApiTokenView): string {
  if (token.revokedAt || token.status === "revoked") return "Revoked";
  if (token.status === "expired") return "Expired";
  return "Active";
}

function statusClass(token: ApiTokenView): string {
  if (token.revokedAt || token.status === "revoked") return "pill gray";
  if (token.status === "expired") return "pill amber";
  return "pill green";
}

export function ApiMcpCard({
  notify,
}: {
  notify: (message: string, tone?: "ok" | "error") => void;
}) {
  const [tokens, setTokens] = useState<ApiTokenView[]>([]);
  const [loadingTokens, setLoadingTokens] = useState(true);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<ApiTokenScope[]>(["read"]);
  const [expiresAt, setExpiresAt] = useState("");
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [plaintext, setPlaintext] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    if (typeof window !== "undefined") setOrigin(window.location.origin);
  }, []);

  const loadTokens = useCallback(async () => {
    try {
      const res = await fetch("/api/settings/tokens", { cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as {
        tokens?: ApiTokenView[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "Could not load API tokens.");
      setTokens(Array.isArray(data.tokens) ? data.tokens : []);
    } catch (error) {
      notify(
        error instanceof Error && error.message ? error.message : "Could not load API tokens.",
        "error",
      );
    } finally {
      setLoadingTokens(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadTokens();
  }, [loadTokens]);

  function toggleScope(scope: ApiTokenScope) {
    setScopes((current) =>
      current.includes(scope)
        ? current.filter((item) => item !== scope)
        : API_TOKEN_SCOPES.filter((item) => item === scope || current.includes(item)),
    );
  }

  async function copyText(value: string, key: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setTimeout(() => setCopied((current) => (current === key ? null : current)), 1800);
    } catch {
      notify("Could not copy to clipboard. Select the text and copy it manually.", "error");
    }
  }

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    if (creating) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setFormError("Token name is required.");
      return;
    }
    if (scopes.length === 0) {
      setFormError("Select at least one scope.");
      return;
    }
    let expiresIso: string | null = null;
    if (expiresAt) {
      const parsed = new Date(expiresAt);
      if (!Number.isFinite(parsed.getTime())) {
        setFormError("Enter a valid expiration date or leave it empty.");
        return;
      }
      if (parsed.getTime() <= Date.now()) {
        setFormError("Expiration must be in the future.");
        return;
      }
      expiresIso = parsed.toISOString();
    }
    setCreating(true);
    setFormError(null);
    try {
      const res = await fetch("/api/settings/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed, scopes, expiresAt: expiresIso }),
      });
      const data = (await res.json().catch(() => ({}))) as CreatedTokenResponse;
      if (!res.ok || !data.token || !(data.plaintext ?? data.plaintextToken)) {
        const message = data.error ?? "Could not create API token.";
        setFormError(message);
        notify(message, "error");
        return;
      }
      setTokens((current) => [data.token as ApiTokenView, ...current]);
      setPlaintext((data.plaintext ?? data.plaintextToken) as string);
      setCopied(null);
      setName("");
      setExpiresAt("");
      notify("API token created — copy it now, it is shown only once.");
    } catch {
      setFormError("Could not reach the server to create the token.");
      notify("Could not reach the server to create the token.", "error");
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(token: ApiTokenView) {
    if (revokingId) return;
    setRevokingId(token.id);
    try {
      const res = await fetch(`/api/settings/tokens/${encodeURIComponent(token.id)}`, {
        method: "DELETE",
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        token?: ApiTokenView;
        error?: string;
      };
      if (!res.ok || !data.token) {
        notify(data.error ?? "Could not revoke API token.", "error");
        return;
      }
      const updated = data.token;
      setTokens((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      notify(`Revoked token ${updated.name}`);
    } catch {
      notify("Could not reach the server to revoke the token.", "error");
    } finally {
      setRevokingId(null);
    }
  }

  const baseUrl = origin || "https://your-openeden-host";
  const snippets = useMemo(
    () => [
      {
        id: "claude-code",
        label: "Claude Code",
        code: `claude mcp add --transport http openeden ${baseUrl}/api/mcp \\\n  --header "Authorization: Bearer oe_pat_..."`,
      },
      {
        id: "openbot",
        label: "OpenBot",
        code: `OPENBOT_MCP_URL=${baseUrl}/api/mcp\nOPENBOT_MCP_HEADERS='{"Authorization":"Bearer oe_pat_..."}'`,
      },
      {
        id: "cursor",
        label: "Cursor (.cursor/mcp.json)",
        code: `{\n  "mcpServers": {\n    "openeden": {\n      "url": "${baseUrl}/api/mcp",\n      "headers": { "Authorization": "Bearer oe_pat_..." }\n    }\n  }\n}`,
      },
      {
        id: "codex",
        label: "Codex (~/.codex/config.toml)",
        code: `[mcp_servers.openeden]\nurl = "${baseUrl}/api/mcp"\nhttp_headers = { Authorization = "Bearer oe_pat_..." }`,
      },
      {
        id: "curl",
        label: "curl",
        code: `curl -sS -X POST ${baseUrl}/api/v1/tools/openeden_status \\\n  -H "Authorization: Bearer oe_pat_..." \\\n  -H "Content-Type: application/json" \\\n  -d '{}'`,
      },
    ],
    [baseUrl],
  );

  return (
    <section className="settings-card" id="set-api-mcp">
      <CardHead
        icon="key"
        title="API & MCP"
        aside={<span className="pill gray">120 req/min / token</span>}
      />
      <p className="sc-sub">
        Create scoped Personal Access Tokens for agents. Works with the stateless MCP server at{" "}
        <code>/api/mcp</code> and the REST mirror at <code>/api/v1/tools</code>.
      </p>

      <form className="api-mcp-form" onSubmit={(event) => void handleCreate(event)}>
        <div className="api-mcp-row">
          <div className="api-mcp-field">
            <label className="form-label" htmlFor="api-mcp-token-name">
              Token name
            </label>
            <input
              id="api-mcp-token-name"
              className="input"
              value={name}
              maxLength={80}
              placeholder="e.g. Claude Code · research agent"
              onChange={(event) => {
                setName(event.target.value);
                setFormError(null);
              }}
              disabled={creating}
            />
          </div>
          <div className="api-mcp-field api-mcp-expiry-field">
            <label className="form-label" htmlFor="api-mcp-token-expiry">
              Expires (optional)
            </label>
            <input
              id="api-mcp-token-expiry"
              className="input"
              type="datetime-local"
              value={expiresAt}
              onChange={(event) => {
                setExpiresAt(event.target.value);
                setFormError(null);
              }}
              disabled={creating}
            />
          </div>
        </div>

        <div>
          <div className="form-label">Scopes</div>
          <div className="api-mcp-scopes" role="group" aria-label="API token scopes">
            {API_TOKEN_SCOPES.map((scope) => {
              const checked = scopes.includes(scope);
              return (
                <label
                  key={scope}
                  className={`api-mcp-scope ${checked ? "checked" : ""}`.trim()}
                >
                  <input
                    type="checkbox"
                    name={`scope-${scope}`}
                    value={scope}
                    checked={checked}
                    onChange={() => {
                      toggleScope(scope);
                      setFormError(null);
                    }}
                    disabled={creating}
                  />
                  <span>
                    <strong>{API_TOKEN_SCOPE_LABELS[scope]}</strong>
                    <span>{API_TOKEN_SCOPE_DESCRIPTIONS[scope]}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </div>

        {formError ? (
          <div className="validation" role="alert">
            <SettingsIcon name="alert" size={13} />
            {formError}
          </div>
        ) : null}

        <div className="api-mcp-actions">
          <button
            type="submit"
            className="btn sm primary"
            id="api-mcp-create-token"
            disabled={creating}
          >
            <SettingsIcon name="plus" size={14} />
            {creating ? "Creating…" : "Create token"}
          </button>
          <span className="form-help">
            Tokens start with <code>oe_pat_</code> and are stored as SHA-256 hashes only.
          </span>
        </div>
      </form>

      {plaintext ? (
        <div className="api-mcp-secret" role="status" aria-live="polite">
          <div className="api-mcp-secret-head">
            <strong>Copy your new token now</strong>
            <span className="pill amber">Shown once</span>
          </div>
          <p className="api-mcp-warning">
            This plaintext token cannot be viewed again. Store it in your agent or password
            manager now.
          </p>
          <div className="api-mcp-secret-row">
            <code className="api-mcp-secret-value" id="api-mcp-new-token">
              {plaintext}
            </code>
            <button
              type="button"
              className="btn sm dark"
              onClick={() => void copyText(plaintext, "new-token")}
            >
              {copied === "new-token" ? "Copied" : "Copy token"}
            </button>
            <button
              type="button"
              className="btn sm ghost"
              onClick={() => {
                setPlaintext(null);
                setCopied(null);
              }}
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      <div className="api-mcp-section-head">
        <h3>Active tokens</h3>
        <span className="form-help">{tokens.length} token{tokens.length === 1 ? "" : "s"}</span>
      </div>

      {loadingTokens ? (
        <div className="api-mcp-empty">Loading tokens…</div>
      ) : tokens.length === 0 ? (
        <div className="api-mcp-empty">
          No API tokens yet. Create one above to connect an agent.
        </div>
      ) : (
        <div className="api-mcp-token-list">
          {tokens.map((token) => {
            const revoked = Boolean(token.revokedAt) || token.status === "revoked";
            return (
              <div key={token.id} className="api-mcp-token-row">
                <div className="api-mcp-token-main">
                  <div className="api-mcp-token-title">
                    <strong>{token.name}</strong>
                    <code>{token.prefix}…</code>
                    <span className={statusClass(token)}>{statusLabel(token)}</span>
                  </div>
                  <div className="api-mcp-token-meta">
                    <span>Created {formatStamp(token.createdAt)}</span>
                    <span>Last used {formatStamp(token.lastUsedAt)}</span>
                    {token.expiresAt ? <span>Expires {formatStamp(token.expiresAt)}</span> : null}
                  </div>
                  <div className="api-mcp-token-scopes">
                    {token.scopes.map((scope) => (
                      <span key={scope} className="pill gray">
                        {scope}
                      </span>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn xs danger"
                  disabled={revoked || revokingId === token.id}
                  onClick={() => void handleRevoke(token)}
                >
                  {revokingId === token.id ? "Revoking…" : revoked ? "Revoked" : "Revoke"}
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div className="api-mcp-section-head">
        <h3>Connect a client</h3>
        <div className="api-mcp-doc-links">
          <a href="/api/mcp/skill.md" target="_blank" rel="noreferrer">
            <SettingsIcon name="book" size={13} /> SKILL.md guide
          </a>
          <a href="/api/v1/openapi.json" target="_blank" rel="noreferrer">
            <SettingsIcon name="external" size={13} /> OpenAPI 3.1
          </a>
        </div>
      </div>
      <p className="form-help">
        Replace <code>oe_pat_...</code> with a token you created. Send it as{" "}
        <code>Authorization: Bearer</code> or the <code>x-api-key</code> fallback header.
      </p>
      <div className="api-mcp-snippets">
        {snippets.map((snippet) => (
          <div key={snippet.id} className="api-mcp-snippet">
            <div className="api-mcp-snippet-head">
              <strong>{snippet.label}</strong>
              <button
                type="button"
                className="btn xs ghost"
                onClick={() => void copyText(snippet.code, snippet.id)}
              >
                {copied === snippet.id ? "Copied" : "Copy"}
              </button>
            </div>
            <pre>
              <code>{snippet.code}</code>
            </pre>
          </div>
        ))}
      </div>
    </section>
  );
}
