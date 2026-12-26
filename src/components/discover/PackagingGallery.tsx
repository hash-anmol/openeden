"use client";

/* eslint-disable @next/next/no-img-element */
import type { DiscoverPostView } from "@/lib/discover/types";
import { buildPackagingItem } from "@/lib/discover/packaging";
import { DIcon } from "@/components/discover/icons";
import { StudyTitleFrameButton } from "@/components/discover/StudyTitleFrameButton";

export function PackagingGallery({
  posts,
  onOpenPost,
  onToast,
}: {
  posts: DiscoverPostView[];
  onOpenPost: (postId: string) => void;
  onToast?: (message: string) => void;
}) {
  const items = posts
    .filter((post) => post.platform === "youtube")
    .map((post) => ({ post, item: buildPackagingItem(post) }));

  if (items.length === 0) {
    return (
      <div className="empty-state packaging-empty" id="packaging-empty">
        <DIcon name="image" size={30} />
        <h3>No YouTube packaging to compare</h3>
        <p>Switch the platform filter back to YouTube to study thumbnails and titles side-by-side.</p>
      </div>
    );
  }

  return (
    <div className="packaging-grid" id="packaging-gallery">
      {items.map(({ post, item }) => (
        <article
          key={item.id}
          className="packaging-card"
          id={`packaging-${item.id}`}
          tabIndex={0}
          role="article"
          aria-label={`Open packaging for ${item.title}`}
          onClick={() => onOpenPost(post.id)}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onOpenPost(post.id);
            }
          }}
        >
          <div className="packaging-thumb">
            <img
              className="packaging-thumb-img"
              src={item.thumbnailSrc}
              alt={item.thumbnailAlt}
              loading="lazy"
            />
            {item.multiple !== null ? (
              <span className={`packaging-ratio ${item.ratioTier}`.trim()}>
                {item.multipleLabel}
              </span>
            ) : null}
            {item.isShort ? <span className="packaging-format-pill">Short</span> : null}
            {item.durationLabel ? (
              <span className="packaging-duration">{item.durationLabel}</span>
            ) : null}
          </div>
          <div className="packaging-body">
            <h3 className="packaging-title" title={item.title}>
              {item.title}
            </h3>
            <div className="packaging-channel">
              <span>{item.channelName}</span>
              <span className="packaging-handle">@{item.channelHandle}</span>
            </div>
            <div className="packaging-foot">
              <span className="packaging-stats">
                <DIcon name="eye" size={13} /> {item.viewsLabel}
                {item.percentileText ? ` · ${item.percentileText}` : ""}
              </span>
              <StudyTitleFrameButton
                id={`packaging-study-frame-${item.id}`}
                title={item.title}
                creatorHandle={item.channelHandle}
                url={item.url}
                multiple={item.multiple}
                views={item.views}
                onToast={onToast}
              />
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}
