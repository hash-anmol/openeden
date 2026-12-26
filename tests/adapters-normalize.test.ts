import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ADAPTERS, resolveAdapter, type NormalizedDatasetItem, type Platform } from "@/lib/adapters";
import { primaryMetric } from "@/lib/scoring";

const AS_OF = new Date("2026-12-24T00:00:00.000Z");
const FIXTURE_DIR = path.resolve(process.cwd(), "tests/fixtures/adapters");

function loadFixture(file: string): Record<string, unknown>[] {
  return JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, file), "utf8")) as Record<
    string,
    unknown
  >[];
}

function normalizeAll(file: string, platform: Platform, actor?: string) {
  const adapter = ADAPTERS[platform];
  const resolved = resolveAdapter(platform, actor ?? adapter.metadata.actor);
  const items = loadFixture(file);
  return items.map((raw) => ({
    raw,
    result: resolved.adapter.normalizeDatasetItem(raw, {
      platform,
      actor: resolved.actor,
      workspaceId: "ws-test",
      asOf: AS_OF,
    }),
  }));
}

function requireResult(
  result: NormalizedDatasetItem | null,
  label: string,
): NormalizedDatasetItem {
  expect(result, `${label} should normalize`).not.toBeNull();
  if (!result) throw new Error(`${label} did not normalize`);
  return result;
}

describe("X adapter (Scweet primary fixture)", () => {
  const items = normalizeAll("x-primary-scweet.json", "x");
  const first = requireResult(items[0].result, "x primary first");

  it("normalizes a Scweet tweet with nested user, media, dates and metrics", () => {
    expect(first.creator).toMatchObject({
      handle: "FTB_Team",
      name: "Feed The Beast",
      bio: "Modded Minecraft pack team",
      avatarUrl: "https://pbs.twimg.com/profile_images/ftb.jpg",
      followers: 43367,
      profileUrl: "https://x.com/FTB_Team",
      verified: true,
    });
    expect(first.account).toMatchObject({
      platform: "x",
      handle: "FTB_Team",
      profileUrl: "https://x.com/FTB_Team",
      followers: 43367,
      verified: true,
    });
    expect(first.post).toMatchObject({
      platform: "x",
      platformPostId: "1996300676012376299",
      url: "https://x.com/FTB_Team/status/1996300676012376299",
      kind: "post",
      postedAt: "2025-12-03T19:29:05.000Z",
      language: "en",
    });
    expect(first.post.text).toContain("StoneBlock 4");
    expect(first.post.media?.items).toHaveLength(2);
    expect(first.post.media?.items.map((m) => m.src)).toEqual([
      "https://pbs.twimg.com/media/ftb-1.jpg",
      "https://pbs.twimg.com/media/ftb-2.jpg",
    ]);
    expect(first.metrics).toEqual({
      views: 9695,
      likes: 71,
      replies: 10,
      comments: 10,
      reposts: 5,
      quotes: 3,
      bookmarks: 12,
      shares: null,
      saves: null,
    });
    expect(first.warnings).toEqual([]);
  });

  it("maps video media to the highest bitrate mp4 variant with its thumbnail", () => {
    const video = requireResult(items[1].result, "x video");
    expect(video.post.media?.type).toBe("video");
    expect(video.post.media?.src).toBe("https://pbs.twimg.com/ext_tw_video_thumb/gtm.jpg");
    expect(video.post.media?.items[0]).toMatchObject({
      type: "video",
      src: "https://pbs.twimg.com/ext_tw_video_thumb/gtm.jpg",
      url: "https://video.twimg.com/ext_tw_video/gtm-high.mp4",
      thumbnailUrl: "https://pbs.twimg.com/ext_tw_video_thumb/gtm.jpg",
    });
    expect(video.metrics.views).toBe(51200);
    expect(video.metrics.likes).toBe(340);
    expect(video.warnings).toEqual([]);
  });

  it("classifies replies, quotes and reposts and keeps missing metrics null", () => {
    const reply = requireResult(items[2].result, "x reply");
    expect(reply.post.kind).toBe("reply");
    expect(reply.post.text).toBe("");
    expect(reply.warnings).toContain("X item 1996300676012376301 has empty text");
    expect(reply.metrics.views).toBeNull();
    expect(reply.metrics.likes).toBe(12);
    expect(reply.post.media?.type).toBe("image");

    const quote = requireResult(items[3].result, "x quote");
    expect(quote.post.kind).toBe("quote");
    expect(quote.metrics.views).toBe(12040);
    expect(quote.metrics.quotes).toBe(4);

    const repost = requireResult(items[4].result, "x repost");
    expect(repost.post.kind).toBe("repost");
    expect(repost.metrics.reposts).toBe(3);

    const noViews = requireResult(items[5].result, "x no views");
    expect(noViews.metrics.views).toBeNull();
    expect(noViews.metrics.likes).toBe(220);
    expect(noViews.warnings).toEqual([]);
    expect(primaryMetric(noViews.post)).toEqual({ metric: "likes", value: 220 });
  });

  it("supports the legacy Python Scweet row shape", () => {
    const legacy = requireResult(items[6].result, "x legacy row");
    expect(legacy.creator.handle).toBe("legacy_user");
    expect(legacy.creator.name).toBe("Legacy User");
    expect(legacy.creator.followers).toBe(2100);
    expect(legacy.post.postedAt).toBe("2026-12-24T01:00:00.000Z");
    expect(legacy.post.url).toBe("https://x.com/legacy_user/status/1996300676012376305");
    expect(legacy.post.media?.items.map((m) => m.src)).toEqual([
      "https://pbs.twimg.com/media/legacy.jpg",
    ]);
    expect(legacy.metrics).toMatchObject({
      views: 800,
      likes: 15,
      replies: 1,
      reposts: 2,
      quotes: 0,
      bookmarks: null,
    });
  });

  it("returns null when id or timestamp is missing", () => {
    expect(items[7].result).toBeNull();
    expect(items[8].result).toBeNull();
  });
});

