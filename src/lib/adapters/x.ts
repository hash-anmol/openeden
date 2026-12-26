import { PLATFORMS } from "./registry";
import {
  cleanHandle,
  collectMedia,
  buildPostMedia,
  emptyMetrics,
  firstBoolean,
  firstCount,
  firstDate,
  firstString,
  handleFromTarget,
  hasAnyMetric,
  normalizeKind,
  pickValue,
  profileUrlFor,
  rec,
} from "./common";
import type { AdapterContext, NormalizedDatasetItem, PlatformAdapter } from "./types";

const metadata = PLATFORMS.x;
const ACTOR_PRIMARY = metadata.actor;
const ACTOR_FALLBACK = metadata.fallback;

function normalizeItem(raw: Record<string, unknown>, context: AdapterContext): NormalizedDatasetItem | null {
  const warnings: string[] = [];
  const asOf = context.asOf ?? new Date();
  const legacy = rec(raw.legacy) ?? {};
  const tweet = rec(raw.tweet) ?? {};
  const author =
    rec(raw.user) ??
    rec(raw.author) ??
    rec(raw.creator) ??
    rec(raw.account) ??
    rec(pickValue(raw, ["tweet.user"])) ??
    rec(pickValue(raw, ["legacy.user"])) ??
    {};
  const publicMetrics = rec(raw.public_metrics) ?? rec(raw.publicMetrics) ?? {};

  const id = firstString(
    raw.id,
    raw.tweetId,
    raw.tweet_id,
    raw.postId,
    raw.post_id,
    raw.rest_id,
    raw.id_str,
    pickValue(legacy, ["id_str", "id"]),
    pickValue(tweet, ["id", "rest_id", "id_str"]),
    pickValue(tweet, ["legacy.id_str"]),
  );
  if (!id) return null;

  let handleRaw = firstString(
    raw.handle,
    raw.authorUsername,
    raw.author_username,
    raw.username,
    raw.userName,
    raw.user_screen_name,
    raw.screenName,
    author.handle,
    author.screen_name,
    author.screenName,
    author.username,
    author.userName,
    author.user_name,
    typeof raw.user === "string" ? raw.user : undefined,
    typeof raw.author === "string" ? raw.author : undefined,
    pickValue(legacy, ["user.screen_name"]),
    pickValue(tweet, ["user.screen_name", "user.username"]),
  );
  if (handleRaw && /^https?:\/\//i.test(handleRaw)) {
    handleRaw = handleFromTarget(handleRaw, "x");
  }
  if (!handleRaw) {
    const urlCandidate = firstString(
      raw.tweet_url,
      raw.tweetUrl,
      raw.url,
      raw.twitterUrl,
      raw.link,
      raw.permalink,
    );
    if (urlCandidate) handleRaw = handleFromTarget(urlCandidate, "x");
  }
  const handle = handleRaw ? cleanHandle(handleRaw) : "";
  if (!handle) warnings.push(`X item ${id} missing author handle`);

  const name =
    firstString(
      author.name,
      author.displayName,
      author.display_name,
      raw.authorName,
      raw.author_name,
      raw.creatorName,
      raw.name,
      handle,
    ) ?? handle;

  const text =
    firstString(
      raw.text,
      raw.fullText,
      raw.full_text,
      raw.tweetText,
      raw.content,
      pickValue(tweet, ["text", "full_text"]),
      legacy.full_text,
      legacy.text,
    ) ?? "";
  if (text.trim() === "") warnings.push(`X item ${id} has empty text`);

  const postedAt =
    firstDate(
      raw,
      [
        "createdAt",
        "created_at",
        "tweetCreatedAt",
        "publishedAt",
        "published_at",
        "date",
        "time",
        "timestamp",
        "tweet.created_at",
        "tweet.createdAt",
        "tweet.legacy.created_at",
        "legacy.created_at",
        "legacy.createdAt",
      ],
      asOf,
    ) ?? null;
  if (!postedAt) {
    warnings.push(`X item ${id} has no parseable timestamp`);
    return null;
  }

  const mediaItems = collectMedia([
    raw.media,
    raw.mediaUrls,
    raw.imageUrls,
    raw.videoUrls,
    raw.photos,
    raw.images,
    pickValue(raw, ["tweet.media"]),
    pickValue(raw, ["tweet.extended_entities.media"]),
    pickValue(raw, ["tweet.extendedEntities.media"]),
    pickValue(raw, ["tweet.legacy.extended_entities.media"]),
    pickValue(raw, ["tweet.legacy.entities.media"]),
    pickValue(raw, ["legacy.extended_entities.media"]),
    pickValue(raw, ["legacy.entities.media"]),
  ]);
  const hasVideo = mediaItems.some((m) => m.type === "video");
  const media = buildPostMedia(mediaItems, hasVideo ? { type: "video" } : undefined);

  const metrics = emptyMetrics();
  metrics.views = firstCount(
    pickValue(raw, [
      "viewCount",
      "views",
      "viewsCount",
      "view_count",
      "viewCountString",
      "impressions",
      "impressionCount",
      "impression_count",
    ]),
    pickValue(publicMetrics, ["impression_count", "impressionCount", "view_count", "viewCount"]),
    pickValue(tweet, ["view_count", "viewCount", "views"]),
  );
  metrics.likes = firstCount(
    pickValue(raw, [
      "likeCount",
      "like_count",
      "likes",
      "favoriteCount",
      "favorite_count",
      "likesCount",
    ]),
    pickValue(publicMetrics, ["like_count", "likeCount", "favorite_count"]),
    pickValue(tweet, ["favorite_count", "like_count", "likeCount", "likes"]),
  );
  metrics.replies = firstCount(
    pickValue(raw, [
      "replyCount",
      "reply_count",
      "replies",
      "repliesCount",
      "comments",
      "commentCount",
      "comment_count",
    ]),
    pickValue(publicMetrics, ["reply_count", "replyCount"]),
    pickValue(tweet, ["reply_count", "replyCount"]),
  );
  metrics.comments = metrics.replies;
  metrics.reposts = firstCount(
    pickValue(raw, [
      "retweetCount",
      "retweet_count",
      "reposts",
      "repostsCount",
      "repostCount",
      "reposts_count",
      "retweets",
    ]),
    pickValue(publicMetrics, ["retweet_count", "retweetCount"]),
    pickValue(tweet, ["retweet_count", "retweetCount"]),
  );
  metrics.quotes = firstCount(
    pickValue(raw, ["quoteCount", "quote_count", "quotes", "quotesCount"]),
    pickValue(publicMetrics, ["quote_count", "quoteCount"]),
    pickValue(tweet, ["quote_count", "quoteCount"]),
  );
  metrics.bookmarks = firstCount(
    pickValue(raw, ["bookmarkCount", "bookmark_count", "bookmarks", "bookmarksCount"]),
    pickValue(publicMetrics, ["bookmark_count", "bookmarkCount"]),
    pickValue(tweet, ["bookmark_count", "bookmarkCount"]),
  );
  if (!hasAnyMetric(metrics)) warnings.push(`X item ${id} has no engagement metrics`);

  const kind = normalizeKind(raw, "x");
  const url =
    firstString(
      raw.tweet_url,
      raw.tweetUrl,
      raw.url,
      raw.twitterUrl,
      raw.link,
      raw.permalink,
      raw.postUrl,
    ) ?? `https://x.com/${handle || "i"}/status/${id}`;
  const avatarUrl = firstString(
    author.profilePicture,
    author.profile_picture,
    author.profileImageUrl,
    author.profile_image_url_https,
    author.profile_image_url,
    author.profile_pic_url,
    author.profilePictureUrl,
    author.avatar,
    author.avatarUrl,
    author.image,
    raw.authorProfilePicture,
    raw.authorProfileImageUrl,
    raw.authorAvatar,
  );
  const followers = firstCount(
    author.followersCount,
    author.followers_count,
    author.followers,
    raw.authorFollowers,
    raw.author_followers,
    raw.followers,
    pickValue(legacy, ["user.followers_count"]),
    pickValue(tweet, ["user.followers_count"]),
  );
  const profileUrl =
    firstString(raw.authorProfileUrl, author.profileUrl, author.profile_url, author.url) ??
    profileUrlFor("x", handle);
  const verified = firstBoolean(
    author.verified,
    author.isVerified,
    author.is_verified,
    author.isBlueVerified,
    author.is_blue_verified,
    raw.authorVerified,
  );

  return {
    creator: {
      handle,
      name,
      bio:
        firstString(
          author.description,
          author.bio,
          raw.authorDescription,
          raw.author_description,
          raw.authorBio,
          pickValue(legacy, ["user.description"]),
        ) ?? "",
      avatarUrl: avatarUrl ?? null,
      followers,
      profileUrl,
      location: firstString(author.location, raw.authorLocation) ?? null,
      verified,
    },
    account: {
      platform: "x",
      handle,
      platformUserId:
        firstString(
          author.id,
          author.id_str,
          author.rest_id,
          author.userId,
          author.user_id,
          raw.authorId,
          raw.author_id,
          raw.userId,
          pickValue(legacy, ["user.id_str"]),
          pickValue(tweet, ["user.id_str", "user.id"]),
        ) ?? handle,
      profileUrl,
      followers,
      verified,
      raw: Object.keys(author).length ? author : undefined,
    },
    post: {
      platform: "x",
      platformPostId: id,
      url,
      kind,
      text,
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
      language:
        firstString(raw.lang, raw.language, raw.tweetLang, pickValue(tweet, ["lang"]), pickValue(legacy, ["lang"])) ??
        null,
      raw,
    },
    metrics,
    warnings,
  };
}

