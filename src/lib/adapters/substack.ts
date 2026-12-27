import { PLATFORMS } from "./registry";
import { cleanHandle, emptyMetrics, firstString, parseDateValue } from "./common";
import type { AdapterContext, NormalizedDatasetItem, PlatformAdapter } from "./types";
import {
  sanitizeHtmlToText,
  sanitizeSubstackImageUrl,
  type SubstackArticle,
} from "@/lib/substack/rss";
import { substackProfileUrlForHandle } from "@/lib/substack/url";

const metadata = PLATFORMS.substack;
const ACTOR_PRIMARY = metadata.actor;

export interface SubstackRawContext {
  handle: string;
  publicationName?: string | null;
  feedUrl?: string | null;
  siteUrl?: string | null;
}

export function substackArticleToRaw(
  article: SubstackArticle,
  context: SubstackRawContext,
): Record<string, unknown> {
  return {
    id: article.guid,
    guid: article.guid,
    handle: cleanHandle(context.handle).toLowerCase(),
    publicationName: context.publicationName ?? context.handle,
    title: article.title,
    subtitle: article.subtitle,
    excerpt: article.excerpt,
    readerText: article.readerText,
    author: article.author,
    url: article.url,
    publishedAt: article.postedAt,
    imageUrl: article.imageUrl,
    readingTimeMinutes: article.readingTimeMinutes,
    feedUrl: article.feedUrl ?? context.feedUrl ?? null,
    siteUrl: context.siteUrl ?? null,
    profileUrl: context.siteUrl ?? substackProfileUrlForHandle(context.handle),
  };
}

function normalizeItem(
  raw: Record<string, unknown>,
  context: AdapterContext,
): NormalizedDatasetItem | null {
  const id = firstString(raw.guid, raw.id);
  if (!id) return null;
  const handle = cleanHandle(firstString(raw.handle, raw.publicationHandle) ?? "").toLowerCase();
  if (!handle) return null;
  const postedAtRaw = firstString(raw.publishedAt, raw.pubDate, raw.postedAt);
  const postedAt = postedAtRaw ? parseDateValue(postedAtRaw, context.asOf) : null;
  if (!postedAt) return null;

  const title = sanitizeHtmlToText(firstString(raw.title) ?? "") || "Untitled";
  const subtitle = sanitizeHtmlToText(firstString(raw.subtitle, raw.description) ?? "");
  const excerpt = sanitizeHtmlToText(firstString(raw.excerpt) ?? "") || subtitle;
  const readerText =
    sanitizeHtmlToText(firstString(raw.readerText) ?? "", { preserveBreaks: true }) ||
    excerpt ||
    subtitle;
  const authorRaw = firstString(raw.author, raw.creator);
  const author = authorRaw ? sanitizeHtmlToText(authorRaw) || null : null;
  const publicationNameRaw = firstString(raw.publicationName, raw.feedTitle, raw.creatorName);
  const publicationName = publicationNameRaw
    ? sanitizeHtmlToText(publicationNameRaw) || handle
    : author ?? handle;
  const feedUrl = firstString(raw.feedUrl);
  const siteUrl = firstString(raw.siteUrl, raw.profileUrl) ?? substackProfileUrlForHandle(handle);
  const imageUrl = sanitizeSubstackImageUrl(
    firstString(raw.imageUrl, raw.thumbnailUrl, raw.coverImageUrl),
    feedUrl ?? siteUrl,
  );
  const urlRaw = firstString(raw.url, raw.link);
  let url: string | null = null;
  if (urlRaw && /^https?:\/\//i.test(urlRaw)) {
    try {
      const parsed = new URL(urlRaw);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        parsed.protocol = "https:";
        parsed.hash = "";
        url = parsed.toString();
      }
    } catch {
      url = null;
    }
  }
  const readingTimeRaw = Number(raw.readingTimeMinutes ?? raw.reading_time_minutes);
  const readingTimeMinutes =
    Number.isFinite(readingTimeRaw) && readingTimeRaw > 0
      ? Math.round(readingTimeRaw)
      : undefined;
  const rawReader = readerText || excerpt || subtitle || title;
  const rawReadingTime =
    readingTimeMinutes ??
    Math.max(1, Math.ceil(rawReader.split(/\s+/).filter(Boolean).length / 200));

  const media = imageUrl
    ? {
        type: "image" as const,
        src: imageUrl,
        url: imageUrl,
        thumbnailUrl: imageUrl,
        items: [{ type: "image" as const, src: imageUrl, url: imageUrl }],
      }
    : null;

  const metrics = emptyMetrics();
  return {
    creator: {
      handle,
      name: publicationName,
      bio: subtitle,
      avatarUrl: null,
      followers: null,
      profileUrl: siteUrl,
      verified: false,
    },
    account: {
      platform: "substack",
      handle,
      platformUserId: feedUrl ?? handle,
      profileUrl: siteUrl,
      followers: null,
      verified: false,
      raw: {
        feedUrl: feedUrl ?? null,
        siteUrl,
      },
    },
    post: {
      platform: "substack",
      platformPostId: id,
      url,
      kind: "post",
      text: subtitle || excerpt || title,
      title,
      thumbnailUrl: imageUrl,
      durationSeconds: null,
      mediaKind: media ? "image" : "text",
      media,
      postedAt,
      views: null,
      likes: null,
      replies: null,
      comments: null,
      reposts: null,
      quotes: null,
      bookmarks: null,
      shares: null,
      saves: null,
      language: firstString(raw.language) ?? null,
      raw: {
        guid: id,
        title,
        subtitle,
        excerpt,
        readerText: rawReader,
        author,
        imageUrl,
        feedUrl: feedUrl ?? null,
        siteUrl,
        publicationName,
        readingTimeMinutes: rawReadingTime,
        rss: { guid: id, feedUrl: feedUrl ?? null },
      },
    },
    metrics,
    warnings: [],
  };
}

export const substackAdapter: PlatformAdapter = {
  platform: "substack",
  metadata,
  actors: {
    primary: {
      slug: ACTOR_PRIMARY,
      label: "Free RSS",
      priceNote: metadata.note,
      price: metadata.price,
      unit: metadata.unit,
    },
    fallback: {
      slug: metadata.fallback,
      label: "Free RSS",
      priceNote: metadata.note,
      price: metadata.price,
      unit: metadata.unit,
    },
  },
  buildInput(targets, maxItems, since) {
    return {
      mode: "rss",
      feeds: Array.from(new Set(targets.map((target) => target.trim()).filter(Boolean))),
      maxItems: Math.max(1, Math.floor(Number.isFinite(maxItems) ? maxItems : 20)),
      since: since ? since.toISOString() : undefined,
    };
  },
  normalizeDatasetItem(raw, context) {
    return normalizeItem(raw, context);
  },
};
