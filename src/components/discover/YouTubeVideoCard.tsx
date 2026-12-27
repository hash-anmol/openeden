"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useState } from "react";
import type { OutlierRules } from "@/lib/scoring";
import { categoryFlagsForPost } from "@/lib/discover/filters";
import {
  creatorTypeClass,
  formatNumber,
  formatRatio,
  percentileLabel,
  percentileTier,
  platformTooltip,
  ratioTier,
  relativeTime,
} from "@/lib/discover/format";
import {
  formatVideoDuration,
  isYouTubeShort,
  resolveYouTubeThumbnail,
  YOUTUBE_PLACEHOLDER_THUMBNAIL,
} from "@/lib/youtube/video";
import { AgentSendButton } from "@/components/agents/AgentSendButton";
import { postAgentContext } from "@/lib/agents/context";
import { AvatarImage } from "@/components/discover/SafeImage";
import { BrandIcon, DIcon, VerifiedBadge } from "@/components/discover/icons";
import { StudyTitleFrameButton } from "@/components/discover/StudyTitleFrameButton";
import { UserNoteEditor } from "@/components/discover/UserNoteEditor";

export function YouTubeThumbnail({
  thumbnailUrl,
  url,
  videoId,
  title,
  durationSeconds,
  kind,
  mediaKind,
  short,
  className = "",
  loading = "lazy",
}: {
  thumbnailUrl?: string | null;
  url?: string | null;
  videoId?: string | null;
  title?: string | null;
  durationSeconds?: number | null;
  kind?: string | null;
  mediaKind?: string | null;
  short?: boolean;
  className?: string;
  loading?: "lazy" | "eager";
}) {
  const resolved = resolveYouTubeThumbnail({ videoId, thumbnailUrl, url });
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const failed = failedSrc === resolved.src;
  const isShort =
    short === true ||
    (short === undefined &&
      isYouTubeShort({ kind, mediaKind, url, title }));
  const durationLabel = formatVideoDuration(durationSeconds);
  return (
    <div className={`yt-thumb ${isShort ? "is-short" : ""} ${className}`.trim()}>
      <img
        className="yt-thumb-img"
        src={failed ? YOUTUBE_PLACEHOLDER_THUMBNAIL : resolved.src}
        alt={title ? `${title} thumbnail` : "YouTube video thumbnail"}
        loading={loading}
        onError={() => {
          if (failed) return;
          setFailedSrc(resolved.src);
        }}
      />
      {isShort ? (
        <span className="media-pill short-pill">Short</span>
      ) : (
        <span className="media-pill">Video</span>
      )}
      <div className="play-overlay">
        <span className="play-circle">
          <DIcon name="play" size={22} />
        </span>
      </div>
      {durationLabel ? <span className="duration-pill">{durationLabel}</span> : null}
    </div>
  );
}

export interface YouTubeCardPost {
  id: string;
  url: string | null;
  kind: string;
  text: string;
  title?: string | null;
  thumbnailUrl?: string | null;
  durationSeconds?: number | null;
  mediaKind?: string | null;
  platformPostId?: string | null;
  postedAt: string;
  views: number | null;
  likes: number | null;
  replies: number | null;
  multiple: number | null;
  percentile: number | null;
  userNote?: string | null;
}

export interface YouTubeCardCreator {
  name: string;
  handle: string;
  avatarUrl: string | null;
  verified: boolean;
  type?: string;
  followers?: number;
}

