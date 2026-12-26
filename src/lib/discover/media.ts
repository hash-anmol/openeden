import type { DiscoverMedia, DiscoverMediaItem } from "@/lib/discover/types";
import { resolveMediaDisplayUrl, sanitizeDirectVideoUrl } from "@/lib/media/urls";
import { YOUTUBE_PLACEHOLDER_THUMBNAIL } from "@/lib/youtube/video";

export const MEDIA_PLACEHOLDER_IMAGE = YOUTUBE_PLACEHOLDER_THUMBNAIL;

export interface MediaContext {
  platform?: string | null;
  kind?: string | null;
}

export interface MediaDescriptor {
  badge: string | null;
  slideCount: number;
  isCarousel: boolean;
  isReel: boolean;
  isVideo: boolean;
  isPortrait: boolean;
  isDocument: boolean;
  isArticle: boolean;
  isLinkedInDocument: boolean;
  isLinkedInSlides: boolean;
}

export function mediaImageSrc(item: Pick<DiscoverMediaItem, "src" | "thumbnailUrl"> | null | undefined): string {
  if (!item) return MEDIA_PLACEHOLDER_IMAGE;
  const resolved =
    resolveMediaDisplayUrl(item.thumbnailUrl ?? item.src) ??
    resolveMediaDisplayUrl(item.src);
  return resolved ?? MEDIA_PLACEHOLDER_IMAGE;
}

export function resolveMediaSlides(media: DiscoverMedia | null | undefined): DiscoverMediaItem[] {
  if (!media) return [];
  const items = Array.isArray(media.items) ? media.items : [];
  const normalized: DiscoverMediaItem[] = [];
  for (const item of items) {
    if (!item || typeof item.src !== "string" || !item.src.trim()) continue;
    normalized.push({
      type: item.type,
      src: item.src.trim(),
      ...(item.url?.trim() ? { url: item.url.trim() } : {}),
      ...(item.thumbnailUrl?.trim() ? { thumbnailUrl: item.thumbnailUrl.trim() } : {}),
    });
  }
  if (normalized.length) return normalized;
  if (typeof media.src === "string" && media.src.trim()) {
    return [
      {
        type: media.type,
        src: media.src.trim(),
        ...(media.url?.trim() ? { url: media.url.trim() } : {}),
        ...(media.thumbnailUrl?.trim() ? { thumbnailUrl: media.thumbnailUrl.trim() } : {}),
      },
    ];
  }
  return [];
}

export function getMediaSlideCount(media: DiscoverMedia | null | undefined): number {
  if (!media) return 0;
  const slides = resolveMediaSlides(media);
  if (slides.length > 0) return slides.length;
  if (typeof media.pageCount === "number" && Number.isFinite(media.pageCount) && media.pageCount > 0) {
    return Math.floor(media.pageCount);
  }
  return 0;
}

export function clampSlideIndex(index: number, count: number): number {
  if (!Number.isFinite(count) || count <= 0) return 0;
  const total = Math.floor(count);
  if (!Number.isFinite(index)) return 0;
  return Math.min(total - 1, Math.max(0, Math.floor(index)));
}

export function nextSlideIndex(index: number, count: number): number {
  if (!Number.isFinite(count) || count <= 0) return 0;
  const total = Math.floor(count);
  return (clampSlideIndex(index, total) + 1) % total;
}

export function prevSlideIndex(index: number, count: number): number {
  if (!Number.isFinite(count) || count <= 0) return 0;
  const total = Math.floor(count);
  return (clampSlideIndex(index, total) - 1 + total) % total;
}

export function formatSlideCounter(index: number, count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "0 / 0";
  const total = Math.floor(count);
  return `${clampSlideIndex(index, total) + 1} / ${total}`;
}

export function isEditableKeyboardTarget(target: unknown): boolean {
  if (!target || typeof target !== "object") return false;
  const element = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
    getAttribute?: (name: string) => string | null;
  };
  const tagName = typeof element.tagName === "string" ? element.tagName.toUpperCase() : "";
  if (tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT") return true;
  if (element.isContentEditable === true) return true;
  if (typeof element.getAttribute === "function") {
    const editable = element.getAttribute("contenteditable");
    if (editable !== null && editable.toLowerCase() !== "false") return true;
  }
  return false;
}

export function describeMedia(
  media: DiscoverMedia | null | undefined,
  context: MediaContext = {},
): MediaDescriptor {
  const platform = (context.platform ?? "").toLowerCase();
  const kind = (context.kind ?? "").toLowerCase();
  const variant = (media?.variant ?? "").toLowerCase();
  const mediaType = (media?.type ?? "").toLowerCase();
  const slideCount = getMediaSlideCount(media);
  const isReel =
    mediaType === "reel" ||
    ((platform === "instagram" || platform === "") &&
      (kind === "reel" || variant === "reel"));
  const isDocument =
    platform === "linkedin" && (variant === "document" || mediaType === "document");
  const isArticle =
    platform === "linkedin" && (variant === "article" || mediaType === "article");
  const isCarousel = slideCount > 1 || media?.type === "carousel";
  const isLinkedInSlides =
    platform === "linkedin" && !isDocument && !isArticle && isCarousel;
  const isVideo =
    media?.type === "video" ||
    isReel ||
    Boolean(media?.items?.some((item) => item?.type === "video"));
  const isPortrait =
    isReel ||
    (platform === "youtube" && (kind === "reel" || variant === "short"));

  let badge: string | null = null;
  if (isReel) badge = "Reel";
  else if (isDocument) badge = "Document";
  else if (isArticle) badge = "Article";
  else if (isLinkedInSlides) badge = "Slides";
  else if (platform === "instagram" && isCarousel) badge = "Carousel";
  else if (isVideo) badge = "Video";

  return {
    badge,
    slideCount,
    isCarousel,
    isReel,
    isVideo,
    isPortrait,
    isDocument,
    isArticle,
    isLinkedInDocument: isDocument,
    isLinkedInSlides,
  };
}

export function directMediaVideoUrl(media: DiscoverMedia | null | undefined): string | null {
  return sanitizeDirectVideoUrl(media?.url);
}

export { resolveMediaDisplayUrl, sanitizeDirectVideoUrl };
