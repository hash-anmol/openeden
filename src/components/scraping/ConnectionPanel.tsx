"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type {
  PlatformCard,
  PublicConnection,
  TestConnectionResponse,
} from "@/lib/scraping/types";
import { formatUsd } from "@/lib/scraping/format";
import { ScrapingIcon } from "./icons";
import { ReplaceKeyModal } from "./ReplaceKeyModal";
import type { PublicApifyAccount } from "@/server/scraping/apify-accounts";
import { ApifyAccountsManager } from "@/components/apify/ApifyAccountsManager";

function connectionPill(connection: PublicConnection): { className: string; label: string } {
  if (connection.status === "connected") {
    return { className: "pill green", label: "Connected · encrypted" };
  }
  if (connection.status === "demo") return { className: "pill green", label: "Demo key" };
  if (connection.status === "invalid") return { className: "pill amber", label: "Invalid key" };
  if (connection.status === "cooldown") return { className: "pill amber", label: "Cooling down" };
  if (connection.status === "exhausted") return { className: "pill amber", label: "Budget exhausted" };
  if (connection.status === "disabled") return { className: "pill gray", label: "Disabled" };
  if (connection.status === "active") return { className: "pill green", label: "Connected · encrypted" };
  return { className: "pill gray", label: connection.status || "Not connected" };
}

