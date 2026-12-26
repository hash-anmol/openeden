"use client";

import { useEffect, useState } from "react";
import type { DiscoverMedia } from "@/lib/discover/types";
import {
  clampSlideIndex,
  describeMedia,
  directMediaVideoUrl,
  formatSlideCounter,
  isEditableKeyboardTarget,
  mediaImageSrc,
  MEDIA_PLACEHOLDER_IMAGE,
  nextSlideIndex,
  prevSlideIndex,
  resolveMediaSlides,
} from "@/lib/discover/media";
import { SafeImage } from "@/components/discover/SafeImage";
import { TranscriptPanel } from "@/components/discover/TranscriptPanel";
import { DIcon } from "@/components/discover/icons";

export function PostMediaViewer({
  media,
  platform,
  kind,
  postId,
  sourceUrl,
  title,
  onToast,
}: {
  media: DiscoverMedia | null;
  platform: string;
  kind: string;
  postId: string;
  sourceUrl: string | null;
  title?: string | null;
  onToast: (message: string) => void;
}) {
  const [slideIndex, setSlideIndex] = useState(0);
  const [videoLoaded, setVideoLoaded] = useState(false);
  const baseDescriptor = describeMedia(media, { platform, kind });
  const effectiveMedia =
    media ?? (baseDescriptor.isReel ? { type: "video", src: MEDIA_PLACEHOLDER_IMAGE, variant: "reel" } : null);
  const descriptor = describeMedia(effectiveMedia, { platform, kind });
  const slides = resolveMediaSlides(effectiveMedia);
  const slideCount = slides.length > 0 ? slides.length : descriptor.slideCount;
  const safeIndex = clampSlideIndex(slideIndex, slides.length);
  const currentSlide = slides[safeIndex];
  const directVideoUrl = directMediaVideoUrl(effectiveMedia);
  const posterSrc = mediaImageSrc(currentSlide ?? effectiveMedia);
  const isCarousel = slides.length > 1;
  const isReel = descriptor.isReel;
  const isVideoMedia = effectiveMedia?.type === "video" || descriptor.isVideo;

  useEffect(() => {
    setSlideIndex(0);
    setVideoLoaded(false);
  }, [postId]);

  useEffect(() => {
    if (slides.length <= 1) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableKeyboardTarget(event.target)) return;
      event.preventDefault();
      setSlideIndex((index) =>
        event.key === "ArrowRight"
          ? nextSlideIndex(index, slides.length)
          : prevSlideIndex(index, slides.length),
      );
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [slides.length]);

  if (!effectiveMedia) return null;

  const badgeClass = [
    "media-pill",
    isReel ? "reel-pill" : "",
    descriptor.isDocument || descriptor.isLinkedInSlides ? "doc-pill" : "",
  ]
    .filter(Boolean)
    .join(" ");

  let body: React.ReactNode;
  if (isReel) {
    body = (
      <div className="pd-media-shell pd-reel-shell" data-media-kind="reel">
        <div className="pd-media-frame is-portrait is-reel">
          {descriptor.badge ? (
            <span className={badgeClass} data-media-badge="reel">
              {descriptor.badge}
            </span>
          ) : null}
          {videoLoaded && directVideoUrl ? (
            <video
              className="pd-media-video"
              controls
              playsInline
              preload="none"
              poster={posterSrc}
              src={directVideoUrl}
            />
          ) : (
            <button
              type="button"
              className="pd-media-poster"
              id="pd-reel-poster"
              data-video-available={directVideoUrl ? "true" : "false"}
              aria-label={
                directVideoUrl
                  ? "Play Instagram Reel preview"
                  : "Instagram Reel preview unavailable inline"
              }
              disabled={!directVideoUrl}
              onClick={() => {
                if (directVideoUrl) setVideoLoaded(true);
              }}
            >
              <SafeImage
                key={posterSrc}
                className="pd-media-img"
                src={posterSrc}
                alt=""
                loading="eager"
              />
              <span className="play-overlay">
                <span className="play-circle">
                  <DIcon name="play" size={22} />
                </span>
              </span>
              <span className="pd-play-hint">
                {directVideoUrl ? "Click to play preview" : "Open on Instagram to play"}
              </span>
            </button>
          )}
        </div>
        {sourceUrl ? (
          <div className="pd-media-actions">
            <a
              className="btn sm"
              id="pd-reel-external"
              href={sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <DIcon name="external" size={14} /> Open Reel on Instagram
            </a>
          </div>
        ) : null}
        <TranscriptPanel
          postId={postId}
          title={title}
          url={sourceUrl}
          onToast={onToast}
        />
      </div>
    );
  } else if (isCarousel) {
    body = (
      <div
        className={`pd-media-shell pd-carousel-shell ${
          descriptor.isDocument || descriptor.isLinkedInSlides ? "is-document" : ""
        }`.trim()}
        data-media-kind={descriptor.isDocument ? "document" : "carousel"}
        data-slide-count={slideCount}
      >
        <div className="pd-media-toolbar">
          {descriptor.badge ? (
            <span className="pill gray" data-media-badge={descriptor.badge.toLowerCase()}>
              {descriptor.badge}
            </span>
          ) : null}
          <span className="pd-media-total">
            {slideCount} slide{slideCount === 1 ? "" : "s"}
          </span>
        </div>
        <div className="pd-media-frame is-carousel">
          {descriptor.badge ? <span className={badgeClass}>{descriptor.badge}</span> : null}
          <button
            type="button"
            className="pd-media-nav pd-media-prev"
            id="pd-media-prev"
            aria-label="Previous slide"
            onClick={() => setSlideIndex((index) => prevSlideIndex(index, slides.length))}
          >
            <DIcon name="chevronRight" size={18} style={{ transform: "rotate(180deg)" }} />
          </button>
          <SafeImage
            key={`${currentSlide?.src ?? ""}-${safeIndex}`}
            className="pd-media-img"
            src={mediaImageSrc(currentSlide ?? media)}
            alt=""
            loading="eager"
          />
          <button
            type="button"
            className="pd-media-nav pd-media-next"
            id="pd-media-next"
            aria-label="Next slide"
            onClick={() => setSlideIndex((index) => nextSlideIndex(index, slides.length))}
          >
            <DIcon name="chevronRight" size={18} />
          </button>
          <div className="pd-media-counter" id="pd-media-counter" aria-live="polite">
            {formatSlideCounter(slideIndex, slides.length)}
          </div>
        </div>
        <div className="pd-media-dots" role="tablist" aria-label="Slides">
          {slides.map((slide, index) => (
            <button
              key={`${slide.src}-${index}`}
              type="button"
              role="tab"
              aria-selected={index === safeIndex}
              aria-label={`Go to slide ${index + 1}`}
              className={`pd-media-dot ${index === safeIndex ? "active" : ""}`.trim()}
              onClick={() => setSlideIndex(index)}
            />
          ))}
        </div>
      </div>
    );
  } else if (isVideoMedia) {
    body = (
      <div className="pd-media-shell" data-media-kind="video">
        <div className={`pd-media-frame ${descriptor.isPortrait ? "is-portrait" : ""}`.trim()}>
          {descriptor.badge ? <span className={badgeClass}>{descriptor.badge}</span> : null}
          {videoLoaded && directVideoUrl ? (
            <video
              className="pd-media-video"
              controls
              playsInline
              preload="none"
              poster={posterSrc}
              src={directVideoUrl}
            />
          ) : (
            <button
              type="button"
              className="pd-media-poster"
              id="pd-video-poster"
              data-video-available={directVideoUrl ? "true" : "false"}
              aria-label={directVideoUrl ? "Play video" : "Video preview unavailable"}
              disabled={!directVideoUrl}
              onClick={() => {
                if (directVideoUrl) setVideoLoaded(true);
              }}
            >
              <SafeImage
                key={posterSrc}
                className="pd-media-img"
                src={posterSrc}
                alt=""
                loading="eager"
              />
              <span className="play-overlay">
                <span className="play-circle">
                  <DIcon name="play" size={22} />
                </span>
              </span>
              <span className="pd-play-hint">
                {directVideoUrl ? "Click to load video" : "Video playback unavailable"}
              </span>
            </button>
          )}
        </div>
      </div>
    );
  } else {
    body = (
      <div className="pd-media-shell" data-media-kind={descriptor.isArticle ? "article" : "image"}>
        <div className="pd-media-frame">
          {descriptor.badge ? <span className={badgeClass}>{descriptor.badge}</span> : null}
          <SafeImage
            className="pd-media-img"
            src={mediaImageSrc(currentSlide ?? media)}
            alt=""
            loading="eager"
          />
        </div>
      </div>
    );
  }

  return <div className="pd-media-block">{body}</div>;
}
