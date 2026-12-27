"use client";

import { useEffect, useState } from "react";
import type { ApifyTestResponse, PublicSettingsConnection } from "@/server/settings/types";
import type { PublicApifyAccount } from "@/server/scraping/apify-accounts";
import { ApifyAccountsManager } from "@/components/apify/ApifyAccountsManager";
import { CardHead } from "./CardHead";
import { ReplaceKeyModal } from "./ReplaceKeyModal";
import { SettingsIcon } from "./icons";
import { connectionPill, formatUsd } from "./helpers";

export function ApifyCard({
  connection,
  accounts,
  apify,
  onConnectionChange,
  onAccountsChange,
  notify,
}: {
  connection: PublicSettingsConnection;
  accounts: PublicApifyAccount[];
  apify: { spendUsd: number; capUsd: number; percent: number };
  onConnectionChange: (connection: PublicSettingsConnection) => void;
  onAccountsChange: (accounts: PublicApifyAccount[]) => void;
  notify: (message: string, tone?: "ok" | "error") => void;
}) {
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ApifyTestResponse | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [capDraft, setCapDraft] = useState<number>(connection.budgetCapUsd);
  const [capSaving, setCapSaving] = useState(false);
  const [capError, setCapError] = useState<string | null>(null);
  const [replaceOpen, setReplaceOpen] = useState(false);

  useEffect(() => {
    setCapDraft(connection.budgetCapUsd);
  }, [connection.budgetCapUsd]);

  const pill = connectionPill(connection.status);
  const capValid = Number.isFinite(capDraft) && capDraft >= 1 && capDraft <= 100;
  const capDirty = capValid && Math.abs(capDraft - connection.budgetCapUsd) > 0.0001;
  const displayCap = Number.isFinite(apify.capUsd) ? apify.capUsd : connection.budgetCapUsd;
  const usedPercent =
    displayCap > 0 ? Math.min(100, Math.round((apify.spendUsd / displayCap) * 100)) : 0;

  async function handleTestStored() {
    setTesting(true);
    setTestResult(null);
    setTestError(null);
    try {
      const res = await fetch("/api/settings/apify/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await res.json().catch(() => ({}))) as ApifyTestResponse & { error?: string };
      if (!res.ok) {
        const message = data.error ?? "Could not test the connection.";
        setTestError(message);
        notify(message, "error");
        return;
      }
      setTestResult(data);
      if (data.connection) onConnectionChange(data.connection);
      if (data.ok) {
        notify(
          `Apify connection verified${data.username ? ` · ${data.username}` : ""}${
            data.demo ? " (demo)" : ""
          }`,
        );
      } else {
        notify(data.error ?? "Apify connection test failed.", "error");
      }
    } catch {
      setTestError("Could not reach the server to test the connection.");
      notify("Could not reach the server to test the connection.", "error");
    } finally {
      setTesting(false);
    }
  }

  async function handleSaveCap(event: React.FormEvent) {
    event.preventDefault();
    if (!capValid) {
      setCapError("Budget cap must be between $1 and $100.");
      return;
    }
    setCapSaving(true);
    setCapError(null);
    try {
      const res = await fetch("/api/settings/apify/connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ budgetCapUsd: capDraft }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        connection?: PublicSettingsConnection;
        error?: string;
      };
      if (!res.ok || !data.connection) {
        const message = data.error ?? "Could not update the budget cap.";
        setCapError(message);
        notify(message, "error");
        return;
      }
      onConnectionChange(data.connection);
      setCapDraft(data.connection.budgetCapUsd);
      notify(`Monthly budget cap set to ${formatUsd(data.connection.budgetCapUsd)}`);
    } catch {
      const message = "Could not reach the server to update the budget cap.";
      setCapError(message);
      notify(message, "error");
    } finally {
      setCapSaving(false);
    }
  }

  function adjustCap(delta: number) {
    setCapDraft((current) => {
      const base = Number.isFinite(current) ? current : connection.budgetCapUsd;
      return Math.min(100, Math.max(1, Math.round(base + delta)));
    });
    setCapError(null);
  }

  return (
    <section className="settings-card" id="set-apify">
      <CardHead
        icon="key"
        title="Apify connection & budget"
        aside={<span className={pill.className}>{pill.label}</span>}
      />
      <p className="sc-sub">
        Your workspace&apos;s own Apify accounts. Keys are encrypted at rest and only decrypted in
        the worker when a run starts. Multiple accounts rotate automatically on budget, quota,
        auth or rate-limit failures.
      </p>

      <div className="key-line">
        <SettingsIcon name="lock" size={13} />
        <span>{connection.maskedKey}</span>
        <span className="last4">
          {connection.status === "demo"
            ? "demo key"
            : connection.hasKey
              ? "encrypted"
              : "no key stored"}
        </span>
        <span className="spacer" />
        <button
          type="button"
          className="btn xs dark"
          id="settings-test-apify-btn"
          onClick={() => void handleTestStored()}
          disabled={testing}
        >
          {testing ? "Testing…" : "Test"}
        </button>
        <button
          type="button"
          className="btn xs dark"
          id="settings-replace-key-btn"
          onClick={() => setReplaceOpen(true)}
        >
          Replace key
        </button>
      </div>

      {testResult ? (
        testResult.ok ? (
          <div className="ob-result ok" id="settings-apify-result" style={{ marginTop: 10 }}>
            <span className="ob-result-ico">
              <SettingsIcon name="check" size={16} />
            </span>
            <div>
              <div className="ob-result-title">
                Connected · {testResult.username ?? "apify"}
                {testResult.plan ? ` · ${testResult.plan}` : ""}
              </div>
              <div className="ob-result-sub">
                Key {connection.maskedKey} verified
                {testResult.demo ? " · demo mode (mocked, no network)" : ""}.
              </div>
            </div>
          </div>
        ) : (
          <div className="ob-result err" id="settings-apify-result" role="alert" style={{ marginTop: 10 }}>
            <span
              className="ob-result-ico"
              style={{ background: "rgba(226,110,100,.16)", color: "#f3b3ac" }}
            >
              <SettingsIcon name="alert" size={16} />
            </span>
            <div>{testResult.error ?? "Apify rejected the token."}</div>
          </div>
        )
      ) : null}
      {testError ? (
        <div className="validation" role="alert">
          <SettingsIcon name="alert" size={13} />
          {testError}
        </div>
      ) : null}

      <form className="form-row" onSubmit={(event) => void handleSaveCap(event)}>
        <div>
          <div className="form-label">Monthly budget cap</div>
          <div className="form-help">
            Stop running new scrapes when the cap is reached.
            <div className="usage-bar" style={{ maxWidth: 360 }}>
              <div className="usage-fill" style={{ width: `${usedPercent}%` }} />
            </div>
            <div style={{ fontSize: 12.5, color: "#8f949e" }}>
              {formatUsd(apify.spendUsd)} of {formatUsd(displayCap)} used this month
            </div>
          </div>
        </div>
        <div className="form-control">
          <div className="stepper" style={{ height: 36 }}>
            <button
              type="button"
              aria-label="Decrease budget cap"
              onClick={() => adjustCap(-1)}
            >
              −
            </button>
            <input
              aria-label="Monthly budget cap in dollars"
              className="cap-number"
              type="number"
              min={1}
              max={100}
              step={1}
              value={Number.isFinite(capDraft) ? capDraft : ""}
              onChange={(event) => {
                const value = event.target.value === "" ? NaN : Number(event.target.value);
                setCapDraft(value);
                setCapError(null);
              }}
            />
            <button
              type="button"
              aria-label="Increase budget cap"
              onClick={() => adjustCap(1)}
            >
              +
            </button>
          </div>
          <button
            type="submit"
            className="btn xs dark"
            id="settings-save-budget-cap"
            disabled={!capDirty || capSaving}
          >
            {capSaving ? "Saving…" : "Save cap"}
          </button>
        </div>
      </form>
      {capError ? (
        <div className="validation" role="alert">
          <SettingsIcon name="alert" size={13} />
          {capError}
        </div>
      ) : null}

      <div className="form-row">
        <div>
          <div className="form-label">Stop scraping at cap</div>
          <div className="form-help">
            Always on. New runs are blocked once monthly usage reaches the cap; in-flight runs settle
            normally. Holds are reserved under a DB lock and settled from Apify&apos;s reported
            usageTotalUsd.
          </div>
        </div>
        <div className="form-control">
          <span className="pill green">Enforced</span>
        </div>
      </div>

      <div className="form-row">
        <div>
          <div className="form-label">Key storage</div>
          <div className="form-help">
            AES-256-GCM under a key derived from <code>OPENEDEN_MASTER_KEY</code>. AAD binds the
            secret to workspace | connection | provider. UI and API responses only ever return the
            masked last four characters.
          </div>
        </div>
        <div className="form-control">
          <span className="pill gray">{connection.hasKey ? "Encrypted" : "No key"}</span>
        </div>
      </div>

      <ApifyAccountsManager
        accounts={accounts}
        onAccountsChange={onAccountsChange}
        notify={notify}
        idPrefix="settings-apify-accounts"
      />

      <ReplaceKeyModal
        open={replaceOpen}
        connection={connection}
        onClose={() => setReplaceOpen(false)}
        onSaved={(next) => {
          setReplaceOpen(false);
          setTestResult(null);
          setTestError(null);
          onConnectionChange(next);
          notify("Apify key replaced · encrypted at rest");
        }}
      />
    </section>
  );
}
