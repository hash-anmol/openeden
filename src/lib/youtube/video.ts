import { parseDurationSeconds } from "@/lib/youtube/duration";
import { youtubeThumbnailUrl } from "@/lib/youtube/rss";

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;

const PLACEHOLDER_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">',
  '<rect width="640" height="360" fill="#101216"/>',
  '<rect x="1" y="1" width="638" height="358" rx="18" fill="none" stroke="#2a2e36" stroke-width="2"/>',
  '<circle cx="320" cy="168" r="38" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.22)" stroke-width="2"/>',
  '<path d="M308 147l38 21-38 21z" fill="#e9ebee"/>',
  '<text x="320" y="248" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="18" fill="#8c919b">Video preview unavailable</text>',
  "</svg>",
].join("");

export const YOUTUBE_PLACEHOLDER_THUMBNAIL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(PLACEHOLDER_SVG)}`;

function youtubeHost(value: string): string {
  return value.trim().toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
}

/**
 * Extracts a YouTube video id from watch, youtu.be, Shorts, embed, live or raw
 * id inputs. Returns null for unrelated URLs or malformed values.
 */
export function extractYouTubeVideoId(input: string | null | undefined): string | null {
  const raw = (input ?? "").trim();
  if (!raw) return null;
  if (raw.startsWith("data:") || /[<>]/.test(raw)) return null;

  const hasProtocol = /^https?:\/\//i.test(raw);
  const looksLikeYouTubeUrl =
    hasProtocol ||
    /^(?:www\.|m\.)?youtu\.be\//i.test(raw) ||
    /^(?:www\.|m\.)?youtube(?:-nocookie)?\.com\//i.test(raw);
  if (looksLikeYouTubeUrl) {
    try {
      const url = new URL(hasProtocol ? raw : `https://${raw}`);
      const host = youtubeHost(url.hostname);
      const segments = url.pathname.split("/").filter(Boolean);
      let candidate: string | null = null;
      if (host === "youtu.be") {
        candidate = segments[0] ?? null;
      } else if (
        host === "youtube.com" ||
        host === "youtube-nocookie.com"
      ) {
        if (segments[0] === "watch") {
          candidate = url.searchParams.get("v");
        } else if (
          segments[0] === "shorts" ||
          segments[0] === "embed" ||
          segments[0] === "live" ||
          segments[0] === "v"
        ) {
          candidate = segments[1] ?? null;
        }
      }
      if (candidate && VIDEO_ID_RE.test(candidate)) return candidate;
    } catch {
      // Fall through to null below.
    }
    return null;
  }

  return VIDEO_ID_RE.test(raw) ? raw : null;
}

function isYouTubePageUrl(raw: string): boolean {
  if (/youtu\.be\//i.test(raw)) return true;
  if (/youtube(?:-nocookie)?\.com\/(?:watch|shorts|live|embed|playlist|results)\b/i.test(raw)) {
    return true;
  }
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = youtubeHost(url.hostname);
    if (host === "youtu.be") return true;
    if (host === "youtube.com" || host === "youtube-nocookie.com") {
      const path = url.pathname.toLowerCase();
      return (
        path === "/watch" ||
        path.startsWith("/shorts") ||
        path.startsWith("/live") ||
        path.startsWith("/embed") ||
        path.startsWith("/playlist") ||
        path.startsWith("/results")
      );
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Accepts a usable image thumbnail URL and rejects YouTube watch pages, HTML
 * watch-page values and non-image protocols so they never reach <img src>.
 */
export function sanitizeYouTubeImageUrl(value: string | null | undefined): string | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  if (/^data:image\/(?:svg\+xml|png|jpeg|webp|gif)[;,]/i.test(raw)) return raw;
  if (/[<>]/.test(raw)) return null;
  if (isYouTubePageUrl(raw)) return null;
  if (!/^https?:\/\//i.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const lowerPath = url.pathname.toLowerCase();
  if (lowerPath.endsWith(".html") || lowerPath.endsWith(".htm")) return null;
  if (isYouTubePageUrl(url.toString())) return null;
  return url.toString();
}

export interface YouTubeThumbnailInput {
  videoId?: string | null;
  thumbnailUrl?: string | null;
  url?: string | null;
}

export interface ResolvedYouTubeThumbnail {
  src: string;
  isPlaceholder: boolean;
  videoId: string | null;
}

/**
 * Fallback chain: valid thumbnail_url -> i.ytimg.com/vi/{id}/hqdefault.jpg ->
 * clean SVG placeholder. Watch-page URLs are always rejected.
 */
export function resolveYouTubeThumbnail(input: YouTubeThumbnailInput): ResolvedYouTubeThumbnail {
  const videoId =
    extractYouTubeVideoId(input.videoId) ?? extractYouTubeVideoId(input.url) ?? null;
  const validThumbnail = sanitizeYouTubeImageUrl(input.thumbnailUrl);
  if (validThumbnail) {
    return { src: validThumbnail, isPlaceholder: false, videoId };
  }
  if (videoId) {
    return {
      src: youtubeThumbnailUrl(videoId, "hqdefault"),
      isPlaceholder: false,
      videoId,
    };
  }
  return { src: YOUTUBE_PLACEHOLDER_THUMBNAIL, isPlaceholder: true, videoId: null };
}

export function resolveYouTubeThumbnailUrl(input: YouTubeThumbnailInput): string {
  return resolveYouTubeThumbnail(input).src;
}

export interface YouTubeShortInput {
  kind?: string | null;
  url?: string | null;
  mediaKind?: string | null;
  title?: string | null;
}

export function isYouTubeShort(input: YouTubeShortInput): boolean {
  if ((input.kind ?? "").toLowerCase() === "reel") return true;
  if ((input.mediaKind ?? "").toLowerCase() === "short") return true;
  if (/\/shorts\//i.test(input.url ?? "")) return true;
  return /#shorts\b/i.test(input.title ?? "");
}

/** Formats seconds as m:ss or h:mm:ss. Returns null for missing/invalid values. */
export function formatVideoDuration(seconds: unknown): string | null {
  const parsed = parseDurationSeconds(seconds);
  if (parsed === null) return null;
  const total = Math.max(0, Math.round(parsed));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

export function youTubeEmbedUrl(input: string | null | undefined): string | null {
  const videoId = extractYouTubeVideoId(input);
  if (!videoId) return null;
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?rel=0`;
}

export function youTubeWatchUrl(videoId: string): string | null {
  const id = extractYouTubeVideoId(videoId);
  if (!id) return null;
  return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
}

export function formatYouTubeDisplayUrl(url: string | null | undefined): string | null {
  const raw = (url ?? "").trim();
  if (!raw) return null;
  const videoId = extractYouTubeVideoId(raw);
  if (videoId) return `youtu.be/${videoId}`;
  try {
    const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = youtubeHost(parsed.hostname);
    if (host === "youtube.com" || host === "youtu.be" || host === "youtube-nocookie.com") {
      const path = parsed.pathname.replace(/\/+$/, "");
      return path && path !== "/" ? `youtube.com${path}` : "youtube.com";
    }
  } catch {
    // Fall through to a conservative host-stripped display value.
  }
  return raw.replace(/^https?:\/\/(?:www\.)?/i, "");
}
