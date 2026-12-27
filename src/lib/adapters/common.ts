import type { NormalizedMedia, NormalizedMediaItem, NormalizedMetrics } from "./types";
import { parseSubstackInput } from "@/lib/substack/url";

export type UnknownRecord = Record<string, unknown>;

export function rec(value: unknown): UnknownRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;
}

function getPath(obj: unknown, path: string): unknown {
  if (!obj || typeof obj !== "object") return undefined;
  let cur: unknown = obj;
  for (const part of path.split(".")) {
    if (Array.isArray(cur)) {
      const index = Number(part);
      if (!Number.isInteger(index) || index < 0 || index >= cur.length) return undefined;
      cur = cur[index];
      continue;
    }
    const r = rec(cur);
    if (!r || !(part in r)) return undefined;
    cur = r[part];
  }
  return cur;
}

export function pick<T = unknown>(obj: unknown, ...keys: string[]): T | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  for (const key of keys) {
    const value = getPath(obj, key);
    if (value !== undefined) return value as T;
  }
  return undefined;
}

function isEmpty(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim() === "";
  if (typeof value === "number") return !Number.isFinite(value);
  return false;
}

export function pickValue(obj: unknown, keys: string[]): unknown {
  if (!obj || typeof obj !== "object") return undefined;
  for (const key of keys) {
    const value = getPath(obj, key);
    if (!isEmpty(value)) return value;
  }
  return undefined;
}

export function firstString(...values: unknown[]): string | undefined {
  for (const v of values) {
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  return undefined;
}

export function parseCount(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  if (typeof value === "bigint") return Number(value);
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/,/g, "");
  if (!text) return null;
  const plain = text.match(/^-?\d+(?:\.\d+)?$/);
  if (plain) return Math.round(Number(text));
  const compact = text.match(/^(-?\d+(?:\.\d+)?)\s*([kmb])(?:\b|$|\.|\s)/i);
  if (compact) {
    const mult = compact[2].toLowerCase() === "k" ? 1e3 : compact[2].toLowerCase() === "m" ? 1e6 : 1e9;
    return Math.round(Number(compact[1]) * mult);
  }
  return null;
}

export function firstNumber(...values: unknown[]): number | null {
  for (const v of values) {
    if (typeof v === "number" && Number.isFinite(v)) return Math.round(v);
    if (typeof v === "string" && v.trim() !== "") {
      const parsed = Number(v.replace(/,/g, ""));
      if (Number.isFinite(parsed)) return Math.round(parsed);
    }
  }
  return null;
}

export function firstCount(...values: unknown[]): number | null {
  for (const v of values) {
    const parsed = parseCount(v);
    if (parsed !== null) return parsed;
  }
  return null;
}

export function firstBoolean(...values: unknown[]): boolean {
  for (const v of values) {
    if (typeof v === "boolean") return v;
    if (v === "true" || v === 1 || v === "1") return true;
    if (v === "false" || v === 0 || v === "0") return false;
  }
  return false;
}

export function parseDateValue(value: unknown, fallback?: Date): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value <= 0) return null;
    const ms = value < 1e12 ? value * 1000 : value;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  if (/^\d{10,13}$/.test(text)) {
    const n = Number(text);
    if (n > 0) {
      const ms = n < 1e12 ? n * 1000 : n;
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime())) return d.toISOString();
    }
  }
  const lower = text.toLowerCase();
  if (fallback) {
    if (lower === "just now" || lower === "now") return fallback.toISOString();
    if (lower === "yesterday") return new Date(fallback.getTime() - 86400000).toISOString();
    if (lower === "today") {
      const d = new Date(fallback);
      d.setUTCHours(0, 0, 0, 0);
      return d.toISOString();
    }
    const rel = lower.match(/(\d+)\s*(second|minute|hour|day|week|month|year)s?\s+ago\b/);
    if (rel) {
      const unitMs: Record<string, number> = {
        second: 1000,
        minute: 60000,
        hour: 3600000,
        day: 86400000,
        week: 7 * 86400000,
        month: 30 * 86400000,
        year: 365 * 86400000,
      };
      const n = Number(rel[1]);
      return new Date(fallback.getTime() - n * (unitMs[rel[2]] ?? 0)).toISOString();
    }
    const shortRel = lower.match(/^(\d+)\s*([smhdw])(?:\s+ago)?$/);
    if (shortRel) {
      const unitMs: Record<string, number> = {
        s: 1000,
        m: 60000,
        h: 3600000,
        d: 86400000,
        w: 7 * 86400000,
      };
      const n = Number(shortRel[1]);
      return new Date(fallback.getTime() - n * (unitMs[shortRel[2]] ?? 0)).toISOString();
    }
  }
  const d = new Date(text);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function firstDate(obj: unknown, keys: string[], fallback?: Date): string | null {
  for (const key of keys) {
    const value = getPath(obj, key);
    if (isEmpty(value)) continue;
    const parsed = parseDateValue(value, fallback);
    if (parsed) return parsed;
  }
  return null;
}

