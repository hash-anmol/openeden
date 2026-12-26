import { formatMultiple } from "@/lib/scoring";
import { platformDisplayName } from "@/lib/adapters/registry";
import { formatYouTubeDisplayUrl } from "@/lib/youtube/video";
import {
  TAG_COLORS,
  isTagColor,
  tagColorClass as paletteColorClass,
  type TagColor,
} from "@/lib/tags";
import type { DiscoverMedia, DiscoverMediaItem } from "@/lib/discover/types";

export { resolveMediaDisplayUrl } from "@/lib/media/urls";

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (value >= 1_000_000) {
    return (
      Number((value / 1_000_000).toFixed(value >= 10_000_000 ? 1 : 2)).toString() + "M"
    );
  }
  if (value >= 100_000) return Math.round(value / 1_000) + "K";
  if (value >= 10_000) return (value / 1_000).toFixed(1).replace(/\.0$/, "") + "K";
  if (value >= 1_000) return (value / 1_000).toFixed(1).replace(/\.0$/, "") + "K";
  return String(value);
}

export function formatInt(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return Math.round(value).toLocaleString("en-US");
}

export function formatRatio(multiple: number | null | undefined): string {
  if (multiple === null || multiple === undefined) return "—";
  return formatMultiple(multiple);
}

export function ratioTier(multiple: number | null | undefined): "" | "mid" | "top" {
  if (!multiple || !Number.isFinite(multiple)) return "";
  if (multiple >= 50) return "top";
  if (multiple >= 10) return "mid";
  return "";
}

export function percentileTopPct(percentile: number | null | undefined): number | null {
  if (percentile === null || percentile === undefined || !Number.isFinite(percentile)) {
    return null;
  }
  return Math.max(0, (1 - percentile) * 100);
}

export function percentileLabel(percentile: number | null | undefined): string | null {
  if (percentile === null || percentile === undefined || !Number.isFinite(percentile)) {
    return null;
  }
  const topPct = percentileTopPct(percentile);
  if (topPct === null) return null;
  if (topPct <= 0.1 + 1e-9) return "Top 0.1%";
  if (topPct <= 1 + 1e-9) return "Top 1%";
  if (topPct <= 3 + 1e-9) return "Top 3%";
  return null;
}

export function percentileTier(percentile: number | null | undefined): "p1" | "p3" {
  const topPct = percentileTopPct(percentile);
  return topPct !== null && topPct <= 1 ? "p1" : "p3";
}

export function relativeTime(iso: string | Date, asOf: string | Date): string {
  const then = new Date(iso).getTime();
  const now = new Date(asOf).getTime();
  if (!Number.isFinite(then) || !Number.isFinite(now)) return "";
  const days = Math.max(0, (now - then) / 86_400_000);
  if (days < 1) return Math.max(1, Math.round(days * 24)) + "h";
  if (days < 14) return Math.round(days) + "d";
  if (days < 60) return Math.round(days / 7) + "w";
  if (days < 365) return Math.round(days / 30) + "mo";
  return Math.round(days / 365) + "y";
}

export function formatDateShort(iso: string | Date): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "—";
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatDateTimeUtc(iso: string | Date): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "—";
  const day = date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  const time = date.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  });
  return `${day}, ${time} UTC`;
}

export function snapshotDateLabel(iso: string | Date): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "—";
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export const LEGACY_CREATOR_TYPE_COLORS: Record<string, TagColor> = {
  "gtm engineer": "green",
  founder: "amber",
  "content & creative": "blue",
  "ai & automation": "purple",
};

const LEGACY_CREATOR_TYPE_CLASSES: Record<string, string> = {
  "gtm engineer": "t-gtm",
  founder: "t-founder",
  "content & creative": "t-content",
  "ai & automation": "t-ai",
};

export { paletteColorClass as tagColorClass, TAG_COLORS };

export function legacyCreatorTypeClass(type: string | null | undefined): string {
  const key = (type ?? "").trim().toLowerCase();
  return LEGACY_CREATOR_TYPE_CLASSES[key] ?? "t-muted";
}

