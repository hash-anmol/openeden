"use client";

import { useState } from "react";
import type { LibrarySettingsView } from "@/server/settings/types";
import { CardHead } from "./CardHead";
import { UiToggle } from "./Controls";
import { SettingsIcon } from "./icons";
import { formatIsoDateTime, formatNumber } from "./helpers";

export function LibraryCard({
  library,
  timezone,
  onLibraryChange,
  notify,
}: {
  library: LibrarySettingsView;
  timezone: string;
  onLibraryChange: (next: LibrarySettingsView) => void;
  notify: (message: string, tone?: "ok" | "error") => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle(next: boolean) {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/settings/library", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contributorOptIn: next }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        contributorOptIn?: boolean;
        library?: LibrarySettingsView;
        error?: string;
      };
      if (!res.ok || !data.library) {
        const message = data.error ?? "Could not update Shared Library contribution.";
        setError(message);
        notify(message, "error");
        return;
      }
      onLibraryChange(data.library);
      notify(
        next
          ? "Contributing public posts to the OpenEden Library"
          : "Shared Library contribution turned off",
      );
    } catch {
      const message = "Could not reach the server to update Shared Library contribution.";
      setError(message);
      notify(message, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="settings-card" id="set-library">
      <CardHead
        icon="globe"
        title="Shared OpenEden Library"
        aside={
          <span className={library.contributorOptIn ? "pill green" : "pill gray"}>
            {library.contributorOptIn ? "Opted in" : "Off"}
          </span>
        }
      />
      <p className="sc-sub">
        Opt-in. Contribute public posts and metrics so every OpenEden instance discovers creators
        sooner.
      </p>

      <div className="form-row">
        <div>
          <div className="form-label">Contribute to the shared Library</div>
          <div className="form-help">
            When on, the worker queues public posts from this workspace and pulls new Library
            creators. Turn off to stop future writes and pulls; posts already pulled stay in your
            workspace.
          </div>
        </div>
        <div className="form-control">
          <UiToggle
            id="settings-library-toggle"
            checked={library.contributorOptIn}
            label="Toggle Shared Library contribution"
            disabled={saving}
            onChange={(next) => void toggle(next)}
          />
        </div>
      </div>

      <div className="lib-stat-row" style={{ marginTop: 14 }}>
        <div className="lib-stat">
          <div className="v">{formatNumber(library.pending)}</div>
          <div className="k">pending</div>
        </div>
        <div className="lib-stat">
          <div className="v">{formatNumber(library.sent)}</div>
          <div className="k">sent</div>
        </div>
        <div className="lib-stat">
          <div className="v">{formatNumber(library.failed)}</div>
          <div className="k">failed</div>
        </div>
      </div>

      <div className="sp-row">
        <span>Last sync</span>
        <b>{formatIsoDateTime(library.lastSyncAt, timezone)}</b>
      </div>
      <div className="sp-row">
        <span>Pull cursor</span>
        <b>{formatNumber(library.cursor)}</b>
      </div>

      {error ? (
        <div className="validation" role="alert">
          <SettingsIcon name="alert" size={13} />
          {error}
        </div>
      ) : null}

      <div className="settings-sharing-grid">
        <div className="settings-sharing-box">
          <div className="settings-sharing-title">
            <span className="settings-sharing-ico ok">
              <SettingsIcon name="check" size={12} />
            </span>
            Shared when opted in
          </div>
          <ul>
            <li>Public post text, media URLs, timestamps and public metrics</li>
            <li>Public creator profile snapshot and actor provenance</li>
            <li>Platform + post ID for deduplication</li>
          </ul>
        </div>
        <div className="settings-sharing-box">
          <div className="settings-sharing-title">
            <span className="settings-sharing-ico no">
              <SettingsIcon name="x" size={12} />
            </span>
            Never shared
          </div>
          <ul>
            <li>Apify keys, tokens or connection secrets</li>
            <li>Lists, saved posts, notes or tracking configs</li>
            <li>Workspace or user IDs, emails or media bytes</li>
          </ul>
        </div>
      </div>

      <div className="settings-card-actions">
        <a
          href="https://github.com/hash-anmol/openeden/blob/main/docs/architecture/ARCHITECTURE.md"
          target="_blank"
          rel="noreferrer"
          className="settings-doc-link"
        >
          Shared Library docs <SettingsIcon name="external" size={12} />
        </a>
        <span className="settings-hint">
          Latest public metrics win; first-seen timestamps are kept. Data is keyed by platform +
          post ID.
        </span>
      </div>
    </section>
  );
}
