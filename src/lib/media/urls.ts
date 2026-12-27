export const MEDIA_PROXY_PATH = "/api/media/proxy";

export const MEDIA_PROXY_HOSTS = [
  "fbcdn.net",
  "cdninstagram.com",
  "media.licdn.com",
] as const;

export function normalizeMediaHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/\.$/, "");
}

/**
 * Strict CDN host allowlist: exact base domains and their subdomains only.
 * IP literals, userinfo, ports and protocols are validated by the proxy itself.
 */
export function isProxiedMediaHost(hostname: string): boolean {
  const host = normalizeMediaHostname(hostname);
  if (!host) return false;
  if (host.includes(":") || host.startsWith("[") || host.endsWith("]")) return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return false;
  return MEDIA_PROXY_HOSTS.some(
    (base) => host === base || host.endsWith(`.${base}`),
  );
}

export const isAllowedMediaProxyHost = isProxiedMediaHost;

export function buildMediaProxyUrl(url: string): string {
  return `${MEDIA_PROXY_PATH}?url=${encodeURIComponent(url)}`;
}

/**
 * Routes expiring social CDN images/avatars through the same-origin proxy.
 * Local assets, data images and non-expiring hosts pass through unchanged.
 */
export function resolveMediaDisplayUrl(rawUrl: string | null | undefined): string | null {
  const raw = (rawUrl ?? "").trim();
  if (!raw) return null;
  if (raw.startsWith("/")) return raw;
  if (/^data:image\/(?:svg\+xml|png|jpeg|webp|gif|avif)[;,]/i.test(raw)) return raw;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.protocol !== "https:") return raw;
  if (parsed.port && parsed.port !== "443") return raw;
  if (!isProxiedMediaHost(parsed.hostname)) return raw;
  return buildMediaProxyUrl(parsed.toString());
}

/**
 * Accepts only safe HTTPS direct media URLs for inline video playback.
 * Rejects HTTP, credentials, data/blob/javascript URLs and malformed values.
 */
export function sanitizeDirectVideoUrl(rawUrl: string | null | undefined): string | null {
  const raw = (rawUrl ?? "").trim();
  if (!raw || /[<>]/.test(raw)) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (!parsed.hostname) return null;
  return parsed.toString();
}

export const safeDirectVideoUrl = sanitizeDirectVideoUrl;
