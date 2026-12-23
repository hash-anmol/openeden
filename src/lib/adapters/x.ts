import { PLATFORMS } from "./registry";
import {
  buildMediaList,
  emptyMetrics,
  firstBoolean,
  firstNumber,
  firstString,
  handleFromTarget,
  normalizeKind,
  parseDateValue,
  pickValue,
  profileUrlFor,
  rec,
  stripAt,
} from "./common";
import type { AdapterContext, NormalizedDatasetItem, PlatformAdapter } from "./types";

const metadata = PLATFORMS.x;

function normalizeItem(raw: Record<string, unknown>, context: AdapterContext): NormalizedDatasetItem | null {
  const warnings: string[] = [];
  const legacy = rec(raw.legacy) ?? {};
  const author = rec(raw.user) ?? rec(raw.author) ?? rec(raw.creator) ?? rec(raw.account) ?? {};
  const publicMetrics = rec(raw.public_metrics) ?? rec(raw.publicMetrics) ?? {};

  const id = firstString(
    raw.id,
    raw.tweetId,
    raw.postId,
    raw.rest_id,
    raw.id_str,
    legacy.id_str,
    legacy.id,
  );
  if (!id) return null;

  const handle =
    firstString(
      author.screenName,
      author.screen_name,
      author.username,
      author.handle,
      raw.username,
      raw.userName,
      raw.user_screen_name,
      raw.handle,
      raw.authorUsername,
    ) ?? "";
  const cleanHandle = stripAt(handle);
  if (!cleanHandle) warnings.push("X item missing author handle");

  const name =
    firstString(author.name, raw.authorName, raw.creatorName, raw.name, cleanHandle) ?? cleanHandle;
  const text =
    firstString(
      raw.text,
      raw.fullText,
      raw.full_text,
      raw.tweetText,
      raw.content,
      legacy.full_text,
      legacy.text,
    ) ?? "";
  const postedAt =
    parseDateValue(
      pickValue(raw, ["createdAt", "created_at", "tweetCreatedAt", "publishedAt", "date", "time", "timestamp"]),
      context.asOf,
    ) ??
    parseDateValue(pickValue(legacy, ["created_at", "createdAt"]), context.asOf);
  if (!postedAt) {
    warnings.push(`X item ${id} has no parseable timestamp`);
    return null;
  }
  if (text.trim().length === 0) warnings.push(`X item ${id} has empty text`);

  const mediaItems = buildMediaList(
    pickValue(raw, ["media", "attachments", "photos", "images"]) ??
      pickValue(legacy, ["extended_entities.media", "entities.media"]) ??
      pickValue(raw, ["extendedEntities.media", "extended_entities.media"]),
  );
  const hasVideo =
    firstBoolean(raw.isVideo, raw.is_video) ||
    mediaItems.some((m) => m.type === "video") ||
    text.includes("https://t.co/") === false && false;

  const metrics = emptyMetrics();
  metrics.views = firstNumber(
    pickValue(raw, ["viewCount", "views", "viewsCount", "view_count", "impressions", "impressionCount"]),
    pickValue(publicMetrics, ["impression_count", "impressionCount"]),
  );
  metrics.likes = firstNumber(
    pickValue(raw, ["likeCount", "likes", "like_count", "likesCount", "favoriteCount", "favorite_count"]),
    pickValue(publicMetrics, ["like_count", "likeCount"]),
  );
  metrics.replies = firstNumber(
    pickValue(raw, ["replyCount", "replies", "reply_count", "repliesCount", "commentCount"]),
    pickValue(publicMetrics, ["reply_count", "replyCount"]),
  );
  metrics.reposts = firstNumber(
    pickValue(raw, ["retweetCount", "reposts", "repostsCount", "retweets", "retweet_count"]),
    pickValue(publicMetrics, ["retweet_count", "retweetCount"]),
  );
  metrics.quotes = firstNumber(
    pickValue(raw, ["quoteCount", "quotes", "quote_count", "quotesCount"]),
    pickValue(publicMetrics, ["quote_count", "quoteCount"]),
  );
  metrics.bookmarks = firstNumber(
    pickValue(raw, ["bookmarkCount", "bookmarks", "bookmark_count", "bookmarksCount"]),
    pickValue(publicMetrics, ["bookmark_count", "bookmarkCount"]),
  );
  metrics.comments = metrics.replies;

  const kind = normalizeKind(raw, "x");
  const url =
    firstString(raw.url, raw.tweetUrl, raw.link, raw.postUrl) ??
    `https://x.com/${cleanHandle || "i"}/status/${id}`;
  const avatarUrl = firstString(
    author.profilePicture,
    author.profile_image_url_https,
    author.profile_image_url,
    author.avatar,
    author.avatarUrl,
    raw.authorAvatar,
  );
  const followers = firstNumber(
    author.followersCount,
    author.followers,
    author.followers_count,
    raw.authorFollowers,
  );

  return {
    creator: {
      handle: cleanHandle,
      name,
      bio: firstString(author.description, author.bio, raw.authorBio) ?? "",
      avatarUrl: avatarUrl ?? null,
      followers,
      profileUrl: profileUrlFor("x", cleanHandle),
      location: firstString(author.location),
      verified: firstBoolean(author.verified, author.isBlueVerified, author.is_blue_verified),
    },
    account: {
      platform: "x",
      handle: cleanHandle,
      platformUserId: firstString(author.id, author.id_str, raw.authorId, author.rest_id) ?? cleanHandle,
      profileUrl: profileUrlFor("x", cleanHandle),
      followers,
      verified: firstBoolean(author.verified, author.isBlueVerified),
      raw: Object.keys(author).length ? author : undefined,
    },
    post: {
      platform: "x",
      platformPostId: id,
      url,
      kind,
      text,
      media: mediaItems.length ? { type: hasVideo ? "video" : "image", src: mediaItems[0].src, items: mediaItems } : null,
      postedAt,
      views: metrics.views,
      likes: metrics.likes,
      replies: metrics.replies,
      comments: metrics.comments,
      reposts: metrics.reposts,
      quotes: metrics.quotes,
      bookmarks: metrics.bookmarks,
      language: firstString(raw.language, raw.lang, legacy.lang),
      raw,
    },
    metrics,
    warnings,
  };
}

export const xAdapter: PlatformAdapter = {
  platform: "x",
  metadata,
  actors: {
    primary: {
      slug: metadata.actor,
      label: "Recommended",
      priceNote: metadata.note,
      price: metadata.price,
      unit: metadata.unit,
    },
    fallback: {
      slug: metadata.fallback,
      label: "Fallback",
      priceNote: "Same normalized fields; switch if the primary is rate-limited or you prefer it.",
      price: "—",
      unit: metadata.unit,
    },
  },
  buildInput(targets, maxItems, since, actor) {
    const handles = targets.map((t) => handleFromTarget(t, "x")).filter(Boolean);
    return {
      actor: actor ?? metadata.actor,
      handles,
      maxItems,
      includeReplies: true,
      includeQuotes: true,
      ...(since ? { newerThan: since.toISOString() } : {}),
    };
  },
  normalizeDatasetItem: normalizeItem,
};
