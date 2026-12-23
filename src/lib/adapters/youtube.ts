import { PLATFORMS } from "./registry";
import {
  emptyMetrics,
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

const metadata = PLATFORMS.youtube;

function normalizeItem(raw: Record<string, unknown>, context: AdapterContext): NormalizedDatasetItem | null {
  const warnings: string[] = [];
  const channel = rec(raw.channel) ?? rec(raw.author) ?? rec(raw.creator) ?? {};

  const id = firstString(raw.id, raw.videoId, raw.video_id, raw.shortId, raw.youtubeId);
  if (!id) return null;

  const channelHandleRaw =
    firstString(
      raw.channelHandle,
      raw.channelUsername,
      raw.handle,
      channel.handle,
      channel.username,
      channel.channelHandle,
    ) ??
    (() => {
      const channelUrl = firstString(raw.channelUrl, channel.url, raw.authorUrl);
      return channelUrl ? handleFromTarget(channelUrl, "youtube").replace(/^@/, "") : "";
    })();
  const handle = stripAt(channelHandleRaw);
  if (!handle) warnings.push("YouTube item missing channel handle");

  const name =
    firstString(
      raw.channelName,
      channel.name,
      raw.authorName,
      raw.channelTitle,
      raw.creatorName,
      handle,
    ) ?? handle;
  const title = firstString(raw.title, raw.name, raw.text, raw.videoTitle) ?? "";
  const description = firstString(raw.description, raw.desc, raw.text) ?? "";
  if (!title && !description) warnings.push(`YouTube item ${id} has empty title/description`);
  const text = [title, raw.description ? description : ""].filter(Boolean).join("\n\n") || description;

  const postedAt = parseDateValue(
    pickValue(raw, [
      "publishedAt",
      "publishedAtISO",
      "publishedTime",
      "uploadDate",
      "publishedDate",
      "date",
      "createdAt",
    ]) ?? raw.publishedTimeText,
    context.asOf,
  );
  if (!postedAt) {
    warnings.push(`YouTube item ${id} has no parseable timestamp`);
    return null;
  }

  const videoUrl =
    firstString(raw.videoUrl, raw.url, raw.link, raw.watchUrl) ??
    `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
  const thumbnailUrl = firstString(
    raw.thumbnailUrl,
    raw.thumbnail,
    raw.thumb,
    raw.thumbnailHd,
    pickValue(raw, ["thumbnails.0.url"]),
  );
  const isShort = title.toLowerCase().includes("#shorts") || videoUrl.includes("/shorts/") || raw.isShort === true;

  const metrics = emptyMetrics();
  metrics.views = firstNumber(
    pickValue(raw, ["viewCount", "views", "viewsCount", "view_count", "playCount"]),
  );
  metrics.likes = firstNumber(
    pickValue(raw, ["likes", "likeCount", "likesCount", "like_count"]),
  );
  metrics.comments = firstNumber(
    pickValue(raw, ["comments", "commentCount", "commentsCount", "comment_count"]),
  );
  metrics.replies = metrics.comments;
  metrics.shares = firstNumber(pickValue(raw, ["shares", "shareCount"]));

  const followerCount = firstNumber(
    raw.channelSubscribers,
    raw.subscribers,
    channel.subscribers,
    channel.subscriberCount,
    raw.subscriberCount,
  );
  const avatarUrl = firstString(
    raw.channelAvatar,
    raw.channelAvatarUrl,
    channel.avatar,
    channel.avatarUrl,
    channel.thumbnail,
  );
  const profileUrl = firstString(raw.channelUrl, channel.url, raw.authorUrl) ?? profileUrlFor("youtube", handle);

  const kind = normalizeKind(raw, "youtube");

  return {
    creator: {
      handle,
      name,
      bio: firstString(channel.description, raw.channelDescription, channel.bio) ?? "",
      avatarUrl: avatarUrl ?? null,
      followers: followerCount,
      profileUrl,
    },
    account: {
      platform: "youtube",
      handle,
      platformUserId: firstString(channel.id, raw.channelId, handle) ?? handle,
      profileUrl,
      followers: followerCount,
      raw: Object.keys(channel).length ? channel : undefined,
    },
    post: {
      platform: "youtube",
      platformPostId: id,
      url: videoUrl,
      kind: kind === "reel" ? "reel" : "post",
      text,
      media: thumbnailUrl
        ? { type: "video", src: thumbnailUrl, url: videoUrl, duration: firstString(raw.duration, raw.lengthSeconds) }
        : { type: "video", url: videoUrl, duration: firstString(raw.duration, raw.lengthSeconds) },
      postedAt,
      views: metrics.views,
      likes: metrics.likes,
      replies: metrics.comments,
      comments: metrics.comments,
      shares: metrics.shares,
      language: firstString(raw.language),
      raw: { ...raw, isShort },
    },
    metrics,
    warnings,
  };
}

export const youtubeAdapter: PlatformAdapter = {
  platform: "youtube",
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
    const channelUrls = targets
      .map((t) => (t.startsWith("http") ? t : `https://www.youtube.com/@${stripAt(handleFromTarget(t, "youtube"))}`))
      .filter(Boolean);
    return {
      actor: actor ?? metadata.actor,
      channelUrls,
      maxVideos: maxItems,
      ...(since ? { newerThan: since.toISOString() } : {}),
    };
  },
  normalizeDatasetItem: normalizeItem,
};
