"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { BrandIcon, CreatorIcon } from "./icons";
import { PLATFORMS, PLATFORM_ORDER, type Platform } from "@/lib/adapters/registry";
import {
  detectPlatformFromInput,
  looksLikeProfileUrl,
  normalizeCreatorHandle,
} from "@/lib/creators/handle";
import {
  BULK_STATUS_LABELS,
  MAX_BULK_IMPORT_LINES,
  parseBulkCreatorInput,
} from "@/lib/creators/bulk-parse";
import type { TagSelection, TagSummary } from "@/lib/tags";
import { TagPicker, tagsPayloadFromSelections } from "@/components/tags/TagPicker";

type AddMode = "single" | "bulk";

interface BulkRowView {
  lineNumber: number;
  raw?: string;
  platform?: string | null;
  platformLabel?: string | null;
  handle?: string | null;
  profileUrl?: string | null;
  status: string;
  statusLabel?: string | null;
  error?: string | null;
  duplicateOf?: number | null;
  outcome?: "created" | "skipped" | "failed" | "ready";
  creatorId?: string;
  warning?: string | null;
}

interface BulkCountsView {
  total?: number;
  ready?: number;
  alreadyTracked?: number;
  duplicate?: number;
  invalid?: number;
  created?: number;
  skipped?: number;
  failed?: number;
}

