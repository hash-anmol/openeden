import {
  cleanXmlText,
  containsUnsafeXmlDeclarations,
  readXmlAttr,
  readXmlTag,
} from "./xml";

export type YouTubeRssFeedKind = "long" | "shorts" | "main";
export type YouTubeRssMediaKind = "video" | "short";

export interface YouTubeRssEntry {
  videoId: string;
  channelId: string | null;
  title: string;
  description: string;
  publishedAt: string;
  updatedAt: string | null;
  url: string;
  thumbnailUrl: string;
  thumbnailCandidates: string[];
  views: number | null;
  likes: number | null;
  mediaKind: YouTubeRssMediaKind;
  feedKind: YouTubeRssFeedKind;
}

export interface YouTubeFeedUrls {
  longForm: string;
  shorts: string;
  main: string;
}

export type YouTubeRssErrorCode =
  | "INVALID_CHANNEL_ID"
  | "INVALID_URL"
  | "SSRF_BLOCKED"
  | "UNSAFE_XML"
  | "HTTP_ERROR"
  | "NETWORK_ERROR"
  | "TIMEOUT"
  | "RESPONSE_TOO_LARGE"
  | "EMPTY_FEED";

export interface YouTubeRssFailure {
  ok: false;
  code: YouTubeRssErrorCode;
  error: string;
  status?: number;
}

export interface YouTubeRssFetchSuccess {
  ok: true;
  url: string;
  feedKind: YouTubeRssFeedKind;
  entries: YouTubeRssEntry[];
}

export type YouTubeRssFetchResult = YouTubeRssFetchSuccess | YouTubeRssFailure;

export interface YouTubeChannelRssResult {
  ok: boolean;
  channelId: string;
  entries: YouTubeRssEntry[];
  feeds: YouTubeRssFeedKind[];
  errors: { feed: YouTubeRssFeedKind; code: string; error: string }[];
  error?: string;
  code?: YouTubeRssErrorCode;
}

export interface YouTubeRssFetchOptions {
  channelId: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}

const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_BYTES = 1_500_000;
const CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{8,61}$/;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;

export function isValidYouTubeChannelId(value: unknown): value is string {
  return typeof value === "string" && CHANNEL_ID_RE.test(value.trim());
}

export function normalizeYouTubeChannelId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return isValidYouTubeChannelId(trimmed) ? trimmed : null;
}

export function buildYouTubeRssUrls(channelId: string): YouTubeFeedUrls {
  const normalized = normalizeYouTubeChannelId(channelId);
  if (!normalized) {
    throw new Error("A valid YouTube channel id (UC…) is required.");
  }
  const suffix = normalized.slice(2);
  return {
    longForm: `https://www.youtube.com/feeds/videos.xml?playlist_id=UULF${suffix}`,
    shorts: `https://www.youtube.com/feeds/videos.xml?playlist_id=UUSH${suffix}`,
    main: `https://www.youtube.com/feeds/videos.xml?channel_id=${normalized}`,
  };
}

export function isAllowedYouTubeFeedUrl(value: string | URL): boolean {
  let url: URL;
  try {
    url = value instanceof URL ? value : new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  if (url.port) return false;
  const host = url.hostname.toLowerCase();
  if (host !== "youtube.com" && host !== "www.youtube.com") return false;
  if (url.pathname !== "/feeds/videos.xml") return false;
  const playlist = url.searchParams.get("playlist_id") ?? "";
  const channel = url.searchParams.get("channel_id") ?? "";
  return (
    /^UU(?:LF|SH)[A-Za-z0-9_-]{8,61}$/.test(playlist) ||
    isValidYouTubeChannelId(channel)
  );
}

export function isAllowedYouTubeImageHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, "");
  if (!host) return false;
  return (
    host === "i.ytimg.com" ||
    host === "img.youtube.com" ||
    host === "youtube.com" ||
    host === "www.youtube.com" ||
    /^i\d+\.ytimg\.com$/.test(host)
  );
}

