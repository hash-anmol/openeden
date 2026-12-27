"use client";

import { useEffect, useState } from "react";
import type { DiscoverMedia } from "@/lib/discover/types";
import {
  clampSlideIndex,
  describeMedia,
  formatSlideCounter,
  mediaImageSrc,
  MEDIA_PLACEHOLDER_IMAGE,
  nextSlideIndex,
  prevSlideIndex,
  resolveMediaSlides,
} from "@/lib/discover/media";
import { DIcon } from "@/components/discover/icons";

export function MediaBlock({
  media,
  platform,
  kind,
  className = "",
}: {
  media: DiscoverMedia;
  platform?: string | null;
  kind?: string | null;
  className?: string;
}) {
  const [slideIndex, setSlideIndex] = useState(0);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const descriptor = describeMedia(media, { platform, kind });
  const slides = resolveMediaSlides(media);
  const slideCount = slides.length > 0 ? slides.length : descriptor.slideCount;
  const currentSlide = slides[clampSlideIndex(slideIndex, slides.length)];
  const initialSrc = currentSlide ? mediaImageSrc(currentSlide) : MEDIA_PLACEHOLDER_IMAGE;
  const failed = failedSrc === initialSrc;
  const src = failed ? MEDIA_PLACEHOLDER_IMAGE : initialSrc;
  const isCarousel = slides.length > 1;
  const showPlay =
    descriptor.isReel ||
    media.type === "video" ||
    currentSlide?.type === "video";
  const isYouTube = (platform ?? "").toLowerCase() === "youtube";
  const classes = [
    "post-media",
    isCarousel ? "is-carousel" : "",
    descriptor.isReel ? "is-reel" : "",
    descriptor.isPortrait ? "is-portrait" : "",
    descriptor.isDocument ? "is-document" : "",
    descriptor.isLinkedInSlides ? "is-slides" : "",
    isYouTube ? "is-youtube" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  useEffect(() => {
    setSlideIndex(0);
    setFailedSrc(null);
  }, [media]);

  function goPrev(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    setSlideIndex((index) => prevSlideIndex(index, slides.length));
  }

  function goNext(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    setSlideIndex((index) => nextSlideIndex(index, slides.length));
  }

  return (
    <div
      className={classes}
      data-media-slide-count={slideCount}
      data-media-type={descriptor.isReel ? "reel" : media.type ?? "image"}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt=""
        loading="lazy"
        onError={() => {
          if (failed) return;
          setFailedSrc(initialSrc);
        }}
      />
      {descriptor.badge ? (
        <div
          className={`media-pill ${descriptor.isReel ? "reel-pill" : ""} ${
            descriptor.isDocument || descriptor.isLinkedInSlides ? "doc-pill" : ""
          }`.trim()}
          title={
            descriptor.slideCount > 1
              ? `${descriptor.badge}, ${slideCount} slide${slideCount === 1 ? "" : "s"}`
              : descriptor.badge
          }
        >
          {descriptor.badge}
        </div>
      ) : null}
      {slideCount > 1 ? (
        <>
          <div className="media-counter" aria-label={`Slide ${clampSlideIndex(slideIndex, slideCount) + 1} of ${slideCount}`}>
            {formatSlideCounter(slideIndex, slideCount)}
          </div>
          {descriptor.isDocument || descriptor.isLinkedInSlides ? (
            <span className="media-sr">
              {slideCount} slide{slideCount === 1 ? "" : "s"}
            </span>
          ) : null}
          {isCarousel ? (
            <>
              <button
                type="button"
                className="media-nav media-nav-prev"
                aria-label="Previous slide"
                onClick={goPrev}
              >
                <DIcon name="chevronRight" size={16} style={{ transform: "rotate(180deg)" }} />
              </button>
              <button
                type="button"
                className="media-nav media-nav-next"
                aria-label="Next slide"
                onClick={goNext}
              >
                <DIcon name="chevronRight" size={16} />
              </button>
              <div className="media-dots" aria-hidden="true">
                {slides.map((slide, index) => (
                  <span
                    key={`${slide.src}-${index}`}
                    className={`media-dot ${index === clampSlideIndex(slideIndex, slideCount) ? "active" : ""}`.trim()}
                  />
                ))}
              </div>
            </>
          ) : null}
        </>
      ) : null}
      {showPlay ? (
        <div className="play-overlay">
          <span className="play-circle">
            <DIcon name="play" size={22} />
          </span>
        </div>
      ) : null}
    </div>
  );
}
