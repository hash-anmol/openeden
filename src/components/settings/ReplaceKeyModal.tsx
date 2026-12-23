"use client";

import { useEffect, useState } from "react";
import type { ApifyTestResponse, PublicSettingsConnection } from "@/server/settings/types";
import { SettingsIcon } from "./icons";

export function ReplaceKeyModal({
  open,
  connection,
  onClose,
  onSaved,
}: {
  open: boolean;
  connection: PublicSettingsConnection;
  onClose: () => void;
  onSaved: (connection: PublicSettingsConnection) => void;
}) {
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<ApifyTestResponse | null>(null);
  const [testedToken, setTestedToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setToken("");
      setShowToken(false);
      setTesting(false);
      setSaving(false);
      setTestResult(null);
      setTestedToken(null);
      setError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, saving]);

  if (!open) return null;

  const trimmed = token.trim();
  const verified = Boolean(testResult?.ok && testedToken === trimmed && trimmed.length > 0);

  async function handleTest() {
    if (!trimmed) {
      setError("Paste an Apify API token first.");
      return;
    }
    setTesting(true);
    setError(null);
    setTestResult(null);
    setTestedToken(null);
    try {
      const res = await fetch("/api/settings/apify/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as ApifyTestResponse & { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Could not test the token.");
        return;
      }
      setTestResult(data);
      if (data.ok) setTestedToken(trimmed);
    } catch {
      setError("Could not reach the server to test the token.");
    } finally {
      setTesting(false);
    }
  }

  async function handleSave() {
    if (!verified) {
      setError("Test the token before saving it.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/settings/apify/connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        connection?: PublicSettingsConnection;
        error?: string;
      };
      if (!res.ok || !data.connection) {
        setError(data.error ?? "Could not save the key.");
        return;
      }
      onSaved(data.connection);
    } catch {
      setError("Could not reach the server to save the key.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="overlay" onClick={() => !saving && onClose()}>
      <div
        className="modal medium"
        id="settings-replace-key-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Replace Apify API key"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <h2 className="modal-title">Replace Apify API key</h2>
            <div className="modal-sub">
              Current key {connection.maskedKey}. The new token is tested first, then encrypted at
              rest with AES-256-GCM and never shown again.
            </div>
          </div>
          <button
            type="button"
            className="close-x"
            aria-label="Close"
            onClick={onClose}
            disabled={saving}
          >
            <SettingsIcon name="x" size={16} />
          </button>
        </div>
        <div className="modal-body">
          <div className="field-block">
            <label htmlFor="settings-replace-key-input">Apify API token</label>
            <div className="ob-input-wrap">
              <input
                id="settings-replace-key-input"
                className="ob-input"
                type={showToken ? "text" : "password"}
                value={token}
                placeholder="apify_api_…"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                onChange={(event) => {
                  setToken(event.target.value);
                  setTestResult(null);
                  setTestedToken(null);
                  setError(null);
                }}
              />
              <div className="ob-input-trail">
                <button
                  type="button"
                  className="ob-mini-btn"
                  aria-label={showToken ? "Hide token" : "Show token"}
                  aria-pressed={showToken}
                  onClick={() => setShowToken((current) => !current)}
                >
                  <SettingsIcon name={showToken ? "eyeOff" : "eye"} size={13} />
                  {showToken ? "Hide" : "Show"}
                </button>
              </div>
            </div>
            <div className="ob-help">
              Tokens are validated server-side with Apify&apos;s <code>/users/me</code> endpoint.
              Demo tokens (<code>apify_api_demo_…</code>) and demo-mode workspaces verify offline
              without network calls or spend.
            </div>
          </div>

          {testResult?.ok ? (
            <div className="ob-result ok" id="settings-test-result">
              <span className="ob-result-ico">
                <SettingsIcon name="check" size={16} />
              </span>
              <div>
                <div className="ob-result-title">
                  Connected · {testResult.username ?? "apify"}
                  {testResult.plan ? ` · ${testResult.plan}` : ""}
                </div>
                <div className="ob-result-sub">
                  Key ending {testResult.last4 ?? "—"} verified
                  {testResult.demo ? " · demo mode (mocked, no network)" : ""}.
                </div>
              </div>
            </div>
          ) : null}
          {testResult && !testResult.ok ? (
            <div className="ob-result err" id="settings-test-result" role="alert">
              <span
                className="ob-result-ico"
                style={{ background: "rgba(226,110,100,.16)", color: "#f3b3ac" }}
              >
                <SettingsIcon name="alert" size={16} />
              </span>
              <div>{testResult.error ?? "Apify rejected the token."}</div>
            </div>
          ) : null}
          {error ? (
            <div className="validation" role="alert">
              <SettingsIcon name="alert" size={13} />
              {error}
            </div>
          ) : null}

          <div className="ob-note-box" style={{ marginTop: 14 }}>
            <SettingsIcon name="shield" size={16} />
            <div>
              Encrypted with AES-256-GCM under a key derived from <code>OPENEDEN_MASTER_KEY</code>.
              AAD binds this secret to the workspace, connection and provider. Responses only ever
              include the masked last four characters.
            </div>
          </div>
        </div>
        <div className="modal-foot">
          <span className="modal-sub" style={{ margin: 0 }}>
            {verified ? "Token verified — ready to save" : "Test the token before saving"}
          </span>
          <div className="mf-right">
            <button type="button" className="btn sm ghost" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button
              type="button"
              className="btn sm dark"
              id="settings-test-key-btn"
              onClick={() => void handleTest()}
              disabled={testing || saving || !trimmed}
            >
              {testing ? "Testing…" : "Test connection"}
            </button>
            <button
              type="button"
              className="btn sm primary"
              id="settings-save-key-btn"
              onClick={() => void handleSave()}
              disabled={!verified || saving || testing}
            >
              {saving ? "Saving…" : "Save key"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
