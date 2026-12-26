import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

export interface YouTubeChannelMetadata {
  channelId: string | null;
  handle: string | null;
  canonicalHandle: string | null;
  name: string | null;
  displayName: string | null;
  title?: string | null;
  avatarUrl: string | null;
  bio: string | null;
  description: string | null;
  subscriberCount: number | null;
  verified: boolean;
  canonicalUrl: string | null;
}

export interface YouTubeMetadataParseOptions {
  fallbackHandle?: string | null;
  requestedUrl?: string | null;
}

export type YouTubeMetadataErrorCode =
  | "INVALID_URL"
  | "BLOCKED_HOST"
  | "BLOCKED_IP"
  | "DNS_ERROR"
  | "REDIRECT_BLOCKED"
  | "TOO_MANY_REDIRECTS"
  | "TIMEOUT"
  | "HTTP_ERROR"
  | "RATE_LIMITED"
  | "RESPONSE_TOO_LARGE"
  | "CONSENT"
  | "EMPTY"
  | "NETWORK_ERROR";

export interface YouTubeMetadataFailure {
  ok: false;
  code: YouTubeMetadataErrorCode;
  error: string;
  retryable: boolean;
  status?: number;
}

export type YouTubeMetadataFetchResult =
  | { ok: true; metadata: YouTubeChannelMetadata; finalUrl: string }
  | YouTubeMetadataFailure;

export type YouTubeUrlValidationResult =
  | { ok: true; url: URL }
  | { ok: false; code: "INVALID_URL" | "BLOCKED_HOST"; error: string };

export interface YouTubeMetadataFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  fetchImpl?: typeof fetch;
  lookup?: (hostname: string) => Promise<string[]>;
  fallbackHandle?: string | null;
  requestedUrl?: string | null;
}

const DEFAULT_TIMEOUT_MS = 6000;
const DEFAULT_MAX_BYTES = 1_500_000;
const DEFAULT_MAX_REDIRECTS = 4;

const YOUTUBE_RESERVED_SEGMENTS = new Set([
  "watch",
  "shorts",
  "playlist",
  "feed",
  "results",
  "account",
  "premium",
  "music",
  "gaming",
  "live",
  "embed",
  "redirect",
  "signin",
  "signup",
  "about",
  "t",
  "hashtag",
  "channel",
  "c",
  "user",
  "videos",
  "featured",
  "playlists",
  "community",
  "streams",
]);

function fail(
  code: YouTubeMetadataErrorCode,
  error: string,
  retryable: boolean,
  status?: number,
): YouTubeMetadataFailure {
  return { ok: false, code, error, retryable, ...(status !== undefined ? { status } : {}) };
}

function normalizeHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/\.$/, "");
}

export function isAllowedYouTubeHost(hostname: string): boolean {
  const host = normalizeHostname(hostname);
  if (!host) return false;
  if (isIP(host) !== 0) return false;
  return (
    host === "youtube.com" ||
    host.endsWith(".youtube.com") ||
    host === "youtu.be" ||
    host.endsWith(".youtu.be")
  );
}

export function validateYouTubeChannelUrl(input: unknown): YouTubeUrlValidationResult {
  if (typeof input !== "string" || !input.trim()) {
    return { ok: false, code: "INVALID_URL", error: "Enter a valid YouTube channel URL." };
  }
  const raw = input.trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, code: "INVALID_URL", error: "That doesn't look like a valid URL." };
  }
  if (url.protocol !== "https:") {
    return { ok: false, code: "INVALID_URL", error: "YouTube profile requests must use HTTPS." };
  }
  if (url.username || url.password) {
    return { ok: false, code: "INVALID_URL", error: "YouTube URLs cannot include credentials." };
  }
  if (url.port && url.port !== "443") {
    return { ok: false, code: "INVALID_URL", error: "YouTube URLs cannot use a custom port." };
  }
  const host = normalizeHostname(url.hostname);
  if (!host || isIP(host) !== 0) {
    return { ok: false, code: "BLOCKED_HOST", error: "IP addresses are not allowed for YouTube metadata." };
  }
  if (!isAllowedYouTubeHost(host)) {
    return {
      ok: false,
      code: "BLOCKED_HOST",
      error: `Blocked host ${host}: only youtube.com and youtu.be hosts are allowed.`,
    };
  }
  return { ok: true, url };
}