describe("X adapter (xquik fallback fixture)", () => {
  const items = normalizeAll("x-fallback-xquik.json", "x", ADAPTERS.x.metadata.fallback);
  const first = requireResult(items[0].result, "xquik first");

  it("normalizes camelCase nested author and media", () => {
    expect(first.creator).toMatchObject({
      handle: "ai_gtm",
      name: "AI GTM",
      bio: "Automation for go-to-market teams",
      avatarUrl: "https://pbs.twimg.com/profile_images/ai-gtm.jpg",
      followers: 28400,
      verified: true,
    });
    expect(first.post).toMatchObject({
      platformPostId: "2082577277246972300",
      kind: "post",
      postedAt: "2026-12-23T18:45:12.000Z",
      url: "https://x.com/ai_gtm/status/2082577277246972300",
      language: "en",
    });
    expect(first.post.media?.type).toBe("image");
    expect(first.post.media?.src).toBe("https://pbs.twimg.com/media/ai-gtm-1.jpg");
    expect(first.metrics).toEqual({
      views: 84210,
      likes: 512,
      replies: 21,
      comments: 21,
      reposts: 64,
      quotes: 12,
      bookmarks: 190,
      shares: null,
      saves: null,
    });
    expect(first.warnings).toEqual([]);
  });

  it("handles flat author fields, quote posts and video media", () => {
    const quote = requireResult(items[1].result, "xquik quote");
    expect(quote.post.kind).toBe("quote");
    expect(quote.creator.handle).toBe("ops_daily");
    expect(quote.creator.name).toBe("Ops Daily");
    expect(quote.creator.followers).toBe(12600);
    expect(quote.post.media?.type).toBe("video");
    expect(quote.post.media?.items[0]).toMatchObject({
      src: "https://pbs.twimg.com/ext_tw_video_thumb/ops.jpg",
      url: "https://video.twimg.com/ext_tw_video/ops.mp4",
    });
    expect(quote.metrics.views).toBe(10400);
    expect(quote.metrics.likes).toBe(93);
  });

  it("classifies replies and reposts and preserves absent metric fields as null", () => {
    const reply = requireResult(items[2].result, "xquik reply");
    expect(reply.post.kind).toBe("reply");
    expect(reply.creator).toMatchObject({ handle: "lena_builds", name: "Lena Builds", followers: 5400 });
    expect(reply.metrics.views).toBeNull();
    expect(reply.metrics.likes).toBe(7);
    expect(reply.metrics.replies).toBe(0);

    const repost = requireResult(items[3].result, "xquik repost");
    expect(repost.post.kind).toBe("repost");
    expect(repost.creator.handle).toBe("ops_daily");
    expect(repost.creator.name).toBe("ops_daily");
    expect(repost.creator.followers).toBeNull();
    expect(repost.metrics).toMatchObject({
      views: 500,
      likes: 4,
      replies: null,
      reposts: null,
      quotes: null,
      bookmarks: null,
    });
    expect(repost.warnings).toEqual([]);
  });

  it("normalizes snake_case fieldStyle output", () => {
    const snake = requireResult(items[4].result, "xquik snake_case");
    expect(snake.creator).toMatchObject({
      handle: "snake_case",
      name: "Snake Case",
      avatarUrl: "https://pbs.twimg.com/profile_images/snake.jpg",
      followers: 900,
    });
    expect(snake.post.postedAt).toBe("2026-12-21T06:30:00.000Z");
    expect(snake.metrics).toMatchObject({
      views: 5200,
      likes: 41,
      replies: 2,
      reposts: 3,
      quotes: 1,
      bookmarks: 6,
    });
  });

  it("never fabricates metrics and rejects missing timestamps", () => {
    const noMetrics = requireResult(items[5].result, "xquik no metrics");
    expect(Object.values(noMetrics.metrics).every((v) => v === null)).toBe(true);
    expect(noMetrics.warnings).toContain("X item 2082577277246972305 has no engagement metrics");
    expect(primaryMetric(noMetrics.post)).toEqual({ metric: "views", value: null });
    expect(items[6].result).toBeNull();
  });
});

