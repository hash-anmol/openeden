import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MediaBlock } from "@/components/discover/MediaBlock";
import { PostDetailModal } from "@/components/discover/PostDetailModal";
import {
  clampSlideIndex,
  describeMedia,
  formatSlideCounter,
  isEditableKeyboardTarget,
  nextSlideIndex,
  prevSlideIndex,
  resolveMediaSlides,
} from "@/lib/discover/media";
import { mediaSummary, resolveMediaDisplayUrl } from "@/lib/discover/format";
import {
  resolveMediaDisplayUrl as resolveMediaDisplayUrlDirect,
  sanitizeDirectVideoUrl,
  safeDirectVideoUrl,
} from "@/lib/media/urls";
import {
  clearMediaProxyMemoryCache,
  handleMediaProxyGet,
  MEDIA_PROXY_CACHE_CONTROL,
  MEDIA_PROXY_MAX_BYTES,
  mediaCacheKey,
} from "@/lib/media/proxy";
import { GET as mediaProxyGet } from "@/app/api/media/proxy/route";
import {
  baselineMetricLabel,
  DEFAULT_RULES,
  metricLabelForPost,
  outlierMetricLabel,
  type OutlierRules,
} from "@/lib/scoring";
import {
  baselineGroupKind,
  computeScoresForPosts,
  type FeedPostRow,
} from "@/lib/scoring-db";
import type { DiscoverMeta, DiscoverPostDetail } from "@/lib/discover/types";

const dnsState = vi.hoisted(() => ({
  addresses: ["151.101.0.1"] as string[],
  fail: false,
}));

vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async () => {
    if (dnsState.fail) throw new Error("dns offline");
    return dnsState.addresses.map((address) => ({ address, family: 4 }));
  }),
}));

let tempCacheDir: string | null = null;
let urlCounter = 0;

function uniqueUrl(host: string, pathName = "photo.jpg"): string {
  urlCounter += 1;
  return `https://${host}/v/t51/${pathName}?id=${urlCounter}&sig=abc`;
}

function imageResponse(
  body: Uint8Array = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
  contentType = "image/jpeg",
): Response {
  return new Response(body as unknown as BodyInit, {
    status: 200,
    headers: {
      "content-type": contentType,
      "content-length": String(body.byteLength),
    },
  });
}

function proxyRequest(target: string): Request {
  return new Request(
    `http://localhost/api/media/proxy?url=${encodeURIComponent(target)}`,
  );
}

beforeEach(() => {
  dnsState.addresses = ["151.101.0.1"];
  dnsState.fail = false;
  delete process.env.OPENEDEN_MEDIA_CACHE_DIR;
  clearMediaProxyMemoryCache();
  vi.unstubAllGlobals();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  delete process.env.OPENEDEN_MEDIA_CACHE_DIR;
  if (tempCacheDir) {
    await rm(tempCacheDir, { recursive: true, force: true }).catch(() => undefined);
    tempCacheDir = null;
  }
});

describe("media display URL resolution", () => {
  it("proxies expiring CDN hosts over HTTPS", () => {
    const urls = [
      "https://scontent.xx.fbcdn.net/v/t1/photo.jpg?stp=abc",
      "https://scontent.cdninstagram.com/v/t51/photo.jpg?x=1",
      "https://media.licdn.com/dms/image/photo.jpg?e=123",
    ];
    for (const raw of urls) {
      const resolved = resolveMediaDisplayUrl(raw);
      expect(resolved, raw).toMatch(/^\/api\/media\/proxy\?url=/);
      const encoded = resolved!.split("?url=")[1];
      expect(decodeURIComponent(encoded)).toBe(raw);
      expect(resolveMediaDisplayUrlDirect(raw)).toBe(resolved);
    }
  });

  it("leaves local assets, data images and YouTube URLs untouched", () => {
    for (const raw of [
      "/assets/placeholder.png",
      "/brand.svg",
      "/api/media/proxy?url=abc",
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ",
      "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E",
    ]) {
      expect(resolveMediaDisplayUrl(raw), raw).toBe(raw);
    }
  });

  it("does not proxy spoofed subdomains or non-HTTPS CDN URLs", () => {
    expect(resolveMediaDisplayUrl("https://fbcdn.net.evil.com/photo.jpg")).toBe(
      "https://fbcdn.net.evil.com/photo.jpg",
    );
    expect(resolveMediaDisplayUrl("https://evilfbcdn.net/photo.jpg")).toBe(
      "https://evilfbcdn.net/photo.jpg",
    );
    expect(resolveMediaDisplayUrl("http://scontent.cdninstagram.com/photo.jpg")).toBe(
      "http://scontent.cdninstagram.com/photo.jpg",
    );
    expect(resolveMediaDisplayUrl("javascript:alert(1)")).toBeNull();
    expect(resolveMediaDisplayUrl("")).toBeNull();
  });
});

