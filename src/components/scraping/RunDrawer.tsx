"use client";

import { useEffect } from "react";
import { PLATFORM_ORDER, PLATFORMS, type Platform } from "@/lib/adapters/registry";
import type { PublicRun, RunLog, RunStep } from "@/lib/scraping/types";
import {
  formatDurationMs,
  formatInt,
  formatUsd,
  formatZonedDateTime,
  formatZonedTime,
} from "@/lib/scraping/format";
import { PlatformIcon, ScrapingIcon } from "./icons";
import { isActiveRun, runProgressPercent, RunStatusPill, triggerLabel } from "./run-pill";

interface DisplayLog {
  time: string;
  level: "info" | "ok" | "warn" | "error";
  text: string;
}

function normalizeLogs(logs: RunLog[], timezone: string): DisplayLog[] {
  const out: DisplayLog[] = [];
  for (const entry of Array.isArray(logs) ? logs : []) {
    if (typeof entry === "string") {
      const level: DisplayLog["level"] = /fail|error|could not|rejected/i.test(entry)
        ? "error"
        : /settled|done|completed|success|verified/i.test(entry)
          ? "ok"
          : /warn|fewer|partial|unverified|interrupted/i.test(entry)
            ? "warn"
            : "info";
      out.push({ time: "", level, text: entry });
    } else if (entry && typeof entry === "object") {
      const raw = entry as { text?: unknown; level?: unknown; at?: unknown };
      const levelRaw = typeof raw.level === "string" ? raw.level : "info";
      const level: DisplayLog["level"] =
        levelRaw === "ok" || levelRaw === "warn" || levelRaw === "error" ? levelRaw : "info";
      const time =
        typeof raw.at === "string" && raw.at ? formatZonedTime(raw.at, timezone) : "";
      out.push({ time, level, text: String(raw.text ?? "") });
    }
  }
  return out;
}

function stepIcon(status: string) {
  if (status === "done") return <ScrapingIcon name="check" size={14} />;
  if (status === "failed") return <ScrapingIcon name="alert" size={14} />;
  if (status === "running") return <ScrapingIcon name="spinner" size={14} className="rd-spin" />;
  return <ScrapingIcon name="clock" size={14} />;
}

function stepStatusText(step: RunStep): string {
  if (step.status === "done") return step.ms !== undefined ? formatDurationMs(step.ms) : "done";
  if (step.status === "failed") return "failed";
  if (step.status === "running") return "running…";
  return "pending";
}

