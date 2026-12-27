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
  pickValue,
  rec,
} from "./common";
import type {
  AdapterContext,
  NormalizedDatasetItem,
  NormalizedPost,
  PlatformAdapter,
} from "./types";
import type { UnknownRecord } from "./common";

const metadata = PLATFORMS.linkedin;
const ACTOR_PRIMARY = metadata.actor;
const ACTOR_FALLBACK = metadata.fallback;
const ACTOR_ROW_FINCH = "rowfinch/linkedin-posts-scraper";

type LinkedInProfileSubtype = "in" | "company" | "school" | "showcase";

function detectLinkedInSubtype(profileUrl?: string, typeHint?: string): LinkedInProfileSubtype {
  if (profileUrl) {
    const pathMatch = profileUrl.match(/linkedin\.com\/(in|company|school|showcase)(?:\/|$)/i);
    if (pathMatch) return pathMatch[1].toLowerCase() as LinkedInProfileSubtype;
  }
  const lowerType = (typeHint ?? "").toLowerCase();
  if (lowerType.includes("company")) return "company";
  if (lowerType.includes("school")) return "school";
  if (lowerType.includes("showcase")) return "showcase";
  return "in";
}

function cleanUrl(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return value;
  }
}

function normalizeLinkedInId(raw: UnknownRecord): string | null {
  const candidate = firstString(
    raw.id,
    raw.activityId,
    raw.activity_id,
    raw.postId,
    raw.post_id,
    raw.shareUrn,
    raw.socialActivityUrn,
    raw.entityUrn,
    raw.urn,
  );
  if (!candidate) return null;
  const urn = candidate.match(/urn:li:(?:activity|share|ugcPost|article|update):(\d+)/i);
  if (urn) return urn[1];
  const prefixed = candidate.match(/^(?:activity[-_:])?(\d{10,})$/i);
  if (prefixed) return prefixed[1];
  return candidate;
}

function postedAtFor(raw: UnknownRecord, asOf: Date): string | null {
  for (const key of ["postedAt", "publishedAt", "createdAt", "posted_at", "created_at"]) {
    const nested = rec(raw[key]);
    if (!nested) continue;
    const parsed = firstDate(
      nested,
      ["date", "timestamp", "postedAgoText", "postedAgoShort", "postedAgo", "time", "iso"],
      asOf,
    );
    if (parsed) return parsed;
  }
  return firstDate(
    raw,
    [
      "postedAt",
      "postedAtISO",
      "postedAtIso",
      "publishedAt",
      "publishedAtISO",
      "publishedAtIso",
      "createdAt",
      "date",
      "timestamp",
      "time",
      "postedDate",
      "publishDate",
      "posted_at",
      "created_at",
    ],
    asOf,
  );
}

function sumReactionCounts(value: unknown): number | null {
  if (!Array.isArray(value)) return null;
  let total = 0;
  let found = false;
  for (const item of value) {
    const r = rec(item);
    if (!r) continue;
    const count = firstCount(r.count, r.value, r.total);
    if (count !== null) {
      total += count;
      found = true;
    }
  }
  return found ? total : null;
}

function detectKind(raw: UnknownRecord): NormalizedPost["kind"] {
  const base = normalizeKind(raw, "linkedin");
  if (base !== "post") return base;
  const typeLower = (firstString(raw.type, raw.postType, raw.post_type, raw.kind) ?? "").toLowerCase();
  const isQuote =
    typeLower.includes("quote") ||
    firstBoolean(raw.isQuote, raw.is_quote) ||
    Boolean(
      firstString(
        raw.quotedPostId,
        raw.quoted_post_id,
        raw.quotedPost,
        raw.quoted_post,
        raw.quotedTweetId,
      ),
    );
  if (isQuote) return "quote";
  const repostedBy = rec(raw.repostedBy) ?? rec(raw.reposted_by);
  const repostObj = rec(raw.repost);
  const isRepost =
    typeLower.includes("repost") ||
    typeLower.includes("reshare") ||
    firstBoolean(raw.isRepost, raw.is_repost, raw.isReposted, raw.is_reposted) ||
    Boolean(firstString(raw.repostId, raw.repost_id)) ||
    Boolean(repostedBy && Object.keys(repostedBy).length > 0) ||
    Boolean(repostObj && Object.keys(repostObj).length > 0);
  if (isRepost) return "repost";
  const isReply =
    typeLower.includes("reply") ||
    firstBoolean(raw.isReply, raw.is_reply) ||
    Boolean(firstString(raw.replyTo, raw.reply_to, raw.replyToPostId, raw.parentPostId));
  if (isReply) return "reply";
  return "post";
}

