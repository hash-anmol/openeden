"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { DiscoverMeta, DiscoverPostDetail } from "@/lib/discover/types";
import type { TagSummary } from "@/lib/tags";
import { TagPicker, TagChip, tagSelectionsFromTags, tagsPayloadFromSelections } from "@/components/tags/TagPicker";
import type { OutlierRules } from "@/lib/scoring";
import { formatInt, formatNumber, relativeTime, formatDateShort } from "@/lib/discover/format";
import { buildOutlierMath, categoryFlagsForPost } from "@/lib/discover/filters";
import { fetchSavedPostIds } from "@/lib/discover/client-api";
import { platformDisplayName } from "@/lib/adapters/registry";
import { PostText } from "@/components/discover/PostCard";
import { MediaBlock } from "@/components/discover/MediaBlock";
import { SavePicker } from "@/components/discover/SavePicker";
import { AgentSendButton } from "@/components/agents/AgentSendButton";
import { postAgentContext } from "@/lib/agents/context";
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
  tagOptions?: TagSummary[];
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
  tagOptions,
}: PostDetailModalProps) {
  const router = useRouter();
  const [showPicker, setShowPicker] = useState(false);
  const [postTags, setPostTags] = useState<TagSummary[]>(detail.tags ?? []);
  const [editingTags, setEditingTags] = useState(false);
  const [savingTags, setSavingTags] = useState(false);
  const [knownTagOptions, setKnownTagOptions] = useState<TagSummary[]>(tagOptions ?? []);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setPostTags(detail.tags ?? []);
    setEditingTags(false);
  }, [detail.id, detail.tags]);

  useEffect(() => {
    if (tagOptions) setKnownTagOptions(tagOptions);
  }, [tagOptions]);

  const mergedTagOptions = useMemo(() => {
    const seen = new Set<string>();
    const merged: TagSummary[] = [];
    for (const tag of [...(tagOptions ?? []), ...knownTagOptions]) {
      if (seen.has(tag.id)) continue;
      seen.add(tag.id);
      merged.push(tag);
    }
    return merged;
  }, [tagOptions, knownTagOptions]);

  async function savePostTags(next: ReturnType<typeof tagSelectionsFromTags>) {
    if (savingTags) return;
    const previous = postTags;
    const payload = tagsPayloadFromSelections(next);
    setSavingTags(true);
    try {
      const response = await fetch(`/api/posts/${encodeURIComponent(detail.id)}/tags`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        tags?: TagSummary[];
      };
      if (!response.ok || !Array.isArray(data.tags)) {
        throw new Error(data.error ?? "Could not update post tags.");
      }
      setPostTags(data.tags);
      setKnownTagOptions((current) => {
        const seen = new Set(current.map((tag) => tag.id));
        const merged = [...current];
        for (const tag of data.tags ?? []) {
          if (!seen.has(tag.id)) {
            seen.add(tag.id);
            merged.push(tag);
          }
        }
        return merged;
      });
      onToast("Post tags updated");
      router.refresh();
    } catch (error) {
      setPostTags(previous);
      onToast(error instanceof Error && error.message ? error.message : "Could not update post tags.");
    } finally {
      setSavingTags(false);
    }
  }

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
                <AgentSendButton
                  id="pd-send-agent"
                  className="btn"
                  context={postAgentContext({
                    postId: detail.id,
                    postUrl: detail.url,
                    platform: detail.platform,
                    kind: detail.kind,
                    mediaKind: detail.media?.type ?? null,
                    creatorHandle: creator.handle,
                    creatorName: creator.name,
                    title: detail.text.slice(0, 80),
                    excerpt: detail.text,
                  })}
                />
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

              <div className="pd-side-title">Tags</div>
              <div id="pd-tags-editor">
                {!editingTags ? (
                  <div className="pd-tags-row">
                    {postTags.map((tag) => (
                      <TagChip key={tag.id} tag={tag} readOnly />
                    ))}
                    <button
                      type="button"
                      className="tag-edit-btn"
                      id="pd-edit-tags"
                      onClick={() => setEditingTags(true)}
                    >
                      <DIcon name="plus" size={12} />
                      {postTags.length === 0 ? "Add tags" : "Edit"}
                    </button>
                  </div>
                ) : (
                  <div className="pd-tags-row">
                    {postTags
                      .filter((tag) => tag.source === "ai")
                      .map((tag) => (
                        <TagChip key={tag.id} tag={tag} readOnly />
                      ))}
                    <TagPicker
                      id="pd-tag-picker"
                      value={tagSelectionsFromTags(postTags, ["user"])}
                      options={tagOptions ? mergedTagOptions : undefined}
                      onChange={(next) => void savePostTags(next)}
                      disabled={savingTags}
                      placeholder="Add or create a tag…"
                      ariaLabel="Post tags"
                      compact
                    />
                    <button
                      type="button"
                      className="btn xs"
                      id="pd-tags-done"
                      disabled={savingTags}
                      onClick={() => setEditingTags(false)}
                    >
                      {savingTags ? "Saving…" : "Done"}
                    </button>
                  </div>
                )}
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
              {(creator.tags ?? []).length > 0 ? (
                <div className="pd-tags-row pd-creator-tags">
                  {(creator.tags ?? []).map((tag) => (
                    <TagChip key={tag.id} tag={tag} readOnly />
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
