import { PLATFORMS } from "./registry";
import {
  cleanHandle,
  emptyMetrics,
  firstBoolean,
  firstCount,
  firstDate,
  firstString,
  handleFromTarget,
  hasAnyMetric,
  normalizeKind,
  pick,
  pickValue,
  profileUrlFor,
  rec,
} from "./common";
import type { AdapterContext, NormalizedDatasetItem, PlatformAdapter } from "./types";

import type { NormalizedMedia } from "./types";
import { parseDurationSeconds } from "@/lib/youtube/duration";
import { youtubeThumbnailUrl } from "@/lib/youtube/rss";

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

/** Reject page URLs (watch?v=, youtu.be/…) so they are never used as an <img src>. */
export function sanitizeYouTubeImageUrl(value: string | null | undefined): string | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  if (raw.startsWith("data:image/")) return raw;
  if (isYouTubePageUrl(raw)) return null;
  if (!/^https?:\/\//i.test(raw)) return null;
  return raw;
}

const metadata = PLATFORMS.youtube;
const ACTOR_PRIMARY = metadata.actor;
const ACTOR_FALLBACK = metadata.fallback;

function youtubeHandle(value: string): string {
  const raw = value.trim();
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return cleanHandle(handleFromTarget(raw, "youtube"));
  return cleanHandle(raw);
}

