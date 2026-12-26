"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Platform } from "@/lib/adapters/registry";
import type { PublicApifyAccount } from "@/server/scraping/apify-accounts";
import type {
  LibrarySummary,
  PublicConnection,
  PublicRun,
  ScrapingSnapshot,
} from "@/lib/scraping/types";
import {
  formatDurationMs,
  formatInt,
  formatRelativeDay,
  formatUsd,
  formatZonedDateTime,
} from "@/lib/scraping/format";
import { timezoneShortLabel } from "@/lib/scraping/time";
import { Toast } from "@/components/ui";
import { ActorConfigModal } from "./ActorConfigModal";
import { ConnectionPanel } from "./ConnectionPanel";
import { LibraryPanel } from "./LibraryPanel";
import { PlatformIcon, ScrapingIcon } from "./icons";
import { RunDrawer } from "./RunDrawer";
import {
  isActiveRun,
  runProgressPercent,
  RunStatusPill,
  runSubLabel,
  triggerLabel,
} from "./run-pill";

function upsertRun(runs: PublicRun[], run: PublicRun): PublicRun[] {
  const exists = runs.some((r) => r.id === run.id);
  if (exists) return runs.map((r) => (r.id === run.id ? run : r));
  return [run, ...runs];
}

export function ScrapingConsole({
  initialSnapshot,
  initialRunId,
}: {
  initialSnapshot: ScrapingSnapshot;
  initialRunId: string | null;
}) {
  const router = useRouter();
  const [snapshot, setSnapshot] = useState<ScrapingSnapshot>(initialSnapshot);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(initialRunId);
  const [fetchedRun, setFetchedRun] = useState<PublicRun | null>(null);
  const [actorModalKey, setActorModalKey] = useState<Platform | null>(null);
  const [toggleBusy, setToggleBusy] = useState<Platform | null>(null);
  const [starting, setStarting] = useState(false);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const startingRef = useRef(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setSnapshot(initialSnapshot);
  }, [initialSnapshot]);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  const timezone = snapshot.workspace.timezone;
  const runs = snapshot.runs;
  const activeRuns = runs.filter(isActiveRun);
  const hasActive = activeRuns.length > 0;

  // Poll active runs so queued -> running -> succeeded transitions and logs appear live.
  useEffect(() => {
    if (!hasActive) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch("/api/scraping/runs?limit=50", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { runs?: PublicRun[] };
        if (cancelled || !Array.isArray(data.runs)) return;
        setSnapshot((prev) => ({ ...prev, runs: data.runs as PublicRun[] }));
      } catch {
        // transient network error: next poll retries
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 1500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [hasActive]);

  // When the last active run finishes, refresh the server snapshot (budget spend, cards, etc).
  const prevHasActive = useRef(hasActive);
  useEffect(() => {
    if (prevHasActive.current && !hasActive) {
      router.refresh();
    }
    prevHasActive.current = hasActive;
  }, [hasActive, router]);

  // Deep link ?run=RUN-... that is older than the first page of runs.
  useEffect(() => {
    if (!selectedRunId) {
      setFetchedRun(null);
      return;
    }
    if (runs.some((r) => r.id === selectedRunId)) {
      setFetchedRun(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/scraping/runs/${encodeURIComponent(selectedRunId)}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          if (!cancelled) {
            setSelectedRunId(null);
            setFetchedRun(null);
            if (typeof window !== "undefined") {
              const url = new URL(window.location.href);
              url.searchParams.delete("run");
              window.history.replaceState(null, "", url.toString());
            }
          }
          return;
        }
        const data = (await res.json()) as { run?: PublicRun };
        if (!cancelled && data.run) setFetchedRun(data.run);
      } catch {
        // ignore; drawer simply stays closed until next load
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedRunId, runs]);

  const selectedRun =
    runs.find((r) => r.id === selectedRunId) ??
    (fetchedRun && fetchedRun.id === selectedRunId ? fetchedRun : null);

  const openRun = useCallback((id: string) => {
    setSelectedRunId(id);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("run", id);
      window.history.replaceState(null, "", url.toString());
    }
  }, []);

  const closeRun = useCallback(() => {
    setSelectedRunId(null);
    setFetchedRun(null);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("run");
      window.history.replaceState(null, "", url.toString());
    }
  }, []);

  const handleRunNow = useCallback(async () => {
    if (startingRef.current) return;
    if (hasActive && activeRuns[0]) {
      openRun(activeRuns[0].id);
      notify("A run is already in progress");
      return;
    }
    startingRef.current = true;
    setStarting(true);
    setErrorNotice(null);
    try {
      const res = await fetch("/api/scraping/runs", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as {
        run?: PublicRun;
        error?: string;
      };
      if (res.status === 409 && data.run) {
        setSnapshot((prev) => ({ ...prev, runs: upsertRun(prev.runs, data.run as PublicRun) }));
        openRun(data.run.id);
        setErrorNotice(null);
        notify("A run is already in progress — opened the active run");
        return;
      }
      if (!res.ok || !data.run) {
        setErrorNotice(data.error ?? "Could not start a scrape run.");
        return;
      }
      const run = data.run;
      setSnapshot((prev) => ({ ...prev, runs: upsertRun(prev.runs, run) }));
      openRun(run.id);
      notify(`Run ${run.id} queued`);
    } catch {
      setErrorNotice("Could not reach the server to start a scrape run.");
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }, [activeRuns, hasActive, notify, openRun]);

  async function handleTogglePlatform(platformKey: Platform, next: boolean) {
    if (toggleBusy) return;
    setToggleBusy(platformKey);
    setErrorNotice(null);
    try {
      const res = await fetch("/api/scraping/actors", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform: platformKey, enabled: next }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        actorConfig?: Record<string, { actor?: string; enabled?: boolean }>;
        error?: string;
      };
      if (!res.ok) {
        setErrorNotice(data.error ?? "Could not update the platform integration.");
        return;
      }
      const config = data.actorConfig ?? {};
      let name = platformKey as string;
      setSnapshot((prev) => {
        const platforms = prev.platforms.map((p) => {
          if (p.key !== platformKey) return p;
          name = p.name;
          const entry = config[p.key] ?? {};
          const knownSlugs = new Set([
            p.primaryActor,
            p.fallbackActor,
            ...(p.actorOptions ?? []).map((option) => option.slug),
          ]);
          const actor = entry.actor && knownSlugs.has(entry.actor) ? entry.actor : p.actor;
          return {
            ...p,
            enabled: next,
            actor,
            actorChoice: actor,
            usingFallback: actor === p.fallbackActor && p.fallbackActor !== p.primaryActor,
          };
        });
        return {
          ...prev,
          platforms,
          stats: {
            ...prev.stats,
            enabledPlatforms: platforms.filter((p) => p.enabled).map((p) => p.key),
          },
          connection: { ...prev.connection, actorConfig: config },
        };
      });
      notify(next ? `${name} enabled` : `${name} disabled — excluded from runs`);
    } catch {
      setErrorNotice("Could not reach the server to update the platform integration.");
    } finally {
      setToggleBusy(null);
    }
  }

  async function handleActorSave(platformKey: Platform, actor: string) {
    const res = await fetch("/api/scraping/actors", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ platform: platformKey, actor }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      actorConfig?: Record<string, { actor?: string; enabled?: boolean }>;
      error?: string;
    };
    if (!res.ok) throw new Error(data.error ?? "Could not save the actor choice.");
    const config = data.actorConfig ?? {};
    let name = platformKey as string;
    setSnapshot((prev) => {
      const platforms = prev.platforms.map((p) => {
        if (p.key !== platformKey) return p;
        name = p.name;
        return {
          ...p,
          actor,
          actorChoice: actor,
          usingFallback: actor === p.fallbackActor && p.fallbackActor !== p.primaryActor,
        };
      });
      return { ...prev, platforms, connection: { ...prev.connection, actorConfig: config } };
    });
    setActorModalKey(null);
    notify(`${name} actor set to ${actor}`);
  }

  function handleConnectionChange(next: PublicConnection) {
    setSnapshot((prev) => {
      const cap = next.budgetCapUsd;
      return {
        ...prev,
        connection: next,
        stats: {
          ...prev.stats,
          budgetCapUsd: cap,
          budgetPercent: cap > 0 ? (prev.stats.spendUsd / cap) * 100 : 0,
        },
      };
    });
  }

  function handleAccountsChange(next: PublicApifyAccount[]) {
    setSnapshot((prev) => {
      const primary = next[0];
      const connection = primary
        ? {
            ...prev.connection,
            label: primary.label,
            status: primary.status,
            last4: primary.last4,
            maskedKey: primary.maskedKey,
            hasKey: primary.hasKey,
            budgetCapUsd: primary.budgetCapUsd ?? prev.connection.budgetCapUsd,
          }
        : prev.connection;
      return {
        ...prev,
        accounts: next,
        connection,
        stats: {
          ...prev.stats,
          budgetCapUsd: connection.budgetCapUsd,
          budgetPercent:
            connection.budgetCapUsd > 0
              ? (prev.stats.spendUsd / connection.budgetCapUsd) * 100
              : 0,
        },
      };
    });
  }

  function handleLibraryChange(next: LibrarySummary) {
    setSnapshot((prev) => ({ ...prev, library: next }));
  }

  const stats = snapshot.stats;
  const pct = Math.min(100, Math.round(stats.budgetPercent));
  const enabledPlatformNames = snapshot.platforms
    .filter((p) => p.enabled)
    .map((p) => p.short)
    .join(", ");
  const readyPlatforms = snapshot.platforms.filter((p) => p.enabled && p.creators === 0).length;
  const nextRunRelative = formatRelativeDay(
    stats.nextRunAt,
    stats.timezone,
    new Date(snapshot.fetchedAt),
  );
  const tzShort = timezoneShortLabel(stats.timezone);
  const actorModalPlatform = actorModalKey
    ? snapshot.platforms.find((p) => p.key === actorModalKey) ?? null
    : null;

  return (
    <>
      <div className="scrape-head">
        <div>
          <h1>Scraping</h1>
          <p>
            Real runs on your own Apify account: four platform integrations, one daily queue, every
            cost in view.
          </p>
        </div>
        <div className="scrape-head-actions">
          <span className="arch-badge" style={{ height: 34 }}>
            <ScrapingIcon name="server" size={14} /> Worker online
          </span>
          <button
            className="btn sm primary"
            data-action="run-scrape"
            id="run-now-btn"
            onClick={() => void handleRunNow()}
            disabled={starting || hasActive || (stats.scrapingPaused && !snapshot.demoMode)}
          >
            <ScrapingIcon
              name={starting || hasActive ? "spinner" : "refresh"}
              size={15}
              className={starting || hasActive ? "rd-spin" : undefined}
            />
            {starting ? "Starting…" : hasActive ? "Run in progress…" : "Run now"}
          </button>
        </div>
      </div>

      {stats.scrapingPaused ? (
        <div
          className="ob-result err"
          id="scraping-paused-banner"
          role="status"
          style={{ marginTop: 0, marginBottom: 14 }}
        >
          <span
            className="ob-result-ico"
            style={{ background: "rgba(226,110,100,.16)", color: "#f3b3ac" }}
          >
            <ScrapingIcon name="alert" size={16} />
          </span>
          <div style={{ flex: 1 }}>
            All scraping is paused{stats.pausedReason ? ` — ${stats.pausedReason}` : ""}. Scheduled,
            auto-add and manual paid runs are blocked; resume in Settings → Scraping.
          </div>
        </div>
      ) : null}

      {errorNotice ? (
        <div className="ob-result err" id="scrape-error" role="alert" style={{ marginTop: 0, marginBottom: 14 }}>
          <span
            className="ob-result-ico"
            style={{ background: "rgba(226,110,100,.16)", color: "#f3b3ac" }}
          >
            <ScrapingIcon name="alert" size={16} />
          </span>
          <div style={{ flex: 1 }}>{errorNotice}</div>
          <button
            className="close-x"
            aria-label="Dismiss error"
            onClick={() => setErrorNotice(null)}
            style={{ width: 26, height: 26 }}
          >
            <ScrapingIcon name="x" size={13} />
          </button>
        </div>
      ) : null}

      <div className="scrape-stats">
        <div className="scrape-stat">
          <div className="k">
            <ScrapingIcon name="users" size={13} /> Tracked creators
          </div>
          <div className="v">{stats.trackedCreators}</div>
          <div className="s">
            {enabledPlatformNames || "No platforms enabled"} · {stats.trackedCreators} tracked
            {readyPlatforms > 0 ? ` · ${readyPlatforms} more platform${readyPlatforms === 1 ? "" : "s"} ready` : ""}
          </div>
        </div>
        <div className="scrape-stat">
          <div className="k">
            <ScrapingIcon name="database" size={13} /> Posts in this workspace
          </div>
          <div className="v">{formatInt(stats.postsTotal)}</div>
          <div className="s">Deduped by platform + post ID · live from Postgres</div>
        </div>
        <div className="scrape-stat">
          <div className="k">
            <ScrapingIcon name="zap" size={13} /> Spend this month
          </div>
          <div className="v">
            {formatUsd(stats.spendUsd)}{" "}
            <span style={{ fontSize: 13, fontWeight: 450, color: "rgba(255,255,255,.4)" }}>
              of {formatUsd(stats.budgetCapUsd)}
            </span>
          </div>
          <div className="usage-bar">
            <div className="usage-fill" style={{ width: `${Math.max(4, pct)}%` }} />
          </div>
          <div className="s">{pct}% of cap · stop at cap on · holds settle from Apify usage</div>
        </div>
        <div className="scrape-stat">
          <div className="k">
            <span className="live-dot" /> Next run
          </div>
          <div className="v">
            {stats.trackedCreators > 0 ? (
              <>
                {stats.dailyTime}{" "}
                <span style={{ fontSize: 15, fontWeight: 450, color: "rgba(255,255,255,.45)" }}>
                  {tzShort}
                </span>
              </>
            ) : (
              "Paused"
            )}
          </div>
          <div className="s">
            {stats.trackedCreators > 0
              ? `${nextRunRelative} · daily · ${stats.trackedCreators} creators queued`
              : "Enable a platform and track creators to schedule runs"}
          </div>
        </div>
      </div>

      <div className="scrape-section-head">
        <h2>Platform integrations</h2>
        <span className="hint">Apify actors · pay per result · billed to your key</span>
      </div>
      <div className="int-grid" id="int-grid">
        {snapshot.platforms.map((p) => (
          <article className={`int-card ${p.enabled ? "" : "off"}`} id={`int-card-${p.key}`} key={p.key}>
            <div className="int-top">
              <span className="int-logo">
                <PlatformIcon platform={p.key} size={17} />
              </span>
              <div>
                <div className="int-name">{p.name}</div>
                <div className={`int-status ${p.enabled ? "" : "off"}`}>
                  <i />
                  {p.enabled ? "Connected" : "Off"}
                </div>
              </div>
              <button
                type="button"
                className={`toggle sm ${p.enabled ? "on" : ""}`}
                data-action="sc-toggle-platform"
                aria-label={`Toggle ${p.name}`}
                aria-pressed={p.enabled}
                disabled={toggleBusy === p.key}
                onClick={() => void handleTogglePlatform(p.key, !p.enabled)}
              >
                <span className="knob" />
              </button>
            </div>
            <div className="int-actor" title={p.actor}>
              {p.actor}
            </div>
            <div className="int-meta" title={p.note}>
              <span>
                <b>{p.price}</b> / {p.unit}
              </span>
            </div>
            <div className="int-meta" style={{ marginTop: 4 }}>
              <span>
                <b>{p.creators}</b> creators · <b>{formatInt(p.posts)}</b> posts
              </span>
            </div>
            <div className="int-foot">
              <span title={`Fallback: ${p.fallbackActor}`}>{p.enabled ? "Daily" : "Paused"}</span>
              <button
                type="button"
                className="int-link"
                data-action="open-actor-config"
                id={`configure-actor-${p.key}`}
                onClick={() => setActorModalKey(p.key)}
              >
                Configure <ScrapingIcon name="chevronRight" size={12} />
              </button>
            </div>
          </article>
        ))}
      </div>

      <div className="scrape-section-head">
        <h2>Runs</h2>
        <span className="hint">Click a run for the live log, per-platform steps and cost</span>
      </div>
      <div className="runs-card" id="runs-card">
        {runs.length ? (
          <div className="runs-scroll">
            <table className="runs-table" id="runs-table">
              <thead>
                <tr>
                  <th>Run</th>
                  <th>Status</th>
                  <th>Trigger</th>
                  <th>Account</th>
                  <th>Started</th>
                  <th>Duration</th>
                  <th>Creators</th>
                  <th>Posts scanned</th>
                  <th>Posts new</th>
                  <th>Cost</th>
                  <th>Contributed</th>
                  <th>Platform</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => {
                  const active = isActiveRun(r);
                  const platformKeys = Object.keys(r.postsByPlatform ?? {});
                  return (
                    <tr
                      key={r.id}
                      id={`run-row-${r.id}`}
                      data-run-id={r.id}
                      tabIndex={0}
                      role="button"
                      aria-label={`Open run ${r.id}`}
                      onClick={() => openRun(r.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openRun(r.id);
                        }
                      }}
                    >
                      <td>
                        <span className="rid">{r.id}</span>
                        <div className="sub">{runSubLabel(r)}</div>
                      </td>
                      <td>
                        <RunStatusPill run={r} />
                      </td>
                      <td>{triggerLabel(r.trigger)}</td>
                      <td>
                        {r.accountLabel ? (
                          <>
                            <span>{r.accountLabel}</span>
                            {r.accountLast4 ? (
                              <div className="sub">••••{r.accountLast4}</div>
                            ) : null}
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        {formatZonedDateTime(r.startedAt ?? r.createdAt, timezone)}
                        {r.status === "running" ? (
                          <div className="run-progress">
                            <i style={{ width: `${runProgressPercent(r)}%` }} />
                          </div>
                        ) : null}
                      </td>
                      <td>
                        {r.durationMs !== null && r.durationMs !== undefined
                          ? formatDurationMs(r.durationMs)
                          : r.status === "running"
                            ? "…"
                            : "—"}
                      </td>
                      <td className="num">{formatInt(r.creators)}</td>
                      <td className="num">
                        {r.status === "queued" || (active && r.postsScanned === 0)
                          ? "…"
                          : formatInt(r.postsScanned)}
                      </td>
                      <td className="num">
                        {r.status === "queued" || (active && r.postsNew === 0)
                          ? "…"
                          : formatInt(r.postsNew)}
                      </td>
                      <td className="num">{formatUsd(r.costUsd)}</td>
                      <td className="num">{formatInt(r.contributedCount)}</td>
                      <td>
                        {platformKeys.length ? (
                          <span style={{ display: "inline-flex", gap: 5, alignItems: "center" }}>
                            {platformKeys.map((k) => (
                              <span
                                key={k}
                                title={snapshot.platforms.find((p) => p.key === k)?.name ?? k}
                                style={{ display: "inline-flex", color: "rgba(255,255,255,.72)" }}
                              >
                                <PlatformIcon platform={k} size={14} />
                              </span>
                            ))}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">
            <ScrapingIcon name="activity" size={22} />
            <strong>No runs yet</strong>
            <p>Click Run now to queue your first scrape through the worker.</p>
          </div>
        )}
      </div>

      <div className="scrape-bottom">
        <ConnectionPanel
          connection={snapshot.connection}
          accounts={snapshot.accounts}
          platforms={snapshot.platforms}
          spendUsd={stats.spendUsd}
          onChange={handleConnectionChange}
          onAccountsChange={handleAccountsChange}
          notify={notify}
        />
        <LibraryPanel
          library={snapshot.library}
          timezone={timezone}
          onChange={handleLibraryChange}
          notify={notify}
        />
      </div>

      <div className="demo-note-line">
        <ScrapingIcon name="info" size={14} />
        <span>
          {snapshot.demoMode
            ? "Demo Mode — simulated posts (no live scraping). Runs use a mocked Apify client and fixture dataset — no Apify call is made and no external spend occurs. Holds, settlement and run state still flow through Postgres."
            : "Runs use your encrypted Apify key inside the worker. Dataset items are deduped by platform + post ID; costs settle from Apify's reported usageTotalUsd."}
        </span>
      </div>

      <ActorConfigModal
        platform={actorModalPlatform}
        onClose={() => setActorModalKey(null)}
        onSave={handleActorSave}
      />

      <RunDrawer
        run={selectedRun}
        open={Boolean(selectedRunId && selectedRun)}
        timezone={timezone}
        contributorOptIn={snapshot.library.contributorOptIn}
        runAgainDisabled={starting || hasActive}
        onClose={closeRun}
        onRunAgain={() => void handleRunNow()}
      />

      <Toast message={toast} />
    </>
  );
}