describe("LinkedIn adapter (HarvestAPI primary fixture)", () => {
  const items = normalizeAll(
    "linkedin-primary-harvestapi.json",
    "linkedin",
    ADAPTERS.linkedin.metadata.actor,
  );
  const first = requireResult(items[0].result, "linkedin primary first");

  it("normalizes HarvestAPI postedAt objects, engagement and media", () => {
    expect(first.creator).toMatchObject({
      handle: "maya-chen-gtm",
      name: "Maya Chen",
      bio: "GTM systems & outbound experiments",
      avatarUrl: "https://media.licdn.com/dms/image/maya-profile.jpg",
      profileUrl: "https://www.linkedin.com/in/maya-chen-gtm/",
      followers: null,
    });
    expect(first.account).toMatchObject({
      platform: "linkedin",
      handle: "maya-chen-gtm",
      platformUserId: "maya-chen-gtm",
      profileUrl: "https://www.linkedin.com/in/maya-chen-gtm/",
    });
    expect(first.post).toMatchObject({
      platformPostId: "7391573088309534720",
      kind: "post",
      postedAt: "2026-12-24T00:00:00.000Z",
      url: "https://linkedin.com/posts/maya-chen-gtm_ai-outbound-activity-7391573088309534720-AbCd",
    });
    expect(first.post.media?.type).toBe("carousel");
    expect(first.post.media?.items.map((m) => m.src)).toEqual([
      "https://media.licdn.com/dms/image/maya-post-1.jpg",
      "https://media.licdn.com/dms/image/maya-post-2.jpg",
    ]);
    expect(first.metrics).toEqual({
      views: null,
      likes: 1840,
      replies: 142,
      comments: 142,
      reposts: 61,
      quotes: null,
      bookmarks: null,
      shares: 61,
      saves: null,
    });
    expect(first.warnings).toEqual([]);
    expect(primaryMetric(first.post)).toEqual({ metric: "engagement", value: 1982 });
  });

  it("normalizes postVideo into a video media item", () => {
    const video = requireResult(items[1].result, "linkedin video");
    expect(video.creator.handle).toBe("priya-nair-ai");
    expect(video.post.postedAt).toBe("2026-12-22T03:40:00.000Z");
    expect(video.post.media?.type).toBe("video");
    expect(video.post.media?.items[0]).toMatchObject({
      type: "video",
      src: "https://media.licdn.com/dms/image/priya-video-thumb.jpg",
      url: "https://media.licdn.com/dms/video/priya-video.mp4",
      thumbnailUrl: "https://media.licdn.com/dms/image/priya-video-thumb.jpg",
    });
    expect(video.metrics).toMatchObject({
      views: null,
      likes: 527,
      comments: 39,
      shares: 12,
    });
  });

  it("classifies repost and quote rows and preserves explicit zero shares", () => {
    const repost = requireResult(items[2].result, "linkedin repost");
    expect(repost.post.kind).toBe("repost");
    expect(repost.post.text).toBe("");
    expect(repost.warnings).toContain("LinkedIn item 7391573088309534722 has empty text");
    expect(repost.metrics).toMatchObject({ likes: 18, comments: 2, shares: 0, reposts: 0 });

    const quote = requireResult(items[3].result, "linkedin quote");
    expect(quote.post.kind).toBe("quote");
    expect(quote.metrics).toMatchObject({ likes: 311, comments: 24, shares: 8 });
  });

  it("handles relative dates, document carousels and empty engagement blocks", () => {
    const carousel = requireResult(items[4].result, "linkedin carousel");
    expect(carousel.post.postedAt).toBe("2026-12-21T00:00:00.000Z");
    expect(carousel.post.media?.type).toBe("carousel");
    expect(carousel.post.media?.items.map((m) => m.src)).toEqual([
      "https://media.licdn.com/dms/image/article-cover.jpg",
      "https://media.licdn.com/dms/image/doc-cover-1.jpg",
      "https://media.licdn.com/dms/image/doc-cover-2.jpg",
    ]);
    expect(Object.values(carousel.metrics).every((v) => v === null)).toBe(true);
    expect(carousel.warnings).toContain("LinkedIn item 7391573088309534724 has no engagement metrics");

    const quiet = requireResult(items[5].result, "linkedin quiet");
    expect(quiet.creator).toMatchObject({ handle: "quiet_creator", name: "Quiet Creator" });
    expect(quiet.metrics.likes).toBeNull();
    expect(quiet.warnings).toContain("LinkedIn item 7391573088309534725 has no engagement metrics");
  });

  it("returns null when postedAt or id is missing", () => {
    expect(items[6].result).toBeNull();
    expect(items[7].result).toBeNull();
  });

  it("sums reaction counts only as a fallback and canonicalizes company profile URLs", () => {
    const adapter = ADAPTERS.linkedin;
    const context = {
      platform: "linkedin" as const,
      actor: adapter.metadata.actor,
      workspaceId: "ws-test",
      asOf: AS_OF,
    };
    const reactionsOnly = adapter.normalizeDatasetItem(
      {
        id: "7391573088309599999",
        content: "Reactions without a total like count.",
        author: { publicIdentifier: "acme", type: "company", name: "Acme" },
        postedAt: { date: "2026-12-20T00:00:00.000Z" },
        engagement: { reactions: [{ type: "LIKE", count: 10 }, { count: 5 }, { count: "3" }] },
      },
      context,
    );
    const result = requireResult(reactionsOnly, "linkedin reactions");
    expect(result.metrics.likes).toBe(18);
    expect(result.metrics.comments).toBeNull();
    expect(result.post.kind).toBe("post");
    expect(result.creator.profileUrl).toBe("https://www.linkedin.com/company/acme/");
  });
});