describe("safe direct video URL validation", () => {
  it("accepts HTTPS MP4 URLs and rejects unsafe schemes", () => {
    expect(sanitizeDirectVideoUrl("https://video.twimg.com/ext_tw_video/a.mp4")).toBe(
      "https://video.twimg.com/ext_tw_video/a.mp4",
    );
    expect(sanitizeDirectVideoUrl("https://cdn.example.com/video.mp4?x=1")).toBe(
      "https://cdn.example.com/video.mp4?x=1",
    );
    expect(safeDirectVideoUrl("https://cdn.example.com/video.mp4")).toBe(
      "https://cdn.example.com/video.mp4",
    );
    for (const bad of [
      "http://video.twimg.com/a.mp4",
      "javascript:alert(1)",
      "data:video/mp4;base64,AAAA",
      "blob:https://example.com/abc",
      "https://user:pass@cdn.example.com/video.mp4",
      "not a url",
      "",
    ]) {
      expect(sanitizeDirectVideoUrl(bad), bad).toBeNull();
    }
  });
});

describe("baseline metric labels", () => {
  it("returns exact metric labels matching scoring.ts", () => {
    expect(baselineMetricLabel({ platform: "linkedin", kind: "post" })).toBe(
      "likes + comments",
    );
    expect(
      baselineMetricLabel({
        platform: "instagram",
        kind: "post",
        media: { type: "image", src: "/x.jpg" },
      }),
    ).toBe("likes");
    expect(
      baselineMetricLabel({
        platform: "instagram",
        kind: "post",
        media: { type: "carousel", src: "/x.jpg" },
      }),
    ).toBe("likes");
    expect(
      baselineMetricLabel({
        platform: "instagram",
        kind: "reel",
        media: { type: "video", src: "/x.jpg" },
      }),
    ).toBe("views");
    expect(
      baselineMetricLabel({
        platform: "instagram",
        kind: "post",
        media: { type: "video", src: "/x.jpg" },
      }),
    ).toBe("views");
    expect(baselineMetricLabel({ platform: "youtube", kind: "post" })).toBe("views");
    expect(baselineMetricLabel({ platform: "x", kind: "post" })).toBe("views");
    expect(outlierMetricLabel).toBe(baselineMetricLabel);
    expect(metricLabelForPost).toBe(baselineMetricLabel);
  });
});