interface BulkResponse {
  ok?: boolean;
  dryRun?: boolean;
  error?: string;
  rows?: BulkRowView[];
  counts?: BulkCountsView;
  readyCount?: number;
}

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
  const [mode, setMode] = useState<AddMode>("single");
  const [bulkText, setBulkText] = useState("");
  const [bulkRows, setBulkRows] = useState<BulkRowView[]>([]);
  const [bulkCounts, setBulkCounts] = useState<BulkCountsView | null>(null);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkPreviewed, setBulkPreviewed] = useState(false);
  const [bulkResult, setBulkResult] = useState<BulkResponse | null>(null);
  const [bulkLists, setBulkLists] = useState<{ id: string; name: string; kind: string }[]>([]);
  const [bulkListId, setBulkListId] = useState("");

  const meta = PLATFORMS[platform];
  const detectedPlatform = detectPlatformFromInput(input);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (mode === "bulk") {
      void previewBulk();
      return;
    }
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

  useEffect(() => {
    if (mode !== "bulk") return;
    let cancelled = false;
    fetch("/api/lists", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { lists: [] }))
      .then((data: { lists?: Array<{ id?: string; name?: string; kind?: string }> }) => {
        if (cancelled) return;
        const lists = Array.isArray(data.lists)
          ? data.lists
              .filter((item) => item.id && item.name && item.kind === "creators")
              .map((item) => ({
                id: String(item.id),
                name: String(item.name),
                kind: String(item.kind),
              }))
          : [];
        setBulkLists(lists);
      })
      .catch(() => {
        if (!cancelled) setBulkLists([]);
      });
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const localBulkPreview = useMemo(
    () => parseBulkCreatorInput(bulkText, { defaultPlatform: platform }),
    [bulkText, platform],
  );

  function resetBulkPreview() {
    setBulkRows([]);
    setBulkCounts(null);
    setBulkPreviewed(false);
    setBulkResult(null);
    setBulkError(null);
  }

  function bulkRequestBody() {
    const tags = tagsPayloadFromSelections(tagSelections);
    return {
      text: bulkText,
      defaultPlatform: platform,
      ...tags,
      listId: bulkListId || undefined,
      track,
      autoScrape: false,
      syncMetadata: false,
      includeReplies,
      includeReposts,
    };
  }

  async function previewBulk() {
    if (bulkBusy) return;
    if (!bulkText.trim()) {
      setBulkError("Paste at least one creator URL or handle.");
      return;
    }
    setBulkBusy(true);
    setBulkError(null);
    setBulkResult(null);
    try {
      const res = await fetch("/api/creators/bulk?dryRun=1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bulkRequestBody()),
      });
      const data = (await res.json().catch(() => ({}))) as BulkResponse;
      if (!res.ok) {
        setBulkError(data.error ?? "Could not preview imports.");
        setBulkRows([]);
        setBulkCounts(null);
        setBulkPreviewed(false);
        return;
      }
      setBulkRows(data.rows ?? []);
      setBulkCounts(data.counts ?? null);
      setBulkPreviewed(true);
    } catch {
      const fallback = localBulkPreview;
      if (fallback.tooMany || fallback.total === 0) {
        setBulkError(fallback.error ?? "Could not preview imports.");
        setBulkRows([]);
        setBulkCounts(null);
        setBulkPreviewed(false);
      } else {
        setBulkRows(
          fallback.rows.map((row) => ({
            ...row,
            statusLabel: row.statusLabel ?? BULK_STATUS_LABELS[row.status],
          })),
        );
        setBulkCounts({
          total: fallback.rows.length,
          ready: fallback.readyCount,
          alreadyTracked: fallback.alreadyTrackedCount,
          duplicate: fallback.duplicateCount,
          invalid: fallback.invalidCount,
        });
        setBulkPreviewed(true);
        setBulkError("Previewed locally — server check unavailable.");
      }
    } finally {
      setBulkBusy(false);
    }
  }

  async function submitBulk() {
    if (bulkBusy) return;
    setBulkBusy(true);
    setBulkError(null);
    try {
      const res = await fetch("/api/creators/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bulkRequestBody()),
      });
      const data = (await res.json().catch(() => ({}))) as BulkResponse;
      if (!res.ok) {
        setBulkError(data.error ?? "Could not import creators.");
        return;
      }
      setBulkResult(data);
      setBulkRows(data.rows ?? []);
      setBulkCounts(data.counts ?? null);
      setBulkPreviewed(true);
    } catch {
      setBulkError("Could not reach the server. Try again.");
    } finally {
      setBulkBusy(false);
    }
  }

  function resetForAnother() {
    setCreated(null);
    setInput("");
    setName("");
    setError(null);
    setDuplicateHandle(null);
    setSaving(false);
    resetBulkPreview();
    setBulkText("");
    setBulkListId("");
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
                {mode === "bulk"
                  ? "Paste mixed creator URLs or handles (one per line, up to 50) and preview before importing."
                  : `Track a creator on ${meta.name}. Their posts join the next scrape.`}
              </div>
            </div>
            <button type="button" className="close-x" aria-label="Close" onClick={onClose}>
              <CreatorIcon name="x" size={17} />
            </button>
          </div>
          <div className="modal-body">
            <div className="add-mode-tabs" role="tablist" aria-label="Add creator mode">
              <button
                type="button"
                role="tab"
                id="add-mode-single"
                aria-selected={mode === "single"}
                className={`add-mode-tab ${mode === "single" ? "active" : ""}`.trim()}
                onClick={() => {
                  setMode("single");
                  setError(null);
                }}
              >
                Single
              </button>
              <button
                type="button"
                role="tab"
                id="add-mode-bulk"
                aria-selected={mode === "bulk"}
                className={`add-mode-tab ${mode === "bulk" ? "active" : ""}`.trim()}
                onClick={() => {
                  setMode("bulk");
                  setError(null);
                }}
              >
                Bulk import
              </button>
            </div>
            {mode === "bulk" ? (
              <>
                <div className="field-block">
                  <label htmlFor="bulk-input">Bulk URLs or handles (one per line)</label>
                  <textarea
                    className="text-input bulk-input"
                    id="bulk-input"
                    value={bulkText}
                    onChange={(e) => {
                      setBulkText(e.target.value);
                      resetBulkPreview();
                    }}
                    rows={6}
                    placeholder={"https://x.com/dannichen\nhttps://www.youtube.com/@Apify\nhttps://www.linkedin.com/in/maya-chen\ninstagram.com/creator\nhttps://newsletter.substack.com\n@handle (uses the selected platform)"}
                    spellCheck={false}
                    autoFocus
                  />
                  <div className="help-line">
                    Mixed X, YouTube, LinkedIn, Instagram and Substack URLs or handles. Blank
                    lines and # comments are ignored. Up to {MAX_BULK_IMPORT_LINES} lines; prefix
                    ambiguous handles with platform: (for example youtube:@channel).
                  </div>
                  <div className="help-line" id="bulk-line-count">
                    {localBulkPreview.total} line{localBulkPreview.total === 1 ? "" : "s"} detected
                    {localBulkPreview.total > MAX_BULK_IMPORT_LINES
                      ? ` · over the ${MAX_BULK_IMPORT_LINES}-line cap`
                      : ""}
                  </div>
                </div>

                <div className="field-block">
                  <label>Default platform for plain handles</label>
                  <div className="choice-row" id="bulk-platform-row">
                    {PLATFORM_ORDER.map((key) => (
                      <button
                        key={key}
                        type="button"
                        className={`choice-btn ${platform === key ? "active" : ""}`}
                        id={`bulk-platform-${key}`}
                        aria-pressed={platform === key}
                        onClick={() => {
                          setPlatform(key);
                          resetBulkPreview();
                        }}
                      >
                        <BrandIcon platform={key} size={13} /> {PLATFORMS[key].name}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="field-block">
                  <label htmlFor="bulk-tags">Tags (optional for every imported creator)</label>
                  <TagPicker
                    id="bulk-tags"
                    value={tagSelections}
                    onChange={setTagSelections}
                    options={tagOptions}
                    placeholder="Type a tag and press Enter to create…"
                    ariaLabel="Bulk creator tags"
                  />
                </div>

                <div className="field-block">
                  <label htmlFor="bulk-target-list">Add to list (optional)</label>
                  <select
                    className="text-input"
                    id="bulk-target-list"
                    value={bulkListId}
                    onChange={(e) => {
                      setBulkListId(e.target.value);
                      resetBulkPreview();
                    }}
                  >
                    <option value="">No list</option>
                    {bulkLists.map((list) => (
                      <option key={list.id} value={list.id}>
                        {list.name}
                      </option>
                    ))}
                  </select>
                </div>

                {bulkError ? (
                  <div className="validation" role="alert" id="bulk-error">
                    <CreatorIcon name="alert" size={14} />
                    <span>{bulkError}</span>
                  </div>
                ) : null}

                {bulkRows.length > 0 ? (
                  <div className="bulk-preview" id="bulk-preview">
                    <div className="bulk-preview-head">
                      <span>Dry-run preview</span>
                      <span>
                        Ready {bulkCounts?.ready ?? 0} · Already tracked{" "}
                        {bulkCounts?.alreadyTracked ?? 0} · Duplicate {bulkCounts?.duplicate ?? 0}{" "}
                        · Invalid {bulkCounts?.invalid ?? 0}
                      </span>
                    </div>
                    <div className="bulk-preview-scroll">
                      <table className="tbl bulk-preview-table">
                        <thead>
                          <tr>
                            <th>Line</th>
                            <th>Platform</th>
                            <th>Handle / URL</th>
                            <th>Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {bulkRows.map((row) => {
                            const statusLabel =
                              row.outcome === "created"
                                ? "Created"
                                : row.outcome === "skipped" && row.status === "ready"
                                  ? "Skipped"
                                  : row.outcome === "failed" && row.status !== "invalid"
                                    ? "Failed"
                                    : row.statusLabel ?? BULK_STATUS_LABELS[row.status as keyof typeof BULK_STATUS_LABELS] ?? row.status;
                            return (
                              <tr key={`${row.lineNumber}-${row.raw ?? row.handle ?? ""}`}>
                                <td>{row.lineNumber}</td>
                                <td>{row.platformLabel ?? row.platform ?? "—"}</td>
                                <td>
                                  {row.handle ? `@${row.handle}` : row.raw ?? "—"}
                                  {row.profileUrl ? (
                                    <span className="bulk-preview-url">{row.profileUrl}</span>
                                  ) : null}
                                </td>
                                <td>
                                  <span className={`bulk-status bulk-status-${row.status}`}>
                                    {statusLabel}
                                  </span>
                                  {row.error ? (
                                    <span className="bulk-preview-error">{row.error}</span>
                                  ) : null}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : null}

                {bulkResult && !bulkResult.dryRun ? (
                  <div className="help-line" id="bulk-result" role="status">
                    Imported {bulkResult.counts?.created ?? 0} · Skipped{" "}
                    {bulkResult.counts?.skipped ?? 0} · Failed {bulkResult.counts?.failed ?? 0}.
                  </div>
                ) : null}
              </>
            ) : (
            <>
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
            </>
            )}
          </div>
          <div className="modal-foot">
            <div className="mf-right">
              <button type="button" className="btn" onClick={onClose} disabled={saving || bulkBusy}>
                Cancel
              </button>
              {mode === "bulk" ? (
                bulkResult && !bulkResult.dryRun ? (
                  <button
                    type="button"
                    className="btn primary"
                    id="bulk-done"
                    onClick={() => {
                      const firstCreated = bulkRows.find((row) => row.outcome === "created" && row.handle);
                      if (firstCreated?.handle) onCreated(firstCreated.handle);
                      else onClose();
                    }}
                  >
                    Done
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn"
                      id="bulk-preview-btn"
                      onClick={() => void previewBulk()}
                      disabled={bulkBusy || !bulkText.trim()}
                    >
                      {bulkBusy ? "Checking…" : "Preview import"}
                    </button>
                    <button
                      type="button"
                      className="btn primary"
                      id="bulk-import-submit"
                      onClick={() => void submitBulk()}
                      disabled={
                        bulkBusy ||
                        !bulkPreviewed ||
                        (bulkCounts?.ready ?? 0) <= 0 ||
                        Boolean(bulkError && bulkError.includes("unavailable"))
                      }
                    >
                      <CreatorIcon name={bulkBusy ? "refresh" : "plus"} size={16} />
                      {bulkBusy
                        ? "Importing…"
                        : `Import ${bulkCounts?.ready ?? 0} creator${
                            (bulkCounts?.ready ?? 0) === 1 ? "" : "s"
                          }`}
                    </button>
                  </>
                )
              ) : (
                <button type="submit" className="btn primary" id="add-creator-submit" disabled={saving}>
                  <CreatorIcon name={saving ? "refresh" : "plus"} size={16} />
                  {saving ? "Adding…" : "Add creator"}
                </button>
              )}
            </div>
          </div>
        </form>
        )}
      </div>
    </div>
  );
}
