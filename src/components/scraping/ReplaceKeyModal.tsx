"use client";

import { useEffect, useState } from "react";
import type { PublicConnection, TestConnectionResponse } from "@/lib/scraping/types";
import { ScrapingIcon } from "./icons";

export function ReplaceKeyModal({
  open,
  connection,
  onClose,
  onSaved,
}: {
  open: boolean;
  connection: PublicConnection;
  onClose: () => void;
  onSaved: (connection: PublicConnection) => void;
}) {
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<TestConnectionResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setToken("");
      setShowToken(false);
      setTesting(false);
      setSaving(false);
      setTestResult(null);
      setError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, saving]);

  if (!open) return null;

  async function handleTest() {
    const trimmed = token.trim();
    if (!trimmed) {
      setError("Paste an Apify API token first.");
      return;
    }
    setTesting(true);
    setError(null);
    setTestResult(null);
    try {
      const res = await fetch("/api/scraping/apify/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as TestConnectionResponse & { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Could not test the token");
        return;
      }
      setTestResult(data);
    } catch {
      setError("Could not reach the server to test the token.");
    } finally {
      setTesting(false);
    }
  }

  async function handleSave() {
    const trimmed = token.trim();
    if (!trimmed) {
      setError("Paste an Apify API token first.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/scraping/connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        connection?: PublicConnection;
        error?: string;
      };
      if (!res.ok || !data.connection) {
        setError(data.error ?? "Could not save the key");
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
        id="replace-key-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Replace Apify API key"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <h2 className="modal-title">Replace Apify API key</h2>
            <div className="modal-sub">
              Current key {connection.maskedKey}. The new token is encrypted at rest with AES-256-GCM
              and only decrypted inside the worker when a run starts.
            </div>
          </div>
          <button className="close-x" aria-label="Close" onClick={onClose} disabled={saving}>
            <ScrapingIcon name="x" size={16} />
          </button>
        </div>
        <div className="modal-body">
          <div className="field-block">
            <label htmlFor="replace-key-input">Apify API token</label>
            <div className="ob-input-wrap">
              <input
                id="replace-key-input"
                className="ob-input"
                type={showToken ? "text" : "password"}
                value={token}
                onChange={(e) => {
                  setToken(e.target.value);
                  setTestResult(null);
                  setError(null);
                }}
                placeholder="apify_api_…"
                autoComplete="off"
                spellCheck={false}
              />
              <div className="ob-input-trail">
                <button
                  type="button"
                  className="ob-mini-btn"
                  onClick={() => setShowToken((v) => !v)}
                  aria-label={showToken ? "Hide token" : "Show token"}
                >
                  {showToken ? "Hide" : "Show"}
                </button>
              </div>
            </div>
            <div className="ob-help">
              Apify Console → Settings → API &amp; Integrations → Personal API token. Demo mode:
              any token starting with <b>apify_api_demo_</b> works offline (no network call).
            </div>
            <div className="ob-connect-row">
              <button
                type="button"
                className="btn sm dark"
                onClick={() => void handleTest()}
                disabled={testing || saving || !token.trim()}
                id="replace-key-test"
              >
                <ScrapingIcon name={testing ? "spinner" : "shield"} size={14} />
                {testing ? "Testing…" : "Test connection"}
              </button>
              <span className="ob-help" style={{ margin: 0 }}>
                Checks the token server-side before saving when not in demo mode.
              </span>
            </div>
            {testResult ? (
              testResult.ok ? (
                <div className="ob-result ok" id="replace-key-result">
                  <span className="ob-result-ico">
                    <ScrapingIcon name="check" size={16} />
                  </span>
                  <div>
                    <div className="ob-result-title">
                      Connected · {testResult.username ?? "apify"}
                      {testResult.plan ? ` · ${testResult.plan}` : ""}
                    </div>
                    <div className="ob-result-sub">
                      Key ••••••••{testResult.last4 ?? ""} verified. Save to store it encrypted on this
                      instance.
                    </div>
                  </div>
                </div>
              ) : (
                <div className="ob-result err" id="replace-key-result" role="alert">
                  <span className="ob-result-ico" style={{ background: "rgba(226,110,100,.16)", color: "#f3b3ac" }}>
                    <ScrapingIcon name="alert" size={16} />
                  </span>
                  <div>{testResult.error ?? "Apify rejected the token"}</div>
                </div>
              )
            ) : null}
            {error ? (
              <div className="validation" role="alert">
                <ScrapingIcon name="alert" size={13} />
                {error}
              </div>
            ) : null}
          </div>
          <div className="ob-note-box">
            <ScrapingIcon name="lock" size={16} />
            <div>
              <b style={{ color: "rgba(255,255,255,.76)", fontWeight: 500 }}>Never returned again.</b>{" "}
              The API and UI only expose the masked key and last 4 characters. Tokens are encrypted
              with AAD bound to workspace, connection and provider.
            </div>
          </div>
        </div>
        <div className="modal-foot">
          <span className="modal-sub" style={{ margin: 0 }}>
            Stored per workspace · replaces the previous key
          </span>
          <div className="mf-right">
            <button className="btn sm ghost" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button
              className="btn sm primary"
              onClick={() => void handleSave()}
              disabled={saving || !token.trim()}
              id="replace-key-save"
            >
              {saving ? "Saving…" : "Save key"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
