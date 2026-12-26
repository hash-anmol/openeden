"use client";

import { useEffect, useState } from "react";
import type { GuardrailsSnapshot } from "@/lib/scraping/types";
import { formatUsd } from "@/lib/scraping/format";
import { CardHead } from "./CardHead";
import { UiToggle } from "./Controls";
import { SettingsIcon } from "./icons";
import { formatUtcDateTime } from "./helpers";

function platformLabel(platform: string): string {
  if (platform === "x") return "X";
  return platform.charAt(0).toUpperCase() + platform.slice(1);
}

export function GuardrailsCard({
  guardrails,
  onGuardrailsChange,
  notify,
}: {
  guardrails: GuardrailsSnapshot;
  onGuardrailsChange: (next: GuardrailsSnapshot) => void;
  notify: (message: string, tone?: "ok" | "error") => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [dailyDraft, setDailyDraft] = useState(
    guardrails.dailyBudgetCapUsd === null ? "" : String(guardrails.dailyBudgetCapUsd),
  );
  const [ttlDraft, setTtlDraft] = useState(String(guardrails.cacheDedupTtlHours));
  const [pauseReason, setPauseReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDailyDraft(guardrails.dailyBudgetCapUsd === null ? "" : String(guardrails.dailyBudgetCapUsd));
    setTtlDraft(String(guardrails.cacheDedupTtlHours));
  }, [guardrails.dailyBudgetCapUsd, guardrails.cacheDedupTtlHours]);

  async function patchGuardrails(
    key: string,
    body: Record<string, unknown>,
    successMessage: string,
  ) {
    if (busy) return;
    setBusy(key);
    setError(null);
    try {
      const res = await fetch("/api/scraping/guardrails", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as {
        guardrails?: GuardrailsSnapshot;
        error?: string;
      };
      if (!res.ok || !data.guardrails) {
        const message = data.error ?? "Could not update scraping guardrails.";
        setError(message);
        notify(message, "error");
        return;
      }
      onGuardrailsChange(data.guardrails);
      notify(successMessage);
    } catch {
      const message = "Could not reach the server to update scraping guardrails.";
      setError(message);
      notify(message, "error");
    } finally {
      setBusy(null);
    }
  }

  async function handlePause(nextPaused: boolean) {
    const body: Record<string, unknown> = { scrapingPaused: nextPaused };
    if (nextPaused && pauseReason.trim()) body.scrapingPauseReason = pauseReason.trim();
    await patchGuardrails(
      "pause",
      body,
      nextPaused ? "All scraping paused" : "Scraping resumed",
    );
    if (nextPaused) setPauseReason("");
  }

  async function handleSaveDailyCap(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = dailyDraft.trim();
    let value: number | null = null;
    if (trimmed !== "") {
      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        const message = "Daily budget cap must be a positive number or empty to disable.";
        setError(message);
        notify(message, "error");
        return;
      }
      value = parsed;
    }
    await patchGuardrails(
      "daily",
      { dailyBudgetCapUsd: value },
      value === null
        ? "Daily budget cap disabled"
        : `Daily budget cap set to ${formatUsd(value)}`,
    );
  }

  async function handleSaveTtl(event: React.FormEvent) {
    event.preventDefault();
    const parsed = Number(ttlDraft);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 720) {
      const message = "Cache dedup TTL must be a whole number between 0 and 720 hours.";
      setError(message);
      notify(message, "error");
      return;
    }
    await patchGuardrails(
      "ttl",
      { cacheDedupTtlHours: parsed },
      `Cache dedup TTL set to ${parsed}h`,
    );
  }

  async function handleResetCircuit(platform: string) {
    if (busy) return;
    setBusy(`circuit-${platform}`);
    setError(null);
    try {
      const res = await fetch("/api/scraping/guardrails", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset_circuit", platform }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        guardrails?: GuardrailsSnapshot;
        error?: string;
      };
      if (!res.ok || !data.guardrails) {
        const message = data.error ?? "Could not reset the circuit breaker.";
        setError(message);
        notify(message, "error");
        return;
      }
      onGuardrailsChange(data.guardrails);
      notify(`${platformLabel(platform)} circuit breaker reset — scheduling resumed`);
    } catch {
      const message = "Could not reach the server to reset the circuit breaker.";
      setError(message);
      notify(message, "error");
    } finally {
      setBusy(null);
    }
  }

  async function handleRetryDeadLetter(handle: string) {
    if (busy) return;
    setBusy(`retry-${handle}`);
    setError(null);
    try {
      const res = await fetch(`/api/creators/${encodeURIComponent(handle)}/retry`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "retry" }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        const message = data.error ?? "Could not retry dead-lettered creator.";
        setError(message);
        notify(message, "error");
        return;
      }
      const refreshed = await fetch("/api/scraping/guardrails", { cache: "no-store" });
      const refreshedData = (await refreshed.json().catch(() => ({}))) as {
        guardrails?: GuardrailsSnapshot;
      };
      if (refreshedData.guardrails) onGuardrailsChange(refreshedData.guardrails);
      notify(`Retry scheduled for @${handle}`);
    } catch {
      const message = "Could not reach the server to retry the creator.";
      setError(message);
      notify(message, "error");
    } finally {
      setBusy(null);
    }
  }

  const projected = guardrails.projectedBackfill;
  const paused = guardrails.paused;

  return (
    <section className="settings-card" id="set-guardrails">
      <CardHead
        icon="shield"
        title="Scraping guardrails"
        aside={
          <span className={paused ? "pill amber" : "pill green"}>
            {paused ? "All scraping paused" : "Guardrails active"}
          </span>
        }
      />
      <p className="sc-sub">
        Cost controls for paid scrapes: daily cap, emergency pause, per-platform circuit breakers
        and backfill cache dedup. Demo Mode runs stay free and are never blocked by the pause switch.
      </p>

      {paused ? (
        <div
          className="ob-result err"
          id="scraping-paused-banner"
          role="status"
          aria-live="polite"
          style={{ marginTop: 10 }}
        >
          <span
            className="ob-result-ico"
            style={{ background: "rgba(226,110,100,.16)", color: "#f3b3ac" }}
          >
            <SettingsIcon name="alert" size={16} />
          </span>
          <div>
            <div className="ob-result-title">All scraping is paused</div>
            <div className="ob-result-sub">
              {guardrails.pauseReason ? `${guardrails.pauseReason} · ` : ""}
              {guardrails.pausedAt ? `Paused ${formatUtcDateTime(guardrails.pausedAt)}` : "Paused now"}
              . Scheduled, auto-add and manual paid runs are blocked until resumed.
            </div>
          </div>
        </div>
      ) : null}

      <div className="form-row">
        <div>
          <div className="form-label">Pause all scraping</div>
          <div className="form-help">
            One-click kill switch. Reversible at any time — blocks new paid scrapes immediately.
            Demo Mode runs and previews continue without external spend.
          </div>
        </div>
        <div className="form-control">
          <UiToggle
            id="settings-scraping-paused"
            checked={paused}
            onChange={(next) => void handlePause(next)}
            label="Pause all scraping"
            disabled={busy === "pause"}
          />
        </div>
      </div>

      {!paused ? (
        <div className="form-row">
          <div>
            <div className="form-label">Pause reason (optional)</div>
            <div className="form-help">Shown on the paused banner and returned by the API.</div>
          </div>
          <div className="form-control">
            <input
              id="settings-scraping-pause-reason"
              aria-label="Pause reason"
              type="text"
              maxLength={200}
              placeholder="e.g. Apify invoice review"
              value={pauseReason}
              onChange={(event) => setPauseReason(event.target.value)}
              style={{ minWidth: 220, height: 36 }}
            />
          </div>
        </div>
      ) : null}

      <form className="form-row" onSubmit={(event) => void handleSaveDailyCap(event)}>
        <div>
          <div className="form-label">Daily budget cap (optional)</div>
          <div className="form-help">
            Stop new paid runs once UTC-day spend reaches this cap. Leave empty to disable.
            <div className="usage-bar" style={{ maxWidth: 360 }}>
              <div
                className="usage-fill"
                style={{
                  width: `${
                    guardrails.dailyBudgetCapUsd && guardrails.dailyBudgetCapUsd > 0
                      ? Math.min(100, Math.round((guardrails.dailySpendUsd / guardrails.dailyBudgetCapUsd) * 100))
                      : 0
                  }%`,
                }}
              />
            </div>
            <div style={{ fontSize: 12.5, color: "#8f949e" }}>
              {formatUsd(guardrails.dailySpendUsd)} spent today (UTC)
              {guardrails.dailyBudgetCapUsd !== null
                ? ` of ${formatUsd(guardrails.dailyBudgetCapUsd)} daily cap`
                : " · no daily cap set"}
              {" · "}
              {formatUsd(guardrails.monthlySpendUsd)} of {formatUsd(guardrails.monthlyCapUsd)} monthly
            </div>
          </div>
        </div>
        <div className="form-control">
          <input
            id="settings-daily-budget-cap"
            aria-label="Daily budget cap in dollars"
            type="number"
            min={0.01}
            max={1000}
            step={0.01}
            placeholder="No daily cap"
            value={dailyDraft}
            onChange={(event) => setDailyDraft(event.target.value)}
            style={{ width: 120, height: 36 }}
          />
          <button
            type="submit"
            className="btn xs dark"
            id="settings-save-daily-cap"
            disabled={busy === "daily"}
          >
            {busy === "daily" ? "Saving…" : "Save cap"}
          </button>
        </div>
      </form>

      <form className="form-row" onSubmit={(event) => void handleSaveTtl(event)}>
        <div>
          <div className="form-label">Backfill cache TTL (hours)</div>
          <div className="form-help">
            Skip paid backfills when fresh cached posts exist for that platform account (same
            workspace or public Library rows only). Default 24h; 0 disables cache dedup.
          </div>
        </div>
        <div className="form-control">
          <input
            id="settings-cache-ttl"
            aria-label="Backfill cache TTL in hours"
            type="number"
            min={0}
            max={720}
            step={1}
            value={ttlDraft}
            onChange={(event) => setTtlDraft(event.target.value)}
            style={{ width: 90, height: 36 }}
          />
          <button
            type="submit"
            className="btn xs dark"
            id="settings-save-cache-ttl"
            disabled={busy === "ttl"}
          >
            {busy === "ttl" ? "Saving…" : "Save TTL"}
          </button>
        </div>
      </form>

      {error ? (
        <div className="validation" role="alert">
          <SettingsIcon name="alert" size={13} />
          {error}
        </div>
      ) : null}

      <div className="form-row">
        <div>
          <div className="form-label">Projected backfill spend (estimate)</div>
          <div className="form-help">
            {projected.unscrapedCreators > 0 ? (
              <>
                <b>{formatUsd(projected.estimatedTotalUsd)}</b> estimated for{" "}
                <b>{projected.unscrapedCreators}</b> unscraped creator
                {projected.unscrapedCreators === 1 ? "" : "s"}
                {projected.platforms.length ? (
                  <>
                    {" "}
                    (
                    {projected.platforms
                      .map(
                        (entry) =>
                          `${platformLabel(entry.platform)} ${entry.creators} × cap ${entry.postCap} = ${formatUsd(entry.estimatedUsd)}`,
                      )
                      .join(" · ")}
                    )
                  </>
                ) : null}
                .
              </>
            ) : (
              "No unscraped creators queued for backfill."
            )}
            <div style={{ fontSize: 12.5, color: "#8f949e", marginTop: 4 }}>
              {projected.disclaimer}
            </div>
          </div>
        </div>
        <div className="form-control">
          <span className="pill gray">Estimate</span>
        </div>
      </div>

      <div className="form-row">
        <div>
          <div className="form-label">Platform circuit breakers</div>
          <div className="form-help">
            Opens after consecutive transient errors on a platform (threshold 5, 30-minute
            cooldown). Scheduling for that platform pauses until cooldown ends or you reset it.
          </div>
          <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
            {guardrails.circuitBreakers.map((breaker) => (
              <div
                key={breaker.platform}
                id={`circuit-${breaker.platform}`}
                className="key-line"
                style={{ marginTop: 0 }}
              >
                <SettingsIcon name="server" size={13} />
                <span>{platformLabel(breaker.platform)}</span>
                <span className={`pill ${breaker.tripped ? "red" : breaker.consecutiveErrors > 0 ? "amber" : "green"}`}>
                  {breaker.tripped
                    ? "Tripped"
                    : breaker.consecutiveErrors > 0
                      ? `${breaker.consecutiveErrors} consecutive error${breaker.consecutiveErrors === 1 ? "" : "s"}`
                      : "Healthy"}
                </span>
                {breaker.tripped ? (
                  <span style={{ fontSize: 12, color: "#8f949e" }}>
                    {breaker.lastError ? `${breaker.lastError} · ` : ""}
                    {breaker.openUntil
                      ? `until ${formatUtcDateTime(breaker.openUntil)}`
                      : "manual reset required"}
                  </span>
                ) : null}
                <span className="spacer" />
                {breaker.tripped || breaker.consecutiveErrors > 0 ? (
                  <button
                    type="button"
                    className="btn xs dark"
                    id={`reset-circuit-${breaker.platform}`}
                    disabled={busy === `circuit-${breaker.platform}`}
                    onClick={() => void handleResetCircuit(breaker.platform)}
                  >
                    {busy === `circuit-${breaker.platform}` ? "Resetting…" : "Reset circuit"}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      </div>

      {guardrails.deadLetters.length > 0 ? (
        <div className="form-row">
          <div>
            <div className="form-label">Dead-lettered creators</div>
            <div className="form-help">
              Permanent errors (private, deleted, not found, invalid handle, suspended, auth) stop
              automatic retries until a manual retry.
            </div>
            <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
              {guardrails.deadLetters.map((item) => (
                <div
                  key={item.configId}
                  className="key-line"
                  id={`dead-letter-${item.handle}`}
                  style={{ marginTop: 0 }}
                >
                  <SettingsIcon name="alert" size={13} />
                  <span>
                    @{item.handle} · {platformLabel(item.platform)}
                  </span>
                  <span className={`pill ${item.lastErrorKind === "permanent" ? "red" : "amber"}`}>
                    {item.lastErrorKind === "permanent" ? "Permanent" : "Retries exhausted"}
                  </span>
                  <span style={{ fontSize: 12, color: "#8f949e" }}>
                    {item.lastError ?? "Dead-lettered"}
                  </span>
                  <span className="spacer" />
                  <button
                    type="button"
                    className="btn xs dark"
                    disabled={busy === `retry-${item.handle}`}
                    onClick={() => void handleRetryDeadLetter(item.handle)}
                  >
                    {busy === `retry-${item.handle}` ? "Retrying…" : "Retry now"}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