function isYouTubePageUrl(value: string): boolean {
  if (/youtube\.com\/watch\?v=|youtu\.be\//i.test(value)) return true;
  try {
    const url = new URL(value);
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
    return true;
  }
  return false;
}

export function sanitizeYouTubeThumbnailUrl(value: string | null | undefined): string | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  if (isYouTubePageUrl(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || url.port) return null;
  if (!isAllowedYouTubeImageHost(url.hostname)) return null;
  return url.toString();
}

export function youtubeThumbnailUrl(
  videoId: string,
  variant: "hqdefault" | "maxresdefault" = "hqdefault",
): string {
  return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/${variant}.jpg`;
}

export function youtubeThumbnailCandidates(videoId: string): string[] {
  return [
    youtubeThumbnailUrl(videoId, "maxresdefault"),
    youtubeThumbnailUrl(videoId, "hqdefault"),
  ];
}

function parseCountAttr(value: string | null): number | null {
  if (!value) return null;
  const cleaned = value.replace(/,/g, "").trim();
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? Math.round(num) : null;
}

function parseIsoOrNull(value: string | null): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function extractEntryLink(fragment: string): string | null {
  const links = fragment.match(/<link\b[^>]*>/gi) ?? [];
  let fallback: string | null = null;
  for (const tag of links) {
    const href = readXmlAttr(tag, "href");
    if (!href) continue;
    const rel = readXmlAttr(tag, "rel");
    if (!rel || rel === "alternate") return href;
    fallback ??= href;
  }
  return fallback;
}

function extractEntryThumbnail(fragment: string): string | null {
  const tags = fragment.match(/<(?:media:)?thumbnail\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const url = readXmlAttr(tag, "url");
    const safe = sanitizeYouTubeThumbnailUrl(url);
    if (safe) return safe;
  }
  return null;
}

function feedKindForEntry(
  fragment: string,
  url: string,
  feedKind: YouTubeRssFeedKind,
): YouTubeRssMediaKind {
  if (feedKind === "shorts") return "short";
  if (/\/shorts\//i.test(url)) return "short";
  if (feedKind === "main") {
    const linkUrl = extractEntryLink(fragment);
    if (linkUrl && /\/shorts\//i.test(linkUrl)) return "short";
  }
  return "video";
}

/**
 * Parses a YouTube Atom feed without a general XML parser or entity expansion.
 * DOCTYPE / ENTITY declarations are rejected outright.
 */
export function parseYouTubeAtomFeed(
  xml: string,
  options: { feedKind?: YouTubeRssFeedKind } = {},
): YouTubeRssEntry[] {
  if (typeof xml !== "string" || !xml.trim()) return [];
  if (containsUnsafeXmlDeclarations(xml)) return [];
  if (!/<feed\b/i.test(xml)) return [];
  const feedKind = options.feedKind ?? "main";
  const entryBlocks = xml.match(/<entry\b[^>]*>[\s\S]*?<\/entry>/gi) ?? [];
  const entries: YouTubeRssEntry[] = [];
  const seen = new Set<string>();

  for (const block of entryBlocks) {
    const videoId = readXmlTag(block, "videoId");
    if (!videoId || !VIDEO_ID_RE.test(videoId)) continue;
    if (seen.has(videoId)) continue;

    const publishedRaw = readXmlTag(block, "published") ?? readXmlTag(block, "updated");
    const publishedAt = parseIsoOrNull(publishedRaw);
    if (!publishedAt) continue;
    const updatedAt = parseIsoOrNull(readXmlTag(block, "updated"));

    const title = readXmlTag(block, "title") ?? "";
    const description = readXmlTag(block, "description") ?? "";
    const rawLink = extractEntryLink(block);
    const url =
      rawLink && /^https?:\/\//i.test(rawLink)
        ? rawLink
        : `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    if (!url) continue;
    if (/^https?:\/\//i.test(url)) {
      try {
        const parsed = new URL(url);
        let safeLink = false;
        const host = parsed.hostname.toLowerCase();
        if (
          host === "youtube.com" ||
          host === "www.youtube.com" ||
          host === "m.youtube.com" ||
          host === "youtu.be"
        ) {
          safeLink = true;
        }
        if (!safeLink) continue;
      } catch {
        continue;
      }
    }

    const statisticsTag = readXmlTag(block, "statistics");
    void statisticsTag;
    const statsMatch = block.match(/<(?:media:)?statistics\b[^>]*>/i);
    const views = statsMatch ? parseCountAttr(readXmlAttr(statsMatch[0], "views")) : null;
    const starMatch = block.match(/<(?:media:)?starRating\b[^>]*>/i);
    const likes = starMatch ? parseCountAttr(readXmlAttr(starMatch[0], "count")) : null;

    const thumbnailUrl =
      extractEntryThumbnail(block) ?? youtubeThumbnailUrl(videoId, "hqdefault");

    const mediaKind = feedKindForEntry(block, url, feedKind);
    entries.push({
      videoId,
      channelId: readXmlTag(block, "channelId"),
      title,
      description,
      publishedAt,
      updatedAt,
      url,
      thumbnailUrl,
      thumbnailCandidates: youtubeThumbnailCandidates(videoId),
      views,
      likes,
      mediaKind,
      feedKind,
    });
    seen.add(videoId);
  }
  return entries;
}