describe("LinkedIn adapter (supreme_coder fallback fixture)", () => {
  const items = normalizeAll(
    "linkedin-fallback-supreme.json",
    "linkedin",
    ADAPTERS.linkedin.metadata.fallback,
  );
  const first = requireResult(items[0].result, "linkedin fallback first");

  it("normalizes flat fallback fields into canonical entities", () => {
    expect(first.creator).toMatchObject({
      handle: "maya-chen-gtm",
      name: "Maya Chen",
      bio: "GTM systems & outbound experiments",
      avatarUrl: "https://media.licdn.com/dms/image/maya-profile.jpg",
      followers: 28400,
      profileUrl: "https://www.linkedin.com/in/maya-chen-gtm/",
    });
    expect(first.post).toMatchObject({
      platformPostId: "7388123456789012345",
      kind: "post",
      postedAt: "2026-12-23T12:30:00.000Z",
      url: "https://www.linkedin.com/posts/maya-chen-gtm_fallback-activity-7388123456789012345",
    });
    expect(first.post.media?.type).toBe("image");
    expect(first.metrics).toMatchObject({
      views: 15400,
      likes: 420,
      comments: 31,
      replies: 31,
      reposts: 7,
      shares: 7,
    });
    expect(first.warnings).toEqual([]);
  });

  it("normalizes urn ids, reply rows and video media", () => {
    const reply = requireResult(items[1].result, "linkedin fallback reply");
    expect(reply.post.platformPostId).toBe("7388123456789012346");
    expect(reply.post.kind).toBe("reply");
    expect(reply.creator).toMatchObject({
      handle: "opsdaily",
      name: "Ops Daily",
      bio: "Daily ops playbooks",
      avatarUrl: "https://media.licdn.com/dms/image/ops-avatar.jpg",
      followers: 12600,
    });
    expect(reply.post.media?.type).toBe("video");
    expect(reply.post.media?.items[0]).toMatchObject({
      src: "https://media.licdn.com/dms/image/fallback-video-thumb.jpg",
      url: "https://media.licdn.com/dms/video/fallback-video.mp4",
    });
    expect(reply.metrics.views).toBeNull();
    expect(reply.metrics.likes).toBe(58);
    expect(reply.metrics.comments).toBe(4);
  });

  it("classifies repostId rows, empty text and missing metrics", () => {
    const repost = requireResult(items[2].result, "linkedin fallback repost");
    expect(repost.post.kind).toBe("repost");
    expect(repost.post.platformPostId).toBe("7388123456789012347");
    expect(repost.post.text).toBe("");
    expect(repost.warnings).toContain("LinkedIn item 7388123456789012347 has empty text");
    expect(repost.metrics).toMatchObject({ likes: 22, comments: 1, reposts: 3, shares: 3 });

    const quiet = requireResult(items[3].result, "linkedin fallback quiet");
    expect(quiet.creator.handle).toBe("quiet-creator");
    expect(Object.values(quiet.metrics).every((v) => v === null)).toBe(true);
    expect(quiet.warnings).toContain("LinkedIn item 7388123456789012348 has no engagement metrics");
  });

  it("returns null when date is missing", () => {
    expect(items[4].result).toBeNull();
  });
});

