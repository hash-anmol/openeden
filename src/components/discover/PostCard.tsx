"use client";

import Link from "next/link";
import type { DiscoverPostView } from "@/lib/discover/types";
import type { OutlierRules } from "@/lib/scoring";
import {
  creatorTypeClass,
  formatDateShort,
  formatNumber,
  formatRatio,
  linkifySegments,
  percentileLabel,
  percentileTier,
  ratioTier,
  relativeTime,
} from "@/lib/discover/format";
import { categoryFlagsForPost } from "@/lib/discover/filters";
import { tagColorClass } from "@/lib/tags";
import { MediaBlock } from "@/components/discover/MediaBlock";
import { AgentSendButton } from "@/components/agents/AgentSendButton";
import { postAgentContext } from "@/lib/agents/context";
import { AvatarImage } from "@/components/discover/SafeImage";
import { UserNoteEditor } from "@/components/discover/UserNoteEditor";
import { YouTubeVideoCard } from "@/components/discover/YouTubeVideoCard";
import { platformTooltip } from "@/lib/discover/format";
import {
  BrandIcon,
  DIcon,
  VerifiedBadge,
  platformBrand,
} from "@/components/discover/icons";

export function PostText({
  text,
  className = "",
  id,
}: {
  text: string;
  className?: string;
  id?: string;
}) {
  const segments = linkifySegments(text || "");
  return (
    <div className={`post-text ${className}`.trim()} id={id}>
      {segments.map((segment, index) =>
        segment.url ? (
          <span className="tco" key={`${index}-${segment.text.slice(0, 12)}`}>
            {segment.text}
          </span>
        ) : (
          <span key={`${index}-${segment.text.slice(0, 12)}`}>{segment.text}</span>
        ),
      )}
    </div>
  );
}