function ipv4Octets(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => Number(part));
  if (octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return octets;
}

function isPrivateOrReservedIpv4(octets: number[]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 documentation
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 documentation
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 documentation
  if (a >= 224) return true; // multicast + reserved + broadcast
  return false;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  let addr = ip.trim().toLowerCase();
  if (addr.startsWith("[") && addr.endsWith("]")) addr = addr.slice(1, -1);
  const zoneIndex = addr.indexOf("%");
  if (zoneIndex >= 0) addr = addr.slice(0, zoneIndex);
  if (!addr) return true;
  if (addr === "::" || addr === "::1") return true;
  if (addr.startsWith("fe8") || addr.startsWith("fe9") || addr.startsWith("fea") || addr.startsWith("feb")) {
    return true; // fe80::/10 link-local
  }
  if (addr.startsWith("fc") || addr.startsWith("fd")) return true; // fc00::/7 unique local
  if (addr.startsWith("ff")) return true; // multicast
  if (addr.startsWith("2001:db8")) return true; // documentation
  if (addr.startsWith("::ffff:")) {
    const mapped = addr.slice("::ffff:".length);
    if (mapped.includes(".")) {
      const octets = ipv4Octets(mapped);
      return octets ? isPrivateOrReservedIpv4(octets) : true;
    }
    const hexParts = mapped.split(":");
    if (hexParts.length === 2) {
      const high = Number.parseInt(hexParts[0], 16);
      const low = Number.parseInt(hexParts[1], 16);
      if (Number.isFinite(high) && Number.isFinite(low)) {
        return isPrivateOrReservedIpv4([
          (high >> 8) & 0xff,
          high & 0xff,
          (low >> 8) & 0xff,
          low & 0xff,
        ]);
      }
    }
    return true;
  }
  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const value = (ip ?? "").trim();
  const version = isIP(value);
  if (version === 4) {
    const octets = ipv4Octets(value);
    return octets ? isPrivateOrReservedIpv4(octets) : true;
  }
  if (version === 6) return isPrivateOrReservedIpv6(value);
  if (value.startsWith("[") && value.endsWith("]")) {
    const inner = value.slice(1, -1);
    if (isIP(inner) === 4) {
      const octets = ipv4Octets(inner);
      return octets ? isPrivateOrReservedIpv4(octets) : true;
    }
    if (isIP(inner) === 6) return isPrivateOrReservedIpv6(inner);
  }
  return false;
}

export function isYouTubeConsentPage(html: string): boolean {
  if (!html) return false;
  const lower = html.toLowerCase();
  if (lower.includes("before you continue to youtube")) return true;
  if (/action=["']https?:\/\/consent\.youtube\.com/i.test(html)) return true;
  if (lower.includes('id="consent-bump"') || lower.includes("id='consent-bump'")) return true;
  return false;
}

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, rawCode: string) => {
    const code = rawCode.toLowerCase();
    if (code === "amp") return "&";
    if (code === "quot") return '"';
    if (code === "apos" || code === "#39" || code === "#x27") return "'";
    if (code === "lt") return "<";
    if (code === "gt") return ">";
    if (code === "nbsp") return " ";
    if (code.startsWith("#x")) {
      const parsed = Number.parseInt(code.slice(2), 16);
      return Number.isFinite(parsed) ? String.fromCodePoint(parsed) : match;
    }
    if (code.startsWith("#")) {
      const parsed = Number.parseInt(code.slice(1), 10);
      return Number.isFinite(parsed) ? String.fromCodePoint(parsed) : match;
    }
    return match;
  });
}

function decodeJsonString(input: string): string {
  let out = input.replace(/\\u([0-9a-fA-F]{4})/g, (_match, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
  out = out.replace(/\\\//g, "/").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  return decodeHtmlEntities(out);
}

function parseTagAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrPattern = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = attrPattern.exec(tag))) {
    const key = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[key] = value;
  }
  return attrs;
}

