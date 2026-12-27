import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { youtubeAdapter } from "@/lib/adapters/youtube";
import {
  extractYouTubeVideoId,
  formatVideoDuration,
  formatYouTubeDisplayUrl,
  isYouTubeShort,
  resolveYouTubeThumbnail,
  resolveYouTubeThumbnailUrl,
  sanitizeYouTubeImageUrl,
  YOUTUBE_PLACEHOLDER_THUMBNAIL,
  youTubeEmbedUrl,
} from "@/lib/youtube/video";
import { formatPostDisplayUrl, platformTooltip } from "@/lib/discover/format";
import {
  buildAgentReference,
  buildTranscriptFilename,
  buildTranscriptMarkdown,
  fetchTranscriptRequest,
  formatTranscriptTimestamp,
  INITIAL_TRANSCRIPT_STATE,
  parseTranscriptErrorBody,
  searchTranscript,
  splitTranscriptHighlights,
  transcriptReducer,
  type TranscriptFetchResult,
  type TranscriptPanelState,
} from "@/lib/discover/transcript";
import { TranscriptPanelView } from "@/components/discover/TranscriptPanel";
import { YouTubeVideoCard } from "@/components/discover/YouTubeVideoCard";
import { PostDetailModal } from "@/components/discover/PostDetailModal";
import { DEFAULT_RULES } from "@/lib/scoring";

const VIDEO_ID = "dQw4w9WgXcQ";
const HQ_THUMB = `https://i.ytimg.com/vi/${VIDEO_ID}/hqdefault.jpg`;

describe("YouTube thumbnail fallback resolver", () => {
  it("keeps a valid thumbnail URL", () => {
    const resolved = resolveYouTubeThumbnail({
      videoId: VIDEO_ID,
      thumbnailUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
    });
    expect(resolved.src).toBe(HQ_THUMB);
    expect(resolved.isPlaceholder).toBe(false);
    expect(resolved.videoId).toBe(VIDEO_ID);
  });

  it("accepts non-YouTube image thumbnails that are valid URLs", () => {
    expect(
      resolveYouTubeThumbnailUrl({
        videoId: VIDEO_ID,
        thumbnailUrl: "https://cdn.example.com/thumbs/video.jpg",
      }),
    ).toBe("https://cdn.example.com/thumbs/video.jpg");
  });

  it("falls back to i.ytimg.com hqdefault when thumbnail is missing", () => {
    expect(resolveYouTubeThumbnailUrl({ videoId: VIDEO_ID, thumbnailUrl: null })).toBe(HQ_THUMB);
    expect(
      resolveYouTubeThumbnailUrl({
        thumbnailUrl: undefined,
        url: `https://www.youtube.com/watch?v=${VIDEO_ID}&t=30s`,
      }),
    ).toBe(HQ_THUMB);
  });

  it("rejects YouTube watch page URLs and HTML values as image src", () => {
    expect(sanitizeYouTubeImageUrl(`https://www.youtube.com/watch?v=${VIDEO_ID}`)).toBeNull();
    expect(sanitizeYouTubeImageUrl(`https://youtu.be/${VIDEO_ID}`)).toBeNull();
    expect(sanitizeYouTubeImageUrl("<html><body>watch?v=abc</body></html>")).toBeNull();
    expect(sanitizeYouTubeImageUrl("javascript:alert(1)")).toBeNull();
    const resolved = resolveYouTubeThumbnail({
      videoId: VIDEO_ID,
      thumbnailUrl: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
    });
    expect(resolved.src).toBe(HQ_THUMB);
    expect(resolved.src).not.toContain("/watch");
  });

  it("returns the clean SVG placeholder for unknown URLs with no video id", () => {
    const resolved = resolveYouTubeThumbnail({
      thumbnailUrl: "https://www.youtube.com/watch?v=not-a-video",
      url: null,
    });
    expect(resolved.isPlaceholder).toBe(true);
    expect(resolved.src).toBe(YOUTUBE_PLACEHOLDER_THUMBNAIL);
    expect(resolved.src.startsWith("data:image/svg+xml")).toBe(true);
  });

  it("extracts video ids from all common YouTube URL shapes", () => {
    expect(extractYouTubeVideoId(`https://www.youtube.com/watch?v=${VIDEO_ID}`)).toBe(VIDEO_ID);
    expect(extractYouTubeVideoId(`https://youtu.be/${VIDEO_ID}?si=abc`)).toBe(VIDEO_ID);
    expect(extractYouTubeVideoId("https://www.youtube.com/shorts/shortsAb12")).toBe("shortsAb12");
    expect(extractYouTubeVideoId(`https://www.youtube.com/embed/${VIDEO_ID}`)).toBe(VIDEO_ID);
    expect(extractYouTubeVideoId(`https://www.youtube.com/live/${VIDEO_ID}`)).toBe(VIDEO_ID);
    expect(extractYouTubeVideoId(VIDEO_ID)).toBe(VIDEO_ID);
    expect(extractYouTubeVideoId("https://example.com/not-youtube")).toBeNull();
  });

  it("builds a no-cookie embed URL without autoplay", () => {
    expect(youTubeEmbedUrl(`https://www.youtube.com/watch?v=${VIDEO_ID}`)).toBe(
      `https://www.youtube-nocookie.com/embed/${VIDEO_ID}?rel=0`,
    );
    expect(youTubeEmbedUrl("not a video")).toBeNull();
  });

  it("never assigns watch URLs to media.src during YouTube adapter normalization", () => {
    const normalized = youtubeAdapter.normalizeDatasetItem(
      {
        id: VIDEO_ID,
        title: "Adapter thumbnail guard",
        channelName: "Test Channel",
        channelUsername: "test_channel",
        channelUrl: "https://youtube.com/@test_channel",
        date: "2026-12-20T00:00:00.000Z",
        url: `https://youtube.com/watch?v=${VIDEO_ID}`,
        viewCount: 1200,
        thumbnailUrl: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
      },
      {
        platform: "youtube",
        actor: "test-actor",
        workspaceId: "ws-test",
        asOf: new Date("2026-12-24T00:00:00.000Z"),
      },
    );
    expect(normalized).not.toBeNull();
    expect(normalized?.post.media?.src).toBe(HQ_THUMB);
    expect(normalized?.post.thumbnailUrl).toBe(HQ_THUMB);
    expect(normalized?.post.media?.items[0].src).toBe(HQ_THUMB);
  });
});

