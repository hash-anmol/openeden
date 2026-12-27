import { parseIsoDurationToSeconds } from "./duration";
import {
  sanitizeYouTubeThumbnailUrl,
  youtubeThumbnailUrl,
} from "./rss";

export interface YouTubeVideoStats {
  videoId: string;
  title: string | null;
  description: string | null;
  channelId: string | null;
  publishedAt: string | null;
  durationSeconds: number | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  thumbnailUrl: string;
}

export interface YouTubeChannelStats {
  channelId: string;
  title: string | null;
  subscribers: number | null;
  views: number | null;
  videoCount: number | null;
  thumbnailUrl: string | null;
}

export interface YouTubeDataApiBatchResult<T> {
  ok: boolean;
  items: Record<string, T>;
  batches: number;
  quotaUnits: number;
  errors: string[];
}

export interface YouTubeDataApiOptions {
  apiKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  batchSize?: number;
}

const API_BASE = "https://www.googleapis.com/youtube/v3";
const DEFAULT_TIMEOUT_MS = 10000;
const DEFAULT_MAX_BYTES = 2_000_000;
export const MAX_YOUTUBE_API_BATCH = 50;

export function chunkYouTubeIds(ids: readonly string[], batchSize = MAX_YOUTUBE_API_BATCH): string[][] {
  const size = Math.min(MAX_YOUTUBE_API_BATCH, Math.max(1, Math.floor(batchSize)));
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    if (typeof raw !== "string") continue;
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += size) {
    chunks.push(unique.slice(i, i + size));
  }
  return chunks;
}

function parseApiCount(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return Math.round(value);
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? Math.round(parsed) : null;
  }
  return null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function recordOrNull(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

async function readJsonLimited(
  response: Response,
  maxBytes: number,
): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  const header = response.headers?.get?.("content-length");
  if (header) {
    const declared = Number(header);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, error: "YouTube Data API response exceeded the size cap." };
    }
  }
  const body = response.body;
  let text: string;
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
          return { ok: false, error: "YouTube Data API response exceeded the size cap." };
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
    text = new TextDecoder().decode(merged);
  } else {
    text = await response.text();
    if (typeof Buffer !== "undefined" && Buffer.byteLength(text, "utf8") > maxBytes) {
      return { ok: false, error: "YouTube Data API response exceeded the size cap." };
    }
  }
  try {
    return { ok: true, data: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, error: "YouTube Data API returned invalid JSON." };
  }
}