function extractMetaTags(html: string): Record<string, string> {
  const metas: Record<string, string> = {};
  const tagPattern = /<meta\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(html))) {
    const attrs = parseTagAttributes(match[0]);
    const key = (attrs.property || attrs.name || attrs.itemprop || "").toLowerCase();
    if (!key || attrs.content === undefined) continue;
    if (!(key in metas)) metas[key] = decodeHtmlEntities(attrs.content).trim();
  }
  return metas;
}

function extractCanonicalHref(html: string): string | null {
  const tagPattern = /<link\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(html))) {
    const attrs = parseTagAttributes(match[0]);
    const rel = (attrs.rel || "").toLowerCase().split(/\s+/);
    if (rel.includes("canonical") && attrs.href) {
      return decodeHtmlEntities(attrs.href).trim();
    }
  }
  return null;
}

function firstJsonString(html: string, keys: string[]): string | null {
  for (const key of keys) {
    const pattern = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`);
    const match = pattern.exec(html);
    if (match?.[1]) return decodeJsonString(match[1]);
  }
  return null;
}

function cleanTitle(value: string | null | undefined): string | null {
  if (!value) return null;
  let title = decodeHtmlEntities(value).replace(/\s+/g, " ").trim();
  title = title.replace(/\s+-\s+YouTube(?:\s+Music)?$/i, "").trim();
  if (!title || /^YouTube(?:\s+Music)?$/i.test(title)) return null;
  return title.slice(0, 160);
}

function cleanBio(value: string | null | undefined): string | null {
  if (!value) return null;
  let bio = decodeHtmlEntities(value).replace(/\s+/g, " ").trim();
  if (!bio) return null;
  if (/^enjoy the videos and music you love, upload original content/i.test(bio)) return "";
  if (bio.length > 600) bio = `${bio.slice(0, 597)}...`;
  return bio;
}

function sanitizeImageUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  let raw = decodeJsonString(decodeHtmlEntities(value)).trim();
  if (!raw) return null;
  if (raw.startsWith("//")) raw = `https:${raw}`;
  if (raw.startsWith("data:image/")) return raw;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = normalizeHostname(url.hostname);
  const pathLower = url.pathname.toLowerCase();
  if (
    host === "youtu.be" ||
    host.endsWith(".youtu.be") ||
    ((host === "youtube.com" || host.endsWith(".youtube.com")) &&
      (pathLower === "/watch" ||
        pathLower.startsWith("/shorts") ||
        pathLower.startsWith("/live") ||
        pathLower.startsWith("/embed") ||
        pathLower.startsWith("/playlist") ||
        pathLower.startsWith("/results")))
  ) {
    return null;
  }
  if (/\/watch\?v=|youtu\.be\//i.test(url.toString())) return null;
  return url.toString();
}

function normalizeHandle(value: string | null | undefined): string | null {
  if (!value) return null;
  let handle = value.trim().replace(/^@+/, "");
  if (!handle) return null;
  try {
    handle = decodeURIComponent(handle);
  } catch {
    // keep raw
  }
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(handle)) return null;
  return handle.toLowerCase();
}

function handleFromYouTubeUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  let raw = decodeHtmlEntities(value).trim();
  if (!raw) return null;
  if (raw.startsWith("@")) return normalizeHandle(raw);
  if (!/^https?:\/\//i.test(raw)) {
    if (/^(?:www\.|m\.)?youtube\.com\//i.test(raw) || /^youtu\.be\//i.test(raw)) {
      raw = `https://${raw}`;
    } else if (raw.startsWith("/")) {
      raw = `https://www.youtube.com${raw}`;
    } else {
      return normalizeHandle(raw);
    }
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!isAllowedYouTubeHost(url.hostname)) return null;
  const segments = url.pathname
    .split("/")
    .map((segment) => {
      try {
        return decodeURIComponent(segment).trim();
      } catch {
        return segment.trim();
      }
    })
    .filter(Boolean);
  const first = segments[0] ?? "";
  if (first.startsWith("@") && first.length > 1) return normalizeHandle(first.slice(1));
  const firstLower = first.toLowerCase();
  if ((firstLower === "c" || firstLower === "user") && segments[1]) {
    return normalizeHandle(segments[1]);
  }
  return null;
}

function pickChannelIdFromUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = value.match(/\/channel\/(UC[A-Za-z0-9_-]{3,})/);
  return match?.[1] ?? null;
}

function normalizeCanonicalUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  let raw = decodeHtmlEntities(value).trim();
  if (!raw) return null;
  if (raw.startsWith("//")) raw = `https:${raw}`;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = normalizeHostname(url.hostname);
  if (!isAllowedYouTubeHost(host)) return null;
  const lowerPath = url.pathname.toLowerCase();
  if (
    lowerPath.startsWith("/watch") ||
    lowerPath.startsWith("/shorts") ||
    lowerPath.startsWith("/embed") ||
    lowerPath.startsWith("/live") ||
    host === "youtu.be" ||
    host.endsWith(".youtu.be")
  ) {
    return null;
  }
  url.protocol = "https:";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}

export function parseSubscriberCountText(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = value.trim().match(/([0-9][0-9.,\s]*)([KMB])?/i);
  if (!match) return null;
  let numberPart = match[1].replace(/\s+/g, "");
  const suffix = (match[2] ?? "").toUpperCase();
  let multiplier = 1;
  if (suffix === "K") multiplier = 1_000;
  if (suffix === "M") multiplier = 1_000_000;
  if (suffix === "B") multiplier = 1_000_000_000;
  if (suffix) {
    if (numberPart.includes(".") && numberPart.includes(",")) {
      numberPart = numberPart.replace(/,/g, "");
    } else if (numberPart.includes(",")) {
      numberPart = numberPart.replace(",", ".");
    }
  } else if (/^\d{1,3}([.,]\d{3})+$/.test(numberPart)) {
    numberPart = numberPart.replace(/[.,]/g, "");
  } else {
    numberPart = numberPart.replace(",", ".");
  }
  const base = Number(numberPart);
  if (!Number.isFinite(base) || base <= 0) return null;
  return Math.round(base * multiplier);
}

