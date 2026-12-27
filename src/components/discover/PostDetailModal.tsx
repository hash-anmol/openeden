"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { DiscoverMeta, DiscoverPostDetail } from "@/lib/discover/types";
import type { TagSummary } from "@/lib/tags";
import { TagPicker, TagChip, tagSelectionsFromTags, tagsPayloadFromSelections } from "@/components/tags/TagPicker";
import { baselineMetricLabel, primaryMetric, type OutlierRules } from "@/lib/scoring";
import { MediaBlock } from "@/components/discover/MediaBlock";
import {
  formatDateShort,
  formatInt,
  formatNumber,
  formatPostDisplayUrl,
  platformTooltip,
  relativeTime,
} from "@/lib/discover/format";
import { buildOutlierMath, categoryFlagsForPost } from "@/lib/discover/filters";
import { fetchSavedPostIds } from "@/lib/discover/client-api";
import { buildAgentReference } from "@/lib/discover/transcript";
import { copyTextToClipboard } from "@/lib/discover/clipboard";
import {
  extractYouTubeVideoId,
  isYouTubeShort,
  youTubeEmbedUrl,
} from "@/lib/youtube/video";
import { PostText } from "@/components/discover/PostCard";
import { PostMediaViewer } from "@/components/discover/PostMediaViewer";
import { AvatarImage } from "@/components/discover/SafeImage";
import { SavePicker } from "@/components/discover/SavePicker";
import { AgentSendButton } from "@/components/agents/AgentSendButton";
import { postAgentContext } from "@/lib/agents/context";
import { StudyTitleFrameButton } from "@/components/discover/StudyTitleFrameButton";
import { TranscriptPanel } from "@/components/discover/TranscriptPanel";
import { UserNoteEditor } from "@/components/discover/UserNoteEditor";
import { YouTubeThumbnail } from "@/components/discover/YouTubeVideoCard";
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
  const [showPicker, setShowPicker] = useState(false);
  const [embedLoaded, setEmbedLoaded] = useState(false);
  const [agentCopied, setAgentCopied] = useState(false);
  const [postTags, setPostTags] = useState<TagSummary[]>(detail.tags ?? []);
  const [editingTags, setEditingTags] = useState(false);
  const [savingTags, setSavingTags] = useState(false);
  const [knownTagOptions, setKnownTagOptions] = useState<TagSummary[]>(tagOptions ?? []);
  const closeRef = useRef<HTMLButtonElement>(null);
  const agentCopiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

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
    setEmbedLoaded(false);
    setAgentCopied(false);
  }, [detail.id]);

  useEffect(() => {
    return () => {
      if (agentCopiedTimer.current) clearTimeout(agentCopiedTimer.current);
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
  const metricLabel = baselineMetricLabel({
    platform: detail.platform,
    kind: detail.kind,
    media: detail.media,
  });
  const primary = primaryMetric({
    platform: detail.platform,
    kind: detail.kind,
    media: detail.media,
    views: detail.views,
    likes: detail.likes,
    replies: detail.replies,
    comments: detail.replies,
  });
  const math = buildOutlierMath({
    views: detail.views,
    value: primary.value,
    metricLabel,
    multiple: detail.multiple,
    baseline: detail.baseline,
    percentile: detail.percentile,
    totalPosts: meta.totalPosts,
    fallbackMedian: creator.medianViews,
  });
  const creatorHref = `/creators/${encodeURIComponent(creator.handle)}`;
  const platformLabel = platformTooltip(detail.platform);
  const isNewsletter = detail.platform === "substack";
  const articleTitle = detail.title?.trim() || "";
  const articleSubtitle = detail.subtitle?.trim() || "";
  const articleBody =
    detail.readerText?.trim() ||
    detail.excerpt?.trim() ||
    detail.text?.trim() ||
    "";
  const articleFallbackBody = detail.text?.trim() || "";
  const articleParagraphs = articleBody
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  const readingTimeMinutes = detail.readingTimeMinutes ?? 1;
  const isYouTube = detail.platform === "youtube";
  const videoId = isYouTube
    ? (extractYouTubeVideoId(detail.url) ??
      extractYouTubeVideoId(detail.platformPostId) ??
      extractYouTubeVideoId(detail.thumbnailUrl))
    : null;
  const embedUrl = videoId ? youTubeEmbedUrl(videoId) : null;
  const isShort =
    isYouTube &&
    isYouTubeShort({
      kind: detail.kind,
      url: detail.url,
      mediaKind: detail.mediaKind,
      title: detail.title,
    });
  const videoTitle = detail.title?.trim() || "Untitled video";
  const description = detail.text?.trim() ?? "";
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
  const displayUrl = formatPostDisplayUrl(detail.url, detail.platform);

  async function handleCopyAgentReference() {
    const reference = buildAgentReference({
      postId: detail.id,
      url: detail.url,
      platform: detail.platform,
      title: detail.title,
      creatorHandle: creator.handle,
    });
    const ok = await copyTextToClipboard(reference);
    if (!ok) {
      onToast("Could not copy agent reference");
      return;
    }
    setAgentCopied(true);
    onToast("Agent reference copied");
    if (agentCopiedTimer.current) clearTimeout(agentCopiedTimer.current);
    agentCopiedTimer.current = setTimeout(() => setAgentCopied(false), 1800);
  }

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
            <h2 className="modal-title">{isNewsletter ? "Article preview" : "Post detail"}</h2>
            <div className="modal-sub">
              {platformLabel}
              {isNewsletter ? " · Newsletter RSS" : ""} · collected in the {meta.snapshotLabel} snapshot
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
              {isNewsletter ? (
                <article className="article-reader" id="pd-article-reader">
                  {detail.media ? (
                    <div className="article-cover">
                      <MediaBlock
                        media={detail.media}
                        platform={detail.platform}
                        kind={detail.kind}
                      />
                    </div>
                  ) : null}
                  <div className="article-kicker">
                    <span className="newsletter-badge">
                      <BrandIcon name="substack" size={12} /> Newsletter · RSS
                    </span>
                  </div>
                  <h1 className="article-title">
                    {articleTitle || articleFallbackBody.slice(0, 140) || "Untitled newsletter"}
                  </h1>
                  {articleSubtitle ? (
                    <div className="article-subtitle">{articleSubtitle}</div>
                  ) : null}
                  <div className="article-byline">
                    <Link href={creatorHref} className="article-publication">
                      <AvatarImage
                        className="avatar sm"
                        src={creator.avatarUrl}
                        name={creator.name}
                        handle={creator.handle}
                      />
                      <span>{creator.name}</span>
                    </Link>
                    <span>@{creator.handle}</span>
                    {detail.author ? <span>{detail.author}</span> : null}
                    <span>{formatDateShort(detail.postedAt)}</span>
                    <span>{readingTimeMinutes} min read</span>
                  </div>
                  <div className="article-body">
                    {articleParagraphs.length > 0 ? (
                      articleParagraphs.map((paragraph, index) => (
                        <PostText
                          key={`${index}-${paragraph.slice(0, 16)}`}
                          text={paragraph}
                          className="article-paragraph"
                        />
                      ))
                    ) : (
                      <PostText text={articleFallbackBody} className="article-paragraph" />
                    )}
                  </div>
                </article>
              ) : (
                <>
                  <div className="pd-post-head">
                    <Link
                      href={creatorHref}
                      aria-label={`Open ${creator.name} profile`}
                      tabIndex={-1}
                    >
                      <AvatarImage
                        className="avatar lg"
                        src={creator.avatarUrl}
                        name={creator.name}
                        handle={creator.handle}
                        loading="eager"
                      />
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

                  {isYouTube ? (
                    <>
                      <h3 className="pd-video-title" id="pd-video-title">
                        {videoTitle}
                      </h3>
                      <div className="pd-video-player" id="pd-video-player">
                        {embedLoaded && embedUrl ? (
                          <iframe
                            key={`${detail.id}-embed`}
                            className="pd-embed"
                            src={embedUrl}
                            title={videoTitle}
                            allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                            allowFullScreen
                            loading="lazy"
                            referrerPolicy="strict-origin-when-cross-origin"
                          />
                        ) : (
                          <button
                            type="button"
                            className="pd-video-poster"
                            id="pd-load-embed"
                            aria-label={`Load YouTube player for ${videoTitle}`}
                            disabled={!embedUrl}
                            onClick={() => {
                              if (embedUrl) setEmbedLoaded(true);
                            }}
                          >
                            <YouTubeThumbnail
                              thumbnailUrl={detail.thumbnailUrl}
                              url={detail.url}
                              videoId={videoId}
                              title={videoTitle}
                              durationSeconds={detail.durationSeconds}
                              kind={detail.kind}
                              mediaKind={detail.mediaKind}
                              short={isShort}
                              loading="eager"
                            />
                            <span className="pd-play-hint">
                              {embedUrl ? "Click to load player" : "Embed unavailable"}
                            </span>
                          </button>
                        )}
                      </div>
                      {description && description !== videoTitle ? (
                        <details className="pd-desc" id="pd-description">
                          <summary>Video description</summary>
                          <div className="pd-desc-body">
                            <PostText text={description} />
                          </div>
                        </details>
                      ) : null}
                      <TranscriptPanel
                        postId={detail.id}
                        title={videoTitle}
                        url={detail.url}
                        onToast={onToast}
                      />
                    </>
                  ) : (
                    <>
                      <PostText text={detail.text} id="pd-text" />

                      {detail.media ||
                      (detail.platform === "instagram" && detail.kind === "reel") ? (
                        <div style={{ marginTop: 14 }}>
                          <PostMediaViewer
                            key={detail.id}
                            media={detail.media}
                            platform={detail.platform}
                            kind={detail.kind}
                            postId={detail.id}
                            sourceUrl={detail.url}
                            title={
                              detail.title?.trim() ||
                              detail.text?.trim().slice(0, 80) ||
                              null
                            }
                            onToast={onToast}
                          />
                        </div>
                      ) : null}
                    </>
                  )}
                </>
              )}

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
                {isNewsletter && detail.url ? (
                  <a
                    className="btn primary"
                    id="pd-read-on-substack"
                    href={detail.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <DIcon name="external" size={16} /> Read on Substack
                  </a>
                ) : null}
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
                  className={`btn ${agentCopied ? "green" : ""}`.trim()}
                  id="pd-copy-agent-ref"
                  onClick={() => void handleCopyAgentReference()}
                >
                  {agentCopied ? (
                    <DIcon name="check" size={15} />
                  ) : (
                    <DIcon name="copy" size={15} />
                  )}{" "}
                  {agentCopied ? "Copied reference" : "Copy Agent Reference"}
                </button>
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
                {isYouTube ? (
                  <StudyTitleFrameButton
                    id="pd-study-title-frame"
                    title={videoTitle}
                    creatorHandle={creator.handle}
                    url={detail.url}
                    multiple={detail.multiple}
                    views={detail.views}
                    onToast={onToast}
                  />
                ) : null}
                <button
                  type="button"
                  className="btn disabled"
                  disabled
                  title="Draft generation comes later"
                >
                  <DIcon name="sparkle" size={15} /> Generate draft · soon
                </button>
              </div>

              {saved ? (
                <UserNoteEditor
                  postId={detail.id}
                  initialNote={detail.userNote}
                  variant="saved"
                  idPrefix="pd-note"
                  onToast={onToast}
                />
              ) : null}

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
              {isNewsletter ? (
                <>
                  <div className="article-meta-card">
                    <div className="pd-side-title" style={{ marginTop: 0 }}>
                      Article details
                    </div>
                    <div className="article-meta-row">
                      <span>Publication</span>
                      <b>{creator.name}</b>
                    </div>
                    <div className="article-meta-row">
                      <span>Author</span>
                      <b>{detail.author || creator.name}</b>
                    </div>
                    <div className="article-meta-row">
                      <span>Published</span>
                      <b>{formatDateShort(detail.postedAt)}</b>
                    </div>
                    <div className="article-meta-row">
                      <span>Reading time</span>
                      <b>{readingTimeMinutes} min</b>
                    </div>
                    <div className="article-meta-row">
                      <span>Format</span>
                      <b>Newsletter · RSS</b>
                    </div>
                  </div>
                  <div className="outlier-box article-neutral-box" id="pd-outlier-box">
                    <div className="ob-num">RSS</div>
                    <div className="ob-label">engagement not tracked</div>
                    <div className="ob-note">
                      Public Substack RSS doesn&apos;t include views, likes or comments. Articles
                      stay neutral in outlier scoring so they never skew creator baselines.
                    </div>
                  </div>
                  <div className="pd-side-title">Flags</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <span className="pill gray">Newsletter · RSS</span>
                  </div>
                </>
              ) : (
                <>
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
                        : `outlier multiple vs creator median ${metricLabel}`}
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
                    {isShort ? <span className="pill gray">Short</span> : null}
                    {!hasFlags && !isReply && !isQuote && !isShort ? (
                      <span className="pill gray">No outlier flags</span>
                    ) : null}
                  </div>
                </>
              )}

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
                <AvatarImage
                  className="avatar sm"
                  src={creator.avatarUrl}
                  name={creator.name}
                  handle={creator.handle}
                />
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
