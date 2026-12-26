import { PLATFORMS } from "./registry";
import {
  buildPostMedia,
  cleanHandle,
  collectMedia,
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

const metadata = PLATFORMS.instagram;
const ACTOR_PRIMARY = metadata.actor;
const ACTOR_FALLBACK = metadata.fallback;

function normalizeItem(raw: Record<string, unknown>, context: AdapterContext): NormalizedDatasetItem | null {
  const warnings: string[] = [];
  const asOf = context.asOf ?? new Date();
  const owner =
    rec(raw.owner) ??
    rec(raw.user) ??
    rec(raw.author) ??
    rec(raw.account) ??
    rec(raw.creator) ??
    {};

  const id = firstString(
    raw.id,
    raw.pk,
    raw.postId,
    raw.post_id,
    raw.mediaId,
    raw.media_id,
    raw.shortCode,
    raw.shortcode,
    raw.code,
  );
  if (!id) return null;
  const code = firstString(raw.shortCode, raw.shortcode, raw.code, raw.short_code, raw.postCode);

  let handleRaw = firstString(
    raw.ownerUsername,
    raw.owner_username,
    raw.username,
    raw.authorUsername,
    raw.author_username,
    owner.username,
    owner.handle,
    owner.user_name,
    raw.handle,
  );
  if (!handleRaw) {
    const ownerUrl = firstString(raw.ownerUrl, raw.owner_url, raw.profileUrl, raw.authorProfileUrl);
    if (ownerUrl) handleRaw = handleFromTarget(ownerUrl, "instagram");
  }
  const handle = handleRaw ? cleanHandle(handleRaw) : "";
  if (!handle) warnings.push(`Instagram item ${id} missing author handle`);

  const name =
    firstString(
      raw.ownerFullName,
      raw.owner_full_name,
      raw.authorName,
      owner.fullName,
      owner.full_name,
      owner.name,
      raw.name,
      handle,
    ) ?? handle;

  const captionValue = raw.caption;
  const captionText =
    typeof captionValue === "string"
      ? captionValue
      : (rec(captionValue)?.text ?? rec(captionValue)?.caption ?? undefined);
  const text =
    firstString(
      captionText,
      raw.text,
      raw.description,
      pickValue(raw, ["edge_media_to_caption.edges.0.node.text"]),
      raw.title,
    ) ?? "";
  if (text.trim() === "") warnings.push(`Instagram item ${id} has empty caption`);

  const postedAt = firstDate(
    raw,
    [
      "taken_at",
      "takenAt",
      "taken_at_timestamp",
      "timestamp",
      "postedAt",
      "publishedAt",
      "createdAt",
      "date",
      "postDate",
      "posted_at",
      "created_at",
    ],
    asOf,
  );
  if (!postedAt) {
    warnings.push(`Instagram item ${id} has no parseable timestamp`);
    return null;
  }

  const productType = (
    firstString(raw.product_type, raw.productType, raw.product_type) ?? ""
  ).toLowerCase();
  const typeRaw = (firstString(raw.type, raw.mediaType) ?? "").toLowerCase();
  const numericMediaType = Number(raw.media_type ?? raw.mediaType);
  const urlCandidate = firstString(
    raw.url,
    raw.postUrl,
    raw.post_url,
    raw.link,
    raw.permalink,
    raw.shareUrl,
  );
  const videoUrl = firstString(
    raw.videoUrl,
    raw.video_url,
    typeof raw.video === "string" ? raw.video : undefined,
    pick(raw, "video_versions.0.url"),
  );
  const imageUrl = firstString(
    raw.image_url,
    raw.imageUrl,
    raw.displayUrl,
    raw.display_url,
    raw.thumbnailUrl,
    raw.thumbnail_url,
    pick(raw, "image_versions2.candidates.0.url"),
  );
  const isVideo =
    Boolean(videoUrl) ||
    numericMediaType === 2 ||
    /video|graphvideo|reel|clip/.test(typeRaw) ||
    productType === "clips" ||
    productType === "reels" ||
    firstBoolean(raw.isVideo, raw.is_video, raw.isReel, raw.is_reel);
  const isReel =
    productType === "clips" ||
    productType === "reels" ||
    productType.includes("reel") ||
    typeRaw.includes("reel") ||
    firstBoolean(raw.isReel, raw.is_reel) ||
    Boolean(urlCandidate && /\/reels?\//i.test(urlCandidate));
  const isCarousel =
    numericMediaType === 8 ||
    typeRaw === "sidecar" ||
    typeRaw === "carousel" ||
    (Array.isArray(raw.carousel_media) && raw.carousel_media.length > 0) ||
    (Array.isArray(raw.children) && raw.children.length > 0) ||
    (Array.isArray(raw.childPosts) && raw.childPosts.length > 0) ||
    (Array.isArray(raw.images) && raw.images.length > 1);

  const kind = isReel ? "reel" : normalizeKind(raw, "instagram");

  const mediaItems = collectMedia(
    [raw.carousel_media, raw.children, raw.childPosts, raw.images, raw.media],
    "image",
  );
  if (!mediaItems.length && (imageUrl || videoUrl)) {
    if (isVideo) {
      const src = imageUrl ?? videoUrl ?? "";
      mediaItems.push({
        type: "video",
        src,
        url: videoUrl ?? src,
        ...(imageUrl ? { thumbnailUrl: imageUrl } : {}),
      });
    } else {
      const src = imageUrl ?? videoUrl ?? "";
      mediaItems.push({ type: "image", src, url: src });
    }
  }
  const media = buildPostMedia(
    mediaItems,
    isCarousel
      ? { type: "carousel" }
      : isVideo
        ? { type: "video", ...(isReel ? { variant: "reel" as const } : {}) }
        : undefined,
  );

  const metrics = emptyMetrics();
  metrics.views = firstCount(
    pickValue(raw, [
      "videoViewCount",
      "videoPlayCount",
      "video_view_count",
      "video_play_count",
      "viewCount",
      "view_count",
      "playCount",
      "play_count",
      "views",
      "videoViews",
    ]),
  );
  metrics.likes = firstCount(
    pickValue(raw, [
      "likesCount",
      "likes",
      "likeCount",
      "like_count",
      "likes_count",
      "edge_liked_by.count",
      "edge_media_preview_like.count",
    ]),
  );
  metrics.comments = firstCount(
    pickValue(raw, [
      "commentsCount",
      "comments",
      "commentCount",
      "comment_count",
      "comments_count",
      "edge_media_to_comment.count",
    ]),
  );
  metrics.replies = metrics.comments;
  metrics.reposts = null;
  metrics.quotes = null;
  metrics.bookmarks = null;
  metrics.shares = firstCount(pickValue(raw, ["shares", "shareCount", "sharesCount", "share_count"]));
  metrics.saves = firstCount(pickValue(raw, ["saves", "saveCount", "savesCount", "save_count"]));
  if (!hasAnyMetric(metrics)) warnings.push(`Instagram item ${id} has no engagement metrics`);

  const url =
    urlCandidate ??
    (code
      ? `https://www.instagram.com/${kind === "reel" ? "reel" : "p"}/${encodeURIComponent(code)}/`
      : `https://www.instagram.com/${handle}/`);
  const avatarUrl = firstString(
    raw.ownerProfilePicUrl,
    raw.ownerProfilePic,
    raw.profilePicUrl,
    raw.profilePictureUrl,
    raw.profile_pic_url,
    raw.ownerAvatar,
    owner.profile_pic_url,
    owner.profilePicUrl,
    owner.avatar,
    owner.avatarUrl,
    owner.profilePicture,
    pickValue(owner, ["avatar.url"]),
    raw.authorAvatar,
  );
  const followers = firstCount(
    raw.followers,
    raw.followerCount,
    raw.ownerFollowers,
    raw.owner_followers,
    owner.followers,
    owner.followersCount,
    owner.followers_count,
    owner.follower_count,
    pickValue(owner, ["edge_followed_by.count"]),
  );
  const verified = firstBoolean(
    owner.is_verified,
    owner.isVerified,
    owner.verified,
    raw.ownerVerified,
    raw.isVerified,
    raw.is_verified,
  );
  const profileUrl = profileUrlFor("instagram", handle);

  return {
    creator: {
      handle,
      name,
      bio:
        firstString(owner.bio, owner.biography, raw.ownerBio, raw.bio, owner.description) ?? "",
      avatarUrl: avatarUrl ?? null,
      followers,
      profileUrl,
      verified,
    },
    account: {
      platform: "instagram",
      handle,
      platformUserId:
        firstString(
          owner.id,
          owner.pk,
          owner.userId,
          owner.user_id,
          raw.ownerId,
          raw.owner_id,
          raw.userId,
        ) ?? handle,
      profileUrl,
      followers,
      verified,
      raw: Object.keys(owner).length ? owner : undefined,
    },
    post: {
      platform: "instagram",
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
      language: firstString(raw.language, raw.lang) ?? null,
      raw,
    },
    metrics,
    warnings,
  };
}

function usernameFromTarget(target: string): string {
  const raw = (target ?? "").trim();
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return cleanHandle(handleFromTarget(raw, "instagram"));
  return cleanHandle(raw);
}

export const instagramAdapter: PlatformAdapter = {
  platform: "instagram",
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
      priceNote: "Pay per result (~$2.30/1,000 posts on BRONZE); switch if the primary is rate-limited or you prefer this actor.",
      price: "$2.30",
      unit: metadata.unit,
    },
  },
  buildInput(targets, maxItems, since, actor) {
    const resolvedActor = typeof actor === "string" ? actor : undefined;
    const usernames = Array.from(new Set(targets.map(usernameFromTarget).filter(Boolean)));
    const perTarget = Math.max(1, Math.floor(Number.isFinite(maxItems) ? maxItems : 1));
    if (resolvedActor === "privatebyte/instagram-scraper") {
      return {
        operation: "profile_posts",
        usernames,
        enrichPosts: false,
        maxItems: perTarget * Math.max(1, usernames.length),
      };
    }
    if (resolvedActor === "apidojo/instagram-scraper") {
      return {
        startUrls: usernames.map((username) => `https://www.instagram.com/${username}/`),
        resultsLimit: perTarget,
        maxItems: perTarget * Math.max(1, usernames.length),
        ...(since ? { until: since.toISOString() } : {}),
      };
    }
    if (resolvedActor === ACTOR_FALLBACK) {
      return {
        username: usernames,
        resultsLimit: perTarget,
        skipPinnedPosts: false,
        ...(since ? { onlyPostsNewerThan: since.toISOString() } : {}),
      };
    }
    return {
      usernames,
      postsPerProfile: Math.min(500, perTarget),
      ...(since ? { newerThan: since.toISOString() } : {}),
    };
  },
  normalizeDatasetItem: normalizeItem,
};
