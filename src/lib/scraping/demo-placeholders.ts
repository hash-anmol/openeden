import type { Platform } from "@/lib/adapters/registry";

const PLATFORM_COLORS: Record<string, { bg: string; fg: string; accent: string }> = {
  x: { bg: "#101216", fg: "#f4f6f8", accent: "#7dd3fc" },
  linkedin: { bg: "#0f2238", fg: "#e6f2ff", accent: "#60a5fa" },
  instagram: { bg: "#2a1338", fg: "#fbe8ff", accent: "#f472b6" },
  youtube: { bg: "#2a1111", fg: "#fff1f1", accent: "#f87171" },
  substack: { bg: "#2a1e12", fg: "#fff4e8", accent: "#f19563" },
};

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function palette(platform: string): { bg: string; fg: string; accent: string } {
  return PLATFORM_COLORS[platform] ?? { bg: "#1b1f27", fg: "#eef1f5", accent: "#9ca3af" };
}

export function isYouTubeWatchPageUrl(value: string): boolean {
  const raw = (value ?? "").trim();
  if (!raw) return false;
  if (/youtube\.com\/watch\?v=|youtu\.be\//i.test(raw)) return true;
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const path = url.pathname.toLowerCase();
    if (host === "youtu.be" || host.endsWith(".youtu.be")) return true;
    if (host === "youtube.com" || host.endsWith(".youtube.com")) {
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
    // not a URL
  }
  return false;
}

export function isPlaceholderImageUrl(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.startsWith("data:image/svg+xml") &&
    !isYouTubeWatchPageUrl(value)
  );
}

export function safeDemoImageUrl(
  value: string | null | undefined,
  fallback: string,
): string {
  const raw = (value ?? "").trim();
  if (!raw) return fallback;
  if (isYouTubeWatchPageUrl(raw)) return fallback;
  if (/^(?:https?:\/\/|data:image\/|\/)/i.test(raw)) return raw;
  return fallback;
}

export function demoAvatarPlaceholder(platform: Platform | string, handle: string): string {
  const paletteValues = palette(platform);
  const initials = (handle || "?").replace(/^@+/, "").slice(0, 2).toUpperCase() || "?";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect width="128" height="128" rx="64" fill="${paletteValues.bg}"/><circle cx="64" cy="64" r="54" fill="none" stroke="${paletteValues.accent}" stroke-opacity="0.45" stroke-width="4"/><text x="64" y="75" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="44" font-weight="700" fill="${paletteValues.fg}">${escapeXml(initials)}</text></svg>`;
  return toDataUri(svg);
}

export function demoThumbnailPlaceholder(
  platform: Platform | string,
  handle: string,
  seed: string,
): string {
  const paletteValues = palette(platform);
  const label = (handle || "demo").replace(/^@+/, "").slice(0, 18);
  const seedCode = Array.from(seed)
    .reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7)
    .toString(16)
    .slice(-4)
    .toUpperCase();
  const isVideo = platform === "youtube" || platform === "instagram";
  const play = isVideo
    ? `<circle cx="320" cy="180" r="44" fill="${paletteValues.bg}" fill-opacity="0.72"/><path d="M306 156 L346 180 L306 204 Z" fill="${paletteValues.fg}"/>`
    : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360" role="img" aria-label="Demo placeholder for ${escapeXml(label)}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${paletteValues.bg}"/><stop offset="1" stop-color="#11141a"/></linearGradient></defs><rect width="640" height="360" fill="url(#g)"/><circle cx="560" cy="60" r="130" fill="${paletteValues.accent}" fill-opacity="0.12"/><circle cx="80" cy="320" r="120" fill="${paletteValues.accent}" fill-opacity="0.08"/>${play}<text x="36" y="300" font-family="Inter, Arial, sans-serif" font-size="30" font-weight="700" fill="${paletteValues.fg}">@${escapeXml(label)}</text><text x="36" y="332" font-family="Inter, Arial, sans-serif" font-size="18" fill="${paletteValues.accent}">Demo placeholder · ${escapeXml(seedCode)}</text></svg>`;
  return toDataUri(svg);
}
