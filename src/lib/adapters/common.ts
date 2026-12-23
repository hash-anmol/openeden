import type { NormalizedMetrics } from "./types";

export type UnknownRecord = Record<string, unknown>;

export function rec(value: unknown): UnknownRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;
}

export function pick<T = unknown>(obj: unknown, ...keys: string[]): T | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  let cur: unknown = obj;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (cur === null || cur === undefined) return undefined;
    if (typeof cur === "object") {
      const o = cur as Record<string, unknown>;
      if (key in o) {
        cur = o[key];
        continue;
      }
    }
    // Support dotted path in a single key
    if (key.includes(".")) {
      const parts = key.split(".");
      let node: unknown = cur;
      for (const part of parts) {
        const r = rec(node);
        if (!r || !(part in r)) {
          node = undefined;
          break;
        }
        node = r[part];
      }
      if (node !== undefined) {
        cur = node;
        continue;
      }
    }
    return undefined;
  }
  return cur as T | undefined;
}

export function pickValue(obj: unknown, keys: string[]): unknown {
  if (!obj || typeof obj !== "object") return undefined;
  for (const key of keys) {
    const value = pick(obj, key);
    if (value !== undefined && value !== null && value !== "") return value;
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

export function firstBoolean(...values: unknown[]): boolean {
  for (const v of values) {
    if (typeof v === "boolean") return v;
    if (v === "true" || v === 1) return true;
    if (v === "false" || v === 0) return false;
  }
  return false;
}

export function parseDateValue(value: unknown, fallback?: Date): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value < 1e12 ? value * 1000 : value;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof value === "string" && value.trim()) {
    // Relative labels such as "2 days ago" / "3 hours ago"
    const rel = value.trim().match(/^(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago$/i);
    if (rel && fallback) {
      const n = Number(rel[1]);
      const unitMs: Record<string, number> = {
        second: 1000,
        minute: 60000,
        hour: 3600000,
        day: 86400000,
        week: 7 * 86400000,
        month: 30 * 86400000,
        year: 365 * 86400000,
      };
      const key = rel[2].toLowerCase();
      return new Date(fallback.getTime() - n * (unitMs[key] ?? 0)).toISOString();
    }
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return null;
}

export function stripAt(handle: string): string {
  return handle.trim().replace(/^@+/, "");
}

export function handleFromTarget(target: string, platform: string): string {
  const raw = target.trim();
  if (!raw) return "";
  if (!/^https?:\/\//i.test(raw)) return stripAt(raw).replace(/\/.*$/, "");
  try {
    const url = new URL(raw);
    const segments = url.pathname.split("/").filter(Boolean);
    if (platform === "linkedin") {
      const inIdx = segments.findIndex((s) => s === "in" || s === "company");
      if (inIdx >= 0 && segments[inIdx + 1]) return segments[inIdx + 1];
    }
    if (platform === "youtube") {
      const at = segments.find((s) => s.startsWith("@"));
      if (at) return at;
      const cIdx = segments.findIndex((s) => s === "c" || s === "channel" || s === "user");
      if (cIdx >= 0 && segments[cIdx + 1]) return segments[cIdx + 1];
    }
    return segments[segments.length - 1]?.replace(/^@/, "") ?? stripAt(raw);
  } catch {
    return stripAt(raw);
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

export function buildMediaList(
  items: unknown,
  defaultType: "image" | "video" = "image",
): { type: "image" | "video"; src: string; url?: string }[] {
  const out: { type: "image" | "video"; src: string; url?: string }[] = [];
  const list = Array.isArray(items) ? items : items ? [items] : [];
  for (const item of list) {
    if (typeof item === "string" && /^https?:\/\//i.test(item)) {
      out.push({ type: defaultType, src: item, url: item });
      continue;
    }
    const r = rec(item);
    if (!r) continue;
    const src = firstString(
      r.src,
      r.url,
      r.mediaUrl,
      r.media_url,
      r.previewImage,
      r.preview_image,
      r.thumbnail,
      r.thumbnailUrl,
      r.displayUrl,
      r.imageUrl,
      pick(r, "mediaUrl"),
      pick(r, "thumb"),
    );
    if (!src) continue;
    const typeRaw = firstString(r.type, r.mediaType, r.media_type)?.toLowerCase() ?? "";
    const type: "image" | "video" =
      typeRaw.includes("video") || typeRaw === "gif" || typeRaw === "animated_gif"
        ? "video"
        : defaultType;
    out.push({ type, src, url: firstString(r.url, r.mediaUrl, r.media_url, r.videoUrl) });
  }
  return out;
}

export function normalizeKind(raw: UnknownRecord, platform: string): "post" | "repost" | "reply" | "quote" | "reel" {
  const type = firstString(raw.type, raw.postType, raw.kind, raw.productType, raw.product_type)?.toLowerCase() ?? "";
  if (type.includes("repost") || type.includes("retweet") || firstBoolean(raw.isRepost, raw.is_repost, raw.isRetweet, raw.retweeted)) {
    return "repost";
  }
  if (
    type.includes("reply") ||
    firstBoolean(raw.isReply, raw.is_reply) ||
    firstString(raw.replyTo, raw.replyToHandle, raw.inReplyToUsername, raw.reply_to_handle, raw.in_reply_to_screen_name, raw.parentPostId, raw.replyToPostId)
  ) {
    return "reply";
  }
  if (
    type.includes("quote") ||
    firstBoolean(raw.isQuote, raw.is_quote) ||
    raw.quotedPost || raw.quotedTweet || raw.quoted_post || raw.quotedStatus
  ) {
    return "quote";
  }
  if (platform === "instagram" && (type.includes("reel") || type.includes("clip") || firstBoolean(raw.isReel, raw.is_reel))) {
    return "reel";
  }
  return "post";
}

export function profileUrlFor(platform: string, handle: string): string {
  if (platform === "x") return `https://x.com/${handle}`;
  if (platform === "linkedin") return `https://www.linkedin.com/in/${handle}`;
  if (platform === "instagram") return `https://www.instagram.com/${handle}/`;
  if (platform === "youtube") return `https://www.youtube.com/@${handle}`;
  return handle;
}
