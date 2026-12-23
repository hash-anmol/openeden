import type { DiscoverMedia } from "@/lib/discover/types";
import { DIcon } from "@/components/discover/icons";

export function MediaBlock({
  media,
  className = "",
}: {
  media: DiscoverMedia;
  className?: string;
}) {
  return (
    <div className={`post-media ${className}`.trim()}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={media.src} alt="" />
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
