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

const metadata = PLATFORMS.linkedin;

function normalizeItem(raw: Record<string, unknown>, context: AdapterContext): NormalizedDatasetItem | null {
  const warnings: string[] = [];
  const author = rec(raw.author) ?? rec(raw.creator) ?? rec(raw.profile) ?? rec(raw.account) ?? {};
  const engagement = rec(raw.engagement) ?? rec(raw.metrics) ?? {};

  const id = firstString(
    raw.id,
    raw.urn,
    raw.activityId,
    raw.postId,
    raw.shareUrn,
    raw.socialActivityUrn,
    raw.entityUrn,
  );
  if (!id) return null;

  const handleRaw =
    firstString(
      raw.authorPublicIdentifier,
      raw.authorUsername,
      raw.authorHandle,
      author.publicIdentifier,
      author.username,
      author.handle,
      raw.profileUsername,
      raw.handle,
      raw.username,
    ) ?? "";
  const handle = stripAt(handleRaw);
  if (!handle) warnings.push("LinkedIn item missing author handle");

  const name =
    firstString(raw.authorName, author.name, raw.actorName, raw.name, raw.profileName, handle) ?? handle;
  const text =
    firstString(
      raw.text,
      raw.content,
      raw.commentary,
      raw.caption,
      raw.description,
      raw.contentText,
      raw.message,
    ) ?? "";
  const postedAt = parseDateValue(
    pickValue(raw, [
      "postedAt",
      "postedAtISO",
      "publishedAt",
      "publishedAtISO",
      "createdAt",
      "date",
      "timestamp",
      "time",
    ]),
    context.asOf,
  );
  if (!postedAt) {
    warnings.push(`LinkedIn item ${id} has no parseable timestamp`);
    return null;
  }
  if (!text.trim()) warnings.push(`LinkedIn item ${id} has empty text`);

  const metrics = emptyMetrics();
  metrics.likes = firstNumber(
    pickValue(raw, ["likes", "likeCount", "reactions", "reactionsCount", "reactions_count", "numLikes"]),
    pickValue(engagement, ["likes", "reactions", "reactionsCount"]),
  );
  metrics.comments = firstNumber(
    pickValue(raw, ["comments", "commentCount", "commentsCount", "comments_count", "numComments"]),
    pickValue(engagement, ["comments", "commentsCount"]),
  );
  metrics.replies = metrics.comments;
  metrics.reposts = firstNumber(
    pickValue(raw, ["reposts", "repostCount", "shares", "sharesCount", "reshareCount"]),
    pickValue(engagement, ["reposts", "shares", "sharesCount"]),
  );
  metrics.shares = metrics.reposts;
  metrics.views = firstNumber(
    pickValue(raw, ["views", "viewCount", "impressions", "impressionsCount"]),
    pickValue(engagement, ["views", "impressions"]),
  );

  const mediaItems = buildMediaList(
    pickValue(raw, ["media", "images", "attachments"]) ??
      pickValue(raw, ["mediaInfo", "contentMedia"]),
  );
  const url =
    firstString(raw.url, raw.postUrl, raw.link, raw.permalink) ??
    `https://www.linkedin.com/feed/update/${encodeURIComponent(id)}/`;
  const profileUrl =
    firstString(raw.authorProfileUrl, author.profileUrl, author.url) ?? profileUrlFor("linkedin", handle);
  const followerCount = firstNumber(
    raw.authorFollowers,
    author.followers,
    author.followersCount,
    author.followerCount,
  );
  const avatarUrl = firstString(
    author.avatar,
    author.avatarUrl,
    author.profilePicture,
    author.profilePictureUrl,
    author.image,
    raw.authorAvatar,
  );

  return {
    creator: {
      handle,
      name,
      bio: firstString(author.headline, author.bio, author.description, raw.authorHeadline, raw.authorBio) ?? "",
      avatarUrl: avatarUrl ?? null,
      followers: followerCount,
      profileUrl,
      location: firstString(author.location, raw.authorLocation),
    },
    account: {
      platform: "linkedin",
      handle,
      platformUserId: firstString(author.id, author.urn, raw.authorId, author.publicIdentifier) ?? handle,
      profileUrl,
      followers: followerCount,
      verified: firstBoolean(author.verified, raw.authorVerified),
      raw: Object.keys(author).length ? author : undefined,
    },
    post: {
      platform: "linkedin",
      platformPostId: id,
      url,
      kind: normalizeKind(raw, "linkedin"),
      text,
      media: mediaItems.length ? { type: "image", src: mediaItems[0].src, items: mediaItems } : null,
      postedAt,
      views: metrics.views,
      likes: metrics.likes,
      replies: metrics.comments,
      comments: metrics.comments,
      reposts: metrics.reposts,
      shares: metrics.shares,
      language: firstString(raw.language),
      raw,
    },
    metrics,
    warnings,
  };
}

export const linkedinAdapter: PlatformAdapter = {
  platform: "linkedin",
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
    const profileUrls = targets
      .map((t) => (t.startsWith("http") ? t : `https://www.linkedin.com/in/${stripAt(handleFromTarget(t, "linkedin"))}/`))
      .filter(Boolean);
    return {
      actor: actor ?? metadata.actor,
      profileUrls,
      maxItems,
      ...(since ? { postedLimit: "date", newerThan: since.toISOString() } : {}),
    };
  },
  normalizeDatasetItem: normalizeItem,
};