describe("Instagram adapter (sones primary fixture)", () => {
  const items = normalizeAll(
    "instagram-primary-sones.json",
    "instagram",
    ADAPTERS.instagram.metadata.actor,
  );
  const first = requireResult(items[0].result, "instagram primary first");

  it("normalizes sones rows with nested caption, user and media", () => {
    expect(first.creator).toMatchObject({
      handle: "natgeo",
      name: "National Geographic",
      avatarUrl: "https://scontent.cdninstagram.com/natgeo-avatar.jpg",
      verified: true,
      profileUrl: "https://www.instagram.com/natgeo/",
    });
    expect(first.account).toMatchObject({
      platform: "instagram",
      handle: "natgeo",
      platformUserId: "25025320",
      profileUrl: "https://www.instagram.com/natgeo/",
    });
    expect(first.post).toMatchObject({
      platformPostId: "3284567890123456789",
      kind: "post",
      postedAt: "2026-12-23T09:00:00.000Z",
      url: "https://instagram.com/p/C5xYzAbCdEf/",
      text: "Exploring the beauty of nature #wildlife #photography",
    });
    expect(first.post.media?.type).toBe("image");
    expect(first.post.media?.src).toBe("https://scontent.cdninstagram.com/natgeo-post-1.jpg");
    expect(first.metrics).toMatchObject({
      views: null,
      likes: 45892,
      comments: 1247,
      replies: 1247,
    });
    expect(first.warnings).toEqual([]);
    expect(primaryMetric(first.post)).toEqual({ metric: "likes", value: 45892 });
  });

  it("maps Reels to kind reel, video media and views as primary metric", () => {
    const reel = requireResult(items[1].result, "instagram reel");
    expect(reel.post.kind).toBe("reel");
    expect(reel.post.media?.type).toBe("video");
    expect(reel.post.media?.items[0]).toMatchObject({
      src: "https://scontent.cdninstagram.com/natgeo-reel-thumb.jpg",
      url: "https://scontent.cdninstagram.com/natgeo-reel.mp4",
    });
    expect(reel.metrics.views).toBe(245000);
    expect(reel.metrics.likes).toBe(12000);
    expect(primaryMetric(reel.post)).toEqual({ metric: "views", value: 245000 });
  });

  it("keeps missing Reel views null and falls back to likes without fabricating", () => {
    const reelNoViews = requireResult(items[2].result, "instagram reel no views");
    expect(reelNoViews.post.kind).toBe("reel");
    expect(reelNoViews.metrics.views).toBeNull();
    expect(reelNoViews.metrics.likes).toBe(3200);
    expect(reelNoViews.warnings).toEqual([]);
    expect(primaryMetric(reelNoViews.post)).toEqual({ metric: "likes", value: 3200 });
  });

  it("maps carousel_media including video slides", () => {
    const carousel = requireResult(items[3].result, "instagram carousel");
    expect(carousel.post.kind).toBe("post");
    expect(carousel.post.media?.type).toBe("carousel");
    expect(carousel.post.media?.items).toHaveLength(3);
    expect(carousel.post.media?.items[0].src).toBe(
      "https://scontent.cdninstagram.com/natgeo-carousel-1.jpg",
    );
    expect(carousel.post.media?.items[2]).toMatchObject({
      type: "video",
      src: "https://scontent.cdninstagram.com/natgeo-carousel-3.jpg",
      url: "https://scontent.cdninstagram.com/natgeo-carousel-3.mp4",
    });
    expect(carousel.metrics.views).toBeNull();
    expect(carousel.metrics.likes).toBe(8200);
    expect(carousel.warnings).toEqual([]);
  });

  it("warns on empty captions while preserving explicit zero metrics", () => {
    const empty = requireResult(items[4].result, "instagram empty caption");
    expect(empty.post.text).toBe("");
    expect(empty.warnings).toContain("Instagram item 3284567890123456793 has empty caption");
    expect(empty.metrics.likes).toBe(0);
    expect(empty.metrics.comments).toBe(0);
    expect(primaryMetric(empty.post)).toEqual({ metric: "likes", value: 0 });
  });

  it("returns null when timestamp is missing", () => {
    expect(items[5].result).toBeNull();
  });
});