export function legacyCreatorTypeColor(type: string | null | undefined): TagColor | null {
  const key = (type ?? "").trim().toLowerCase();
  return LEGACY_CREATOR_TYPE_COLORS[key] ?? null;
}

export function creatorTypeClass(
  type: string | null | undefined,
  color?: string | null,
): string {
  if (typeof color === "string" && color.trim()) {
    return paletteColorClass(color.trim().toLowerCase());
  }
  const trimmed = (type ?? "").trim();
  if (!trimmed) return "t-muted";
  const key = trimmed.toLowerCase();
  if (isTagColor(key)) return paletteColorClass(key);
  const legacyColor = LEGACY_CREATOR_TYPE_COLORS[key];
  if (legacyColor) return LEGACY_CREATOR_TYPE_CLASSES[key] ?? paletteColorClass(legacyColor);
  return "t-muted";
}

export interface TextSegment {
  text: string;
  url: boolean;
}

export function linkifySegments(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  const pattern = /https?:\/\/[^\s<]+/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: text.slice(lastIndex, match.index), url: false });
    }
    segments.push({ text: match[0], url: true });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), url: false });
  }
  return segments;
}

export function mediaSummary(media: unknown): DiscoverMedia | null {
  if (!media || typeof media !== "object") return null;
  const record = media as Record<string, unknown>;
  if (typeof record.src !== "string" || !record.src) return null;
  const summary: DiscoverMedia = {
    type: typeof record.type === "string" ? record.type : "image",
    src: record.src,
  };
  if (typeof record.url === "string" && record.url.trim()) {
    summary.url = record.url.trim();
  }
  if (typeof record.thumbnailUrl === "string" && record.thumbnailUrl.trim()) {
    summary.thumbnailUrl = record.thumbnailUrl.trim();
  }
  if (Array.isArray(record.items)) {
    const items: DiscoverMediaItem[] = [];
    for (const entry of record.items) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const item = entry as Record<string, unknown>;
      const src = typeof item.src === "string" ? item.src.trim() : "";
      if (!src) continue;
      const normalized: DiscoverMediaItem = { src };
      if (typeof item.type === "string" && item.type.trim()) normalized.type = item.type.trim();
      if (typeof item.url === "string" && item.url.trim()) normalized.url = item.url.trim();
      if (typeof item.thumbnailUrl === "string" && item.thumbnailUrl.trim()) {
        normalized.thumbnailUrl = item.thumbnailUrl.trim();
      }
      items.push(normalized);
    }
    if (items.length) summary.items = items;
  }
  if (typeof record.variant === "string" && record.variant.trim()) {
    summary.variant = record.variant.trim();
  }
  if (
    typeof record.pageCount === "number" &&
    Number.isFinite(record.pageCount) &&
    record.pageCount > 0
  ) {
    summary.pageCount = Math.floor(record.pageCount);
  }
  return summary;
}

export function platformTooltip(platform: string | null | undefined): string {
  const normalized = (platform ?? "").trim().toLowerCase();
  if (!normalized) return "Unknown platform";
  return platformDisplayName(normalized);
}

/**
 * Normalizes post URLs for display: youtu.be/{id} for YouTube videos, x.com
 * for X/Twitter, and host-stripped URLs for other platforms.
 */
export function formatPostDisplayUrl(
  url: string | null | undefined,
  platform?: string | null,
): string | null {
  const raw = (url ?? "").trim();
  if (!raw) return null;
  const normalizedPlatform = (platform ?? "").trim().toLowerCase();
  if (normalizedPlatform === "youtube" || /(?:youtube\.com|youtu\.be)/i.test(raw)) {
    return formatYouTubeDisplayUrl(raw) ?? "youtube.com";
  }
  let cleaned = raw
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/^m\./i, "");
  if (
    normalizedPlatform === "x" ||
    /^(?:x|twitter)\.com(?:\/|$)/i.test(cleaned)
  ) {
    cleaned = cleaned.replace(/^(?:x|twitter)\.com/i, "x.com");
  }
  return cleaned || null;
}
