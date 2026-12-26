"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { DiscoverMeta, DiscoverPostDetail } from "@/lib/discover/types";
import type { OutlierRules } from "@/lib/scoring";
import { formatInt, formatNumber, relativeTime, formatDateShort } from "@/lib/discover/format";
import { buildOutlierMath, categoryFlagsForPost } from "@/lib/discover/filters";
import { fetchSavedPostIds } from "@/lib/discover/client-api";
import { platformDisplayName } from "@/lib/adapters/registry";
import { PostText } from "@/components/discover/PostCard";
import { MediaBlock } from "@/components/discover/MediaBlock";
import { SavePicker } from "@/components/discover/SavePicker";
import {
  BrandIcon,
  DIcon,
  VerifiedBadge,
  platformBrand,
} from "@/components/discover/icons";

interface PostDetailModalProps {
  detail: DiscoverPostDetail;
  meta: DiscoverMeta;
  rules: OutlierRules;
  savedIds: Set<string>;
  savingIds: Set<string>;
  onClose: () => void;
  onToggleSaved: (postId: string, nextSaved: boolean) => Promise<boolean>;
  onSavedIdsLoaded: (ids: string[]) => void;
  onToast: (message: string) => void;
}

function MetricCard({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="pd-metric">
      <div className="pd-mv" title={formatInt(value)}>
        {value === null ? "—" : formatNumber(value)}
      </div>
      <div className="pd-ml">{label}</div>
    </div>
  );
}

