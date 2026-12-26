"use client";

import { useState } from "react";
import { CreatorAvatar } from "./CreatorAvatar";
import { CreatorIcon } from "./icons";
import { TrackingFields } from "./TrackingFields";
import {
  trackingDraftFrom,
  trackingPatchFromDraft,
  type TrackingStateLike,
} from "@/lib/creators/tracking";

export function ConfigureDrawer({
  creator,
  account,
  onClose,
  onSaved,
}: {
  creator: { name: string; handle: string; avatarUrl?: string | null };
  account: TrackingStateLike;
  onClose: () => void;
  onSaved: (account: TrackingStateLike) => void;
}) {
  const [draft, setDraft] = useState(() => trackingDraftFrom(account));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/creators/${encodeURIComponent(creator.handle)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(trackingPatchFromDraft(draft)),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        account?: TrackingStateLike;
        trackingConfig?: { pinActive?: boolean };
      };
      if (!res.ok) {
        setError(data.error ?? "Could not save tracking settings.");
        setSaving(false);
        return;
      }
      const updated: TrackingStateLike = data.account
        ? {
            enabled: data.account.enabled,
            frequency: data.account.frequency,
            maxPosts: data.account.maxPosts,
            includeReplies: data.account.includeReplies,
            includeReposts: data.account.includeReposts,
            excludeFromFeed: data.account.excludeFromFeed,
            baseline: data.account.baseline,
            pinActive:
              typeof data.trackingConfig?.pinActive === "boolean"
                ? data.trackingConfig.pinActive
                : Boolean(draft.pinActive),
          }
        : trackingDraftFrom(draft);
      onSaved(updated);
    } catch {
      setError("Could not reach the server. Try again.");
      setSaving(false);
    }
  }

  return (
    <div className="overlay drawer-overlay" id="drawer-overlay" onClick={onClose}>
      <aside
        className="drawer"
        id="configure-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Tracking settings"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-head">
          <div>
            <h2 className="drawer-title">Tracking settings</h2>
            <div className="drawer-sub">
              <CreatorAvatar src={creator.avatarUrl} name={creator.name} handle={creator.handle} size="sm" />
              <span>{creator.name}</span>
              <span style={{ color: "#6f747e" }}>@{creator.handle}</span>
            </div>
          </div>
          <button className="close-x" aria-label="Close" onClick={onClose}>
            <CreatorIcon name="x" size={17} />
          </button>
        </div>
        <div className="drawer-body">
          <div className="drawer-section-title">Collection</div>
          <TrackingFields
            draft={draft}
            idPrefix="drawer"
            onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
          />
          {error ? (
            <div className="validation" role="alert">
              <CreatorIcon name="alert" size={14} /> {error}
            </div>
          ) : null}
          <div className="rail-note" style={{ marginTop: 14 }}>
            Changes apply to @{creator.handle}&apos;s next scheduled scrape. Run history lives in Scraping.
          </div>
        </div>
        <div className="drawer-foot">
          <button className="btn" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button className="btn primary" id="drawer-save" onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </aside>
    </div>
  );
}