export function YouTubeVideoCard({
  post,
  creator,
  asOfISO,
  rules,
  saved = false,
  saving = false,
  showSave = false,
  showCreatorLinks = false,
  showPlatform = false,
  postHref = null,
  userNote = null,
  onOpenPost,
  onToggleSaved,
  onToast,
}: {
  post: YouTubeCardPost;
  creator: YouTubeCardCreator;
  asOfISO: string;
  rules?: OutlierRules;
  saved?: boolean;
  saving?: boolean;
  showSave?: boolean;
  showCreatorLinks?: boolean;
  showPlatform?: boolean;
  postHref?: string | null;
  userNote?: string | null;
  onOpenPost?: (postId: string) => void;
  onToggleSaved?: (postId: string, nextSaved: boolean) => void;
  onToast?: (message: string) => void;
}) {
  const creatorHref = `/creators/${encodeURIComponent(creator.handle)}`;
  const displayTitle = post.title?.trim() || "Untitled video";
  const isShort = isYouTubeShort({
    kind: post.kind,
    url: post.url,
    mediaKind: post.mediaKind,
    title: post.title,
  });
  const flags = rules
    ? categoryFlagsForPost(
        {
          multiple: post.multiple,
          percentile: post.percentile,
          followers: creator.followers ?? 0,
          postedAt: post.postedAt,
        },
        rules,
        new Date(asOfISO),
      )
    : null;
  const showRatio = post.multiple !== null && post.multiple >= 1.5;
  const pct = percentileLabel(post.percentile);
  const platformLabel = platformTooltip("youtube");

  const avatar = (
    <AvatarImage
      className="avatar"
      src={creator.avatarUrl}
      name={creator.name}
      handle={creator.handle}
    />
  );

  function handleKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (!onOpenPost) return;
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpenPost(post.id);
    }
  }

  const article = (
    <article
      className="post-card yt-card media-card"
      id={`post-${post.id}`}
      tabIndex={postHref ? undefined : 0}
      role="article"
      aria-label={`Open video by ${creator.name}`}
      onClick={
        postHref
          ? undefined
          : () => {
              onOpenPost?.(post.id);
            }
      }
      onKeyDown={postHref ? undefined : handleKeyDown}
    >
      {post.kind === "reply" ? (
        <div className="post-reply-tag">
          <DIcon name="reply" size={12} />
          Reply{flags?.breakout ? " · breakout" : ""}
        </div>
      ) : null}
      <div className="post-head">
        {showCreatorLinks ? (
          <Link
            href={creatorHref}
            className="post-avatar-link"
            onClick={(event) => event.stopPropagation()}
            aria-label={`Open ${creator.name} profile`}
            tabIndex={-1}
          >
            {avatar}
          </Link>
        ) : (
          avatar
        )}
        <div className="post-who">
          {showCreatorLinks ? (
            <Link
              href={creatorHref}
              className="post-name"
              id={`creator-link-${post.id}`}
              onClick={(event) => event.stopPropagation()}
            >
              <span className="post-name-text">{creator.name}</span>
              {creator.verified ? <VerifiedBadge /> : null}
            </Link>
          ) : (
            <span className="post-name">
              <span className="post-name-text">{creator.name}</span>
              {creator.verified ? <VerifiedBadge /> : null}
            </span>
          )}
          <div className="post-sub">
            @{creator.handle} · {relativeTime(post.postedAt, asOfISO)}
            {isShort ? " · Short" : ""}
          </div>
          {creator.type ? (
            <div className="post-type-row">
              <span className={`type-tag card-type ${creatorTypeClass(creator.type)}`}>
                {creator.type}
              </span>
            </div>
          ) : null}
        </div>
        {showSave || showPlatform || !postHref ? (
          <div className="post-head-right">
            {!postHref ? (
              <AgentSendButton
                id={`ai-${post.id}`}
                iconOnly
                className="post-ai-btn"
                title={`Quick action for ${creator.name}`}
                context={postAgentContext({
                  postId: post.id,
                  postUrl: post.url,
                  platform: "youtube",
                  kind: post.kind,
                  mediaKind: post.mediaKind ?? null,
                  creatorHandle: creator.handle,
                  creatorName: creator.name,
                  title: (post.title?.trim() || post.text || "").slice(0, 80),
                  excerpt: post.text,
                })}
              />
            ) : null}
            {showSave ? (
              <button
                type="button"
                className={`save-btn ${saved ? "saved" : ""}`.trim()}
                id={`save-${post.id}`}
                title={saved ? "Remove from Saved" : "Save post"}
                aria-label={saved ? "Remove from Saved" : "Save post"}
                aria-pressed={saved}
                disabled={saving}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleSaved?.(post.id, !saved);
                }}
              >
                {saved ? (
                  <BrandIcon name="bookmarkFilled" size={17} />
                ) : (
                  <DIcon name="bookmark" size={17} />
                )}
              </button>
            ) : null}
            {showPlatform ? (
              <span
                className="platform-mark"
                title={platformLabel}
                aria-label={platformLabel}
                role="img"
              >
                <BrandIcon name="youtube" size={15} />
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      <YouTubeThumbnail
        thumbnailUrl={post.thumbnailUrl}
        url={post.url}
        videoId={post.platformPostId}
        title={displayTitle}
        durationSeconds={post.durationSeconds}
        kind={post.kind}
        mediaKind={post.mediaKind}
        short={isShort}
      />
      <div className="yt-title" title={displayTitle}>
        {displayTitle}
      </div>
      <div className="post-foot">
        <span className="metric" title={`${formatNumber(post.views)} views`}>
          <DIcon name="eye" size={15} /> {formatNumber(post.views)}
          <span className="metric-label">views</span>
        </span>
        <span className="metric" title={`${formatNumber(post.likes)} likes`}>
          <DIcon name="heart" size={15} /> {formatNumber(post.likes)}
          <span className="metric-label">likes</span>
        </span>
        <span className="metric" title={`${formatNumber(post.replies)} comments`}>
          <DIcon name="reply" size={15} /> {formatNumber(post.replies)}
          <span className="metric-label">comments</span>
        </span>
        <span className="badges">
          {showRatio ? (
            <span className={`badge ratio ${ratioTier(post.multiple)}`.trim()}>
              {formatRatio(post.multiple)}
            </span>
          ) : null}
          {pct ? (
            <span className={`badge pct ${percentileTier(post.percentile)}`}>{pct}</span>
          ) : null}
        </span>
      </div>
      {post.multiple !== null ? (
        <div className="yt-card-tools">
          <StudyTitleFrameButton
            id={`study-frame-${post.id}`}
            title={displayTitle}
            creatorHandle={creator.handle}
            url={post.url}
            multiple={post.multiple}
            views={post.views}
            onToast={onToast}
          />
        </div>
      ) : null}
      {saved && showSave ? (
        <UserNoteEditor
          postId={post.id}
          initialNote={post.userNote ?? userNote}
          variant="saved"
          idPrefix={`yt-note-${post.id}`}
          compact
          onToast={onToast}
        />
      ) : null}
    </article>
  );

  if (postHref) {
    return (
      <Link
        href={postHref}
        className="post-card-link"
        style={{ display: "block", color: "inherit", textDecoration: "none" }}
      >
        {article}
      </Link>
    );
  }
  return article;
}
