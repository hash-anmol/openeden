"use client";

import { useEffect, useReducer, useRef, useState } from "react";
import {
  buildTranscriptFilename,
  buildTranscriptMarkdown,
  fetchTranscriptRequest,
  formatTranscriptTimestamp,
  INITIAL_TRANSCRIPT_STATE,
  searchTranscript,
  splitTranscriptHighlights,
  transcriptReducer,
  type TranscriptPanelState,
  type TranscriptViewMode,
} from "@/lib/discover/transcript";
import { copyTextToClipboard } from "@/lib/discover/clipboard";
import { DIcon } from "@/components/discover/icons";

function HighlightedText({ text, query }: { text: string; query: string }) {
  const parts = splitTranscriptHighlights(text, query);
  return (
    <>
      {parts.map((part, index) =>
        part.match ? (
          <mark className="tp-hit" key={`${index}-${part.text.slice(0, 8)}`}>
            {part.text}
          </mark>
        ) : (
          <span key={`${index}-${part.text.slice(0, 8)}`}>{part.text}</span>
        ),
      )}
    </>
  );
}

export interface TranscriptPanelViewProps {
  state: TranscriptPanelState;
  onFetch: () => void;
  onModeChange?: (mode: TranscriptViewMode) => void;
  onQueryChange?: (query: string) => void;
  onCopy?: () => void;
  onDownload?: () => void;
  copied?: boolean;
}

