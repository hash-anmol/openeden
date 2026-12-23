"use client";

import { useState } from "react";
import type { LibrarySummary } from "@/lib/scraping/types";
import { formatZonedDateTime } from "@/lib/scraping/format";
import { ScrapingIcon } from "./icons";

export function LibraryPanel({
  library,
  timezone,
  onChange,
  notify,
}: {
  library: LibrarySummary;
  timezone: string;
  onChange: (next: LibrarySummary) => void;
  notify: (message: string, tone?: "ok" | "error") => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    if (saving) return;
    setSaving(true);
    setError(null);
    const next = !library.contributorOptIn;
    try {
      const res = await fetch("/api/scraping/library", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contributorOptIn: next }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        contributorOptIn?: boolean;
        library?: LibrarySummary;
        error?: string;
      };
      if (!res.ok || !data.library) {
        setError(data.error ?? "Could not update Shared Library contribution");
        return;
      }
      onChange(data.library);
      notify(
        next
          ? "Contributing public posts to the OpenEden Library"
          : "Shared Library contribution turned off",
      );
    } catch {
      setError("Could not reach the server to update Shared Library contribution.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="scrape-panel" id="scrape-library">
      <div className="sp-head">
        <span className="ico">
          <ScrapingIcon name="globe" size={15} />
        </span>
        <h3>Shared library contribution</h3>
        <button
          type="button"
          className={`toggle sm ${library.contributorOptIn ? "on" : ""}`}
          data-action="sc-toggle-contribute"
          id="library-toggle"
          aria-label="Toggle Shared Library contribution"
          aria-pressed={library.contributorOptIn}
          disabled={saving}
          onClick={() => void toggle()}
          style={{ marginLeft: "auto" }}
        >
          <span className="knob" />
        </button>
      </div>
      <p className="sp-sub">
        Opt-in. Public posts and metrics are upserted into the OpenEden Library so every instance
        sees creators sooner.
      </p>
      <div className="lib-stat-row">
        <div className="lib-stat">
          <div className="v">{library.pending.toLocaleString("en-US")}</div>
          <div className="k">contributions pending</div>
        </div>
        <div className="lib-stat">
          <div className="v">{library.sent.toLocaleString("en-US")}</div>
          <div className="k">contributions sent</div>
        </div>
        <div className="lib-stat">
          <div className="v" style={{ fontSize: 14, lineHeight: "25px" }}>
            {library.lastSyncAt ? formatZonedDateTime(library.lastSyncAt, timezone) : "Not yet"}
          </div>
          <div className="k">
            last sync{library.failed > 0 ? ` · ${library.failed} failed` : ""}
          </div>
        </div>
      </div>
      {error ? (
        <div className="validation" role="alert">
          <ScrapingIcon name="alert" size={13} />
          {error}
        </div>
      ) : null}
      <div className="lib-note">
        Keyed by platform + post ID. Latest metrics win, first-seen is kept. Only public post data,
        author profile snapshot and actor provenance leave your instance — never keys, lists, notes
        or emails.
      </div>
    </section>
  );
}