describe("carousel and media helpers", () => {
  it("clamps, wraps and formats slide counters", () => {
    expect(clampSlideIndex(-2, 8)).toBe(0);
    expect(clampSlideIndex(99, 8)).toBe(7);
    expect(clampSlideIndex(Number.NaN, 8)).toBe(0);
    expect(clampSlideIndex(2, 0)).toBe(0);
    expect(nextSlideIndex(0, 8)).toBe(1);
    expect(nextSlideIndex(7, 8)).toBe(0);
    expect(prevSlideIndex(0, 8)).toBe(7);
    expect(prevSlideIndex(3, 8)).toBe(2);
    expect(formatSlideCounter(0, 8)).toBe("1 / 8");
    expect(formatSlideCounter(1, 8)).toBe("2 / 8");
    expect(formatSlideCounter(99, 8)).toBe("8 / 8");
  });

  it("resolves slides from items with a single-src fallback", () => {
    expect(
      resolveMediaSlides({
        type: "carousel",
        src: "/a.jpg",
        items: [
          { src: "/a.jpg", type: "image" },
          { src: "/b.jpg", type: "image" },
        ],
      }).map((slide) => slide.src),
    ).toEqual(["/a.jpg", "/b.jpg"]);
    expect(resolveMediaSlides({ type: "image", src: "/only.jpg" })).toEqual([
      { src: "/only.jpg", type: "image" },
    ]);
    expect(resolveMediaSlides(null)).toEqual([]);
  });

  it("detects editable keyboard targets for arrow navigation", () => {
    expect(isEditableKeyboardTarget({ tagName: "INPUT" })).toBe(true);
    expect(isEditableKeyboardTarget({ tagName: "textarea" })).toBe(true);
    expect(isEditableKeyboardTarget({ tagName: "SELECT" })).toBe(true);
    expect(isEditableKeyboardTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(
      isEditableKeyboardTarget({
        tagName: "DIV",
        getAttribute: () => "true",
      }),
    ).toBe(true);
    expect(isEditableKeyboardTarget({ tagName: "BUTTON" })).toBe(false);
    expect(isEditableKeyboardTarget({ tagName: "DIV" })).toBe(false);
    expect(isEditableKeyboardTarget(null)).toBe(false);
  });

  it("keeps mediaSummary backwards compatible while preserving rich media", () => {
    expect(mediaSummary({ type: "video", src: "/media/x.jpg" })).toEqual({
      type: "video",
      src: "/media/x.jpg",
    });
    expect(mediaSummary({ src: "/media/x.jpg" })).toEqual({
      type: "image",
      src: "/media/x.jpg",
    });
    const rich = mediaSummary({
      type: "carousel",
      src: "/a.jpg",
      variant: "document",
      pageCount: 4,
      items: [{ type: "image", src: "/a.jpg", url: "/a.jpg" }],
    });
    expect(rich).toMatchObject({
      type: "carousel",
      src: "/a.jpg",
      variant: "document",
      pageCount: 4,
      items: [{ type: "image", src: "/a.jpg", url: "/a.jpg" }],
    });
  });

  it("describes Instagram carousel, Reel, LinkedIn document/slides and article media", () => {
    const igCarousel = describeMedia(
      {
        type: "carousel",
        src: "/1.jpg",
        items: [{ src: "/1.jpg" }, { src: "/2.jpg" }, { src: "/3.jpg" }],
      },
      { platform: "instagram", kind: "post" },
    );
    expect(igCarousel.badge).toBe("Carousel");
    expect(igCarousel.slideCount).toBe(3);
    expect(igCarousel.isCarousel).toBe(true);

    const reel = describeMedia(
      {
        type: "video",
        src: "/reel.jpg",
        variant: "reel",
        url: "https://scontent.cdninstagram.com/reel.mp4",
      },
      { platform: "instagram", kind: "reel" },
    );
    expect(reel.badge).toBe("Reel");
    expect(reel.isReel).toBe(true);
    expect(reel.isPortrait).toBe(true);
    expect(reel.isVideo).toBe(true);

    const document = describeMedia(
      {
        type: "carousel",
        src: "/doc-1.jpg",
        variant: "document",
        pageCount: 4,
        items: [{ src: "/doc-1.jpg" }, { src: "/doc-2.jpg" }],
      },
      { platform: "linkedin", kind: "post" },
    );
    expect(document.badge).toBe("Document");
    expect(document.isDocument).toBe(true);

    const slides = describeMedia(
      {
        type: "carousel",
        src: "/slide-1.jpg",
        items: [{ src: "/slide-1.jpg" }, { src: "/slide-2.jpg" }],
      },
      { platform: "linkedin", kind: "post" },
    );
    expect(slides.badge).toBe("Slides");
    expect(slides.isLinkedInSlides).toBe(true);

    const article = describeMedia(
      { type: "image", src: "/article.jpg", variant: "article" },
      { platform: "linkedin", kind: "post" },
    );
    expect(article.badge).toBe("Article");
    expect(article.isArticle).toBe(true);
  });
});

describe("MediaBlock component rendering", () => {
  it("renders an Instagram carousel counter, hover arrows, dot indicator and proxied image", () => {
    const html = renderToStaticMarkup(
      createElement(MediaBlock, {
        platform: "instagram",
        kind: "post",
        media: {
          type: "carousel",
          src: "https://scontent.cdninstagram.com/carousel-1.jpg",
          items: [
            { type: "image", src: "https://scontent.cdninstagram.com/carousel-1.jpg" },
            { type: "image", src: "https://scontent.cdninstagram.com/carousel-2.jpg" },
            { type: "image", src: "https://scontent.cdninstagram.com/carousel-3.jpg" },
          ],
        },
      }),
    );
    expect(html).toContain("1 / 3");
    expect(html).toContain('aria-label="Previous slide"');
    expect(html).toContain('aria-label="Next slide"');
    expect(html).toContain("media-dots");
    expect(html).toContain("media-dot");
    expect(html).toContain("/api/media/proxy?url=");
    expect(html).not.toContain(">Video<");
    expect(html).toContain('data-media-slide-count="3"');
  });

  it("renders a Reel badge and 9:16 friendly framing instead of a generic Video pill", () => {
    const html = renderToStaticMarkup(
      createElement(MediaBlock, {
        platform: "instagram",
        kind: "reel",
        media: {
          type: "video",
          src: "https://scontent.cdninstagram.com/reel-thumb.jpg",
          url: "https://scontent.cdninstagram.com/reel.mp4",
          variant: "reel",
        },
      }),
    );
    expect(html).toContain(">Reel<");
    expect(html).not.toContain(">Video<");
    expect(html).toContain("reel-pill");
    expect(html).toContain("is-portrait");
    expect(html).toContain("is-reel");
    expect(html).toContain('data-media-type="reel"');
  });

  it("renders LinkedIn Document, Slides and Article badges with slide count", () => {
    const docHtml = renderToStaticMarkup(
      createElement(MediaBlock, {
        platform: "linkedin",
        kind: "post",
        media: {
          type: "carousel",
          src: "https://media.licdn.com/dms/image/doc-1.jpg",
          variant: "document",
          pageCount: 4,
          items: [
            { src: "https://media.licdn.com/dms/image/doc-1.jpg" },
            { src: "https://media.licdn.com/dms/image/doc-2.jpg" },
            { src: "https://media.licdn.com/dms/image/doc-3.jpg" },
            { src: "https://media.licdn.com/dms/image/doc-4.jpg" },
          ],
        },
      }),
    );
    expect(docHtml).toContain("Document");
    expect(docHtml).toContain("4 slides");
    expect(docHtml).toContain("1 / 4");
    expect(docHtml).toContain("doc-pill");
    expect(docHtml).toContain("/api/media/proxy?url=");

    const slidesHtml = renderToStaticMarkup(
      createElement(MediaBlock, {
        platform: "linkedin",
        kind: "post",
        media: {
          type: "carousel",
          src: "https://media.licdn.com/dms/image/slide-1.jpg",
          items: [
            { src: "https://media.licdn.com/dms/image/slide-1.jpg" },
            { src: "https://media.licdn.com/dms/image/slide-2.jpg" },
          ],
        },
      }),
    );
    expect(slidesHtml).toContain("Slides");
    expect(slidesHtml).toContain("2 slides");

    const articleHtml = renderToStaticMarkup(
      createElement(MediaBlock, {
        platform: "linkedin",
        kind: "post",
        media: {
          type: "image",
          src: "https://media.licdn.com/dms/image/article.jpg",
          variant: "article",
        },
      }),
    );
    expect(articleHtml).toContain("Article");
  });
});

function makeDetail(overrides: Partial<DiscoverPostDetail>): DiscoverPostDetail {
  return {
    id: "post-detail-1",
    platformPostId: "pp-1",
    url: "https://www.linkedin.com/feed/update/urn:li:activity:1/",
    platform: "linkedin",
    kind: "post",
    title: null,
    thumbnailUrl: null,
    durationSeconds: null,
    mediaKind: null,
    text: "Post body",
    postedAt: "2026-12-20T00:00:00.000Z",
    media: null,
    views: 1000,
    likes: 480,
    replies: 120,
    reposts: 10,
    quotes: 0,
    bookmarks: 0,
    shares: 2,
    saves: 4,
    multiple: 5,
    percentile: 0.99,
    eligible: true,
    saved: false,
    tags: [],
    creator: {
      id: "creator-1",
      name: "Creator Studio",
      handle: "creatorstudio",
      avatarUrl: "https://media.licdn.com/dms/image/avatar.jpg",
      type: "Founder",
      followers: 2500,
      verified: true,
      medianViews: 1000,
      tags: [],
    },
    origin: "local",
    baseline: {
      median: 120,
      sampleSize: 24,
      nonNullSamples: 24,
      windowDays: 30,
      methodVersion: "v1",
      metric: "engagement",
    },
    ...overrides,
  };
}

const meta: DiscoverMeta = {
  asOfISO: "2026-12-24T00:00:00.000Z",
  snapshotISO: "2026-12-23T00:00:00.000Z",
  snapshotLabel: "23 Dec 2026",
  trackedCreators: 1,
  totalPosts: 10,
  breakoutX: 5,
  rules: DEFAULT_RULES,
};

function renderModal(
  detail: Partial<DiscoverPostDetail>,
  rules: OutlierRules = DEFAULT_RULES,
): string {
  return renderToStaticMarkup(
    createElement(PostDetailModal, {
      detail: makeDetail(detail),
      meta,
      rules,
      savedIds: new Set<string>(),
      savingIds: new Set<string>(),
      onClose: () => undefined,
      onToggleSaved: async () => true,
      onSavedIdsLoaded: () => undefined,
      onToast: () => undefined,
    }),
  );
}

describe("PostDetailModal media UX", () => {
  it("shows the explicit LinkedIn likes + comments baseline metric label", () => {
    const html = renderModal({});
    expect(html).toContain("outlier multiple vs creator median likes + comments");
    expect(html).toContain("600 likes + comments ÷ 120 creator median");
    expect(html).not.toContain("outlier multiple vs creator median</div>");
  });

  it("shows likes on Instagram static posts and views on Reels/YouTube/X", () => {
    const igStatic = renderModal({
      platform: "instagram",
      kind: "post",
      media: { type: "image", src: "/ig.jpg" },
      likes: 400,
      replies: 10,
      views: 5000,
      baseline: {
        median: 100,
        sampleSize: 24,
        nonNullSamples: 24,
        windowDays: 30,
        methodVersion: "v1",
        metric: "likes",
      },
    });
    expect(igStatic).toContain("outlier multiple vs creator median likes");
    const igReel = renderModal({
      platform: "instagram",
      kind: "reel",
      url: "https://www.instagram.com/reel/abc/",
      media: {
        type: "video",
        src: "https://scontent.cdninstagram.com/reel-thumb.jpg",
        url: "https://scontent.cdninstagram.com/reel.mp4",
        variant: "reel",
      },
      views: 9000,
      baseline: {
        median: 1000,
        sampleSize: 24,
        nonNullSamples: 24,
        windowDays: 30,
        methodVersion: "v1",
        metric: "views",
      },
    });
    expect(igReel).toContain("outlier multiple vs creator median views");
    const yt = renderModal({
      platform: "youtube",
      kind: "post",
      url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      views: 9000,
      baseline: {
        median: 1000,
        sampleSize: 24,
        nonNullSamples: 24,
        windowDays: 30,
        methodVersion: "v1",
        metric: "views",
      },
    });
    expect(yt).toContain("outlier multiple vs creator median views");
    const x = renderModal({
      platform: "x",
      kind: "post",
      url: "https://x.com/creator/status/1",
      views: 9000,
      baseline: {
        median: 1000,
        sampleSize: 24,
        nonNullSamples: 24,
        windowDays: 30,
        methodVersion: "v1",
        metric: "views",
      },
    });
    expect(x).toContain("outlier multiple vs creator median views");
  });

  it("renders a multi-slide carousel viewer with counter, arrows, dots and keyboard-safe helpers", () => {
    const html = renderModal({
      platform: "instagram",
      kind: "post",
      media: {
        type: "carousel",
        src: "https://scontent.cdninstagram.com/carousel-1.jpg",
        items: [
          { type: "image", src: "https://scontent.cdninstagram.com/carousel-1.jpg" },
          { type: "image", src: "https://scontent.cdninstagram.com/carousel-2.jpg" },
          { type: "image", src: "https://scontent.cdninstagram.com/carousel-3.jpg" },
        ],
      },
    });
    expect(html).toContain('data-slide-count="3"');
    expect(html).toContain('id="pd-media-counter"');
    expect(html).toContain("1 / 3");
    expect(html).toContain('id="pd-media-prev"');
    expect(html).toContain('id="pd-media-next"');
    expect(html).toContain("pd-media-dots");
    expect(html).toContain("pd-media-dot");
    expect(html).toContain("/api/media/proxy?url=");
  });

  it("renders a LinkedIn PDF/document viewer with Document badge and page count", () => {
    const html = renderModal({
      media: {
        type: "carousel",
        src: "https://media.licdn.com/dms/image/doc-1.jpg",
        variant: "document",
        pageCount: 4,
        items: [
          { src: "https://media.licdn.com/dms/image/doc-1.jpg" },
          { src: "https://media.licdn.com/dms/image/doc-2.jpg" },
        ],
      },
    });
    expect(html).toContain("Document");
    expect(html).toContain("2 slides");
    expect(html).toContain("1 / 2");
    expect(html).toContain("pd-media-prev");
    expect(html).toContain("pd-media-next");
  });

  it("renders click-to-load X direct MP4 playback only for safe HTTPS media URLs", () => {
    const html = renderModal({
      platform: "x",
      kind: "post",
      url: "https://x.com/creator/status/1",
      media: {
        type: "video",
        src: "https://pbs.twimg.com/ext_tw_video_thumb/gtm.jpg",
        thumbnailUrl: "https://pbs.twimg.com/ext_tw_video_thumb/gtm.jpg",
        url: "https://video.twimg.com/ext_tw_video/gtm-high.mp4",
      },
    });
    expect(html).not.toContain("<video");
    expect(html).toContain('id="pd-video-poster"');
    expect(html).toContain('data-video-available="true"');
    expect(html).toContain("Click to load video");

    const unsafe = renderModal({
      platform: "x",
      kind: "post",
      url: "https://x.com/creator/status/2",
      media: {
        type: "video",
        src: "https://pbs.twimg.com/ext_tw_video_thumb/gtm.jpg",
        url: "http://video.twimg.com/insecure.mp4",
      },
    });
    expect(unsafe).toContain('data-video-available="false"');
    expect(unsafe).not.toContain("insecure.mp4");
  });

  it("renders Instagram Reel framing, external link, transcript panel and fetch button", () => {
    const html = renderModal({
      platform: "instagram",
      kind: "reel",
      url: "https://www.instagram.com/reel/OpenEdenDemo2/",
      media: {
        type: "video",
        src: "https://scontent.cdninstagram.com/reel-thumb.jpg",
        url: "https://scontent.cdninstagram.com/reel.mp4",
        variant: "reel",
      },
    });
    expect(html).toContain('data-media-kind="reel"');
    expect(html).toContain("pd-reel-shell");
    expect(html).toContain("is-portrait");
    expect(html).toContain("pd-reel-poster");
    expect(html).toContain("Open Reel on Instagram");
    expect(html).toContain('id="pd-transcript"');
    expect(html).toContain("Fetch transcript");
    expect(html).toContain("/api/media/proxy?url=");
  });

  it("renders LinkedIn Article badge when media variant is article", () => {
    const html = renderModal({
      media: {
        type: "image",
        src: "https://media.licdn.com/dms/image/article.jpg",
        variant: "article",
      },
    });
    expect(html).toContain("Article");
  });
});

describe("GET /api/media/proxy SSRF and security guarantees", () => {
  it("proxies an allowlisted HTTPS CDN URL with caching headers and no cookies", async () => {
    const target = uniqueUrl("scontent.cdninstagram.com");
    const fetchMock = vi.fn(async () => imageResponse());
    vi.stubGlobal("fetch", fetchMock);
    const response = await mediaProxyGet(proxyRequest(target));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("cache-control")).toBe(MEDIA_PROXY_CACHE_CONTROL);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await response.arrayBuffer()).byteLength).toBe(4);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe(target);
    expect(init.redirect).toBe("manual");
    const headers = new Headers(init.headers);
    expect(headers.get("cookie")).toBeNull();
    expect(headers.get("authorization")).toBeNull();
  });

  it.each([
    ["HTTP scheme", "http://scontent.cdninstagram.com/photo.jpg"],
    ["non-allowlisted host", "https://evil.example.com/photo.jpg"],
    ["spoofed subdomain", "https://fbcdn.net.evil.com/photo.jpg"],
    ["IP literal loopback", "https://127.0.0.1/photo.jpg"],
    ["IP literal metadata", "https://169.254.169.254/latest/meta-data"],
    ["IP literal private", "https://10.0.0.1/photo.jpg"],
    ["IPv6 literal", "https://[::1]/photo.jpg"],
    ["credentials in URL", "https://user:pass@fbcdn.net/photo.jpg"],
    ["non-443 port", "https://fbcdn.net:8443/photo.jpg"],
  ])("rejects %s without hitting the network", async (_label, target) => {
    const fetchMock = vi.fn(async () => imageResponse());
    vi.stubGlobal("fetch", fetchMock);
    const response = await mediaProxyGet(proxyRequest(target));
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects allowlisted hosts that resolve to private or link-local IPs", async () => {
    for (const address of ["127.0.0.1", "169.254.169.254", "10.0.0.1"]) {
      dnsState.addresses = [address];
      const fetchMock = vi.fn(async () => imageResponse());
      vi.stubGlobal("fetch", fetchMock);
      const response = await mediaProxyGet(
        proxyRequest(uniqueUrl("scontent.xx.fbcdn.net")),
      );
      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toMatchObject({ code: "BLOCKED_IP" });
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });

  it("re-validates redirects and blocks disallowed redirect targets", async () => {
    const target = uniqueUrl("scontent.cdninstagram.com");
    const fetchMock = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://evil.example.com/redirected.jpg" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const response = await mediaProxyGet(proxyRequest(target));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: "REDIRECT_BLOCKED" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects redirects to private metadata addresses and too many redirects", async () => {
    const target = uniqueUrl("scontent.cdninstagram.com");
    const metadataFetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data" },
        }),
    );
    vi.stubGlobal("fetch", metadataFetch);
    const blocked = await mediaProxyGet(proxyRequest(target));
    expect(blocked.status).toBe(403);
    expect(metadataFetch).toHaveBeenCalledTimes(1);

    const loopFetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: target },
        }),
    );
    vi.stubGlobal("fetch", loopFetch);
    const tooMany = await handleMediaProxyGet(proxyRequest(target), {
      fetchImpl: loopFetch as unknown as typeof fetch,
      lookup: async () => ["151.101.0.1"],
      maxRedirects: 2,
      skipCache: true,
    });
    expect(tooMany.status).toBe(502);
    await expect(tooMany.json()).resolves.toMatchObject({ code: "TOO_MANY_REDIRECTS" });
    expect(loopFetch).toHaveBeenCalledTimes(3);
  });

  it("rejects oversized bodies before caching", async () => {
    const target = uniqueUrl("scontent.cdninstagram.com", "huge.jpg");
    const fetchMock = vi.fn(
      async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: {
            "content-type": "image/jpeg",
            "content-length": String(MEDIA_PROXY_MAX_BYTES + 1),
          },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const response = await mediaProxyGet(proxyRequest(target));
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toMatchObject({ code: "TOO_LARGE" });

    const streamed = await handleMediaProxyGet(proxyRequest(uniqueUrl("scontent.cdninstagram.com", "big.jpg")), {
      fetchImpl: (async () =>
        new Response(new Uint8Array(64) as unknown as BodyInit, {
          status: 200,
          headers: { "content-type": "image/png" },
        })) as unknown as typeof fetch,
      lookup: async () => ["151.101.0.1"],
      maxBytes: 32,
      skipCache: true,
    });
    expect(streamed.status).toBe(413);
    await expect(streamed.json()).resolves.toMatchObject({ code: "TOO_LARGE" });
  });

  it.each(["image/svg+xml", "text/html", "application/json", "text/plain"])(
    "rejects non-raster image Content-Type %s",
    async (contentType) => {
      const target = uniqueUrl("media.licdn.com");
      const fetchMock = vi.fn(
        async () =>
          new Response("<html><body>not an image</body></html>", {
            status: 200,
            headers: { "content-type": contentType },
          }),
      );
      vi.stubGlobal("fetch", fetchMock);
      const response = await mediaProxyGet(proxyRequest(target));
      expect(response.status).toBe(415);
      await expect(response.json()).resolves.toMatchObject({
        code: "UNSUPPORTED_MEDIA",
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it("uses a bounded SHA-256 disk cache when OPENEDEN_MEDIA_CACHE_DIR is set", async () => {
    tempCacheDir = await mkdtemp(path.join(tmpdir(), "openeden-media-cache-"));
    process.env.OPENEDEN_MEDIA_CACHE_DIR = tempCacheDir;
    const target = uniqueUrl("scontent.cdninstagram.com", "cached.jpg");
    const fetchMock = vi.fn(async () => imageResponse());
    vi.stubGlobal("fetch", fetchMock);

    const first = await mediaProxyGet(proxyRequest(target));
    expect(first.status).toBe(200);
    expect(first.headers.get("x-media-cache")).toBe("MISS");
    const second = await mediaProxyGet(proxyRequest(target));
    expect(second.status).toBe(200);
    expect(second.headers.get("x-media-cache")).toBe("HIT");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new Uint8Array(await second.arrayBuffer()).byteLength).toBe(4);

    const key = mediaCacheKey(target);
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    const files = await readdir(tempCacheDir);
    expect(files).toContain(key);
    expect(files).toContain(`${key}.json`);
    expect(files.some((file) => file.includes("cached.jpg"))).toBe(false);
    expect(key).toBe(createHash("sha256").update(target).digest("hex"));
  });
});

function makeFeedPost(
  overrides: Partial<FeedPostRow> & Pick<FeedPostRow, "id" | "platform" | "kind">,
): FeedPostRow {
  return {
    accountId: "acct-1",
    views: null,
    likes: null,
    replies: null,
    postedAt: new Date("2026-12-20T00:00:00Z"),
    media: null,
    origin: "local",
    ...overrides,
  };
}

describe("scoring-db baseline grouping", () => {
  const asOf = new Date("2026-12-24T00:00:00Z");

  it("excludes LinkedIn reposts from original-post baselines and separates video vs image", () => {
    const staticPosts: FeedPostRow[] = Array.from({ length: 20 }, (_, index) =>
      makeFeedPost({
        id: `li-static-${index}`,
        platform: "linkedin",
        kind: "post",
        views: 500,
        likes: index === 0 ? 480 : 100,
        comments: index === 0 ? 120 : 20,
        media: { type: "image", src: "/li.jpg" },
        postedAt: new Date(asOf.getTime() - (index + 8) * 86400000),
      }),
    );
    const videoPosts: FeedPostRow[] = Array.from({ length: 20 }, (_, index) =>
      makeFeedPost({
        id: `li-video-${index}`,
        platform: "linkedin",
        kind: "post",
        views: 5000,
        likes: index === 0 ? 1100 : 500,
        comments: index === 0 ? 100 : 100,
        media: { type: "video", src: "/li-thumb.jpg" },
        postedAt: new Date(asOf.getTime() - (index + 8) * 86400000),
      }),
    );
    const reposts: FeedPostRow[] = Array.from({ length: 21 }, (_, index) =>
      makeFeedPost({
        id: `li-repost-${index}`,
        platform: "linkedin",
        kind: "repost",
        views: 500000,
        likes: 100000,
        comments: 0,
        media: { type: "image", src: "/li-repost.jpg" },
        postedAt: new Date(asOf.getTime() - (index + 1) * 3600000),
      }),
    );
    const computed = computeScoresForPosts(
      [...staticPosts, ...videoPosts, ...reposts],
      DEFAULT_RULES,
      asOf,
    );
    const staticTop = computed.scores.find((score) => score.postId === "li-static-0");
    const videoTop = computed.scores.find((score) => score.postId === "li-video-0");
    expect(staticTop?.multiple).toBeCloseTo(5, 5);
    expect(staticTop?.baselineId).toContain(":post:image:");
    expect(videoTop?.multiple).toBeCloseTo(2, 5);
    expect(videoTop?.baselineId).toContain(":post:video:");
    expect(staticTop?.baselineId).not.toBe(videoTop?.baselineId);

    for (const repost of reposts) {
      const score = computed.scores.find((item) => item.postId === repost.id);
      expect(score?.baselineId).toBeNull();
      expect(score?.multiple).toBeNull();
    }
    expect(baselineGroupKind(reposts[0])).toBeNull();
    expect(computed.baselines.size).toBe(2);
  });

  it("excludes X reposts and keeps X video vs image baselines separate", () => {
    const staticPosts: FeedPostRow[] = Array.from({ length: 20 }, (_, index) =>
      makeFeedPost({
        id: `x-static-${index}`,
        platform: "x",
        kind: "post",
        views: index === 0 ? 600 : 100,
        likes: 10,
        media: { type: "image", src: "/x.jpg" },
        postedAt: new Date(asOf.getTime() - (index + 8) * 86400000),
      }),
    );
    const videoPosts: FeedPostRow[] = Array.from({ length: 20 }, (_, index) =>
      makeFeedPost({
        id: `x-video-${index}`,
        platform: "x",
        kind: "post",
        views: index === 0 ? 1200 : 300,
        likes: 30,
        media: { type: "video", src: "/x-thumb.jpg" },
        postedAt: new Date(asOf.getTime() - (index + 8) * 86400000),
      }),
    );
    const reposts: FeedPostRow[] = Array.from({ length: 21 }, (_, index) =>
      makeFeedPost({
        id: `x-repost-${index}`,
        platform: "x",
        kind: "repost",
        views: 900000,
        likes: 9000,
        media: { type: "image", src: "/x-repost.jpg" },
        postedAt: new Date(asOf.getTime() - (index + 1) * 3600000),
      }),
    );
    const computed = computeScoresForPosts(
      [...staticPosts, ...videoPosts, ...reposts],
      DEFAULT_RULES,
      asOf,
    );
    const staticTop = computed.scores.find((score) => score.postId === "x-static-0");
    const videoTop = computed.scores.find((score) => score.postId === "x-video-0");
    expect(staticTop?.multiple).toBeCloseTo(6, 5);
    expect(videoTop?.multiple).toBeCloseTo(4, 5);
    expect(staticTop?.baselineId).toContain(":post:image:");
    expect(videoTop?.baselineId).toContain(":post:video:");
    expect(computed.baselines.size).toBe(2);
    expect(
      computed.scores
        .filter((score) => score.postId.startsWith("x-repost"))
        .every((score) => score.baselineId === null && score.multiple === null),
    ).toBe(true);
  });
});