describe("Instagram adapter (apify fallback fixture)", () => {
  const items = normalizeAll(
    "instagram-fallback-apify.json",
    "instagram",
    ADAPTERS.instagram.metadata.fallback,
  );
  const first = requireResult(items[0].result, "instagram fallback first");

  it("normalizes apify/instagram-post-scraper flat output", () => {
    expect(first.creator).toMatchObject({
      handle: "natgeo",
      name: "National Geographic",
      avatarUrl: "https://scontent.cdninstagram.com/natgeo-avatar.jpg",
      profileUrl: "https://www.instagram.com/natgeo/",
    });
    expect(first.account.platformUserId).toBe("25025320");
    expect(first.post).toMatchObject({
      platformPostId: "3456789012345678901",
      kind: "post",
      postedAt: "2026-12-22T14:00:00.000Z",
      url: "https://www.instagram.com/p/DgqSvVqn29N/",
    });
    expect(first.post.media?.type).toBe("image");
    expect(first.post.media?.src).toBe("https://scontent.cdninstagram.com/apify-post-1.jpg");
    expect(first.metrics).toMatchObject({
      views: null,
      likes: 21000,
      comments: 412,
      replies: 412,
    });
    expect(first.warnings).toEqual([]);
  });

  it("maps Video + productType clips to a Reel with video views", () => {
    const reel = requireResult(items[1].result, "instagram fallback reel");
    expect(reel.post.kind).toBe("reel");
    expect(reel.creator.handle).toBe("lena.codes");
    expect(reel.post.media?.type).toBe("video");
    expect(reel.post.media?.items[0]).toMatchObject({
      src: "https://scontent.cdninstagram.com/apify-reel-thumb.jpg",
      url: "https://scontent.cdninstagram.com/apify-reel.mp4",
    });
    expect(reel.metrics.views).toBe(88000);
    expect(reel.metrics.likes).toBe(4300);
    expect(reel.metrics.comments).toBe(97);
    expect(primaryMetric(reel.post)).toEqual({ metric: "views", value: 88000 });
  });

  it("dedupes Sidecar image arrays and childPosts into a carousel", () => {
    const carousel = requireResult(items[2].result, "instagram fallback carousel");
    expect(carousel.post.media?.type).toBe("carousel");
    expect(carousel.post.media?.items.map((m) => m.src)).toEqual([
      "https://scontent.cdninstagram.com/apify-carousel-1.jpg",
      "https://scontent.cdninstagram.com/apify-carousel-2.jpg",
    ]);
    expect(carousel.metrics.views).toBeNull();
    expect(carousel.metrics.likes).toBe(1200);
  });

  it("keeps missing metrics null and rejects missing timestamps", () => {
    const quiet = requireResult(items[3].result, "instagram fallback quiet");
    expect(Object.values(quiet.metrics).every((v) => v === null)).toBe(true);
    expect(quiet.warnings).toContain("Instagram item 3456789012345678904 has no engagement metrics");
    expect(primaryMetric(quiet.post)).toEqual({ metric: "likes", value: null });
    expect(items[4].result).toBeNull();
  });
});