function handleTarget(target: string): string {
  return cleanHandle(handleFromTarget((target ?? "").trim(), "x"));
}

export const xAdapter: PlatformAdapter = {
  platform: "x",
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
      priceNote: "Pay per result (~$0.15/1,000 tweets) + platform usage; posts, replies, quotes & media.",
      price: "$0.15",
      unit: metadata.unit,
    },
  },
  buildInput(targets, maxItems, since, actor, options) {
    const resolvedActor = typeof actor === "string" ? actor : undefined;
    const resolvedOptions =
      actor && typeof actor === "object"
        ? (actor as unknown as { includeReposts?: boolean })
        : typeof options === "boolean"
          ? { includeReposts: options }
          : options;
    const handles = Array.from(new Set(targets.map(handleTarget).filter(Boolean)));
    const perTarget = Math.max(1, Math.floor(Number.isFinite(maxItems) ? maxItems : 1));
    const repostOption =
      resolvedOptions && typeof resolvedOptions.includeReposts === "boolean"
        ? { includeReposts: resolvedOptions.includeReposts }
        : {};
    if (resolvedActor === ACTOR_FALLBACK) {
      return {
        twitterHandles: handles,
        maxItems: perTarget * Math.max(1, handles.length),
        maxItemsPerTarget: perTarget,
        ...repostOption,
        ...(since ? { since: since.toISOString() } : {}),
      };
    }
    return {
      scrape: "tweets",
      urls: handles.map((h) => profileUrlFor("x", h)),
      max_items: perTarget * Math.max(1, handles.length),
      tweet_type: "all",
      search_sort: "Latest",
      ...repostOption,
      ...(since ? { since: since.toISOString() } : {}),
    };
  },
  normalizeDatasetItem: normalizeItem,
};