export function ConnectionPanel({
  connection,
  accounts,
  platforms,
  spendUsd,
  onChange,
  onAccountsChange,
  notify,
}: {
  connection: PublicConnection;
  accounts: PublicApifyAccount[];
  platforms: PlatformCard[];
  spendUsd: number;
  onChange: (next: PublicConnection) => void;
  onAccountsChange: (accounts: PublicApifyAccount[]) => void;
  notify: (message: string, tone?: "ok" | "error") => void;
}) {
  const router = useRouter();
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestConnectionResponse | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [capDraft, setCapDraft] = useState<number>(connection.budgetCapUsd);
  const [capSaving, setCapSaving] = useState(false);
  const [capError, setCapError] = useState<string | null>(null);
  const [replaceOpen, setReplaceOpen] = useState(false);

  useEffect(() => {
    setCapDraft(connection.budgetCapUsd);
  }, [connection.budgetCapUsd]);

  const pill = connectionPill(connection);
  const capValid = Number.isFinite(capDraft) && capDraft >= 1 && capDraft <= 100;
  const capDirty = capValid && Math.abs(capDraft - connection.budgetCapUsd) > 0.0001;
  const remaining = Math.max(0, connection.budgetCapUsd - spendUsd);
  const enabledPlatforms = platforms.filter((p) => p.enabled);

  async function handleTestStored() {
    setTesting(true);
    setTestResult(null);
    setTestError(null);
    try {
      const res = await fetch("/api/scraping/apify/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await res.json().catch(() => ({}))) as TestConnectionResponse & { error?: string };
      if (!res.ok) {
        setTestError(data.error ?? "Could not test the connection");
        return;
      }
      setTestResult(data);
      if (data.ok) {
        notify(`Apify connection verified${data.username ? ` · ${data.username}` : ""}`);
      }
      router.refresh();
    } catch {
      setTestError("Could not reach the server to test the connection.");
    } finally {
      setTesting(false);
    }
  }

  async function handleSaveCap(e: React.FormEvent) {
    e.preventDefault();
    if (!capValid) {
      setCapError("Budget cap must be between $1 and $100.");
      return;
    }
    setCapSaving(true);
    setCapError(null);
    try {
      const res = await fetch("/api/scraping/connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ budgetCapUsd: capDraft }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        connection?: PublicConnection;
        error?: string;
      };
      if (!res.ok || !data.connection) {
        setCapError(data.error ?? "Could not update the budget cap");
        return;
      }
      onChange(data.connection);
      notify(`Monthly budget cap set to ${formatUsd(data.connection.budgetCapUsd)}`);
    } catch {
      setCapError("Could not reach the server to update the budget cap.");
    } finally {
      setCapSaving(false);
    }
  }

  function adjustCap(delta: number) {
    setCapDraft((current) => {
      const next = Math.min(100, Math.max(1, Math.round((Number.isFinite(current) ? current : 5) + delta)));
      return next;
    });
    setCapError(null);
  }

  return (
    <section className="scrape-panel" id="scrape-connection">
      <div className="sp-head">
        <span className="ico">
          <ScrapingIcon name="key" size={15} />
        </span>
        <h3>Apify connection</h3>
        <span className={pill.className} style={{ marginLeft: "auto" }}>
          {pill.label}
        </span>
      </div>
      <p className="sp-sub">
        Your workspace&apos;s own Apify accounts. Keys are encrypted at rest and rotated automatically
        on budget, quota, auth or rate-limit failures.
      </p>
      <div className="key-line">
        <ScrapingIcon name="lock" size={13} />
        <span>apify_api_{connection.maskedKey}</span>
        <span className="last4">
          {connection.status === "demo" ? "demo" : connection.hasKey ? "encrypted" : "no key"}
        </span>
        <span className="spacer" />
        <button
          className="btn xs dark"
          id="test-apify-btn"
          onClick={() => void handleTestStored()}
          disabled={testing}
        >
          {testing ? "Testing…" : "Test"}
        </button>
        <button
          className="btn xs dark"
          id="replace-key-btn"
          onClick={() => setReplaceOpen(true)}
        >
          Replace key
        </button>
      </div>
      {testResult ? (
        testResult.ok ? (
          <div className="ob-result ok" id="test-apify-result" style={{ marginTop: 10 }}>
            <span className="ob-result-ico">
              <ScrapingIcon name="check" size={16} />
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
          <div className="ob-result err" id="test-apify-result" role="alert" style={{ marginTop: 10 }}>
            <span
              className="ob-result-ico"
              style={{ background: "rgba(226,110,100,.16)", color: "#f3b3ac" }}
            >
              <ScrapingIcon name="alert" size={16} />
            </span>
            <div>{testResult.error ?? "Apify rejected the token"}</div>
          </div>
        )
      ) : null}
      {testError ? (
        <div className="validation" role="alert">
          <ScrapingIcon name="alert" size={13} />
          {testError}
        </div>
      ) : null}

      <form className="sp-row" onSubmit={(e) => void handleSaveCap(e)} style={{ marginTop: 10 }}>
        <div>
          <span>Monthly budget cap</span>
          <div style={{ fontSize: 11.5, color: "rgba(255,255,255,.34)", marginTop: 2 }}>
            Stop running new scrapes when the cap is reached. Holds are reserved under a lock and
            settled from Apify&apos;s reported usageTotalUsd.
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          <div className="stepper" style={{ height: 32 }}>
            <button type="button" aria-label="Decrease budget cap" onClick={() => adjustCap(-1)}>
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
              onChange={(e) => {
                const value = e.target.value === "" ? NaN : Number(e.target.value);
                setCapDraft(value);
                setCapError(null);
              }}
            />
            <button type="button" aria-label="Increase budget cap" onClick={() => adjustCap(1)}>
              +
            </button>
          </div>
          <button
            className="btn xs dark"
            type="submit"
            disabled={!capDirty || capSaving}
            id="save-budget-cap"
          >
            {capSaving ? "Saving…" : "Save cap"}
          </button>
        </div>
      </form>
      {capError ? (
        <div className="validation" role="alert">
          <ScrapingIcon name="alert" size={13} />
          {capError}
        </div>
      ) : null}
      <div className="sp-row">
        <span>Spend this month</span>
        <b>
          {formatUsd(spendUsd)} of {formatUsd(connection.budgetCapUsd)} · {formatUsd(remaining)}{" "}
          remaining
        </b>
      </div>
      <div className="sp-row">
        <span>Active actors</span>
        <b>
          {enabledPlatforms.length
            ? enabledPlatforms.map((p) => p.actor).join(" · ")
            : "All platforms disabled"}
        </b>
      </div>
      <div className="sp-row">
        <span>Apify usage source</span>
        <b>usageTotalUsd per actor run</b>
      </div>
      <div className="sp-row">
        <span>Key storage</span>
        <b>AES-256-GCM · AAD workspace | connection | provider</b>
      </div>

      <ApifyAccountsManager
        accounts={accounts}
        onAccountsChange={onAccountsChange}
        notify={notify}
        idPrefix="scrape-apify-accounts"
      />

      <ReplaceKeyModal
        open={replaceOpen}
        connection={connection}
        onClose={() => setReplaceOpen(false)}
        onSaved={(next) => {
          setReplaceOpen(false);
          setTestResult(null);
          setTestError(null);
          onChange(next);
          notify("Apify key replaced · encrypted at rest");
        }}
      />
    </section>
  );
}