describe("YouTube adapter (streamers primary fixture)", () => {
  const items = normalizeAll(
    "youtube-primary-streamers.json",
    "youtube",
    ADAPTERS.youtube.metadata.actor,
  );
  const first = requireResult(items[0].result, "youtube primary first");

  it("normalizes channel metadata, relative dates and view counts", () => {
    expect(first.creator).toMatchObject({
      handle: "Apify",
      name: "Apify",
      bio: "Welcome to Apify's official YouTube channel!",
      followers: 8390,
      verified: true,
      profileUrl: "https://youtube.com/channel/UCTgwcoeGGKmZ3zzCXN2qo_A",
    });
    expect(first.account).toMatchObject({
      platform: "youtube",
      platformUserId: "UCTgwcoeGGKmZ3zzCXN2qo_A",
      profileUrl: "https://youtube.com/channel/UCTgwcoeGGKmZ3zzCXN2qo_A",
    });
    expect(first.post).toMatchObject({
      platformPostId: "kwWeUpLAG0I",
      kind: "post",
      postedAt: "2026-12-18T00:00:00.000Z",
      url: "https://youtube.com/watch?v=kwWeUpLAG0I",
      text: "How to Scrape Facebook Reels for Infinite Content Ideas",
      title: "How to Scrape Facebook Reels for Infinite Content Ideas",
      thumbnailUrl: "https://i9.ytimg.com/vi/kwWeUpLAG0I/hqdefault.jpg",
      durationSeconds: 313,
      mediaKind: "video",
    });
    expect(first.post.media).toMatchObject({
      type: "video",
      src: "https://i9.ytimg.com/vi/kwWeUpLAG0I/hqdefault.jpg",
      url: "https://youtube.com/watch?v=kwWeUpLAG0I",
      thumbnailUrl: "https://i9.ytimg.com/vi/kwWeUpLAG0I/hqdefault.jpg",
    });
    expect(first.metrics).toEqual({
      views: 402,
      likes: null,
      replies: null,
      comments: null,
      reposts: null,
      quotes: null,
      bookmarks: null,
      shares: null,
      saves: null,
    });
    expect(first.warnings).toEqual([]);
    expect(primaryMetric(first.post)).toEqual({ metric: "views", value: 402 });
  });

  it("maps absolute dates and Shorts to reel kind", () => {
    const video = requireResult(items[1].result, "youtube absolute date");
    expect(video.post.postedAt).toBe("2026-12-20T15:00:00.000Z");
    expect(video.metrics.views).toBe(52100);

    const short = requireResult(items[2].result, "youtube short");
    expect(short.post.kind).toBe("reel");
    expect(short.post.postedAt).toBe("2026-12-22T00:00:00.000Z");
    expect(short.post.url).toBe("https://youtube.com/shorts/shortsVid01");
    expect(short.metrics.views).toBe(9800);
    expect(short.post.mediaKind).toBe("short");
    expect(short.post.durationSeconds).toBe(58);
    expect(short.post.raw).toMatchObject({ isShort: true, mediaKind: "short" });
  });

  it("warns when metrics are absent without fabricating zeros", () => {
    const quiet = requireResult(items[3].result, "youtube quiet");
    expect(quiet.creator).toMatchObject({
      handle: "quiet_channel",
      name: "Quiet Channel",
      followers: null,
      profileUrl: "https://www.youtube.com/@quiet_channel",
    });
    expect(Object.values(quiet.metrics).every((v) => v === null)).toBe(true);
    expect(quiet.warnings).toContain("YouTube item noMetricsVid1 has no engagement metrics");
    expect(primaryMetric(quiet.post)).toEqual({ metric: "views", value: null });
  });

  it("returns null when the publish date is missing", () => {
    expect(items[4].result).toBeNull();
  });
});

