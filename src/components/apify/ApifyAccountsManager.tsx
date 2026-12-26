"use client";

import { useState } from "react";
import type { PublicApifyAccount } from "@/server/scraping/apify-accounts";

type Tone = "ok" | "error";

function statusLabel(account: PublicApifyAccount): string {
  if (!account.enabled || account.status === "disabled") return "Disabled";
  if (account.status === "cooldown") return "Cooldown";
  if (account.status === "exhausted") return "Exhausted";
  if (account.status === "invalid") return "Invalid";
  return account.isDemo ? "Demo · active" : "Active";
}

function statusClass(account: PublicApifyAccount): string {
  if (account.status === "active") return "pill green";
  if (account.status === "cooldown" || account.status === "exhausted") return "pill amber";
  if (account.status === "invalid") return "pill red";
  return "pill gray";
}

function formatCap(value: number | null): string {
  if (value === null) return "No per-account cap";
  return `$${value.toFixed(2)}`;
}

function formatUtc(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export function ApifyAccountsManager({
  accounts,
  onAccountsChange,
  notify,
  idPrefix = "apify-accounts",
}: {
  accounts: PublicApifyAccount[];
  onAccountsChange: (accounts: PublicApifyAccount[]) => void;
  notify: (message: string, tone?: Tone) => void;
  idPrefix?: string;
}) {
  const [labelDraft, setLabelDraft] = useState("");
  const [tokenDraft, setTokenDraft] = useState("");
  const [capDraft, setCapDraft] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [adding, setAdding] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [replaceDraft, setReplaceDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  async function apiCall(
    url: string,
    method: string,
    body?: unknown,
  ): Promise<{ ok: boolean; data: Record<string, unknown>; error?: string }> {
    try {
      const res = await fetch(url, {
        method,
        headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        return { ok: false, data, error: String(data.error ?? "Request failed") };
      }
      return { ok: true, data };
    } catch {
      return { ok: false, data: {}, error: "Could not reach the server." };
    }
  }

  async function handleAdd(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const token = tokenDraft.trim();
    if (!token) {
      setError("Paste an Apify API token first.");
      return;
    }
    let cap: number | null | undefined;
    if (capDraft.trim() !== "") {
      const parsed = Number(capDraft);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        setError("Per-account budget cap must be a positive number or blank to clear.");
        return;
      }
      cap = parsed;
    }
    setAdding(true);
    try {
      const payload: Record<string, unknown> = { token };
      if (labelDraft.trim()) payload.label = labelDraft.trim();
      if (cap !== undefined) payload.budgetCapUsd = cap;
      const result = await apiCall("/api/settings/apify/accounts", "POST", payload);
      if (!result.ok) {
        setError(result.error ?? "Could not add the Apify account.");
        notify(result.error ?? "Could not add the Apify account.", "error");
        return;
      }
      const next = (result.data.accounts as PublicApifyAccount[]) ?? [];
      onAccountsChange(next);
      setLabelDraft("");
      setTokenDraft("");
      setCapDraft("");
      setShowToken(false);
      notify("Apify account added · key encrypted at rest");
    } finally {
      setAdding(false);
    }
  }

  async function handleTest(account: PublicApifyAccount) {
    setBusyId(account.id);
    try {
      const result = await apiCall(
        `/api/settings/apify/accounts/${encodeURIComponent(account.id)}/test`,
        "POST",
        {},
      );
      if (!result.ok) {
        notify(result.error ?? "Apify account test failed.", "error");
        return;
      }
      const next = (result.data.accounts as PublicApifyAccount[]) ?? accounts;
      onAccountsChange(next);
      if (result.data.ok) {
        notify(
          `Account “${account.label}” verified${result.data.username ? ` · ${String(result.data.username)}` : ""}${
            result.data.demo ? " (demo)" : ""
          }`,
        );
      } else {
        notify(String(result.data.error ?? "Apify account test failed."), "error");
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggle(account: PublicApifyAccount) {
    setBusyId(account.id);
    try {
      const nextEnabled = !(account.enabled && account.status !== "disabled");
      const result = await apiCall(
        `/api/settings/apify/accounts/${encodeURIComponent(account.id)}`,
        "PATCH",
        { enabled: nextEnabled },
      );
      if (!result.ok) {
        notify(result.error ?? "Could not update the account.", "error");
        return;
      }
      onAccountsChange((result.data.accounts as PublicApifyAccount[]) ?? accounts);
      notify(nextEnabled ? `Account “${account.label}” enabled` : `Account “${account.label}” disabled`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(account: PublicApifyAccount) {
    setBusyId(account.id);
    try {
      const result = await apiCall(
        `/api/settings/apify/accounts/${encodeURIComponent(account.id)}`,
        "DELETE",
      );
      if (!result.ok) {
        notify(result.error ?? "Could not delete the account.", "error");
        return;
      }
      onAccountsChange((result.data.accounts as PublicApifyAccount[]) ?? []);
      notify(`Account “${account.label}” deleted`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleReorder(account: PublicApifyAccount, delta: -1 | 1) {
    const index = accounts.findIndex((entry) => entry.id === account.id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= accounts.length) return;
    const ordered = [...accounts];
    [ordered[index], ordered[target]] = [ordered[target], ordered[index]];
    setBusyId(account.id);
    try {
      const result = await apiCall("/api/settings/apify/accounts/order", "POST", {
        accountIds: ordered.map((entry) => entry.id),
      });
      if (!result.ok) {
        notify(result.error ?? "Could not reorder accounts.", "error");
        return;
      }
      onAccountsChange((result.data.accounts as PublicApifyAccount[]) ?? ordered);
      notify(`Account “${account.label}” priority updated`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveDetails(account: PublicApifyAccount, patch: Record<string, unknown>) {
    setBusyId(account.id);
    try {
      const result = await apiCall(
        `/api/settings/apify/accounts/${encodeURIComponent(account.id)}`,
        "PATCH",
        patch,
      );
      if (!result.ok) {
        notify(result.error ?? "Could not update the account.", "error");
        return;
      }
      onAccountsChange((result.data.accounts as PublicApifyAccount[]) ?? accounts);
      notify(`Account “${account.label}” updated`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleReplaceKey(account: PublicApifyAccount) {
    const token = (replaceDraft[account.id] ?? "").trim();
    if (!token) {
      notify("Paste a new Apify API token first.", "error");
      return;
    }
    setBusyId(account.id);
    try {
      const result = await apiCall(
        `/api/settings/apify/accounts/${encodeURIComponent(account.id)}/key`,
        "POST",
        { token },
      );
      if (!result.ok) {
        notify(result.error ?? "Could not replace the key.", "error");
        return;
      }
      onAccountsChange((result.data.accounts as PublicApifyAccount[]) ?? accounts);
      setReplaceDraft((current) => ({ ...current, [account.id]: "" }));
      notify(`Key replaced for “${account.label}” · encrypted at rest`);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div id={`${idPrefix}-manager`} style={{ display: "grid", gap: 12, marginTop: 14 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <div className="form-label" style={{ margin: 0 }}>
          Apify accounts · failover rotation
        </div>
        <span className="pill gray">{accounts.length} account{accounts.length === 1 ? "" : "s"}</span>
      </div>
      <div style={{ fontSize: 12.5, opacity: 0.72 }}>
        Priority order is deterministic: fastest failover is account #1, then #2, and so on. Each
        run holds and settles budget against the account that ran it; in-flight runs stay pinned to
        their starting account.
      </div>

      {accounts.length ? (
        <div style={{ display: "grid", gap: 10 }}>
          {accounts.map((account, index) => {
            const used = account.usedUsd ?? account.usageUsd ?? 0;
            const cap = account.budgetCapUsd;
            const pct = cap && cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 0;
            const enabled = account.enabled && account.status !== "disabled";
            const busy = busyId === account.id;
            return (
              <AccountRow
                key={account.id}
                account={account}
                index={index}
                total={accounts.length}
                used={used}
                cap={cap}
                pct={pct}
                enabled={enabled}
                busy={busy}
                idPrefix={idPrefix}
                replaceDraft={replaceDraft[account.id] ?? ""}
                onReplaceDraft={(value) =>
                  setReplaceDraft((current) => ({ ...current, [account.id]: value }))
                }
                onReplaceKey={() => void handleReplaceKey(account)}
                onTest={() => void handleTest(account)}
                onToggle={() => void handleToggle(account)}
                onDelete={() => void handleDelete(account)}
                onMove={(delta) => void handleReorder(account, delta)}
                onSaveDetails={(patch) => void handleSaveDetails(account, patch)}
              />
            );
          })}
        </div>
      ) : (
        <div className="rail-note" style={{ borderTop: "none", paddingTop: 0 }}>
          No Apify accounts connected yet. Add your first key below — it stays encrypted at rest and
          only masked last-4 characters are ever returned.
        </div>
      )}

      <form
        onSubmit={(event) => void handleAdd(event)}
        aria-label="Add Apify account"
        style={{
          display: "grid",
          gap: 8,
          padding: 12,
          border: "1px solid rgba(255,255,255,.09)",
          borderRadius: 10,
        }}
      >
        <div className="form-label" style={{ margin: 0 }}>
          Add account
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <label style={{ flex: "1 1 150px", fontSize: 12 }}>
            <span style={{ display: "block", marginBottom: 4 }}>Nickname</span>
            <input
              aria-label="Account nickname"
              className="ob-input"
              type="text"
              maxLength={80}
              placeholder="e.g. Apify team account"
              value={labelDraft}
              onChange={(event) => setLabelDraft(event.target.value)}
            />
          </label>
          <label style={{ flex: "1 1 170px", fontSize: 12 }}>
            <span style={{ display: "block", marginBottom: 4 }}>Optional budget cap (USD)</span>
            <input
              aria-label="Optional per-account budget cap in dollars"
              className="ob-input"
              type="number"
              min={0.01}
              step={0.01}
              placeholder="No cap"
              value={capDraft}
              onChange={(event) => setCapDraft(event.target.value)}
            />
          </label>
        </div>
        <label style={{ fontSize: 12 }}>
          <span style={{ display: "block", marginBottom: 4 }}>Apify API token</span>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              aria-label="New Apify API token"
              className="ob-input"
              type={showToken ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              placeholder="apify_api_…"
              maxLength={500}
              value={tokenDraft}
              onChange={(event) => setTokenDraft(event.target.value)}
            />
            <button
              type="button"
              className="btn xs dark"
              aria-label={showToken ? "Hide token" : "Show token"}
              onClick={() => setShowToken((value) => !value)}
            >
              {showToken ? "Hide" : "Show"}
            </button>
          </div>
        </label>
        {error ? (
          <div className="validation" role="alert">
            {error}
          </div>
        ) : null}
        <div>
          <button
            type="submit"
            className="btn sm primary"
            disabled={adding || !tokenDraft.trim()}
            id={`${idPrefix}-add-submit`}
          >
            {adding ? "Adding…" : "Add account"}
          </button>
        </div>
      </form>
    </div>
  );
}

function AccountRow({
  account,
  index,
  total,
  used,
  cap,
  pct,
  enabled,
  busy,
  idPrefix,
  replaceDraft,
  onReplaceDraft,
  onReplaceKey,
  onTest,
  onToggle,
  onDelete,
  onMove,
  onSaveDetails,
}: {
  account: PublicApifyAccount;
  index: number;
  total: number;
  used: number;
  cap: number | null;
  pct: number;
  enabled: boolean;
  busy: boolean;
  idPrefix: string;
  replaceDraft: string;
  onReplaceDraft: (value: string) => void;
  onReplaceKey: () => void;
  onTest: () => void;
  onToggle: () => void;
  onDelete: () => void;
  onMove: (delta: -1 | 1) => void;
  onSaveDetails: (patch: Record<string, unknown>) => void;
}) {
  const [label, setLabel] = useState(account.label);
  const [capValue, setCapValue] = useState(cap === null ? "" : String(cap));
  const [replaceOpen, setReplaceOpen] = useState(false);

  const detailsDirty =
    label.trim() !== account.label ||
    (capValue.trim() === "" ? cap !== null : Number(capValue) !== cap);

  return (
    <article
      aria-label={`Apify account ${account.priority} ${account.label}`}
      style={{
        display: "grid",
        gap: 8,
        padding: 12,
        border: "1px solid rgba(255,255,255,.09)",
        borderRadius: 10,
        opacity: enabled ? 1 : 0.72,
      }}
    >
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <span className="pill gray">Priority #{index + 1}</span>
        <strong style={{ fontSize: 13 }}>{account.label}</strong>
        <span className={statusClass(account)}>{statusLabel(account)}</span>
        <span style={{ fontFamily: "monospace", fontSize: 12, opacity: 0.75 }}>
          {account.maskedKey}
        </span>
        {account.isPrimary ? <span className="pill blue">Primary</span> : null}
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="btn xs dark"
          aria-label={`Move ${account.label} up`}
          disabled={busy || index === 0}
          onClick={() => onMove(-1)}
        >
          ↑
        </button>
        <button
          type="button"
          className="btn xs dark"
          aria-label={`Move ${account.label} down`}
          disabled={busy || index === total - 1}
          onClick={() => onMove(1)}
        >
          ↓
        </button>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <div style={{ flex: "1 1 240px" }}>
          <div className="usage-bar" style={{ maxWidth: 360 }}>
            <div
              className="usage-fill"
              style={{ width: `${cap === null ? Math.min(100, Math.max(4, pct || 4)) : pct}%` }}
            />
          </div>
          <div style={{ fontSize: 12, opacity: 0.72, marginTop: 4 }}>
            ${used.toFixed(2)} of {formatCap(cap)} used this month
            {cap !== null ? ` · $${Math.max(0, cap - used).toFixed(2)} remaining` : ""}
          </div>
        </div>
        <button
          type="button"
          className="btn xs dark"
          aria-label={`Test ${account.label}`}
          disabled={busy}
          onClick={onTest}
        >
          {busy ? "Working…" : "Test"}
        </button>
        <button
          type="button"
          className="btn xs dark"
          aria-label={`${enabled ? "Disable" : "Enable"} ${account.label}`}
          aria-pressed={enabled}
          disabled={busy}
          onClick={onToggle}
        >
          {enabled ? "Disable" : "Enable"}
        </button>
        <button
          type="button"
          className="btn xs dark"
          aria-label={`Replace key for ${account.label}`}
          disabled={busy}
          onClick={() => setReplaceOpen((value) => !value)}
        >
          Replace key
        </button>
        <button
          type="button"
          className="btn xs dark"
          aria-label={`Delete ${account.label}`}
          disabled={busy}
          onClick={onDelete}
        >
          Delete
        </button>
      </div>

      {account.cooldownUntil || account.lastError ? (
        <div style={{ fontSize: 12, color: "#f3b3ac" }}>
          {account.cooldownUntil ? `Cooldown until ${formatUtc(account.cooldownUntil)}. ` : ""}
          {account.lastError ? `Last error: ${account.lastError}` : ""}
        </div>
      ) : null}
      {account.testedAt ? (
        <div style={{ fontSize: 11.5, opacity: 0.58 }}>Last tested {formatUtc(account.testedAt)}</div>
      ) : null}

      <details>
        <summary style={{ cursor: "pointer", fontSize: 12 }}>Edit nickname & budget cap</summary>
        <form
          style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8, alignItems: "end" }}
          onSubmit={(event) => {
            event.preventDefault();
            const patch: Record<string, unknown> = {};
            if (label.trim() && label.trim() !== account.label) patch.label = label.trim();
            if (
              capValue.trim() === ""
                ? cap !== null
                : Number.isFinite(Number(capValue)) && Number(capValue) !== cap
            ) {
              patch.budgetCapUsd = capValue.trim() === "" ? null : Number(capValue);
            }
            if (Object.keys(patch).length === 0) return;
            onSaveDetails(patch);
          }}
        >
          <label style={{ fontSize: 12, flex: "1 1 160px" }}>
            <span style={{ display: "block", marginBottom: 4 }}>Nickname</span>
            <input
              aria-label={`Nickname for ${account.label}`}
              className="ob-input"
              type="text"
              maxLength={80}
              value={label}
              onChange={(event) => setLabel(event.target.value)}
            />
          </label>
          <label style={{ fontSize: 12, flex: "1 1 140px" }}>
            <span style={{ display: "block", marginBottom: 4 }}>Budget cap (USD, optional)</span>
            <input
              aria-label={`Budget cap for ${account.label}`}
              className="ob-input"
              type="number"
              min={0.01}
              step={0.01}
              placeholder="No cap"
              value={capValue}
              onChange={(event) => setCapValue(event.target.value)}
            />
          </label>
          <button type="submit" className="btn xs dark" disabled={busy || !detailsDirty}>
            Save account
          </button>
        </form>
      </details>

      {replaceOpen ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <input
            aria-label={`New API token for ${account.label}`}
            className="ob-input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="New apify_api_… token"
            maxLength={500}
            value={replaceDraft}
            onChange={(event) => onReplaceDraft(event.target.value)}
          />
          <button
            type="button"
            className="btn xs primary"
            disabled={busy || !replaceDraft.trim()}
            onClick={onReplaceKey}
            id={`${idPrefix}-replace-${account.id}`}
          >
            Save new key
          </button>
        </div>
      ) : null}
    </article>
  );
}