function normalizeItem(raw: Record<string, unknown>, context: AdapterContext): NormalizedDatasetItem | null {
  const warnings: string[] = [];
  const asOf = context.asOf ?? new Date();
  const channel =
    rec(raw.channel) ??
    rec(raw.author) ??
    rec(raw.creator) ??
    rec(raw.account) ??
    {};
  const about =
    rec(raw.aboutChannelInfo) ??
    rec(raw.about_channel_info) ??
    rec(raw.channelInfo) ??
    rec(raw.channel_info) ??
    {};

  const id = firstString(raw.id, raw.videoId, raw.video_id, raw.shortId, raw.youtubeId, raw.videoID);
  if (!id) return null;

  const directHandle = firstString(
    raw.channelUsername,
    raw.channel_username,
    raw.channelHandle,
    raw.channel_handle,
    raw.handle,
    raw.username,
    channel.username,
    channel.handle,
    channel.channelUsername,
    channel.channel_username,
    about.channelUsername,
    about.channel_username,
    about.handle,
  );
  let handle = directHandle ? youtubeHandle(directHandle) : "";
  if (!handle) {
    const urlCandidate = firstString(
      raw.input,
      raw.fromYTUrl,
      raw.from_yt_url,
      raw.channelUrl,
      raw.channel_url,
      about.inputChannelUrl,
      about.channelUrl,
      about.channel_url,
      channel.url,
      channel.channelUrl,
    );
    if (urlCandidate) handle = youtubeHandle(urlCandidate);
  }
  if (!handle) warnings.push(`YouTube item ${id} missing channel handle`);

  const name =
    firstString(
      raw.channelName,
      raw.channel_name,
      channel.name,
      about.channelName,
      about.channel_name,
      raw.authorName,
      raw.channelTitle,
      channel.title,
      handle,
    ) ?? handle;

  const title = firstString(raw.title, raw.videoTitle, raw.name) ?? "";
  const description = firstString(
    raw.description,
    raw.desc,
    raw.videoDescription,
    raw.text,
  ) ?? "";
  const text = description || title;
  if (!title && !description) warnings.push(`YouTube item ${id} has empty title/description`);

  const durationCandidates = [
    raw.durationSeconds,
    raw.duration_seconds,
    raw.duration,
    raw.lengthSeconds,
    raw.length_seconds,
    raw.lengthText,
    raw.durationText,
    raw.contentDetails ? pick(raw.contentDetails, "duration") : undefined,
    pick(raw, "contentDetails.duration"),
  ];
  let durationSeconds: number | null = null;
  for (const candidate of durationCandidates) {
    const parsed = parseDurationSeconds(candidate);
    if (parsed !== null) {
      durationSeconds = parsed;
      break;
    }
  }

  const postedAt = firstDate(
    raw,
    [
      "publishDate",
      "publish_date",
      "publishedAt",
      "published_at",
      "uploadDate",
      "upload_date",
      "date",
      "publishedTimeText",
      "publishedTime",
      "dateText",
      "dateApprox",
      "publishedAtISO",
      "publishDateISO",
    ],
    asOf,
  );
  if (!postedAt) {
    warnings.push(`YouTube item ${id} has no parseable timestamp`);
    return null;
  }

  const url =
    firstString(raw.videoUrl, raw.video_url, raw.url, raw.link, raw.watchUrl, raw.embedUrl) ??
    `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
  const typeRaw = (firstString(raw.type, raw.videoType, raw.video_type) ?? "").toLowerCase();
  const mediaKindRaw = (firstString(raw.mediaKind, raw.media_kind) ?? "").toLowerCase();
  const isShort =
    typeRaw.includes("shorts") ||
    mediaKindRaw === "short" ||
    /\/shorts\//i.test(url) ||
    firstBoolean(raw.isShort, raw.is_short) ||
    /#shorts\b/i.test(title);
  const kind = isShort ? "reel" : normalizeKind(raw, "youtube");
  const mediaKind = isShort ? ("short" as const) : ("video" as const);

  const rawThumbnailUrl = firstString(
    raw.thumbnailUrl,
    raw.thumbnail_url,
    raw.thumbnail,
    raw.thumb,
    raw.thumbnailHd,
    raw.thumbnail_hd,
    pick(raw, "thumbnails.0.url"),
    pick(raw, "thumbnail.url"),
    pick(raw, "snippet.thumbnails.high.url"),
  );
  const thumbnailUrl =
    sanitizeYouTubeImageUrl(rawThumbnailUrl) ?? youtubeThumbnailUrl(id, "hqdefault");
  const media: NormalizedMedia | undefined = thumbnailUrl
    ? {
        type: "video" as const,
        src: thumbnailUrl,
        url,
        thumbnailUrl,
        items: [
          {
            type: "video" as const,
            src: thumbnailUrl,
            url,
            thumbnailUrl,
          },
        ],
      }
    : undefined;

  const latest = rec(raw.latestMetadata) ?? rec(raw.latest_metadata) ?? {};
  const metrics = emptyMetrics();
  metrics.views = firstCount(
    pickValue(raw, [
      "viewCount",
      "views",
      "viewsCount",
      "view_count",
      "playCount",
      "play_count",
    ]),
    pickValue(latest, ["views", "viewCount", "view_count"]),
    pickValue(raw, ["stats.views", "statistics.viewCount"]),
  );
  metrics.likes = firstCount(
    pickValue(raw, ["likes", "likeCount", "like_count", "likesCount", "likes_count"]),
    pickValue(latest, ["likes", "likeCount", "like_count"]),
    pickValue(raw, ["stats.likes"]),
  );
  metrics.comments = firstCount(
    pickValue(raw, [
      "comments",
      "commentCount",
      "commentsCount",
      "comment_count",
      "comments_count",
    ]),
    pickValue(latest, ["comments", "commentsCount", "comment_count"]),
  );
  metrics.replies = metrics.comments;
  metrics.shares = firstCount(
    pickValue(raw, ["shares", "shareCount", "sharesCount", "shares_count"]),
  );
  if (!hasAnyMetric(metrics)) warnings.push(`YouTube item ${id} has no engagement metrics`);

  const rawAvatarUrl = firstString(
    raw.channelAvatar,
    raw.channelAvatarUrl,
    raw.channel_avatar,
    raw.channelThumbnail,
    channel.avatar,
    channel.avatarUrl,
    channel.thumbnail,
    about.avatar,
    about.channelAvatar,
    about.channel_avatar,
    about.channelAvatarUrl,
    about.thumbnailUrl,
    about.thumbnail,
    pickValue(about, ["avatar.url"]),
  );
  const avatarUrl = sanitizeYouTubeImageUrl(rawAvatarUrl);
  const followers = firstCount(
    raw.numberOfSubscribers,
    raw.number_of_subscribers,
    raw.channelSubscribers,
    raw.subscribers,
    raw.subscriberCount,
    about.numberOfSubscribers,
    about.number_of_subscribers,
    about.subscriberCount,
    about.subscribers,
    channel.subscribers,
    channel.subscriberCount,
    channel.numberOfSubscribers,
  );
  const profileUrl =
    firstString(
      raw.channelUrl,
      raw.channel_url,
      about.channelUrl,
      about.channel_url,
      channel.url,
      channel.channelUrl,
    ) ?? (handle ? profileUrlFor("youtube", handle) : null);
  const badges = channel.badges;
  const badgeVerified =
    Array.isArray(badges) &&
    badges.some((badge) => typeof badge === "string" && /verified/i.test(badge));
  const verified =
    badgeVerified ||
    firstBoolean(
      about.isChannelVerified,
      about.is_channel_verified,
      raw.isChannelVerified,
      raw.channelVerified,
      channel.verified,
      channel.isVerified,
      channel.is_verified,
    );

  return {
    creator: {
      handle,
      name,
      bio:
        firstString(
          about.channelDescription,
          about.channel_description,
          about.description,
          raw.channelDescription,
          raw.channel_description,
          channel.description,
          channel.bio,
        ) ?? "",
      avatarUrl: avatarUrl ?? null,
      followers,
      profileUrl,
      verified,
    },
    account: {
      platform: "youtube",
      handle,
      platformUserId:
        firstString(channel.id, raw.channelId, raw.channel_id, about.channelId, about.channel_id) ??
        handle,
      profileUrl,
      followers,
      verified,
      raw: Object.keys(channel).length ? channel : undefined,
    },
    post: {
      platform: "youtube",
      platformPostId: id,
      url,
      kind,
      text,
      title: title || null,
      thumbnailUrl: thumbnailUrl ?? null,
      durationSeconds,
      mediaKind,
      media,
      postedAt,
      views: metrics.views,
      likes: metrics.likes,
      replies: metrics.replies,
      comments: metrics.comments,
      reposts: metrics.reposts,
      quotes: metrics.quotes,
      bookmarks: metrics.bookmarks,
      shares: metrics.shares,
      saves: metrics.saves,
      language: firstString(raw.language, raw.lang, raw.defaultLanguage) ?? null,
      raw: { ...raw, isShort, mediaKind, durationSeconds },
    },
    metrics,
    warnings,
  };
}

function channelTargetUrl(target: string): string {
  const raw = (target ?? "").trim();
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  const handle = cleanHandle(raw);
  return handle ? `https://www.youtube.com/@${handle}` : "";
}