describe("Shorts detection and duration formatting", () => {
  it("detects Shorts from reel kind or /shorts/ URLs", () => {
    expect(isYouTubeShort({ kind: "reel" })).toBe(true);
    expect(
      isYouTubeShort({ kind: "post", url: "https://www.youtube.com/shorts/shortsAb12" }),
    ).toBe(true);
    expect(isYouTubeShort({ kind: "post", mediaKind: "short" })).toBe(true);
    expect(isYouTubeShort({ kind: "post", title: "A clip #shorts" })).toBe(true);
    expect(
      isYouTubeShort({ kind: "post", url: `https://www.youtube.com/watch?v=${VIDEO_ID}` }),
    ).toBe(false);
  });

  it("formats durations in seconds, minutes and hours", () => {
    expect(formatVideoDuration(65)).toBe("1:05");
    expect(formatVideoDuration(59)).toBe("0:59");
    expect(formatVideoDuration(3725)).toBe("1:02:05");
    expect(formatVideoDuration(3600)).toBe("1:00:00");
    expect(formatVideoDuration(0)).toBe("0:00");
    expect(formatVideoDuration("12:04")).toBe("12:04");
  });

  it("returns null for missing or invalid durations", () => {
    expect(formatVideoDuration(null)).toBeNull();
    expect(formatVideoDuration(undefined)).toBeNull();
    expect(formatVideoDuration(Number.NaN)).toBeNull();
    expect(formatVideoDuration(-5)).toBeNull();
    expect(formatVideoDuration("")).toBeNull();
  });
});

