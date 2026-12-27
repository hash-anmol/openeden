"use client";

import { useEffect, useState } from "react";
import type { PublicYouTubeSettings } from "@/server/settings/types";
import { CardHead } from "./CardHead";
import { SettingsIcon } from "./icons";

const STRATEGY_OPTIONS: { value: PublicYouTubeSettings["strategy"]; label: string }[] = [
  { value: "auto", label: "Auto (recommended)" },
  { value: "rss_api", label: "RSS + YouTube API" },
  { value: "rss_apify", label: "RSS + Apify stats" },
  { value: "apify_only", label: "Apify only" },
];

export function YouTubeCard({
  youtube,
  onYouTubeChange,
  notify,
}: {
  youtube: PublicYouTubeSettings;
  onYouTubeChange: (next: PublicYouTubeSettings) => void;
  notify: (message: string, tone?: "ok" | "error") => void;
}) {
  const [apiKey, setApiKey] = useState("");
  const [keySaving, setKeySaving] = useState(false);
  const [strategy, setStrategy] = useState(youtube.strategy);
  const [transcriptActor, setTranscriptActor] = useState(youtube.transcriptActor);
  const [costCap, setCostCap] = useState(() => String(youtube.transcriptCostCapUsd));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setStrategy(youtube.strategy);
    setTranscriptActor(youtube.transcriptActor);
    setCostCap(String(youtube.transcriptCostCapUsd));
  }, [youtube.strategy, youtube.transcriptActor, youtube.transcriptCostCapUsd]);

  async function patch(body: Record<string, unknown>, successMessage: string) {
    const res = await fetch("/api/settings/youtube", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as {
      youtube?: PublicYouTubeSettings;
      error?: string;
    };
    if (!res.ok || !data.youtube) {
      throw new Error(data.error ?? "Could not update YouTube settings.");
    }
    onYouTubeChange(data.youtube);
    notify(successMessage);
  }

  async function handleSaveKey(event: React.FormEvent) {
    event.preventDefault();
    if (keySaving) return;
    const trimmed = apiKey.trim();
    if (!trimmed) {
      setError("Paste a YouTube Data API v3 key to save.");
      return;
    }
    setKeySaving(true);
    setError(null);
    try {
      await patch({ apiKey: trimmed }, "YouTube Data API key saved encrypted");
      setApiKey("");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save the YouTube key.";
      setError(message);
      notify(message, "error");
    } finally {
      setKeySaving(false);
    }
  }

  async function handleClearKey() {
    if (keySaving) return;
    setKeySaving(true);
    setError(null);
    try {
      await patch({ apiKey: null }, "YouTube Data API key cleared");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not clear the YouTube key.";
      setError(message);
      notify(message, "error");
    } finally {
      setKeySaving(false);
    }
  }

  async function handleSaveSettings(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const parsedCap = Number(costCap);
    if (!Number.isFinite(parsedCap) || parsedCap < 0.01 || parsedCap > 5) {
      setError("Per-transcript guardrail must be between $0.01 and $5.00.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await patch(
        {
          strategy,
          transcriptActor: transcriptActor.trim() || null,
          transcriptCostCapUsd: parsedCap,
        },
        "YouTube scraping settings saved",
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save YouTube settings.";
      setError(message);
      notify(message, "error");
    } finally {
      setSaving(false);
    }
  }

  const strategyDirty =
    strategy !== youtube.strategy ||
    transcriptActor.trim() !== youtube.transcriptActor ||
    Math.abs(Number(costCap) - youtube.transcriptCostCapUsd) > 0.0001;

  return (
    <section className="settings-card" id="set-youtube">
      <CardHead
        icon="youtube"
        title="YouTube two-tier ingestion"
        aside={<span className="pill blue">{youtube.activeStrategy}</span>}
      />
      <p className="sc-sub">{youtube.strategyNote}</p>

      <div className="form-row">
        <div>
          <div className="form-label">YouTube Data API v3 key (optional)</div>
          <div className="form-help">
            Stored encrypted at rest and used only to batch-enrich up to 50 video IDs per
            <code> videos.list </code> request. Leaving this unset keeps RSS discovery on the
            low-cost Apify stats fallback.
          </div>
          <div className="key-line" style={{ marginTop: 8 }}>
            <SettingsIcon name="lock" size={13} />
            <span>{youtube.maskedKey}</span>
            <span className="last4">
              {youtube.hasApiKey ? "encrypted" : "no key stored"}
            </span>
          </div>
        </div>
        <div className="form-control">
          <form onSubmit={(event) => void handleSaveKey(event)} style={{ display: "grid", gap: 8 }}>
            <input
              type="password"
              aria-label="YouTube Data API v3 key"
              id="settings-youtube-api-key"
              autoComplete="off"
              placeholder="AIza…"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              maxLength={300}
            />
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button
                type="button"
                className="btn xs dark"
                id="settings-clear-youtube-key"
                onClick={() => void handleClearKey()}
                disabled={keySaving || !youtube.hasApiKey}
              >
                Clear key
              </button>
              <button
                type="submit"
                className="btn xs dark"
                id="settings-save-youtube-key"
                disabled={keySaving || !apiKey.trim()}
              >
                {keySaving ? "Saving…" : "Save key"}
              </button>
            </div>
          </form>
        </div>
      </div>

      <form onSubmit={(event) => void handleSaveSettings(event)}>
        <div className="field-grid">
          <div className="field">
            <label htmlFor="settings-youtube-strategy">Tier 1 strategy</label>
            <select
              id="settings-youtube-strategy"
              value={strategy}
              onChange={(event) =>
                setStrategy(event.target.value as PublicYouTubeSettings["strategy"])
              }
            >
              {STRATEGY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <span className="settings-field-note">
              Free RSS discovery runs first; Apify remains available for archive backfill.
            </span>
          </div>
          <div className="field">
            <label htmlFor="settings-youtube-transcript-actor">Transcript actor (optional)</label>
            <input
              id="settings-youtube-transcript-actor"
              value={transcriptActor}
              onChange={(event) => setTranscriptActor(event.target.value)}
              placeholder="streamers/youtube-scraper"
              maxLength={120}
            />
            <span className="settings-field-note">
              Used only on-demand when a transcript is requested; scheduled runs never download
              subtitles or MP4s.
            </span>
          </div>
          <div className="field">
            <label htmlFor="settings-youtube-transcript-cost">Per-transcript cost guardrail (USD)</label>
            <input
              id="settings-youtube-transcript-cost"
              type="number"
              min={0.01}
              max={5}
              step={0.01}
              value={costCap}
              onChange={(event) => setCostCap(event.target.value)}
            />
            <span className="settings-field-note">
              Estimate used as the Apify <code>maxTotalChargeUsd</code> reserve for one on-demand
              transcript. Actual pricing may vary.
            </span>
          </div>
        </div>
        <div className="form-row">
          <div>
            <div className="form-label">Pricing transparency</div>
            <div className="form-help">{youtube.pricingNote}</div>
          </div>
          <div className="form-control">
            <button
              type="submit"
              className="btn xs dark"
              id="settings-save-youtube-settings"
              disabled={saving || !strategyDirty}
            >
              {saving ? "Saving…" : "Save YouTube settings"}
            </button>
          </div>
        </div>
      </form>

      {error ? (
        <div className="validation" role="alert">
          <SettingsIcon name="alert" size={13} />
          {error}
        </div>
      ) : null}
    </section>
  );
}