export function PostDetailModal({
  detail,
  meta,
  rules,
  savedIds,
  savingIds,
  onClose,
  onToggleSaved,
  onSavedIdsLoaded,
  onToast,
}: PostDetailModalProps) {
  const [showPicker, setShowPicker] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchSavedPostIds()
      .then((ids) => {
        if (!cancelled) onSavedIdsLoaded(ids);
      })
      .catch(() => {
        // Keep the server-provided saved state when the API is unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, [onSavedIdsLoaded]);

  const creator = detail.creator;
  const saved = savedIds.has(detail.id);
  const saving = savingIds.has(detail.id);
  const asOf = new Date(meta.asOfISO);
  const flags = categoryFlagsForPost(
    {
      multiple: detail.multiple,
      percentile: detail.percentile,
      followers: creator.followers,
      postedAt: detail.postedAt,
    },
    rules,
    asOf,
  );
  const math = buildOutlierMath({
    views: detail.views,
    multiple: detail.multiple,
    baseline: detail.baseline,
    percentile: detail.percentile,
    totalPosts: meta.totalPosts,
    fallbackMedian: creator.medianViews,
  });
  const creatorHref = `/creators/${encodeURIComponent(creator.handle)}`;
  const initial = (creator.name || creator.handle || "?").slice(0, 1).toUpperCase();
  const platformLabel = platformDisplayName(detail.platform);
  const metricItems: { label: string; value: number | null }[] = [
    { label: "Views", value: detail.views },
    { label: "Likes", value: detail.likes },
    { label: "Replies", value: detail.replies },
    { label: "Reposts", value: detail.reposts },
    { label: "Quotes", value: detail.quotes },
    { label: "Bookmarks", value: detail.bookmarks },
  ];
  if (detail.shares !== null) metricItems.push({ label: "Shares", value: detail.shares });
  if (detail.saves !== null) metricItems.push({ label: "Saves", value: detail.saves });

  const hasFlags = flags.breakout || flags.hiddenGem || flags.viralNow || flags.allTimeGreat;
  const isReply = detail.kind === "reply";
  const isQuote = detail.kind === "quote";
  const displayUrl = detail.url
    ? detail.url.replace(/^https?:\/\/(x|twitter)\.com\//i, "x.com/")
    : null;

  return (
    <div
      className="overlay"
      id="modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="modal wide"
        id="post-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Post detail"
      >
        <div className="modal-head">
          <div>
            <h2 className="modal-title">Post detail</h2>
            <div className="modal-sub">
              {platformLabel} · collected in the {meta.snapshotLabel} snapshot
            </div>
          </div>
          <button
            type="button"
            className="close-x"
            id="post-modal-close"
            ref={closeRef}
            onClick={onClose}
            aria-label="Close post detail"
          >
            <DIcon name="x" size={17} />
          </button>
        </div>
        <div className="modal-body">
          <div className="pd-grid">
            <div className="pd-left">
              <div className="pd-post-head">
                <Link
                  href={creatorHref}
                  aria-label={`Open ${creator.name} profile`}
                  tabIndex={-1}
                >
                  {creator.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img className="avatar lg" src={creator.avatarUrl} alt="" />
                  ) : (
                    <span className="avatar lg avatar-fallback">{initial}</span>
                  )}
                </Link>
                <div>
                  <Link
                    href={creatorHref}
                    className="post-name"
                    style={{ fontSize: 17 }}
                  >
                    {creator.name}
                    {creator.verified ? <VerifiedBadge /> : null}
                  </Link>
                  <div className="post-sub" style={{ fontSize: 13.5 }}>
                    @{creator.handle} · {formatDateShort(detail.postedAt)} ·{" "}
                    {relativeTime(detail.postedAt, meta.asOfISO)} ago
                  </div>
                </div>
                <span
                  className="platform-mark"
                  style={{ marginLeft: "auto" }}
                  title={platformLabel}
                  aria-label={platformLabel}
                  role="img"
                >
                  <BrandIcon name={platformBrand(detail.platform)} size={18} />
                </span>
              </div>

              <PostText text={detail.text} id="pd-text" />

              {detail.media ? (
                <div style={{ marginTop: 14 }}>
                  <MediaBlock media={detail.media} />
                </div>
              ) : null}

              <div className="pd-source">
                <span>Source link</span>
                {detail.url ? (
                  <a
                    href={detail.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open original post"
                  >
                    {displayUrl}
                  </a>
                ) : (
                  <span>No source URL captured</span>
                )}
                <span>· metric snapshot {meta.snapshotLabel}</span>
              </div>

              <div className="pd-actions">
                <button
                  type="button"
                  className={`btn ${saved ? "green" : ""}`.trim()}
                  id="pd-save-btn"
                  disabled={saving}
                  aria-pressed={saved}
                  onClick={() => void onToggleSaved(detail.id, !saved)}
                >
                  {saved ? (
                    <BrandIcon name="bookmarkFilled" size={15} />
                  ) : (
                    <DIcon name="bookmark" size={15} />
                  )}{" "}
                  {saved ? "Saved" : "Save post"}
                </button>
                <button
                  type="button"
                  className="btn"
                  id="pd-open-picker"
                  aria-expanded={showPicker}
                  onClick={() => setShowPicker((prev) => !prev)}
                >
                  <DIcon name="folder" size={16} /> Save to list
                </button>
                <Link href={creatorHref} className="btn" id="pd-open-creator">
                  <DIcon name="user" size={16} /> Open creator
                </Link>
                <button
                  type="button"
                  className="btn disabled"
                  disabled
                  title="Draft generation comes later"
                >
                  <DIcon name="sparkle" size={15} /> Generate draft · soon
                </button>
              </div>

              {showPicker ? (
                <SavePicker
                  postId={detail.id}
                  saved={saved}
                  savedCount={savedIds.size}
                  savedBusy={saving}
                  onToggleSaved={onToggleSaved}
                  onToast={onToast}
                />
              ) : null}
            </div>

            <div className="pd-right">
              <div className="pd-metrics">
                {metricItems.map((item) => (
                  <MetricCard key={item.label} label={item.label} value={item.value} />
                ))}
              </div>

              <div className="outlier-box" id="pd-outlier-box">
                <div className="ob-num">{math.headline}</div>
                <div className="ob-label">
                  {math.headline === "—"
                    ? "no eligible baseline"
                    : "outlier multiple vs creator median"}
                </div>
                <div className="ob-note">{math.formula}</div>
                {math.detail ? <div className="ob-note">{math.detail}</div> : null}
              </div>

              <div className="pd-side-title">Flags</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {flags.breakout ? <span className="pill green">Breakout</span> : null}
                {flags.hiddenGem ? <span className="pill blue">Hidden gem</span> : null}
                {flags.viralNow ? <span className="pill amber">Viral now</span> : null}
                {flags.allTimeGreat ? (
                  <span className="pill purple">All-time great</span>
                ) : null}
                {isReply ? <span className="pill gray">Reply</span> : null}
                {isQuote ? <span className="pill gray">Quote</span> : null}
                {!hasFlags && !isReply && !isQuote ? (
                  <span className="pill gray">No outlier flags</span>
                ) : null}
              </div>

              <div className="pd-side-title">Creator</div>
              <Link
                href={creatorHref}
                style={{ display: "flex", alignItems: "center", gap: 9, color: "inherit" }}
              >
                {creator.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="avatar sm" src={creator.avatarUrl} alt="" />
                ) : (
                  <span className="avatar sm avatar-fallback">{initial}</span>
                )}
                <span>
                  <span style={{ fontSize: 13.5, fontWeight: 650, display: "block" }}>
                    {creator.name}
                  </span>
                  <span style={{ fontSize: 12, color: "#858a94" }}>
                    @{creator.handle} · {formatNumber(creator.followers)} followers
                  </span>
                </span>
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