describe("display URL formatting and platform tooltips", () => {
  it("formats YouTube URLs cleanly", () => {
    expect(formatPostDisplayUrl(`https://www.youtube.com/watch?v=${VIDEO_ID}`, "youtube")).toBe(
      `youtu.be/${VIDEO_ID}`,
    );
    expect(
      formatPostDisplayUrl("https://www.youtube.com/shorts/shortsAb12", "youtube"),
    ).toBe("youtu.be/shortsAb12");
    expect(formatPostDisplayUrl("https://youtube.com/@Apify/videos", "youtube")).toBe(
      "youtube.com/@Apify/videos",
    );
    expect(formatPostDisplayUrl(`https://youtu.be/${VIDEO_ID}`)).toBe(`youtu.be/${VIDEO_ID}`);
    expect(formatYouTubeDisplayUrl(null)).toBeNull();
  });

  it("normalizes X/Twitter and strips hosts for other platforms", () => {
    expect(formatPostDisplayUrl("https://twitter.com/creator/status/123", "x")).toBe(
      "x.com/creator/status/123",
    );
    expect(formatPostDisplayUrl("https://www.x.com/creator/status/123", "x")).toBe(
      "x.com/creator/status/123",
    );
    expect(formatPostDisplayUrl("https://www.linkedin.com/posts/abc", "linkedin")).toBe(
      "linkedin.com/posts/abc",
    );
    expect(formatPostDisplayUrl(null, "x")).toBeNull();
  });

  it("returns accurate platform tooltip labels", () => {
    expect(platformTooltip("youtube")).toBe("YouTube");
    expect(platformTooltip("x")).toBe("X (Twitter)");
    expect(platformTooltip("instagram")).toBe("Instagram");
    expect(platformTooltip("linkedin")).toBe("LinkedIn");
    expect(platformTooltip("substack")).toBe("Substack");
  });
});

describe("YouTube card component rendering", () => {
  const basePost = {
    id: "post-yt-1",
    platformPostId: VIDEO_ID,
    url: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
    kind: "post",
    text: "This is a long multi-paragraph description that should stay off feed cards.",
    title: "Build a repeatable YouTube system",
    thumbnailUrl: null,
    durationSeconds: 65,
    mediaKind: "video",
    postedAt: "2026-12-20T00:00:00.000Z",
    views: 12000,
    likes: 340,
    replies: 22,
    multiple: 3.2,
    percentile: 0.9995,
  };
  const creator = {
    name: "Creator Studio",
    handle: "creatorstudio",
    avatarUrl: null,
    verified: true,
    type: "Founder",
    followers: 2500,
  };

  it("renders long-form thumbnail, title, duration pill and hides raw description", () => {
    const html = renderToStaticMarkup(
      createElement(YouTubeVideoCard, {
        post: basePost,
        creator,
        asOfISO: "2026-12-24T00:00:00.000Z",
        showPlatform: true,
      }),
    );
    expect(html).toContain(`src="${HQ_THUMB}"`);
    expect(html).toContain("Build a repeatable YouTube system");
    expect(html).toContain("duration-pill");
    expect(html).toContain("1:05");
    expect(html).toContain("yt-thumb");
    expect(html).not.toContain("is-short");
    expect(html).not.toContain("multi-paragraph description");
    expect(html).toContain("3.2×");
    expect(html).toContain("Top 0.1%");
    expect(html).toContain('title="YouTube"');
    expect(html).not.toContain("X (Twitter)");
  });

  it("renders a distinct Short badge and vertical card for Shorts", () => {
    const html = renderToStaticMarkup(
      createElement(YouTubeVideoCard, {
        post: {
          ...basePost,
          id: "post-short-1",
          platformPostId: "shortsAb12",
          url: "https://www.youtube.com/shorts/shortsAb12",
          kind: "reel",
          mediaKind: "short",
          title: "A 42 second Short",
          thumbnailUrl: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
          durationSeconds: 42,
        },
        creator,
        asOfISO: "2026-12-24T00:00:00.000Z",
      }),
    );
    expect(html).toContain("is-short");
    expect(html).toContain("short-pill");
    expect(html).toContain(">Short<");
    expect(html).toContain("0:42");
    expect(html).toContain('src="https://i.ytimg.com/vi/shortsAb12/hqdefault.jpg"');
    expect(html).not.toContain(`watch?v=${VIDEO_ID}"`);
  });
});