function normalizeItem(raw: Record<string, unknown>, context: AdapterContext): NormalizedDatasetItem | null {
  const warnings: string[] = [];
  const asOf = context.asOf ?? new Date();
  const author =
    rec(raw.author) ??
    rec(raw.creator) ??
    rec(raw.profile) ??
    rec(raw.account) ??
    rec(raw.user) ??
    {};
  const engagement = rec(raw.engagement) ?? rec(raw.metrics) ?? {};

  const id = normalizeLinkedInId(raw);
  if (!id) return null;

  const profileUrlCandidate = firstString(
    raw.authorProfileUrl,
    raw.author_profile_url,
    raw.profileUrl,
    author.linkedinUrl,
    author.linkedin_url,
    author.profileUrl,
    author.url,
    raw.authorUrl,
  );
  const profileSubtype = detectLinkedInSubtype(
    profileUrlCandidate,
    firstString(author.type, author.kind, raw.authorType),
  );

  let handleRaw = firstString(
    raw.authorPublicIdentifier,
    raw.author_public_identifier,
    raw.authorUsername,
    raw.author_username,
    raw.authorHandle,
    raw.author_handle,
    raw.profileUsername,
    raw.profile_username,
    raw.handle,
    raw.username,
    raw.ownerUsername,
    author.publicIdentifier,
    author.public_identifier,
    author.username,
    author.handle,
    author.universalName,
    author.universal_name,
  );
  if (!handleRaw && profileUrlCandidate) {
    handleRaw = handleFromTarget(profileUrlCandidate, "linkedin");
  }
  const handle = handleRaw ? cleanHandle(handleRaw) : "";
  if (!handle) warnings.push(`LinkedIn item ${id} missing author handle`);

  const name =
    firstString(
      raw.authorName,
      raw.author_name,
      author.name,
      raw.actorName,
      raw.profileName,
      raw.name,
      handle,
    ) ?? handle;

  const text =
    firstString(
      raw.content,
      raw.text,
      raw.commentary,
      raw.caption,
      raw.description,
      raw.contentText,
      raw.message,
    ) ?? "";
  if (text.trim() === "") warnings.push(`LinkedIn item ${id} has empty text`);

  const postedAt = postedAtFor(raw, asOf);
  if (!postedAt) {
    warnings.push(`LinkedIn item ${id} has no parseable timestamp`);
    return null;
  }

  const article = rec(raw.article);
  const document = rec(raw.document);
  const videoCandidate = raw.postVideo ?? raw.video;
  const mediaItems = collectMedia(
    [
      raw.postImages,
      raw.images,
      raw.media,
      raw.attachments,
      raw.contentMedia,
      article?.image,
      article?.thumbnail,
      document?.coverPages,
      document?.thumbnail,
      typeof videoCandidate === "string"
        ? { type: "video", videoUrl: videoCandidate, thumbnailUrl: raw.thumbnailUrl }
        : videoCandidate,
      raw.videoUrl
        ? { type: "video", videoUrl: raw.videoUrl, thumbnailUrl: raw.thumbnailUrl }
        : undefined,
    ],
    "image",
  );
  const hasDocument = Boolean(
    document &&
      (Array.isArray(document.coverPages) ||
        typeof document.totalPageCount === "number" ||
        (typeof document.title === "string" && document.title.trim() !== "")),
  );
  const hasArticle = Boolean(
    article &&
      ((typeof article.title === "string" && article.title.trim() !== "") ||
        (typeof article.link === "string" && article.link.trim() !== "") ||
        article.image ||
        article.thumbnail),
  );
  const documentPageCount =
    hasDocument && typeof document?.totalPageCount === "number" && Number.isFinite(document.totalPageCount)
      ? document.totalPageCount
      : undefined;
  const media = buildPostMedia(
    mediaItems,
    hasDocument
      ? {
          type: "carousel",
          variant: "document",
          ...(documentPageCount !== undefined ? { pageCount: documentPageCount } : {}),
        }
      : hasArticle
        ? { variant: "article" }
        : undefined,
  );

  const metrics = emptyMetrics();
  const reactionSum = sumReactionCounts(pickValue(engagement, ["reactions"]) ?? raw.reactions);
  metrics.views = firstCount(
    pickValue(raw, [
      "views",
      "viewCount",
      "viewsCount",
      "impressions",
      "impressionsCount",
      "impressionCount",
    ]),
    pickValue(engagement, ["views", "impressions", "impressionCount"]),
  );
  metrics.likes = firstCount(
    pickValue(raw, [
      "likes",
      "likeCount",
      "likesCount",
      "reactionCount",
      "reactionsCount",
      "numLikes",
    ]),
    pickValue(engagement, [
      "likes",
      "likeCount",
      "likesCount",
      "reactionCount",
      "reactionsCount",
      "numLikes",
    ]),
    reactionSum,
  );
  metrics.comments = firstCount(
    pickValue(raw, [
      "comments",
      "commentCount",
      "commentsCount",
      "numComments",
      "num_comments",
    ]),
    pickValue(engagement, ["comments", "commentCount", "commentsCount", "numComments"]),
  );
  metrics.replies = metrics.comments;
  metrics.shares = firstCount(
    pickValue(raw, [
      "shares",
      "shareCount",
      "sharesCount",
      "reposts",
      "repostCount",
      "reshareCount",
      "numShares",
    ]),
    pickValue(engagement, [
      "shares",
      "shareCount",
      "sharesCount",
      "reposts",
      "repostCount",
      "reshareCount",
    ]),
  );
  metrics.reposts = metrics.shares;
  if (!hasAnyMetric(metrics)) warnings.push(`LinkedIn item ${id} has no engagement metrics`);

  const rawUrl = firstString(
    raw.linkedinUrl,
    raw.linkedin_url,
    raw.url,
    raw.postUrl,
    raw.post_url,
    raw.link,
    raw.permalink,
    pickValue(raw, ["socialContent.shareUrl"]),
  );
  const url =
    cleanUrl(rawUrl) ??
    (/^\d+$/.test(id)
      ? `https://www.linkedin.com/feed/update/urn:li:activity:${id}/`
      : `https://www.linkedin.com/feed/update/${encodeURIComponent(id)}/`);

  const avatarUrl = firstString(
    pickValue(author, [
      "avatar.url",
      "avatarUrl",
      "profilePicture.url",
      "profilePictureUrl",
      "profile_pic_url",
      "profileImageUrl",
      "image",
      "pictureUrl",
    ]),
    typeof author.avatar === "string" ? author.avatar : undefined,
    raw.authorAvatar,
    raw.authorAvatarUrl,
  );
  const followers = firstCount(
    raw.authorFollowers,
    raw.author_followers,
    raw.followers,
    author.followers,
    author.followersCount,
    author.followerCount,
    author.followers_count,
    author.follower_count,
  );
  const profileUrl = handle
    ? `https://www.linkedin.com/${profileSubtype}/${handle}/`
    : (cleanUrl(profileUrlCandidate) ?? null);
  const verified = firstBoolean(
    author.verified,
    author.isVerified,
    author.is_verified,
    raw.authorVerified,
    author.premium,
  );

  return {
    creator: {
      handle,
      name,
      bio:
        firstString(
          author.info,
          author.headline,
          author.bio,
          author.description,
          raw.authorHeadline,
          raw.author_headline,
          raw.authorBio,
        ) ?? "",
      avatarUrl: avatarUrl ?? null,
      followers,
      profileUrl,
      location: firstString(author.location, raw.authorLocation) ?? null,
      verified,
    },
    account: {
      platform: "linkedin",
      handle,
      platformUserId:
        firstString(
          author.id,
          author.urn,
          raw.authorId,
          author.publicIdentifier,
          author.public_identifier,
          author.universalName,
        ) ?? handle,
      profileUrl,
      followers,
      verified,
      raw: Object.keys(author).length ? author : undefined,
    },
    post: {
      platform: "linkedin",
      platformPostId: id,
      url,
      kind: detectKind(raw),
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

function targetUrl(target: string): string {
  const raw = (target ?? "").trim();
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  const handle = cleanHandle(raw);
  return handle ? `https://www.linkedin.com/in/${handle}/` : "";
}

export const linkedinAdapter: PlatformAdapter = {
  platform: "linkedin",
  metadata,
  actors: {
    primary: {
      slug: ACTOR_PRIMARY,
      label: "Recommended",
      priceNote: metadata.note,
      price: metadata.price,
      unit: metadata.unit,
      costNotes: [
        "Empty profile or company pages are billed $0.001 each; no rows are fabricated.",
        "Reaction and comment rows cost $0.002 each and are disabled in buildInput by default.",
      ],
    },
    fallback: {
      slug: ACTOR_FALLBACK,
      label: "Fallback",
      priceNote: "Pay per result (~$2.00/1,000 posts); switch if the primary is rate-limited or you prefer this actor.",
      price: "$2.00",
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
    const urls = Array.from(new Set(targets.map(targetUrl).filter(Boolean)));
    const perTarget = Math.max(1, Math.floor(Number.isFinite(maxItems) ? maxItems : 1));
    const includeReposts =
      resolvedOptions && typeof resolvedOptions.includeReposts === "boolean"
        ? resolvedOptions.includeReposts
        : true;
    if (resolvedActor === ACTOR_ROW_FINCH) {
      return {
        targetUrls: urls,
        maxPosts: perTarget,
        postedLimit: "any",
        includeReposts,
        includeQuotePosts: true,
        ...(since ? { postedLimitDate: since.toISOString() } : {}),
      };
    }
    if (resolvedActor === ACTOR_FALLBACK) {
      return {
        urls,
        limitPerSource: perTarget,
        deepScrape: true,
        rawData: false,
        fetchDocumentDetails: false,
        ...(resolvedOptions && typeof resolvedOptions.includeReposts === "boolean"
          ? { includeReposts: resolvedOptions.includeReposts }
          : {}),
        ...(since ? { scrapeUntil: since.toISOString() } : {}),
      };
    }
    return {
      targetUrls: urls,
      maxPosts: perTarget,
      scrapeReactions: false,
      scrapeComments: false,
      includeQuotePosts: true,
      includeReposts,
      ...(since ? { postedLimitDate: since.toISOString() } : {}),
    };
  },
  normalizeDatasetItem: normalizeItem,
};