async function readResponseTextLimited(
  response: Response,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false }> {
  const header = response.headers?.get?.("content-length");
  if (header) {
    const declared = Number(header);
    if (Number.isFinite(declared) && declared > maxBytes) return { ok: false };
  }
  const body = response.body;
  if (body && typeof body.getReader === "function") {
    const reader = body.getReader();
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
          return { ok: false };
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock?.();
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { ok: true, text: new TextDecoder().decode(merged) };
  }
  const text = await response.text();
  if (typeof Buffer !== "undefined" && Buffer.byteLength(text, "utf8") > maxBytes) {
    return { ok: false };
  }
  return { ok: true, text };
}

export async function fetchYouTubeAtomFeed(input: {
  url: string;
  feedKind: YouTubeRssFeedKind;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}): Promise<YouTubeRssFetchResult> {
  if (!isAllowedYouTubeFeedUrl(input.url)) {
    return {
      ok: false,
      code: "SSRF_BLOCKED",
      error: "Blocked YouTube feed URL: only https youtube.com feed URLs are allowed.",
    };
  }
  const fetchImpl = input.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    return { ok: false, code: "NETWORK_ERROR", error: "No fetch implementation available." };
  }
  const timeoutMs = Math.max(1, input.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const maxBytes = Math.max(1024, input.maxBytes ?? DEFAULT_MAX_BYTES);

  let response: Response;
  try {
    response = await fetchImpl(input.url, {
      method: "GET",
      redirect: "error",
      headers: {
        Accept: "application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.1",
        "User-Agent": "OpenEden/0.1 (+https://github.com/hash-anmol/openeden)",
      },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      return { ok: false, code: "TIMEOUT", error: `YouTube feed timed out after ${timeoutMs}ms.` };
    }
    const message = error instanceof Error ? error.message : "unknown network error";
    return { ok: false, code: "NETWORK_ERROR", error: `YouTube feed request failed: ${message}` };
  }

  if (!response.ok) {
    return {
      ok: false,
      code: "HTTP_ERROR",
      status: response.status,
      error: `YouTube feed returned HTTP ${response.status}.`,
    };
  }

  let text: string;
  try {
    const limited = await readResponseTextLimited(response, maxBytes);
    if (!limited.ok) {
      return {
        ok: false,
        code: "RESPONSE_TOO_LARGE",
        error: `YouTube feed exceeded the ${maxBytes} byte response cap.`,
      };
    }
    text = limited.text;
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown response error";
    return { ok: false, code: "NETWORK_ERROR", error: `YouTube feed read failed: ${message}` };
  }

  if (containsUnsafeXmlDeclarations(text)) {
    return {
      ok: false,
      code: "UNSAFE_XML",
      error: "YouTube feed contained a forbidden DOCTYPE or ENTITY declaration.",
    };
  }
  const entries = parseYouTubeAtomFeed(text, { feedKind: input.feedKind });
  return { ok: true, url: input.url, feedKind: input.feedKind, entries };
}

export async function fetchYouTubeChannelRss(
  options: YouTubeRssFetchOptions,
): Promise<YouTubeChannelRssResult> {
  const channelId = normalizeYouTubeChannelId(options.channelId);
  if (!channelId) {
    return {
      ok: false,
      channelId: String(options.channelId ?? ""),
      entries: [],
      feeds: [],
      errors: [],
      code: "INVALID_CHANNEL_ID",
      error: "A valid YouTube channel id (UC…) is required.",
    };
  }
  const urls = buildYouTubeRssUrls(channelId);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const errors: YouTubeChannelRssResult["errors"] = [];
  const entries: YouTubeRssEntry[] = [];
  const seen = new Set<string>();
  const feeds: YouTubeRssFeedKind[] = [];

  const [longResult, shortsResult] = await Promise.all([
    fetchYouTubeAtomFeed({
      url: urls.longForm,
      feedKind: "long",
      fetchImpl,
      timeoutMs,
      maxBytes,
    }),
    fetchYouTubeAtomFeed({
      url: urls.shorts,
      feedKind: "shorts",
      fetchImpl,
      timeoutMs,
      maxBytes,
    }),
  ]);

  for (const [feed, result] of [
    ["long", longResult],
    ["shorts", shortsResult],
  ] as const) {
    if (result.ok) {
      feeds.push(feed);
      for (const entry of result.entries) {
        if (seen.has(entry.videoId)) continue;
        seen.add(entry.videoId);
        entries.push(entry);
      }
    } else {
      errors.push({ feed, code: result.code, error: result.error });
    }
  }

  if (entries.length === 0) {
    const mainResult = await fetchYouTubeAtomFeed({
      url: urls.main,
      feedKind: "main",
      fetchImpl,
      timeoutMs,
      maxBytes,
    });
    if (mainResult.ok) {
      feeds.push("main");
      for (const entry of mainResult.entries) {
        if (seen.has(entry.videoId)) continue;
        seen.add(entry.videoId);
        entries.push(entry);
      }
    } else {
      errors.push({ feed: "main", code: mainResult.code, error: mainResult.error });
    }
  }

  if (feeds.length === 0) {
    const last = errors[errors.length - 1];
    return {
      ok: false,
      channelId,
      entries: [],
      feeds: [],
      errors,
      code: (last?.code as YouTubeRssErrorCode | undefined) ?? "EMPTY_FEED",
      error: last?.error ?? "Could not load any YouTube RSS feed.",
    };
  }

  return { ok: true, channelId, entries, feeds, errors };
}

export interface YouTubeRssChannelContext {
  handle?: string | null;
  name?: string | null;
  channelId?: string | null;
  channelUrl?: string | null;
  avatarUrl?: string | null;
  description?: string | null;
  subscribers?: number | null;
}

/** Converts an RSS entry into the raw shape accepted by the YouTube adapter. */
export function youtubeRssEntryToRaw(
  entry: YouTubeRssEntry,
  channel: YouTubeRssChannelContext = {},
): Record<string, unknown> {
  const handle = (channel.handle ?? "").replace(/^@+/, "");
  const channelId = channel.channelId ?? entry.channelId ?? null;
  const channelUrl =
    channel.channelUrl ??
    (channelId
      ? `https://www.youtube.com/channel/${channelId}`
      : handle
        ? `https://www.youtube.com/@${handle}`
        : null);
  return {
    id: entry.videoId,
    title: entry.title,
    description: entry.description,
    publishedAt: entry.publishedAt,
    date: entry.publishedAt,
    url: entry.url,
    videoUrl: entry.url,
    type: entry.mediaKind === "short" ? "shorts" : "video",
    thumbnailUrl: entry.thumbnailUrl,
    thumbnails: entry.thumbnailCandidates.map((url) => ({ url })),
    viewCount: entry.views ?? undefined,
    likeCount: entry.likes ?? undefined,
    channelUsername: handle || undefined,
    channelHandle: handle || undefined,
    channelName: channel.name ?? handle ?? undefined,
    channelId: channelId ?? undefined,
    channelUrl: channelUrl ?? undefined,
    channelAvatar: channel.avatarUrl ?? undefined,
    channelDescription: channel.description ?? undefined,
    channelSubscribers: channel.subscribers ?? undefined,
    fromYTUrl: channelUrl ?? undefined,
    aboutChannelInfo: {
      channelId: channelId ?? undefined,
      channelName: channel.name ?? undefined,
      channelUsername: handle || undefined,
      channelUrl: channelUrl ?? undefined,
      channelDescription: channel.description ?? undefined,
      numberOfSubscribers: channel.subscribers ?? undefined,
    },
    rss: {
      feedKind: entry.feedKind,
      videoId: entry.videoId,
      channelId: entry.channelId,
    },
  };
}

// Keep cleanXmlText referenced for future entity tests and avoid no-unused export drift.
export const decodeYouTubeRssText = cleanXmlText;