describe("YouTube detail modal rendering", () => {
  it("renders a lazy click-to-load poster, collapsible description, transcript idle panel and agent reference action", () => {
    const html = renderToStaticMarkup(
      createElement(PostDetailModal, {
        detail: {
          id: "post-yt-detail-1",
          platformPostId: VIDEO_ID,
          url: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
          platform: "youtube",
          kind: "post",
          title: "Modal video title",
          thumbnailUrl: "https://www.youtube.com/watch?v=bad",
          durationSeconds: 125,
          mediaKind: "video",
          text: "Long description body for the detail modal.",
          postedAt: "2026-12-20T00:00:00.000Z",
          media: {
            type: "video",
            src: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
          },
          views: 50000,
          likes: 1200,
          replies: 30,
          reposts: null,
          quotes: null,
          bookmarks: null,
          shares: null,
          saves: null,
          multiple: 4.5,
          percentile: 0.9995,
          eligible: true,
          saved: false,
          tags: [],
          creator: {
            id: "creator-1",
            name: "Creator Studio",
            handle: "creatorstudio",
            avatarUrl: null,
            type: "Founder",
            followers: 2500,
            verified: true,
            medianViews: 11000,
            tags: [],
          },
          origin: "local",
          baseline: {
            median: 11000,
            sampleSize: 24,
            nonNullSamples: 24,
            windowDays: 30,
            methodVersion: "v1",
            metric: "views",
          },
        },
        meta: {
          asOfISO: "2026-12-24T00:00:00.000Z",
          snapshotISO: "2026-12-23T00:00:00.000Z",
          snapshotLabel: "23 Dec 2026",
          trackedCreators: 1,
          totalPosts: 10,
          breakoutX: 5,
          rules: DEFAULT_RULES,
        },
        rules: DEFAULT_RULES,
        savedIds: new Set<string>(),
        savingIds: new Set<string>(),
        onClose: () => undefined,
        onToggleSaved: async () => true,
        onSavedIdsLoaded: () => undefined,
        onToast: () => undefined,
      }),
    );
    expect(html).not.toContain("<iframe");
    expect(html).toContain('id="pd-load-embed"');
    expect(html).toContain('src="https://i.ytimg.com/vi/');
    expect(html).toContain("Modal video title");
    expect(html).toContain("youtu.be/");
    expect(html).toContain("<details");
    expect(html).toContain("Video description");
    expect(html).toContain("Long description body for the detail modal.");
    expect(html).toContain('id="pd-transcript"');
    expect(html).toContain("Fetch transcript");
    expect(html).toContain('id="pd-copy-agent-ref"');
    expect(html).toContain("Copy Agent Reference");
  });
});

