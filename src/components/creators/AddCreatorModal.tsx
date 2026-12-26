"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { BrandIcon, CreatorIcon } from "./icons";
import { PLATFORMS, PLATFORM_ORDER, type Platform } from "@/lib/adapters/registry";
import {
  detectPlatformFromInput,
  looksLikeProfileUrl,
  normalizeCreatorHandle,
} from "@/lib/creators/handle";
import type { TagSelection, TagSummary } from "@/lib/tags";
import { TagPicker, tagsPayloadFromSelections } from "@/components/tags/TagPicker";

export function AddCreatorModal({
  creatorTypes: _legacyCreatorTypes,
  tagOptions,
  defaults,
  demoMode = false,
  onClose,
  onCreated,
}: {
  creatorTypes?: string[];
  tagOptions?: TagSummary[];
  defaults: { includeReplies: boolean; includeReposts: boolean };
  demoMode?: boolean;
  onClose: () => void;
  onCreated: (handle: string) => void;
}) {
  void _legacyCreatorTypes;
  const [platform, setPlatform] = useState<Platform>("x");
  const [input, setInput] = useState("");
  const [name, setName] = useState("");
  const [tagSelections, setTagSelections] = useState<TagSelection[]>([]);
  const [track, setTrack] = useState(true);
  const [autoScrape, setAutoScrape] = useState(true);
  const [syncMetadata, setSyncMetadata] = useState(true);
  const [includeReplies, setIncludeReplies] = useState(defaults.includeReplies);
  const [includeReposts, setIncludeReposts] = useState(defaults.includeReposts);
  const [error, setError] = useState<string | null>(null);
  const [duplicateHandle, setDuplicateHandle] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState<{
    handle: string;
    message: string;
    queued: boolean;
    batchCount?: number;
    startsInSeconds?: number;
  } | null>(null);

  const meta = PLATFORMS[platform];
  const detectedPlatform = detectPlatformFromInput(input);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (saving) return;
    const parsed = normalizeCreatorHandle(platform, input);
    if (!parsed.ok) {
      setError(parsed.error);
      setDuplicateHandle(null);
      return;
    }
    setSaving(true);
    setError(null);
    setDuplicateHandle(null);
    try {
      const trimmed = input.trim();
      const target = looksLikeProfileUrl(trimmed)
        ? { profileUrl: trimmed }
        : { handle: trimmed };
      const res = await fetch("/api/creators", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          platform,
          ...target,
          name: name.trim() || undefined,
          type: "",
          track,
          autoScrape,
          includeReplies,
          includeReposts,
          syncMetadata,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        existingHandle?: string;
        creator?: { handle?: string };
        autoScrape?: {
          queued?: boolean;
          batchCount?: number;
          startsInSeconds?: number;
          message?: string;
        };
      };
      if (!res.ok) {
        setError(data.error ?? "Could not add creator. Try again.");
        setDuplicateHandle(typeof data.existingHandle === "string" ? data.existingHandle : null);
        setSaving(false);
        return;
      }
      const createdHandle = data.creator?.handle ?? parsed.handle;
      if (tagSelections.length > 0) {
        const payload = tagsPayloadFromSelections(tagSelections);
        await fetch(`/api/creators/${encodeURIComponent(createdHandle)}/tags`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }).catch(() => null);
      }
      const fallbackMessage = autoScrape
        ? "Queued (starts in ~60s) · batching with 1 new creator"
        : "Creator added · scheduled for the next daily run (no immediate scrape).";
      setCreated({
        handle: createdHandle,
        message: data.autoScrape?.message ?? fallbackMessage,
        queued: Boolean(data.autoScrape?.queued),
        batchCount: data.autoScrape?.batchCount,
        startsInSeconds: data.autoScrape?.startsInSeconds,
      });
      setSaving(false);
    } catch {
      setError("Could not reach the server. Try again.");
      setSaving(false);
    }
  }

  function resetForAnother() {
    setCreated(null);
    setInput("");
    setName("");
    setError(null);
    setDuplicateHandle(null);
    setSaving(false);
  }

  return (
    <div className="overlay" id="modal-overlay" onClick={onClose}>
      <div
        className="modal medium"
        id="add-creator-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Add creator"
        onClick={(e) => e.stopPropagation()}
      >
        {created ? (
          <div>
            <div className="modal-head">
              <div>
                <h2 className="modal-title">Creator added</h2>
                <div className="modal-sub">
                  @{created.handle} is now tracked on {meta.name}.
                </div>
              </div>
              <button type="button" className="close-x" aria-label="Close" onClick={onClose}>
                <CreatorIcon name="x" size={17} />
              </button>
            </div>
            <div className="modal-body">
              <div
                id="add-creator-status"
                role="status"
                aria-live="polite"
                style={{
                  border: "1px solid #2b3a2f",
                  background: "rgba(64, 160, 99, 0.12)",
                  color: "#b8e6c5",
                  borderRadius: 10,
                  padding: "12px 14px",
                  fontSize: 13.5,
                  lineHeight: 1.45,
                }}
              >
                {created.message}
              </div>
              <div className="help-line" style={{ marginTop: 10 }}>
                {created.queued
                  ? "New creators added within the next 60 seconds join this same micro-batch."
                  : "You can start a targeted scrape any time from the creators directory."}
                {demoMode
                  ? " Demo Mode · mocked run, no external network calls or spend."
                  : ""}
              </div>
            </div>
            <div className="modal-foot">
              <div className="mf-right">
                <button type="button" className="btn" onClick={resetForAnother}>
                  Add another
                </button>
                <button
                  type="button"
                  className="btn primary"
                  id="add-creator-view-profile"
                  onClick={() => onCreated(created.handle)}
                >
                  View profile
                </button>
              </div>
            </div>
          </div>
        ) : (
        <form onSubmit={submit} noValidate>
          <div className="modal-head">
            <div>
              <h2 className="modal-title">Add creator</h2>
              <div className="modal-sub">
                Track a creator on {meta.name}. Their posts join the next scrape.
              </div>
            </div>
            <button type="button" className="close-x" aria-label="Close" onClick={onClose}>
              <CreatorIcon name="x" size={17} />
            </button>
          </div>
          <div className="modal-body">
            <div className="field-block">
              <label htmlFor="add-handle">{meta.name} handle or profile URL</label>
              <input
                className="text-input"
                id="add-handle"
                value={input}
                onChange={(e) => {
                  const value = e.target.value;
                  setInput(value);
                  setError(null);
                  setDuplicateHandle(null);
                  const detected = detectPlatformFromInput(value);
                  if (detected) setPlatform(detected);
                }}
                placeholder={meta.handleHint}
                autoComplete="off"
                spellCheck={false}
                autoFocus
              />
              <div className="help-line">
                {platform === "substack"
                  ? "Paste a publication URL, substack.com/@handle or custom newsletter domain. Free public RSS · $0 Apify cost · no API key required."
                  : `Paste a profile URL or type the handle. ${meta.actor} · ${meta.price} / ${meta.unit}.`}
              </div>
              {detectedPlatform ? (
                <div
                  className="help-line"
                  id="add-detected-platform"
                  role="status"
                  aria-live="polite"
                >
                  Detected {PLATFORMS[detectedPlatform].name}
                </div>
              ) : null}
            </div>

            <div className="field-block">
              <label>Platform</label>
              <div className="choice-row" id="add-platform-row">
                {PLATFORM_ORDER.map((key) => (
                  <button
                    key={key}
                    type="button"
                    className={`choice-btn ${platform === key ? "active" : ""}`}
                    id={`add-platform-${key}`}
                    aria-pressed={platform === key}
                    onClick={() => {
                      setPlatform(key);
                      setError(null);
                      setDuplicateHandle(null);
                    }}
                  >
                    <BrandIcon platform={key} size={13} /> {PLATFORMS[key].name}
                  </button>
                ))}
              </div>
            </div>

            <div className="field-block">
              <label htmlFor="add-name">Display name (optional)</label>
              <input
                className="text-input"
                id="add-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Defaults to the handle"
                autoComplete="off"
                maxLength={120}
              />
            </div>

            <div className="field-block">
              <label htmlFor="add-tags">Tags (optional)</label>
              <TagPicker
                id="add-tags"
                value={tagSelections}
                onChange={setTagSelections}
                options={tagOptions}
                placeholder="Type a tag and press Enter to create…"
                ariaLabel="Creator tags"
              />
              <div className="help-line">
                Pick as many as you like, or leave empty. New tags are created with a color automatically.
              </div>
            </div>

            <div className="field-block" style={{ marginBottom: 4 }}>
              <label>What to collect</label>
              {platform !== "substack" ? (
              <>
              <div className="inline-toggle-row">
                <span style={{ fontSize: 14, color: "#d9dce2" }}>
                  Include replies
                  <span style={{ display: "block", fontSize: 12, color: "#7f848e" }}>
                    Hidden from Discover by default
                  </span>
                </span>
                <button
                  type="button"
                  className={`toggle sm ${includeReplies ? "on" : ""}`}
                  aria-pressed={includeReplies}
                  aria-label="Include replies"
                  onClick={() => setIncludeReplies((v) => !v)}
                >
                  <span className="knob" />
                </button>
              </div>
              <div className="inline-toggle-row">
                <span style={{ fontSize: 14, color: "#d9dce2" }}>
                  Include reposts
                  <span style={{ display: "block", fontSize: 12, color: "#7f848e" }}>
                    Off keeps the feed to original posts
                  </span>
                </span>
                <button
                  type="button"
                  className={`toggle sm ${includeReposts ? "on" : ""}`}
                  aria-pressed={includeReposts}
                  aria-label="Include reposts"
                  onClick={() => setIncludeReposts((v) => !v)}
                >
                  <span className="knob" />
                </button>
              </div>
              </>
              ) : null}
              <div className="inline-toggle-row">
                <span style={{ fontSize: 14, color: "#d9dce2" }}>
                  Track daily
                  <span style={{ display: "block", fontSize: 12, color: "#7f848e" }}>
                    Off adds the creator paused until you enable tracking
                  </span>
                </span>
                <button
                  type="button"
                  className={`toggle sm ${track ? "on" : ""}`}
                  aria-pressed={track}
                  aria-label="Track daily"
                  onClick={() => setTrack((v) => !v)}
                >
                  <span className="knob" />
                </button>
              </div>
              <div className="inline-toggle-row">
                <span style={{ fontSize: 14, color: "#d9dce2" }}>
                  Start scraping immediately
                  <span style={{ display: "block", fontSize: 12, color: "#7f848e" }}>
                    Queues one debounced micro-batch (~60s). Off schedules the next daily
                    run only — no immediate paid scrape.
                    {demoMode
                      ? " Demo Mode uses mocked data with zero external network calls."
                      : ""}
                  </span>
                </span>
                <button
                  type="button"
                  className={`toggle sm ${autoScrape ? "on" : ""}`}
                  id="add-auto-scrape"
                  aria-pressed={autoScrape}
                  aria-label="Start scraping immediately"
                  onClick={() => setAutoScrape((v) => !v)}
                >
                  <span className="knob" />
                </button>
              </div>
              {platform !== "substack" ? (
              <div className="inline-toggle-row">
                <span style={{ fontSize: 14, color: "#d9dce2" }}>
                  Fetch latest profile details now
                  <span style={{ display: "block", fontSize: 12, color: "#7f848e" }}>
                    Free public metadata lookup (avatar, name, bio). Does not run a paid scrape.
                  </span>
                </span>
                <button
                  type="button"
                  className={`toggle sm ${syncMetadata ? "on" : ""}`}
                  id="add-sync-metadata"
                  aria-pressed={syncMetadata}
                  aria-label="Fetch latest profile details now"
                  onClick={() => setSyncMetadata((v) => !v)}
                >
                  <span className="knob" />
                </button>
              </div>
              ) : null}
            </div>

            {error ? (
              <div className="validation" role="alert" id="add-creator-error">
                <CreatorIcon name="alert" size={14} />
                <span>
                  {error}
                  {duplicateHandle ? (
                    <>
                      {" "}
                      <Link
                        href={`/creators/${encodeURIComponent(duplicateHandle)}`}
                        onClick={onClose}
                        style={{ color: "#9fc6f7", textDecoration: "underline" }}
                      >
                        Open profile
                      </Link>
                    </>
                  ) : null}
                </span>
              </div>
            ) : null}
          </div>
          <div className="modal-foot">
            <div className="mf-right">
              <button type="button" className="btn" onClick={onClose} disabled={saving}>
                Cancel
              </button>
              <button type="submit" className="btn primary" id="add-creator-submit" disabled={saving}>
                <CreatorIcon name={saving ? "refresh" : "plus"} size={16} />
                {saving ? "Adding…" : "Add creator"}
              </button>
            </div>
          </div>
        </form>
        )}
      </div>
    </div>
  );
}