export function PostCard({
  post,
  rules,
  asOfISO,
  saved,
  saving,
  onOpenPost,
  onToggleSaved,
  onToast,
}: {
  post: DiscoverPostView;
  rules: OutlierRules;
  asOfISO: string;
  saved: boolean;
  saving: boolean;
  onOpenPost: (postId: string) => void;
  onToggleSaved: (postId: string, nextSaved: boolean) => void;
  onToast?: (message: string) => void;
}) {
  const creator = post.creator;
  if (post.platform === "youtube") {
    return (
      <YouTubeVideoCard
        post={post}
        creator={creator}
        asOfISO={asOfISO}
        rules={rules}
        saved={saved}
        saving={saving}
        showSave
        showCreatorLinks
        showPlatform
        userNote={post.userNote}
        onOpenPost={onOpenPost}
        onToggleSaved={onToggleSaved}
        onToast={onToast}
      />
    );
  }
  const asOf = new Date(asOfISO);
  const flags = categoryFlagsForPost(
    {
      multiple: post.multiple,
      percentile: post.percentile,
      followers: creator.followers,
      postedAt: post.postedAt,
    },
    rules,
    asOf,
  );
  const showRatio = post.multiple !== null && post.multiple >= 1.5;
  const pct = percentileLabel(post.percentile);
  const creatorHref = `/creators/${encodeURIComponent(creator.handle)}`;
  const platformLabel = platformTooltip(post.platform);
  const isNewsletter = post.platform === "substack";
  const articleTitle = post.title?.trim() || "";
  const articleSubtitle = post.subtitle?.trim() || "";
  const articleExcerpt = post.excerpt?.trim() || post.text;
  const articleExcerptBody =
    articleSubtitle &&
    articleExcerpt &&
    articleSubtitle.toLowerCase() === articleExcerpt.toLowerCase()
      ? ""
      : articleExcerpt;
  const readingTimeMinutes = post.readingTimeMinutes ?? 1;

  function handleKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpenPost(post.id);
    }
  }

  return (
    <article
      className={`post-card ${post.media ? "media-card" : ""} ${isNewsletter ? "newsletter-card" : ""}`.trim()}
      id={`post-${post.id}`}
      tabIndex={0}
      role="article"
      aria-label={`Open post by ${creator.name}`}
      onClick={() => onOpenPost(post.id)}
      onKeyDown={handleKeyDown}
    >
      {post.kind === "reply" ? (
        <div className="post-reply-tag">
          <DIcon name="reply" size={12} />
          Reply{flags.breakout ? " · breakout" : ""}
        </div>
      ) : null}
      <div className="post-head">
        <Link
          href={creatorHref}
          className="post-avatar-link"
          onClick={(event) => event.stopPropagation()}
          aria-label={`Open ${creator.name} profile`}
          tabIndex={-1}
        >
          <AvatarImage
            className="avatar"
            src={creator.avatarUrl}
            name={creator.name}
            handle={creator.handle}
          />
        </Link>
        <div className="post-who">
          <Link
            href={creatorHref}
            className="post-name"
            id={`creator-link-${post.id}`}
            onClick={(event) => event.stopPropagation()}
          >
            <span className="post-name-text">{creator.name}</span>
            {creator.verified ? <VerifiedBadge /> : null}
          </Link>
          <div className="post-sub">
            @{creator.handle} · {relativeTime(post.postedAt, asOfISO)}
            {isNewsletter && post.author ? ` · ${post.author}` : ""}
            {post.kind === "quote" ? " · quoted" : ""}
          </div>
          {(creator.tags ?? []).length > 0 || creator.type ? (
            <div className="post-type-row">
              {(creator.tags ?? []).length > 0 ? (
                (creator.tags ?? []).slice(0, 3).map((tag) => (
                  <span
                    key={tag.id}
                    className={`type-tag card-type ${tagColorClass(tag.color)}`}
                  >
                    {tag.name}
                  </span>
                ))
              ) : (
                <span className={`type-tag card-type ${creatorTypeClass(creator.type)}`}>
                  {creator.type}
                </span>
              )}
            </div>
          ) : null}
        </div>
        <div className="post-head-right">
          <AgentSendButton
            id={`ai-${post.id}`}
            iconOnly
            className="post-ai-btn"
            title={`Quick action for ${creator.name}`}
            context={postAgentContext({
              postId: post.id,
              postUrl: post.url,
              platform: post.platform,
              kind: post.kind,
              mediaKind: post.media?.type ?? null,
              creatorHandle: creator.handle,
              creatorName: creator.name,
              title: post.text.slice(0, 80),
              excerpt: post.text,
            })}
          />
          <button
            type="button"
            className={`save-btn ${saved ? "saved" : ""}`}
            id={`save-${post.id}`}
            title={saved ? "Remove from Saved" : "Save post"}
            aria-label={saved ? "Remove from Saved" : "Save post"}
            aria-pressed={saved}
            disabled={saving}
            onClick={(event) => {
              event.stopPropagation();
              onToggleSaved(post.id, !saved);
            }}
          >
            {saved ? (
              <BrandIcon name="bookmarkFilled" size={17} />
            ) : (
              <DIcon name="bookmark" size={17} />
            )}
          </button>
          <span
            className="platform-mark"
            title={platformLabel}
            aria-label={platformLabel}
            role="img"
          >
            <BrandIcon name={platformBrand(post.platform)} size={15} />
          </span>
        </div>
      </div>
      {isNewsletter ? (
        <>
          {post.media ? (
            <MediaBlock
              media={post.media}
              platform={post.platform}
              kind={post.kind}
              className="newsletter-cover"
            />
          ) : (
            <div className="newsletter-cover-fallback" aria-hidden="true">
              <DIcon name="book" size={22} />
              <span>{creator.name}</span>
            </div>
          )}
          <div className="newsletter-body">
            <h3 className="newsletter-title">{articleTitle || articleExcerpt || "Untitled newsletter"}</h3>
            {articleSubtitle ? <div className="newsletter-sub">{articleSubtitle}</div> : null}
            {articleExcerptBody ? (
              <PostText text={articleExcerptBody} className="newsletter-excerpt" />
            ) : null}
          </div>
          <div className="post-foot newsletter-foot">
            <span className="metric">
              <DIcon name="clock" size={14} /> {readingTimeMinutes} min read
            </span>
            <span className="metric">{formatDateShort(post.postedAt)}</span>
            <span className="badges">
              <span className="newsletter-badge">
                <BrandIcon name="substack" size={11} /> Newsletter · RSS
              </span>
            </span>
          </div>
          {saved ? (
            <UserNoteEditor
              postId={post.id}
              initialNote={post.userNote}
              variant="saved"
              idPrefix={`post-note-${post.id}`}
              compact
              onToast={onToast}
            />
          ) : null}
        </>
      ) : (
        <>
          <PostText text={post.text} />
          {(post.tags ?? []).length > 0 ? (
            <div className="post-tag-row">
              {(post.tags ?? []).slice(0, 4).map((tag) => (
                <span key={tag.id} className={`type-tag card-type ${tagColorClass(tag.color)}`}>
                  {tag.name}
                </span>
              ))}
            </div>
          ) : null}
          {post.media ? (
            <MediaBlock media={post.media} platform={post.platform} kind={post.kind} />
          ) : null}
          <div className="post-foot">
            <span className="metric" title={`${formatNumber(post.likes)} likes`}>
              <DIcon name="heart" size={15} /> {formatNumber(post.likes)}
              <span className="metric-label">likes</span>
            </span>
            <span className="metric" title={`${formatNumber(post.replies)} comments`}>
              <DIcon name="reply" size={15} /> {formatNumber(post.replies)}
              <span className="metric-label">comments</span>
            </span>
            <span className="metric" title={`${formatNumber(post.views)} views`}>
              <DIcon name="eye" size={15} /> {formatNumber(post.views)}
              <span className="metric-label">views</span>
            </span>
            <span className="badges">
              {showRatio ? (
                <span className={`badge ratio ${ratioTier(post.multiple)}`.trim()}>
                  {formatRatio(post.multiple)}
                </span>
              ) : null}
              {pct ? (
                <span className={`badge pct ${percentileTier(post.percentile)}`}>
                  {pct}
                </span>
              ) : null}
            </span>
          </div>
          {saved ? (
            <UserNoteEditor
              postId={post.id}
              initialNote={post.userNote}
              variant="saved"
              idPrefix={`post-note-${post.id}`}
              compact
              onToast={onToast}
            />
          ) : null}
        </>
      )}
    </article>
  );
}