describe("transcript helpers and fetch contract", () => {
  const samplePayload: TranscriptFetchResult = {
    cached: true,
    demo: false,
    transcript: {
      postId: "post-yt-1",
      source: "youtube_captions",
      language: "en",
      fullText: "Hello world. Build systems that scale. Hello again.",
      segments: [
        { startMs: 0, durationMs: 2000, text: "Hello world." },
        { startMs: 65000, durationMs: 3000, text: "Build systems that scale." },
        { startMs: 3725000, durationMs: 4000, text: "Hello again." },
      ],
      fetchedAt: "2026-12-24T00:00:00.000Z",
      costUsd: 0,
      error: null,
    },
  };

  it("posts to /api/posts/[id]/transcript and returns the cached transcript payload", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify(samplePayload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ) as unknown as typeof fetch;
    const result = await fetchTranscriptRequest("post-yt-1", fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith("/api/posts/post-yt-1/transcript", {
      method: "POST",
      headers: { Accept: "application/json" },
    });
    expect(result).toEqual(samplePayload);
  });

  it("surfaces API errors and handles network failures", async () => {
    const errorFetch = vi.fn(async () =>
      new Response(JSON.stringify({ error: "No captions available.", code: "TRANSCRIPT_NOT_FOUND" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }),
    ) as unknown as typeof fetch;
    await expect(fetchTranscriptRequest("post-yt-1", errorFetch)).rejects.toThrow(
      "No captions available.",
    );
    expect(parseTranscriptErrorBody(402, {})).toBe("Transcript budget cap reached.");
    const networkFetch = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    await expect(fetchTranscriptRequest("post-yt-1", networkFetch)).rejects.toThrow(
      "Could not reach the transcript service.",
    );
  });

  it("reduces idle -> loading -> loaded -> error transitions", () => {
    let state = INITIAL_TRANSCRIPT_STATE;
    expect(state.status).toBe("idle");
    state = transcriptReducer(state, { type: "fetch_start" });
    expect(state.status).toBe("loading");
    state = transcriptReducer(state, { type: "fetch_success", payload: samplePayload });
    expect(state.status).toBe("loaded");
    expect(state.data).toEqual(samplePayload);
    state = transcriptReducer(state, { type: "set_mode", mode: "timestamps" });
    state = transcriptReducer(state, { type: "set_query", query: "hello" });
    expect(state.viewMode).toBe("timestamps");
    expect(state.query).toBe("hello");
    state = transcriptReducer(state, { type: "fetch_error", error: "Boom" });
    expect(state.status).toBe("error");
    expect(state.data).toBeNull();
    expect(state.error).toBe("Boom");
    state = transcriptReducer(state, { type: "reset" });
    expect(state).toEqual(INITIAL_TRANSCRIPT_STATE);
  });

  it("filters segments, counts matches and highlights search hits", () => {
    const result = searchTranscript(samplePayload.transcript, "hello");
    expect(result.hasQuery).toBe(true);
    expect(result.segmentMatchCount).toBe(2);
    expect(result.segments).toHaveLength(2);
    expect(result.segments.map((segment) => segment.text)).toEqual([
      "Hello world.",
      "Hello again.",
    ]);
    expect(result.plainMatchCount).toBe(2);
    expect(formatTranscriptTimestamp(65000)).toBe("1:05");
    expect(formatTranscriptTimestamp(3725000)).toBe("1:02:05");
    const parts = splitTranscriptHighlights("Hello world, hello.", "hello");
    expect(parts.filter((part) => part.match).map((part) => part.text)).toEqual([
      "Hello",
      "hello",
    ]);
    expect(splitTranscriptHighlights("no hits", "")).toEqual([{ text: "no hits", match: false }]);
  });

  it("builds Markdown exports and filenames in plain and timestamp modes", () => {
    const plain = buildTranscriptMarkdown({
      postId: "post-yt-1",
      title: "Build a repeatable YouTube system",
      url: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
      transcript: samplePayload.transcript,
      viewMode: "plain",
    });
    expect(plain).toContain("# Build a repeatable YouTube system");
    expect(plain).toContain("- Post ID: post-yt-1");
    expect(plain).toContain(`- URL: https://www.youtube.com/watch?v=${VIDEO_ID}`);
    expect(plain).toContain(samplePayload.transcript.fullText);
    const timestamps = buildTranscriptMarkdown({
      postId: "post-yt-1",
      title: "Build a repeatable YouTube system",
      transcript: samplePayload.transcript,
      viewMode: "timestamps",
    });
    expect(timestamps).toContain("[1:05] Build systems that scale.");
    expect(timestamps).toContain("[1:02:05] Hello again.");
    expect(buildTranscriptFilename("Build a repeatable YouTube system!", "post-yt-1")).toBe(
      "build-a-repeatable-youtube-system.md",
    );
    expect(buildTranscriptFilename(null, "post-yt-1")).toBe("post-yt-1.md");
  });

  it("formats the Copy Agent Reference payload with canonical URL and postId", () => {
    const reference = buildAgentReference({
      postId: "post-yt-1",
      url: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
      platform: "youtube",
      title: "Build a repeatable YouTube system",
      creatorHandle: "@creatorstudio",
    });
    expect(reference).toBe(
      [
        "postId: post-yt-1",
        `url: https://www.youtube.com/watch?v=${VIDEO_ID}`,
        "platform: youtube",
        "title: Build a repeatable YouTube system",
        "creator: @creatorstudio",
      ].join("\n"),
    );
    expect(buildAgentReference({ postId: "p", url: null })).toBe("postId: p\nurl: ");
  });
});

describe("Transcript panel rendering states", () => {
  const payload: TranscriptFetchResult = {
    cached: true,
    demo: false,
    transcript: {
      postId: "post-yt-1",
      source: "youtube_captions",
      language: "en",
      fullText: "Hello world. Build systems that scale. Hello again.",
      segments: [
        { startMs: 0, durationMs: 2000, text: "Hello world." },
        { startMs: 65000, durationMs: 3000, text: "Build systems that scale." },
        { startMs: 3725000, durationMs: 4000, text: "Hello again." },
      ],
      fetchedAt: "2026-12-24T00:00:00.000Z",
      costUsd: 0,
      error: null,
    },
  };

  function render(state: TranscriptPanelState, copied = false): string {
    return renderToStaticMarkup(
      createElement(TranscriptPanelView, {
        state,
        onFetch: () => undefined,
        onModeChange: () => undefined,
        onQueryChange: () => undefined,
        onCopy: () => undefined,
        onDownload: () => undefined,
        copied,
      }),
    );
  }

  it("renders the idle state with a fetch button", () => {
    const html = render(INITIAL_TRANSCRIPT_STATE);
    expect(html).toContain("Not fetched");
    expect(html).toContain("Fetch transcript");
    expect(html).toContain('id="pd-transcript-fetch"');
    expect(html).not.toContain('id="pd-transcript-loading"');
  });

  it("renders the loading state", () => {
    const state = transcriptReducer(INITIAL_TRANSCRIPT_STATE, { type: "fetch_start" });
    const html = render(state);
    expect(html).toContain("Loading");
    expect(html).toContain("Fetching transcript");
    expect(html).toContain('id="pd-transcript-loading"');
    expect(html).not.toContain('id="pd-transcript-fetch"');
  });

  it("renders the error state with retry", () => {
    const state = transcriptReducer(INITIAL_TRANSCRIPT_STATE, {
      type: "fetch_error",
      error: "No captions available.",
    });
    const html = render(state);
    expect(html).toContain("Error");
    expect(html).toContain("No captions available.");
    expect(html).toContain('id="pd-transcript-retry"');
    expect(html).toContain("Retry");
    expect(html).toContain('role="alert"');
  });

  it("renders cached plain transcript with controls and copy feedback", () => {
    const state = transcriptReducer(INITIAL_TRANSCRIPT_STATE, {
      type: "fetch_success",
      payload,
    });
    const html = render(state, true);
    expect(html).toContain("Cached");
    expect(html).toContain("Plain");
    expect(html).toContain("Timestamps");
    expect(html).toContain("Hello world. Build systems that scale. Hello again.");
    expect(html).toContain('id="pd-transcript-plain-text"');
    expect(html).toContain("3 segments");
    expect(html).toContain("Copied");
    expect(html).toContain('id="pd-transcript-download"');
    expect(html).toContain("Download .md");
  });

  it("renders timestamps mode with filtered, highlighted search results", () => {
    let state = transcriptReducer(INITIAL_TRANSCRIPT_STATE, {
      type: "fetch_success",
      payload,
    });
    state = transcriptReducer(state, { type: "set_mode", mode: "timestamps" });
    const fullHtml = render(state);
    expect(fullHtml).toContain("1:05");
    expect(fullHtml).toContain("1:02:05");
    expect(fullHtml).toContain("Build systems that scale.");
    expect(fullHtml).toContain('id="pd-transcript-segments"');

    state = transcriptReducer(state, { type: "set_query", query: "hello" });
    const filteredHtml = render(state);
    expect(filteredHtml).toContain("1:02:05");
    expect(filteredHtml).toContain("world.");
    expect(filteredHtml).toContain("again.");
    expect(filteredHtml).not.toContain("Build systems that scale.");
    expect(filteredHtml).toContain("2 matches");
    expect(filteredHtml).toContain('<mark class="tp-hit">Hello</mark>');
    expect(filteredHtml).toContain('id="pd-transcript-segments"');
  });
});