export const youtubeAdapter: PlatformAdapter = {
  platform: "youtube",
  metadata,
  actors: {
    primary: {
      slug: ACTOR_PRIMARY,
      label: "Recommended",
      priceNote: metadata.note,
      price: metadata.price,
      unit: metadata.unit,
    },
    fallback: {
      slug: ACTOR_FALLBACK,
      label: "Fallback",
      priceNote: "Flat per-video price (~$0.50/1,000 videos); likes via metadata; switch if the primary is rate-limited or you prefer this actor.",
      price: "$0.50",
      unit: metadata.unit,
    },
  },
  buildInput(targets, maxItems, since, actor, _options) {
    const channelUrls = Array.from(new Set(targets.map(channelTargetUrl).filter(Boolean)));
    const perTarget = Math.max(1, Math.floor(Number.isFinite(maxItems) ? maxItems : 1));
    if (actor === ACTOR_FALLBACK) {
      return {
        startUrls: channelUrls,
        maxItems: perTarget * Math.max(1, channelUrls.length),
        includeShorts: true,
        fetchLatestMetadata: true,
        downloadSubtitles: false,
      };
    }
    const oldestPostDate = since ? since.toISOString().slice(0, 10) : undefined;
    return {
      startUrls: channelUrls.map((url) => ({ url })),
      maxResults: perTarget,
      maxResultsShorts: perTarget,
      maxResultStreams: 0,
      sortVideosBy: "NEWEST",
      downloadSubtitles: false,
      ...(oldestPostDate ? { oldestPostDate } : {}),
    };
  },
  normalizeDatasetItem: normalizeItem,
};
