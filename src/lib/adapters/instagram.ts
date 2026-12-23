import { PLATFORMS } from "./registry";
import {
  buildMediaList,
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

const metadata = PLATFORMS.instagram;

function normalizeItem(raw: Record<string, unknown>, context: AdapterContext): NormalizedDatasetItem | null {
  const warnings: string[] = [];
  const owner = rec(raw.owner) ?? rec(raw.author) ?? rec(raw.user) ?? rec(raw.account) ?? {};

  const id = firstString(
    raw.id,
    raw.postId,
    raw.shortCode,
    raw.shortcode,
    raw.code,
    raw.mediaId,
  );
  if (!id) return null;

  const handleRaw =
    firstString(
      raw.ownerUsername,
      raw.username,
      raw.owner_username,
      raw.authorUsername,
      owner.username,
      owner.handle,
      raw.handle,
    ) ?? "";
  const handle = stripAt(handleRaw);
  if (!handle) warnings.push("Instagram item missing author handle");

  const name =
    firstString(raw.ownerFullName, owner.fullName, owner.name, raw.authorName, raw.name, handle) ?? handle;
  const text =
    firstString(
      raw.caption,
      raw.text,
      raw.description,
      raw.edges,
      pickValue(raw, ["edge_media_to_caption.edges.0.node.text"]),
    ) ?? "";

  const postedAt = parseDateValue(
    pickValue(raw, [
      "timestamp",
      "takenAt",
      "taken_at",
      "postedAt",
      "publishedAt",
      "createdAt",
      "date",
      "taken_at_timestamp",
    ]),
    context.asOf,
  );
  if (!postedAt) {
    warnings.push(`Instagram item ${id} has no parseable timestamp`);
    return null;
  }

  const shortCode = firstString(raw.shortCode, raw.shortcode, raw.code);
  const url =
    firstString(raw.url, raw.postUrl, raw.link, raw.permalink) ??
    (shortCode ? `https://www.instagram.com/p/${shortCode}/` : `https://www.instagram.com/${handle}/`);

  const metrics = {
    views: firstNumber(
      pickValue(raw, [
        "videoViewCount",
        "videoPlayCount",
        "video_view_count",
        "video_view_count",
        "playCount",
        "views",
        "viewCount",
      ]),
    ),
    likes: firstNumber(
      pickValue(raw, ["likesCount", "likes", "likeCount", "likes_count", "edge_liked_by.count", "edge_media_preview_like.count"]),
    ),
    replies: null as number | null,
    comments: firstNumber(
      pickValue(raw, ["commentsCount", "comments", "commentCount", "comments_count", "edge_media_to_comment.count"]),
    ),
    reposts: null as number | null,
    quotes: null as number | null,
    bookmarks: null as number | null,
    shares: firstNumber(pickValue(raw, ["shares", "shareCount", "sharesCount"])),
    saves: firstNumber(pickValue(raw, ["saves", "saveCount", "savesCount"])),
  };
  metrics.replies = metrics.comments;

  const isVideo =
    firstBoolean(raw.isVideo, raw.is_video) ||
    String(firstString(raw.type, raw.productType, raw.product_type, raw.mediaType) ?? "").toLowerCase().match(/video|reel|clip/) !== null ||
    Boolean(firstString(raw.videoUrl, raw.video_url, raw.video)) ||
    url.includes("/reel/");
  const mediaItems = buildMediaList(
    pickValue(raw, ["media", "images", "carousel"]) ??
      (firstString(raw.displayUrl, raw.display_url, raw.imageUrl, raw.thumbnailUrl)
        ? [{ type: isVideo ? "video" : "image", src: firstString(raw.displayUrl, raw.display_url, raw.imageUrl, raw.thumbnailUrl), url: firstString(raw.videoUrl, raw.video_url) }]
        : []),
    isVideo ? "video" : "image",
  );
  if (isVideo && firstString(raw.displayUrl, raw.display_url, raw.thumbnailUrl)) {
    // buildMediaList may default to video type even for thumbnails; keep first item type video
  }

  const kind = normalizeKind({ ...raw, type: isVideo ? (normalizeKind(raw, "instagram") === "reel" ? "reel" : raw.type ?? "reel") : raw.type }, "instagram");
  const followerCount = firstNumber(
    raw.followers,
    raw.followerCount,
    owner.followers,
    owner.followersCount,
    raw.ownerFollowers,
  );
  const avatarUrl = firstString(
    raw.ownerProfilePic,
    raw.profilePicUrl,
    owner.profilePicUrl,
    owner.avatar,
    owner.avatarUrl,
    raw.authorAvatar,
  );
  const profileUrl = profileUrlFor("instagram", handle);

  return {
    creator: {
      handle,
      name,
      bio: firstString(owner.bio, raw.ownerBio, raw.bio) ?? "",
      avatarUrl: avatarUrl ?? null,
      followers: followerCount,
      profileUrl,
      verified: firstBoolean(owner.verified, raw.ownerVerified),
    },
    account: {
      platform: "instagram",
      handle,
      platformUserId: firstString(owner.id, raw.ownerId, handle) ?? handle,
      profileUrl,
      followers: followerCount,
      verified: firstBoolean(owner.verified, raw.ownerVerified),
      raw: Object.keys(owner).length ? owner : undefined,
    },
    post: {
      platform: "instagram",
      platformPostId: id,
      url,
      kind: isVideo && kind !== "reel" ? "reel" : kind,
      text,
      media: mediaItems.length
        ? {
            type: isVideo ? "video" : "image",
            src: mediaItems[0].src,
            url: firstString(raw.videoUrl, raw.video_url),
            items: mediaItems,
          }
        : null,
      postedAt,
      views: metrics.views,
      likes: metrics.likes,
      replies: metrics.comments,
      comments: metrics.comments,
      reposts: metrics.reposts,
      shares: metrics.shares,
      saves: metrics.saves,
      language: firstString(raw.language),
      raw,
    },
    metrics,
    warnings,
  };
}

export const instagramAdapter: PlatformAdapter = {
  platform: "instagram",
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
    const usernames = targets.map((t) => stripAt(handleFromTarget(t, "instagram"))).filter(Boolean);
    return {
      actor: actor ?? metadata.actor,
      usernames,
      maxPostsPerProfile: maxItems,
      ...(since ? { newerThan: since.toISOString() } : {}),
    };
  },
  normalizeDatasetItem: normalizeItem,
};