export function TranscriptPanelView({
  state,
  onFetch,
  onModeChange,
  onQueryChange,
  onCopy,
  onDownload,
  copied = false,
}: TranscriptPanelViewProps) {
  const statusLabel =
    state.status === "idle"
      ? "Not fetched"
      : state.status === "loading"
        ? "Loading"
        : state.status === "error"
          ? "Error"
          : state.data?.cached
            ? "Cached"
            : "Loaded";
  const statusTone =
    state.status === "loaded"
      ? "green"
      : state.status === "error"
        ? "red"
        : state.status === "loading"
          ? "blue"
          : "gray";

  let body: React.ReactNode;
  if (state.status === "idle") {
    body = (
      <div className="tp-idle">
        <p className="tp-note">
          Pull the captions for this video on demand. Captions are cached after the
          first fetch.
        </p>
        <button
          type="button"
          className="btn sm primary"
          id="pd-transcript-fetch"
          onClick={onFetch}
        >
          <DIcon name="book" size={15} /> Fetch transcript
        </button>
      </div>
    );
  } else if (state.status === "loading") {
    body = (
      <div className="tp-state" role="status" aria-live="polite" id="pd-transcript-loading">
        <DIcon name="loader" size={16} className="tp-spin" />
        <span>Fetching transcript…</span>
      </div>
    );
  } else if (state.status === "error") {
    body = (
      <div className="validation tp-error" role="alert" id="pd-transcript-error">
        <DIcon name="alert" size={15} />
        <span>{state.error ?? "Could not fetch transcript."}</span>
        <button
          type="button"
          className="btn sm"
          id="pd-transcript-retry"
          onClick={onFetch}
        >
          Retry
        </button>
      </div>
    );
  } else if (state.data) {
    const { transcript, cached, demo } = state.data;
    const result = searchTranscript(transcript, state.query);
    const activeMatchCount =
      state.viewMode === "plain" ? result.plainMatchCount : result.segmentMatchCount;
    const noMatches = result.hasQuery && activeMatchCount === 0;
    body = (
      <div className="tp-loaded">
        <div className="tp-meta">
          <span>
            {cached ? "Cached" : "Loaded"} · {transcript.language || "en"} ·{" "}
            {transcript.source || "captions"}
          </span>
          {demo ? <span className="pill blue">Demo</span> : null}
          <span className="tp-count">
            {result.hasQuery
              ? `${activeMatchCount} match${activeMatchCount === 1 ? "" : "es"}`
              : `${result.totalSegments} segment${result.totalSegments === 1 ? "" : "s"}`}
          </span>
        </div>
        <div className="tp-controls">
          <div className="tp-toggle" role="group" aria-label="Transcript display mode">
            <button
              type="button"
              id="pd-transcript-plain"
              className={`tp-toggle-btn ${state.viewMode === "plain" ? "active" : ""}`.trim()}
              aria-pressed={state.viewMode === "plain"}
              onClick={() => onModeChange?.("plain")}
            >
              Plain
            </button>
            <button
              type="button"
              id="pd-transcript-timestamps"
              className={`tp-toggle-btn ${state.viewMode === "timestamps" ? "active" : ""}`.trim()}
              aria-pressed={state.viewMode === "timestamps"}
              onClick={() => onModeChange?.("timestamps")}
            >
              Timestamps
            </button>
          </div>
          <input
            type="search"
            className="tp-search"
            id="pd-transcript-search"
            value={state.query}
            placeholder="Search transcript"
            aria-label="Search transcript"
            onChange={(event) => onQueryChange?.(event.target.value)}
          />
          <button
            type="button"
            className="btn sm"
            id="pd-transcript-copy"
            disabled={!onCopy}
            onClick={onCopy}
          >
            <DIcon name="copy" size={14} /> {copied ? "Copied" : "Copy"}
          </button>
          <button
            type="button"
            className="btn sm"
            id="pd-transcript-download"
            disabled={!onDownload}
            onClick={onDownload}
          >
            Download .md
          </button>
        </div>
        {state.viewMode === "timestamps" ? (
          <div className="tp-segments" id="pd-transcript-segments">
            {result.segments.length === 0 ? (
              <div className="tp-empty">
                {noMatches ? `No segments match “${state.query.trim()}”.` : "No segments captured."}
              </div>
            ) : (
              result.segments.map((segment, index) => (
                <div className="tp-segment" key={`${segment.startMs}-${index}`}>
                  <span className="tp-ts">{formatTranscriptTimestamp(segment.startMs)}</span>
                  <span className="tp-seg-text">
                    <HighlightedText text={segment.text} query={state.query} />
                  </span>
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="tp-plain" id="pd-transcript-plain-text">
            {result.plainText ? (
              <HighlightedText text={result.plainText} query={state.query} />
            ) : (
              <span className="tp-empty">Transcript is empty.</span>
            )}
            {noMatches ? (
              <div className="tp-empty">No matches for “{state.query.trim()}”.</div>
            ) : null}
          </div>
        )}
      </div>
    );
  } else {
    body = null;
  }

  return (
    <section className="transcript-panel" id="pd-transcript" aria-label="Video transcript">
      <div className="tp-head">
        <h3 className="tp-title">
          <DIcon name="book" size={15} /> Transcript
        </h3>
        <span className={`pill ${statusTone}`} id="pd-transcript-status">
          {statusLabel}
        </span>
      </div>
      {body}
    </section>
  );
}

export function TranscriptPanel({
  postId,
  title,
  url,
  onToast,
}: {
  postId: string;
  title?: string | null;
  url?: string | null;
  onToast?: (message: string) => void;
}) {
  const [state, dispatch] = useReducer(transcriptReducer, INITIAL_TRANSCRIPT_STATE);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const postIdRef = useRef(postId);
  postIdRef.current = postId;

  useEffect(() => {
    dispatch({ type: "reset" });
    setCopied(false);
  }, [postId]);

  useEffect(() => {
    return () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    };
  }, []);

  async function handleFetch() {
    const requestPostId = postId;
    dispatch({ type: "fetch_start" });
    try {
      const payload = await fetchTranscriptRequest(requestPostId);
      if (postIdRef.current !== requestPostId) return;
      dispatch({ type: "fetch_success", payload });
    } catch (error) {
      if (postIdRef.current !== requestPostId) return;
      dispatch({
        type: "fetch_error",
        error:
          error instanceof Error && error.message
            ? error.message
            : "Could not fetch transcript.",
      });
    }
  }

  async function handleCopy() {
    if (!state.data) return;
    const { transcript } = state.data;
    const value =
      transcript.fullText.trim() ||
      transcript.segments.map((segment) => segment.text).join(" ");
    const ok = await copyTextToClipboard(value);
    if (!ok) {
      onToast?.("Could not copy transcript");
      return;
    }
    setCopied(true);
    onToast?.("Transcript copied");
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 1800);
  }

  function handleDownload() {
    if (!state.data) return;
    const markdown = buildTranscriptMarkdown({
      postId,
      title,
      url,
      transcript: state.data.transcript,
      viewMode: state.viewMode,
    });
    const filename = buildTranscriptFilename(title, postId);
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const href = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(href), 0);
    onToast?.(`Downloaded ${filename}`);
  }

  return (
    <TranscriptPanelView
      state={state}
      onFetch={() => void handleFetch()}
      onModeChange={(mode) => dispatch({ type: "set_mode", mode })}
      onQueryChange={(query) => dispatch({ type: "set_query", query })}
      onCopy={() => void handleCopy()}
      onDownload={handleDownload}
      copied={copied}
    />
  );
}