export function stripAt(handle: string): string {
  return handle.trim().replace(/^@+/, "");
}

export function cleanHandle(handle: string): string {
  return handle
    .trim()
    .replace(/^\/+/, "")
    .replace(/^@+/, "")
    .replace(/^\/+/, "")
    .replace(/^@+/, "")
    .trim();
}

export function handleFromTarget(target: string, platform: string): string {
  const raw = (target ?? "").trim();
  if (!raw) return "";
  if (!/^https?:\/\//i.test(raw)) {
    return cleanHandle(raw).replace(/[?#].*$/, "").replace(/\/.*$/, "");
  }
  try {
    const url = new URL(raw);
    const segments = url.pathname.split("/").filter(Boolean);
    if (platform === "linkedin") {
      const idx = segments.findIndex(
        (s) => s === "in" || s === "company" || s === "school" || s === "showcase",
      );
      if (idx >= 0 && segments[idx + 1]) return cleanHandle(segments[idx + 1]);
      return "";
    }
    if (platform === "youtube") {
      const at = segments.find((s) => s.startsWith("@"));
      if (at) return cleanHandle(at);
      const idx = segments.findIndex((s) => s === "c" || s === "channel" || s === "user");
      if (idx >= 0 && segments[idx + 1]) return cleanHandle(segments[idx + 1]);
      return "";
    }
    if (platform === "x" || platform === "twitter") {
      const first = segments[0];
      if (
        first &&
        !["i", "home", "explore", "search", "intent", "share", "hashtag"].includes(first.toLowerCase())
      ) {
        return cleanHandle(first);
      }
      return "";
    }
    if (platform === "instagram") {
      const first = segments[0];
      if (
        first &&
        !["p", "reel", "reels", "tv", "explore", "stories", "accounts"].includes(first.toLowerCase())
      ) {
        return cleanHandle(first);
      }
      return "";
    }
    if (platform === "substack") {
      const parsed = parseSubstackInput(raw);
      return parsed.ok ? cleanHandle(parsed.target.handle) : "";
    }
    return cleanHandle(segments[segments.length - 1] ?? "");
  } catch {
    return cleanHandle(raw);
  }
}

export function emptyMetrics(): NormalizedMetrics {
  return {
    views: null,
    likes: null,
    replies: null,
    comments: null,
    reposts: null,
    quotes: null,
    bookmarks: null,
    shares: null,
    saves: null,
  };
}

export function hasAnyMetric(metrics: NormalizedMetrics): boolean {
  return Object.values(metrics).some((v) => v !== null && v !== undefined);
}

function bestVideoVariant(variants: unknown): string | undefined {
  if (!Array.isArray(variants)) return undefined;
  const candidates = variants
    .map((v) => rec(v))
    .filter((v): v is UnknownRecord => Boolean(v))
    .map((v) => ({
      url: firstString(v.url, v.src),
      bitrate: typeof v.bitrate === "number" ? v.bitrate : Number(v.bitrate ?? 0),
      contentType: firstString(v.content_type, v.contentType) ?? "",
    }))
    .filter((v) => Boolean(v.url));
  if (!candidates.length) return undefined;
  const mp4 = candidates.filter(
    (v) => v.contentType.includes("mp4") || (v.url ?? "").toLowerCase().includes(".mp4"),
  );
  const pool = mp4.length ? mp4 : candidates;
  pool.sort((a, b) => b.bitrate - a.bitrate);
  return pool[0]?.url;
}

export function buildMediaList(
  items: unknown,
  defaultType: "image" | "video" = "image",
): NormalizedMediaItem[] {
  const out: NormalizedMediaItem[] = [];
  const seen = new Set<string>();

  const push = (item: NormalizedMediaItem) => {
    const src = item.src?.trim();
    if (!src) return;
    const url = item.url?.trim() || src;
    const key = `${item.type}|${src}|${url}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      type: item.type,
      src,
      url,
      ...(item.thumbnailUrl ? { thumbnailUrl: item.thumbnailUrl } : {}),
    });
  };

  const visit = (value: unknown, forcedType?: "image" | "video") => {
    if (value === null || value === undefined) return;
    if (Array.isArray(value)) {
      for (const v of value) visit(v, forcedType);
      return;
    }
    if (typeof value === "string") {
      if (/^https?:\/\//i.test(value.trim())) {
        const type = forcedType ?? defaultType;
        push({ type, src: value.trim(), url: value.trim(), ...(type === "video" ? { thumbnailUrl: value.trim() } : {}) });
      }
      return;
    }
    const r = rec(value);
    if (!r) return;

    if (r.image_links !== undefined || r.video_links !== undefined) {
      visit(r.image_links, "image");
      visit(r.video_links, "video");
    }
    if (r.imageUrls !== undefined) visit(r.imageUrls, "image");
    if (r.videoUrls !== undefined) visit(r.videoUrls, "video");
    if (r.candidates !== undefined) visit(r.candidates, forcedType);
    const typeRaw = (
      firstString(r.type, r.mediaType, r.media_type, r.productType, r.product_type) ?? ""
    ).toLowerCase();
    const numericMediaType = Number(r.media_type ?? r.mediaType);
    const videoVariants =
      bestVideoVariant(pick(r, "video_info.variants")) ?? bestVideoVariant(r.variants);
    const imageVersions = pick(r, "image_versions2.candidates.0.url");
    const videoVersions = pick(r, "video_versions.0.url");
    const videoUrl = firstString(
      r.videoUrl,
      r.video_url,
      r.videoLink,
      r.video_link,
      r.playbackUrl,
      r.playback_url,
      videoVersions,
      videoVariants,
    );
    const imageUrl = firstString(
      r.thumbnailUrl,
      r.thumbnail_url,
      r.thumbnail,
      r.thumb,
      r.previewImage,
      r.preview_image,
      r.previewImageUrl,
      r.preview_image_url,
      pick(r, "thumbnail.url"),
      pick(r, "thumbnail.src"),
      r.media_url_https,
      r.mediaUrl,
      r.media_url,
      r.displayUrl,
      r.display_url,
      r.imageUrl,
      r.image_url,
      imageVersions,
      pick(r, "thumbnails.0.url"),
      r.remoteUrl,
      r.remote_url,
      r.src,
      typeof r.image === "string" ? r.image : undefined,
      pick(r, "image.url"),
    );
    const genericUrl = firstString(
      r.url,
      r.mediaUrl,
      r.media_url,
      r.media_url_https,
      r.src,
      imageVersions,
    );

    const isVideo =
      forcedType === "video" ||
      Boolean(videoUrl) ||
      Boolean(videoVariants) ||
      numericMediaType === 2 ||
      /video|gif|reel|clip|stream|short/.test(typeRaw) ||
      (firstString(r.video_versions) ?? "").length > 0;

    if (!imageUrl && !videoUrl && !genericUrl) return;

    if (isVideo) {
      const thumb = firstString(
        r.thumbnailUrl,
        r.thumbnail_url,
        r.thumbnail,
        r.thumb,
        r.previewImage,
        r.preview_image,
        r.previewImageUrl,
        r.preview_image_url,
        pick(r, "thumbnail.url"),
        r.displayUrl,
        r.display_url,
        r.imageUrl,
        r.image_url,
        imageVersions,
      );
      const playback = videoUrl ?? genericUrl ?? thumb ?? "";
      const src = thumb ?? playback;
      if (!src) return;
      push({
        type: "video",
        src,
        url: playback,
        ...(thumb ? { thumbnailUrl: thumb } : {}),
      });
      return;
    }

    const src = imageUrl ?? genericUrl ?? "";
    if (!src) return;
    const type: "image" | "video" = forcedType ?? (defaultType === "video" ? "image" : defaultType);
    push({ type, src, url: genericUrl ?? src });
  };

  visit(items);
  return out;
}

export function collectMedia(
  candidates: unknown[],
  defaultType: "image" | "video" = "image",
): NormalizedMediaItem[] {
  const merged: NormalizedMediaItem[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    for (const item of buildMediaList(candidate, defaultType)) {
      const key = `${item.type}|${item.src}|${item.url ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
  }
  return merged;
}

export function buildPostMedia(
  items: NormalizedMediaItem[],
  opts?: {
    type?: NormalizedMedia["type"];
    variant?: NormalizedMedia["variant"];
    pageCount?: number;
  },
): NormalizedMedia | null {
  if (!items.length) return null;
  const hasVideo = items.some((m) => m.type === "video");
  const type: NormalizedMedia["type"] =
    opts?.type ?? (hasVideo ? "video" : items.length > 1 ? "carousel" : "image");
  const primary =
    type === "video"
      ? (items.find((m) => m.type === "video") ?? items[0])
      : items[0];
  const src =
    type === "video"
      ? (primary.thumbnailUrl ?? primary.src)
      : primary.src;
  const url =
    type === "video"
      ? (primary.url ?? primary.src)
      : type === "carousel"
        ? null
        : (primary.url ?? primary.src);
  return {
    type,
    src,
    url: url ?? null,
    thumbnailUrl: type === "video" ? (primary.thumbnailUrl ?? src) : null,
    items,
    ...(opts?.variant ? { variant: opts.variant } : {}),
    ...(typeof opts?.pageCount === "number" && Number.isFinite(opts.pageCount) && opts.pageCount > 0
      ? { pageCount: Math.max(1, Math.floor(opts.pageCount)) }
      : {}),
  };
}

export function normalizeKind(
  raw: UnknownRecord,
  platform: string,
): "post" | "repost" | "reply" | "quote" | "reel" {
  const typeParts = [
    raw.type,
    raw.postType,
    raw.post_type,
    raw.kind,
    raw.productType,
    raw.product_type,
    raw.tweetType,
    raw.tweet_type,
  ]
    .filter((v): v is string => typeof v === "string" && v.trim() !== "")
    .map((v) => v.toLowerCase());
  const type = typeParts.join(" ");

  const isRepost =
    type.includes("repost") ||
    type.includes("retweet") ||
    type.includes("reshare") ||
    firstBoolean(raw.isRepost, raw.is_repost, raw.isRetweet, raw.is_retweet, raw.retweeted);
  if (isRepost) return "repost";

  const isReply =
    type.includes("reply") ||
    firstBoolean(raw.isReply, raw.is_reply) ||
    Boolean(
      firstString(
        raw.replyTo,
        raw.replyToHandle,
        raw.reply_to,
        raw.reply_to_handle,
        raw.replyToUsername,
        raw.replyToPostId,
        raw.reply_to_post_id,
        raw.parentPostId,
        raw.parent_post_id,
        raw.inReplyToUsername,
        raw.inReplyToId,
        raw.in_reply_to_screen_name,
        raw.in_reply_to_status_id,
        raw.in_reply_to_status_id_str,
        raw.in_reply_to_tweet_id,
        raw.in_reply_to_user_id,
        raw.in_reply_to_user,
        raw.inReplyToTweetId,
        raw.inReplyToUserId,
      ),
    );
  if (isReply) return "reply";

  const isQuote =
    type.includes("quote") ||
    firstBoolean(raw.isQuote, raw.is_quote, raw.isQuoteStatus, raw.is_quote_status) ||
    Boolean(
      firstString(
        raw.quotedPostId,
        raw.quoted_post_id,
        raw.quotedTweetId,
        raw.quoted_tweet_id,
        raw.quotedStatusId,
        raw.quoted_status_id,
        raw.quoted_status_id_str,
        raw.quotedUserId,
        raw.quoted_user_id,
      ),
    ) ||
    rec(raw.quotedPost) !== null ||
    rec(raw.quoted_post) !== null ||
    rec(raw.quotedTweet) !== null ||
    rec(raw.quoted_tweet) !== null ||
    rec(raw.quotedStatus) !== null ||
    rec(raw.quoted_status) !== null;
  if (isQuote) return "quote";

  if (platform === "instagram") {
    if (
      type.includes("reel") ||
      type.includes("clip") ||
      firstBoolean(raw.isReel, raw.is_reel)
    ) {
      return "reel";
    }
  }
  if (platform === "youtube") {
    if (type.includes("shorts") || firstBoolean(raw.isShort, raw.is_short)) return "reel";
  }
  return "post";
}

export function profileUrlFor(platform: string, handle: string): string {
  const h = cleanHandle(handle);
  if (platform === "x" || platform === "twitter") return `https://x.com/${h}`;
  if (platform === "linkedin") return `https://www.linkedin.com/in/${h}`;
  if (platform === "instagram") return `https://www.instagram.com/${h}/`;
  if (platform === "youtube") return `https://www.youtube.com/@${h}`;
  if (platform === "substack") {
    return h.includes(".") ? `https://${h}` : `https://${h}.substack.com`;
  }
  return h;
}