async function requestYouTubeApiJson(
  url: URL,
  options: {
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    maxBytes?: number;
  },
): Promise<{ ok: true; data: unknown; status: number } | { ok: false; error: string; status?: number }> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    return { ok: false, error: "No fetch implementation available." };
  }
  const timeoutMs = Math.max(1, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const maxBytes = Math.max(1024, options.maxBytes ?? DEFAULT_MAX_BYTES);
  let response: Response;
  try {
    response = await fetchImpl(url.toString(), {
      method: "GET",
      redirect: "error",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      return { ok: false, error: `YouTube Data API timed out after ${timeoutMs}ms.` };
    }
    const message = error instanceof Error ? error.message : "unknown network error";
    return { ok: false, error: `YouTube Data API request failed: ${message}` };
  }
  const parsed = await readJsonLimited(response, maxBytes);
  if (!response.ok) {
    const data = parsed.ok ? recordOrNull(parsed.data) : null;
    const errObj = recordOrNull(data?.error);
    const message = stringOrNull(errObj?.message);
    return {
      ok: false,
      status: response.status,
      error: message
        ? `YouTube Data API returned HTTP ${response.status}: ${message}`
        : `YouTube Data API returned HTTP ${response.status}.`,
    };
  }
  if (!parsed.ok) return { ok: false, error: parsed.error };
  return { ok: true, data: parsed.data, status: response.status };
}

function validateApiKey(apiKey: string): string | null {
  const key = (apiKey ?? "").trim();
  if (!key) return "YouTube Data API key is not configured.";
  if (key.length > 300 || /\s/.test(key)) return "YouTube Data API key has an invalid format.";
  return null;
}

export async function fetchYouTubeVideoStats(
  input: { videoIds: readonly string[] } & YouTubeDataApiOptions,
): Promise<YouTubeDataApiBatchResult<YouTubeVideoStats>> {
  const errors: string[] = [];
  const items: Record<string, YouTubeVideoStats> = {};
  const keyError = validateApiKey(input.apiKey);
  if (keyError) {
    return { ok: false, items, batches: 0, quotaUnits: 0, errors: [keyError] };
  }
  const chunks = chunkYouTubeIds(input.videoIds, input.batchSize);
  if (chunks.length === 0) {
    return { ok: true, items, batches: 0, quotaUnits: 0, errors };
  }

  let batches = 0;
  for (const chunk of chunks) {
    batches += 1;
    const url = new URL(`${API_BASE}/videos`);
    url.searchParams.set("part", "snippet,statistics,contentDetails");
    url.searchParams.set("id", chunk.join(","));
    url.searchParams.set("maxResults", String(chunk.length));
    url.searchParams.set("key", input.apiKey.trim());
    const result = await requestYouTubeApiJson(url, input);
    if (!result.ok) {
      errors.push(result.error);
      continue;
    }
    const data = recordOrNull(result.data);
    const rawItems = Array.isArray(data?.items) ? data.items : [];
    for (const raw of rawItems) {
      const row = recordOrNull(raw);
      if (!row) continue;
      const videoId = stringOrNull(row.id);
      if (!videoId) continue;
      const snippet = recordOrNull(row.snippet);
      const statistics = recordOrNull(row.statistics);
      const contentDetails = recordOrNull(row.contentDetails);
      const thumbnails = recordOrNull(snippet?.thumbnails);
      const thumbSource =
        stringOrNull(recordOrNull(thumbnails?.maxres)?.url) ??
        stringOrNull(recordOrNull(thumbnails?.high)?.url) ??
        stringOrNull(recordOrNull(thumbnails?.medium)?.url) ??
        stringOrNull(recordOrNull(thumbnails?.default)?.url);
      items[videoId] = {
        videoId,
        title: stringOrNull(snippet?.title),
        description: stringOrNull(snippet?.description),
        channelId: stringOrNull(snippet?.channelId),
        publishedAt: stringOrNull(snippet?.publishedAt),
        durationSeconds: parseIsoDurationToSeconds(contentDetails?.duration),
        views: parseApiCount(statistics?.viewCount),
        likes: parseApiCount(statistics?.likeCount),
        comments: parseApiCount(statistics?.commentCount),
        thumbnailUrl:
          sanitizeYouTubeThumbnailUrl(thumbSource) ?? youtubeThumbnailUrl(videoId, "hqdefault"),
      };
    }
  }

  return {
    ok: errors.length < batches,
    items,
    batches,
    quotaUnits: batches,
    errors,
  };
}

export async function fetchYouTubeChannelStats(
  input: { channelIds: readonly string[] } & YouTubeDataApiOptions,
): Promise<YouTubeDataApiBatchResult<YouTubeChannelStats>> {
  const errors: string[] = [];
  const items: Record<string, YouTubeChannelStats> = {};
  const keyError = validateApiKey(input.apiKey);
  if (keyError) {
    return { ok: false, items, batches: 0, quotaUnits: 0, errors: [keyError] };
  }
  const chunks = chunkYouTubeIds(input.channelIds, input.batchSize);
  if (chunks.length === 0) {
    return { ok: true, items, batches: 0, quotaUnits: 0, errors };
  }

  let batches = 0;
  for (const chunk of chunks) {
    batches += 1;
    const url = new URL(`${API_BASE}/channels`);
    url.searchParams.set("part", "snippet,statistics");
    url.searchParams.set("id", chunk.join(","));
    url.searchParams.set("maxResults", String(chunk.length));
    url.searchParams.set("key", input.apiKey.trim());
    const result = await requestYouTubeApiJson(url, input);
    if (!result.ok) {
      errors.push(result.error);
      continue;
    }
    const data = recordOrNull(result.data);
    const rawItems = Array.isArray(data?.items) ? data.items : [];
    for (const raw of rawItems) {
      const row = recordOrNull(raw);
      if (!row) continue;
      const channelId = stringOrNull(row.id);
      if (!channelId) continue;
      const snippet = recordOrNull(row.snippet);
      const statistics = recordOrNull(row.statistics);
      const thumbnails = recordOrNull(snippet?.thumbnails);
      const thumbSource =
        stringOrNull(recordOrNull(thumbnails?.high)?.url) ??
        stringOrNull(recordOrNull(thumbnails?.medium)?.url) ??
        stringOrNull(recordOrNull(thumbnails?.default)?.url);
      items[channelId] = {
        channelId,
        title: stringOrNull(snippet?.title),
        subscribers: parseApiCount(statistics?.subscriberCount),
        views: parseApiCount(statistics?.viewCount),
        videoCount: parseApiCount(statistics?.videoCount),
        thumbnailUrl: sanitizeYouTubeThumbnailUrl(thumbSource),
      };
    }
  }

  return {
    ok: errors.length < batches,
    items,
    batches,
    quotaUnits: batches,
    errors,
  };
}