describe("YouTube adapter (apidojo fallback fixture)", () => {
  const items = normalizeAll(
    "youtube-fallback-apidojo.json",
    "youtube",
    ADAPTERS.youtube.metadata.fallback,
  );
  const first = requireResult(items[0].result, "youtube fallback first");

  it("normalizes apidojo channel objects, thumbnail arrays and counts", () => {
    expect(first.creator).toMatchObject({
      handle: "kurzgesagt",
      name: "Kurzgesagt – In a Nutshell",
      followers: 1_700_000,
      verified: false,
      profileUrl: "http://youtube.com/@kurzgesagt",
    });
    expect(first.account).toMatchObject({
      platform: "youtube",
      platformUserId: "UCsXVk37bltHxD1rDPwtNM8Q",
    });
    expect(first.post).toMatchObject({
      platformPostId: "wwSzpaTHyS8",
      kind: "post",
      postedAt: "2026-12-22T10:00:00.000Z",
      url: "https://youtube.com/watch?v=wwSzpaTHyS8",
      title: "Did The Future Already Happen?",
      thumbnailUrl: "https://i.ytimg.com/vi/wwSzpaTHyS8/maxresdefault.jpg",
      durationSeconds: 755,
      mediaKind: "video",
    });
    expect(first.post.text).toBe("Go to the sponsor link to dive deeper into this topic.");
    expect(first.post.media?.src).toBe("https://i.ytimg.com/vi/wwSzpaTHyS8/maxresdefault.jpg");
    expect(first.metrics).toMatchObject({
      views: 6501854,
      likes: 282499,
      comments: 1449,
      replies: 1449,
    });
    expect(first.warnings).toEqual([]);
    expect(primaryMetric(first.post)).toEqual({ metric: "views", value: 6501854 });
  });

  it("parses human dates, subscriber strings and verified badges", () => {
    const second = requireResult(items[1].result, "youtube fallback second");
    expect(second.creator.handle).toBe("saultoons");
    expect(second.creator.followers).toBe(177000);
    expect(second.creator.verified).toBe(true);
    expect(second.post.postedAt).toBe(new Date("Jan 30, 2024").toISOString());
    expect(second.post.media?.src).toBe(
      "https://i.ytimg.com/vi/lfR7Qj04-UA/maxresdefault.jpg",
    );
    expect(second.metrics.likes).toBe(93698);
    expect(second.metrics.comments).toBe(1449);
  });

  it("maps Shorts URLs and empty engagement blocks", () => {
    const short = requireResult(items[2].result, "youtube fallback short");
    expect(short.post.kind).toBe("reel");
    expect(short.post.url).toBe("https://youtube.com/shorts/shortsAb12");
    expect(short.post.postedAt).toBe("2026-12-23T07:00:00.000Z");
    expect(short.metrics.views).toBe(45000);
    expect(short.metrics.likes).toBe(2100);
    expect(short.metrics.comments).toBeNull();

    const quiet = requireResult(items[3].result, "youtube fallback quiet");
    expect(quiet.creator.handle).toBe("quiet_channel");
    expect(Object.values(quiet.metrics).every((v) => v === null)).toBe(true);
    expect(quiet.warnings).toContain("YouTube item noMetricsAb1 has no engagement metrics");
  });

  it("reads latestMetadata when top-level counters are absent", () => {
    const adapter = ADAPTERS.youtube;
    const result = requireResult(
      adapter.normalizeDatasetItem(
        {
          type: "video",
          id: "latestMeta1",
          title: "Latest metadata only",
          url: "https://youtube.com/watch?v=latestMeta1",
          publishDate: "2026-12-23T00:00:00.000Z",
          channel: { id: "UCmeta", name: "Meta Channel", handle: "/@meta_channel" },
          latestMetadata: { views: 1234, likes: 56 },
        },
        {
          platform: "youtube",
          actor: adapter.metadata.fallback,
          workspaceId: "ws-test",
          asOf: AS_OF,
        },
      ),
      "youtube latestMetadata",
    );
    expect(result.creator.handle).toBe("meta_channel");
    expect(result.metrics.views).toBe(1234);
    expect(result.metrics.likes).toBe(56);
    expect(result.metrics.comments).toBeNull();
  });

  it("returns null when publishDate is missing", () => {
    expect(items[4].result).toBeNull();
  });
});

describe("platform metric mapping sanity checks", () => {
  it("selects the platform primary metric from normalized posts", () => {
    const x = normalizeAll("x-primary-scweet.json", "x");
    expect(primaryMetric(requireResult(x[0].result, "x post").post)).toEqual({
      metric: "views",
      value: 9695,
    });
    expect(primaryMetric(requireResult(x[5].result, "x no views").post)).toEqual({
      metric: "likes",
      value: 220,
    });

    const linkedin = normalizeAll(
      "linkedin-primary-harvestapi.json",
      "linkedin",
      ADAPTERS.linkedin.metadata.actor,
    );
    expect(primaryMetric(requireResult(linkedin[0].result, "li post").post)).toEqual({
      metric: "engagement",
      value: 1982,
    });

    const instagram = normalizeAll(
      "instagram-primary-sones.json",
      "instagram",
      ADAPTERS.instagram.metadata.actor,
    );
    expect(primaryMetric(requireResult(instagram[0].result, "ig image").post)).toEqual({
      metric: "likes",
      value: 45892,
    });
    expect(primaryMetric(requireResult(instagram[1].result, "ig reel").post)).toEqual({
      metric: "views",
      value: 245000,
    });

    const youtube = normalizeAll(
      "youtube-primary-streamers.json",
      "youtube",
      ADAPTERS.youtube.metadata.actor,
    );
    expect(primaryMetric(requireResult(youtube[0].result, "yt video").post)).toEqual({
      metric: "views",
      value: 402,
    });
  });
});