function extractSubscriberCount(html: string): number | null {
  const decoded = decodeJsonStringForSearch(html);
  const jsonTextPattern =
    /"subscriberCountText"\s*:\s*(?:"((?:[^"\\]|\\.)*)"|\{[\s\S]{0,400}?"(?:simpleText|label)"\s*:\s*"((?:[^"\\]|\\.)*)")/g;
  let match: RegExpExecArray | null;
  while ((match = jsonTextPattern.exec(decoded))) {
    const text = match[1] ?? match[2];
    if (!text) continue;
    const parsed = parseSubscriberCountText(decodeJsonString(text));
    if (parsed !== null) return parsed;
  }
  const textPattern = /([0-9][0-9.,]*\s*[KMB]?)\s+subscribers?\b/gi;
  while ((match = textPattern.exec(decoded))) {
    const parsed = parseSubscriberCountText(match[1]);
    if (parsed !== null) return parsed;
  }
  const numericPattern = /"subscriberCount"\s*:\s*"?([0-9]+)"?/;
  const numeric = numericPattern.exec(decoded)?.[1];
  if (numeric) {
    const parsed = Number(numeric);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function decodeJsonStringForSearch(html: string): string {
  return html
    .replace(/\\u([0-9a-fA-F]{4})/g, (_match, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    )
    .replace(/\\\//g, "/");
}

function extractAvatarFromJson(html: string): string | null {
  const decoded = decodeJsonStringForSearch(html);
  const avatarBlock = decoded.match(/"avatar"\s*:\s*\{[\s\S]{0,800}?"url"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (avatarBlock?.[1]) {
    const safe = sanitizeImageUrl(avatarBlock[1]);
    if (safe) return safe;
  }
  const thumbnailBlock = decoded.match(/"thumbnails"\s*:\s*\[\s*\{\s*"url"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (thumbnailBlock?.[1]) {
    const safe = sanitizeImageUrl(thumbnailBlock[1]);
    if (safe) return safe;
  }
  return null;
}

function extractVerified(html: string): boolean {
  return (
    /"(?:isVerified|isChannelVerified|channelVerified)"\s*:\s*true/i.test(html) ||
    /"badges"\s*:\s*\[[^\]]{0,300}"(?:verified|official artist channel)"/i.test(html)
  );
}

function extractChannelId(html: string, metas: Record<string, string>, canonicalHref: string | null): string | null {
  const candidates: (string | null | undefined)[] = [
    metas["identifier"],
    metas["channelid"],
    metas["channel_id"],
    pickChannelIdFromUrl(canonicalHref),
    pickChannelIdFromUrl(metas["og:url"]),
    firstJsonString(decodeJsonStringForSearch(html), ["externalId", "channelId", "browseId"]),
  ];
  for (const key of ["externalId", "channelId", "browseId"]) {
    const match = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(html);
    if (match?.[1]) candidates.push(decodeJsonString(match[1]));
  }
  for (const candidate of candidates) {
    const value = candidate?.trim();
    if (value && /^UC[A-Za-z0-9_-]{3,}$/.test(value)) return value;
  }
  return null;
}

export function parseYouTubeChannelMetadata(
  html: string,
  options: YouTubeMetadataParseOptions = {},
): YouTubeChannelMetadata | null {
  if (typeof html !== "string" || !html.trim()) return null;
  if (isYouTubeConsentPage(html)) return null;

  const metas = extractMetaTags(html);
  const canonicalHref = extractCanonicalHref(html);
  const decodedForSearch = decodeJsonStringForSearch(html);
  const titleTagMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const jsonTitleMatch =
    /"channelMetadataRenderer"\s*:\s*\{[\s\S]{0,600}?"title"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(
      decodedForSearch,
    );
  const jsonDescriptionMatch =
    /"channelMetadataRenderer"\s*:\s*\{[\s\S]{0,1200}?"description"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(
      decodedForSearch,
    );

  const name =
    cleanTitle(metas["og:title"]) ??
    cleanTitle(jsonTitleMatch?.[1] ? decodeJsonString(jsonTitleMatch[1]) : null) ??
    cleanTitle(metas["title"]) ??
    cleanTitle(titleTagMatch?.[1]);
  const bio =
    cleanBio(metas["og:description"]) ??
    cleanBio(metas["description"]) ??
    cleanBio(jsonDescriptionMatch?.[1] ? decodeJsonString(jsonDescriptionMatch[1]) : null);
  const avatarUrl =
    sanitizeImageUrl(metas["og:image"]) ??
    sanitizeImageUrl(metas["twitter:image"]) ??
    extractAvatarFromJson(html);
  const channelId = extractChannelId(html, metas, canonicalHref);
  const subscriberCount = extractSubscriberCount(html);
  const verified = extractVerified(html);

  const jsonHandleUrl = firstJsonString(decodedForSearch, [
    "vanityChannelUrl",
    "canonicalBaseUrl",
  ]);
  const pageHandle =
    handleFromYouTubeUrl(canonicalHref) ??
    handleFromYouTubeUrl(metas["og:url"]) ??
    handleFromYouTubeUrl(jsonHandleUrl) ??
    handleFromYouTubeUrl(options.requestedUrl) ??
    normalizeHandle(options.fallbackHandle);
  const handle = pageHandle;

  const canonicalUrl =
    normalizeCanonicalUrl(canonicalHref) ??
    normalizeCanonicalUrl(metas["og:url"]) ??
    normalizeCanonicalUrl(jsonHandleUrl) ??
    (channelId
      ? `https://www.youtube.com/channel/${channelId}`
      : handle
        ? `https://www.youtube.com/@${handle}`
        : null);

  const hasPageMetadata = Boolean(
    name ||
      bio ||
      avatarUrl ||
      channelId ||
      subscriberCount !== null ||
      canonicalHref ||
      handleFromYouTubeUrl(canonicalHref) ||
      handleFromYouTubeUrl(metas["og:url"]) ||
      handleFromYouTubeUrl(jsonHandleUrl) ||
      /"channelMetadataRenderer"|"vanityChannelUrl"|"subscriberCountText"/.test(decodedForSearch),
  );
  if (!hasPageMetadata) return null;

  return {
    channelId,
    handle,
    canonicalHandle: handle,
    name,
    displayName: name,
    title: name,
    avatarUrl,
    bio: bio === "" ? null : bio,
    description: bio === "" ? null : bio,
    subscriberCount,
    verified,
    canonicalUrl,
  };
}

export function resolveYouTubeMetadataUrl(input: string | null | undefined): string | null {
  const raw = (input ?? "").trim();
  if (!raw) return null;
  if (/^(?:https?:\/\/|\/\/)/i.test(raw) || /^(?:www\.|m\.|studio\.)?youtube\.com\//i.test(raw)) {
    let normalized = raw;
    if (normalized.startsWith("//")) normalized = `https:${normalized}`;
    if (!/^https?:\/\//i.test(normalized)) normalized = `https://${normalized}`;
    const validation = validateYouTubeChannelUrl(normalized);
    if (!validation.ok) return null;
    const url = validation.url;
    const host = normalizeHostname(url.hostname);
    if (host === "youtu.be" || host.endsWith(".youtu.be")) return null;
    const segments = url.pathname
      .split("/")
      .map((segment) => {
        try {
          return decodeURIComponent(segment).trim();
        } catch {
          return segment.trim();
        }
      })
      .filter(Boolean);
    const first = segments[0] ?? "";
    const firstLower = first.toLowerCase();
    if (first.startsWith("@") && first.length > 1) {
      return `https://www.youtube.com/@${first.slice(1)}`;
    }
    if ((firstLower === "channel" || firstLower === "c" || firstLower === "user") && segments[1]) {
      return `https://www.youtube.com/${firstLower}/${segments[1]}`;
    }
    if (!first || YOUTUBE_RESERVED_SEGMENTS.has(firstLower)) return null;
    if (/^UC[A-Za-z0-9_-]{6,}$/.test(first)) {
      return `https://www.youtube.com/channel/${first}`;
    }
    return `https://www.youtube.com/@${first}`;
  }

  const handle = raw.replace(/^@+/, "");
  if (!handle || /[\s/?#]/.test(handle)) return null;
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(handle)) return null;
  if (/^UC[A-Za-z0-9_-]{6,}$/.test(handle)) {
    return `https://www.youtube.com/channel/${handle}`;
  }
  if (YOUTUBE_RESERVED_SEGMENTS.has(handle.toLowerCase())) return null;
  return `https://www.youtube.com/@${handle}`;
}

async function defaultLookup(hostname: string): Promise<string[]> {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((entry) => entry.address);
}

async function assertPublicHostname(
  hostname: string,
  lookup: (hostname: string) => Promise<string[]>,
): Promise<YouTubeMetadataFailure | null> {
  const host = normalizeHostname(hostname);
  if (!host || isIP(host) !== 0) {
    return fail("BLOCKED_HOST", "IP addresses are not allowed for YouTube metadata.", false);
  }
  let addresses: string[];
  try {
    addresses = await lookup(host);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail("DNS_ERROR", `Could not resolve ${host}: ${message}`, true);
  }
  if (!addresses.length) {
    return fail("DNS_ERROR", `Could not resolve ${host}.`, true);
  }
  if (addresses.some((address) => isPrivateOrReservedIp(address))) {
    return fail(
      "BLOCKED_IP",
      `Blocked host ${host}: it resolves to a private, loopback or link-local address.`,
      false,
    );
  }
  return null;
}

function bodyTooLargeFailure(): YouTubeMetadataFailure {
  return fail("RESPONSE_TOO_LARGE", "YouTube profile page exceeded the response size limit.", false);
}

async function readResponseBodyWithLimit(
  response: Response,
  maxBytes: number,
): Promise<string> {
  const lengthHeader = response.headers.get("content-length");
  if (lengthHeader) {
    const length = Number(lengthHeader);
    if (Number.isFinite(length) && length > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw Object.assign(new Error("Response too large"), { code: "RESPONSE_TOO_LARGE" });
    }
  }
  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw Object.assign(new Error("Response too large"), { code: "RESPONSE_TOO_LARGE" });
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw Object.assign(new Error("Response too large"), { code: "RESPONSE_TOO_LARGE" });
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(merged);
}

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = (error as { name?: string }).name;
  return name === "AbortError" || name === "TimeoutError";
}

export async function fetchYouTubeChannelMetadata(
  input: string,
  options: YouTubeMetadataFetchOptions = {},
): Promise<YouTubeMetadataFetchResult> {
  const validation = validateYouTubeChannelUrl(input);
  if (!validation.ok) return fail(validation.code, validation.error, false);

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    return fail("NETWORK_ERROR", "Fetch is not available in this runtime.", true);
  }
  const lookup = options.lookup ?? defaultLookup;
  const timeoutMs = Math.min(30_000, Math.max(10, options.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const maxBytes = Math.max(64, options.maxBytes ?? DEFAULT_MAX_BYTES);
  const maxRedirects = Math.max(0, options.maxRedirects ?? DEFAULT_MAX_REDIRECTS);
  const startedAt = Date.now();

  let currentUrl = validation.url;
  for (let redirectCount = 0; ; redirectCount += 1) {
    const hostFailure = await assertPublicHostname(currentUrl.hostname, lookup);
    if (hostFailure) return hostFailure;

    const remaining = timeoutMs - (Date.now() - startedAt);
    if (remaining <= 0) {
      return fail("TIMEOUT", "Timed out fetching YouTube channel metadata.", true);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remaining);
    let response: Response;
    let redirectLocation: string | null = null;
    let bodyText: string | null = null;
    try {
      try {
        response = await fetchImpl(currentUrl.toString(), {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: {
            Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9",
            "Cache-Control": "no-cache",
            "User-Agent":
              "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
          },
        });
      } catch (error) {
        if (controller.signal.aborted || isAbortError(error)) {
          return fail("TIMEOUT", "Timed out fetching YouTube channel metadata.", true);
        }
        const message = error instanceof Error ? error.message : String(error);
        return fail("NETWORK_ERROR", `Could not reach YouTube: ${message}`, true);
      }

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        redirectLocation = response.headers.get("location");
        await response.body?.cancel().catch(() => undefined);
      } else if (!response.ok) {
        const status = response.status;
        await response.body?.cancel().catch(() => undefined);
        if (status === 429) {
          return fail(
            "RATE_LIMITED",
            "YouTube rate-limited the profile request (429).",
            true,
            status,
          );
        }
        if (status === 401 || status === 403) {
          return fail(
            "HTTP_ERROR",
            `YouTube blocked the profile request (${status}).`,
            true,
            status,
          );
        }
        return fail(
          "HTTP_ERROR",
          `YouTube profile request failed with HTTP ${status}.`,
          status >= 500,
          status,
        );
      } else {
        try {
          bodyText = await readResponseBodyWithLimit(response, maxBytes);
        } catch (error) {
          if (controller.signal.aborted || isAbortError(error)) {
            return fail("TIMEOUT", "Timed out fetching YouTube channel metadata.", true);
          }
          if ((error as { code?: string } | null)?.code === "RESPONSE_TOO_LARGE") {
            return bodyTooLargeFailure();
          }
          const message = error instanceof Error ? error.message : String(error);
          return fail("NETWORK_ERROR", `Could not read YouTube profile page: ${message}`, true);
        }
      }
    } finally {
      clearTimeout(timer);
    }

    if (redirectLocation !== null) {
      if (redirectCount >= maxRedirects) {
        return fail("TOO_MANY_REDIRECTS", "YouTube redirected too many times.", true);
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(redirectLocation, currentUrl);
      } catch {
        return fail("REDIRECT_BLOCKED", "YouTube returned an invalid redirect URL.", true);
      }
      const nextValidation = validateYouTubeChannelUrl(nextUrl.toString());
      if (!nextValidation.ok) {
        return fail(
          "REDIRECT_BLOCKED",
          `YouTube redirected to a blocked host: ${nextUrl.hostname}.`,
          true,
        );
      }
      currentUrl = nextValidation.url;
      continue;
    }

    const html = bodyText ?? "";
    if (isYouTubeConsentPage(html)) {
      return fail(
        "CONSENT",
        "YouTube returned a consent page; public profile metadata could not be read.",
        true,
      );
    }
    const metadata = parseYouTubeChannelMetadata(html, {
      fallbackHandle: options.fallbackHandle,
      requestedUrl: options.requestedUrl ?? input,
    });
    if (!metadata) {
      return fail("EMPTY", "YouTube returned a page without readable channel metadata.", true);
    }
    return { ok: true, metadata, finalUrl: currentUrl.toString() };
  }
}

export const validateYouTubeMetadataUrl = validateYouTubeChannelUrl;
export const parseYouTubeChannelHtml = parseYouTubeChannelMetadata;
export const fetchYouTubeProfileMetadata = fetchYouTubeChannelMetadata;
export const isPrivateAddress = isPrivateOrReservedIp;