export function RunDrawer({
  run,
  open,
  timezone,
  contributorOptIn,
  runAgainDisabled,
  onClose,
  onRunAgain,
}: {
  run: PublicRun | null;
  open: boolean;
  timezone: string;
  contributorOptIn: boolean;
  runAgainDisabled: boolean;
  onClose: () => void;
  onRunAgain: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !run) return null;

  const active = isActiveRun(run);
  const running = run.status === "running";
  const platformKeys = (() => {
    const keys = Object.keys(run.postsByPlatform ?? {});
    const ordered = PLATFORM_ORDER.filter((k) => keys.includes(k));
    const extra = keys.filter((k) => !PLATFORM_ORDER.includes(k as Platform));
    return [...ordered, ...extra];
  })();
  const steps = Array.isArray(run.steps) ? run.steps : [];
  const logs = normalizeLogs(run.logs, timezone);
  const progress = runProgressPercent(run);
  const currentStep = steps.find((s) => s.status === "running");
  const stage = currentStep?.name ?? (run.status === "queued" ? "Queued — waiting for worker" : "Running…");
  const durationLabel =
    run.durationMs !== null && run.durationMs !== undefined
      ? formatDurationMs(run.durationMs)
      : running
        ? "Running…"
        : run.status === "queued"
          ? "Queued"
          : "—";

  return (
    <div className="overlay drawer-overlay" id="drawer-overlay" onClick={onClose}>
      <aside
        className="drawer run-drawer"
        id="run-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={`Run ${run.id}`}
        data-run-id={run.id}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-head">
          <div>
            <h2 className="drawer-title">Run {run.id}</h2>
            <div className="rd-top">
              <RunStatusPill run={run} />
              <span className="pill gray">{triggerLabel(run.trigger)}</span>
              <span className="rd-id">
                {formatZonedDateTime(run.startedAt ?? run.createdAt, timezone)}
              </span>
            </div>
          </div>
          <button className="close-x" data-action="close-drawer" title="Close" onClick={onClose}>
            <ScrapingIcon name="x" size={16} />
          </button>
        </div>
        <div className="drawer-body">
          <div className="rd-stats">
            <div className="rd-stat">
              <div className="v">{formatInt(run.creators)}</div>
              <div className="k">Creators</div>
            </div>
            <div className="rd-stat">
              <div className="v">
                {run.status === "queued" || (active && run.postsScanned === 0)
                  ? "…"
                  : formatInt(run.postsScanned)}
              </div>
              <div className="k">Posts fetched</div>
            </div>
            <div className="rd-stat">
              <div className="v">
                {run.status === "queued" || (active && run.postsNew === 0)
                  ? "…"
                  : formatInt(run.postsNew)}
              </div>
              <div className="k">New posts</div>
            </div>
            <div className="rd-stat">
              <div className="v">{formatUsd(run.costUsd)}</div>
              <div className="k">Apify spend</div>
            </div>
          </div>
          <div className="rd-meta">
            <span>
              Duration <b>{durationLabel}</b>
            </span>
            <span>
              Reserved <b>{formatUsd(run.reservedUsd)}</b>
            </span>
            <span>
              Contributed <b>{formatInt(run.contributedCount)}</b>
            </span>
            <span>
              Status <b>{run.status}</b>
            </span>
            <span>
              Account{" "}
              <b>
                {run.accountLabel
                  ? `${run.accountLabel}${run.accountLast4 ? ` ••••${run.accountLast4}` : ""}`
                  : "—"}
              </b>
            </span>
          </div>
          {running ? (
            <div className="rd-progress">
              <div className="lbl">
                <span>{stage}</span>
                <span>{progress}%</span>
              </div>
              <div className="bar">
                <i style={{ width: `${Math.max(5, progress)}%` }} />
              </div>
            </div>
          ) : null}

          {platformKeys.length ? (
            <>
              <div className="drawer-section-title">Platforms</div>
              {platformKeys.map((key) => {
                const meta = PLATFORMS[key as Platform];
                const posts = Number(run.postsByPlatform?.[key] ?? 0);
                const actor = run.actor?.split(",")[0]?.trim() || meta?.actor || "";
                const iconState = running || run.status === "queued" ? "running" : run.status === "failed" ? "failed" : "done";
                return (
                  <div className="rd-step" key={key}>
                    <span className="int-logo" style={{ width: 30, height: 30 }}>
                      <PlatformIcon platform={key} size={15} />
                    </span>
                    <div>
                      <div className="nm">{meta?.name ?? key}</div>
                      <div className="sub">
                        {actor} · {formatInt(run.creators)} creators
                      </div>
                    </div>
                    <div className="right">
                      {formatInt(posts)} posts
                      {platformKeys.length === 1 ? (
                        <>
                          <br />
                          {formatUsd(run.costUsd)}
                        </>
                      ) : null}
                    </div>
                    <span
                      style={{
                        marginLeft: 8,
                        color:
                          iconState === "done"
                            ? "#8fe2b8"
                            : iconState === "failed"
                              ? "#f3b3ac"
                              : "#b6d1f6",
                      }}
                    >
                      {iconState === "running" ? (
                        <ScrapingIcon name="spinner" size={15} className="rd-spin" />
                      ) : iconState === "failed" ? (
                        <ScrapingIcon name="alert" size={15} />
                      ) : (
                        <ScrapingIcon name="check" size={15} />
                      )}
                    </span>
                  </div>
                );
              })}
              {run.note ? (
                <div
                  className="rail-note"
                  style={{ borderTop: "none", paddingTop: 4, marginTop: 2 }}
                >
                  {run.note}
                </div>
              ) : null}
            </>
          ) : null}

          {contributorOptIn || run.contributedCount > 0 ? (
            <div className="rd-step">
              <span
                className="int-logo"
                style={{ width: 30, height: 30, color: "#8fe2b8" }}
              >
                <ScrapingIcon name="globe" size={15} />
              </span>
              <div>
                <div className="nm">OpenEden Library</div>
                <div className="sub">Opt-in · public posts + metrics only</div>
              </div>
              <div className="right">
                {run.contributedCount > 0
                  ? `${formatInt(run.contributedCount)} contributed`
                  : "waiting"}
              </div>
            </div>
          ) : null}

          {run.error ? (
            <div className="ob-result err" role="alert" id="run-error">
              <span
                className="ob-result-ico"
                style={{ background: "rgba(226,110,100,.16)", color: "#f3b3ac" }}
              >
                <ScrapingIcon name="alert" size={16} />
              </span>
              <div>
                <div className="ob-result-title" style={{ color: "#ffd7d1" }}>
                  Run failed
                </div>
                <div className="ob-result-sub" style={{ color: "#ffc5be" }}>
                  {run.error}
                </div>
              </div>
            </div>
          ) : null}

          <div className="drawer-section-title">Steps</div>
          {steps.length ? (
            <div id="run-steps">
              {steps.map((step, idx) => (
                <div className="rd-step rd-step-row" key={`${step.name}-${idx}`}>
                  <span className={`step-dot ${step.status}`}>{stepIcon(step.status)}</span>
                  <div>
                    <div className="nm">{step.name}</div>
                    {step.detail ? <div className="sub">{step.detail}</div> : null}
                  </div>
                  <div className="right">{stepStatusText(step)}</div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rail-note" style={{ borderTop: "none", paddingTop: 2 }}>
              No steps recorded yet.
            </div>
          )}

          <div className="drawer-section-title">Live log</div>
          <div className="rd-log" id="run-log">
            {logs.length ? (
              logs.map((line, idx) => (
                <div key={idx}>
                  <span className="t">{line.time || "log"}</span>
                  <span className={line.level === "error" ? "err" : line.level}>{line.text}</span>
                </div>
              ))
            ) : (
              <div>
                <span className="t">log</span>
                <span className="info">Waiting for worker logs…</span>
              </div>
            )}
          </div>
          <div className="rail-note">
            Live run detail. The worker polls Apify&apos;s actor run status, stores dataset items
            idempotently by post ID and records Apify&apos;s usageTotalUsd as the cost.
          </div>
        </div>
        <div className="drawer-foot">
          <div className="rd-actions">
            <button className="btn sm dark" data-action="close-drawer" onClick={onClose}>
              Close
            </button>
            <button
              className="btn sm primary"
              onClick={onRunAgain}
              disabled={runAgainDisabled || active}
              id="run-again-btn"
            >
              <ScrapingIcon name="refresh" size={14} />
              Run again
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
