"use client";

import { useState } from "react";
import type { DiscoverMedia } from "@/lib/discover/types";
import {
  sanitizeYouTubeImageUrl,
  YOUTUBE_PLACEHOLDER_THUMBNAIL,
} from "@/lib/youtube/video";
import { DIcon } from "@/components/discover/icons";

export function MediaBlock({
  media,
  className = "",
}: {
  media: DiscoverMedia;
  className?: string;
}) {
  const initialSrc = sanitizeYouTubeImageUrl(media.src) ?? YOUTUBE_PLACEHOLDER_THUMBNAIL;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const failed = failedSrc === initialSrc;
  const src = failed ? YOUTUBE_PLACEHOLDER_THUMBNAIL : initialSrc;
  return (
    <div className={`post-media ${className}`.trim()}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt=""
        onError={() => {
          if (failed) return;
          setFailedSrc(initialSrc);
        }}
      />
      {media.type === "video" ? (
        <>
          <div className="media-pill">Video</div>
          <div className="play-overlay">
            <span className="play-circle">
              <DIcon name="play" size={22} />
            </span>
          </div>
        </>
      ) : null}
    </div>
  );
}
