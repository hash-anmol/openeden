import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  buildYouTubeRssUrls,
  fetchYouTubeAtomFeed,
  fetchYouTubeChannelRss,
  isAllowedYouTubeFeedUrl,
  parseYouTubeAtomFeed,
  sanitizeYouTubeThumbnailUrl,
  youtubeRssEntryToRaw,
  youtubeThumbnailCandidates,
  youtubeThumbnailUrl,
} from "@/lib/youtube/rss";
import { getAdapter } from "@/lib/adapters";

const FIXTURE_DIR = path.resolve(process.cwd(), "tests/fixtures/youtube");
function fixture(name: string): string {
  return fs.readFileSync(path.join(FIXTURE_DIR, name), "utf8");
}

function fetchResponse(body: string, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(body, {
    status: init.status ?? 200,
    headers: {
      "content-type": "application/atom+xml; charset=utf-8",
      ...(init.headers ?? {}),
    },
  });
}

const CHANNEL_ID = "UCdemo0000000000000001";

describe("YouTube RSS feed URLs and SSRF guards", () => {
  it("builds UULF long-form, UUSH Shorts and main channel feed URLs", () => {
    const urls = buildYouTubeRssUrls(CHANNEL_ID);
    expect(urls).toEqual({
      longForm: "https://www.youtube.com/feeds/videos.xml?playlist_id=UULFdemo0000000000000001",
      shorts: "https://www.youtube.com/feeds/videos.xml?playlist_id=UUSHdemo0000000000000001",
      main: `https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`,
    });
    expect(() => buildYouTubeRssUrls("not-a-channel")).toThrow(/valid YouTube channel id/);
  });

  it("only allows youtube.com RSS feed URLs without credentials or custom ports", () => {
    expect(isAllowedYouTubeFeedUrl(buildYouTubeRssUrls(CHANNEL_ID).longForm)).toBe(true);
    expect(isAllowedYouTubeFeedUrl(buildYouTubeRssUrls(CHANNEL_ID).main)).toBe(true);
    expect(isAllowedYouTubeFeedUrl("http://www.youtube.com/feeds/videos.xml?channel_id=" + CHANNEL_ID)).toBe(false);
    expect(isAllowedYouTubeFeedUrl("https://youtube.com.evil.test/feeds/videos.xml?channel_id=" + CHANNEL_ID)).toBe(false);
    expect(isAllowedYouTubeFeedUrl("https://user:pass@www.youtube.com/feeds/videos.xml?channel_id=" + CHANNEL_ID)).toBe(false);
    expect(isAllowedYouTubeFeedUrl("https://www.youtube.com:8443/feeds/videos.xml?channel_id=" + CHANNEL_ID)).toBe(false);
    expect(isAllowedYouTubeFeedUrl("https://www.youtube.com/feeds/videos.xml?channel_id=UCbad")).toBe(false);
  });
});

describe("YouTube Atom/RSS parsing fixtures", () => {
  it("parses a UULF long-form feed with entities, views, likes and derived thumbnails", () => {
    const entries = parseYouTubeAtomFeed(fixture("uulf-long.xml"), { feedKind: "long" });
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      videoId: "longVid0001",
      channelId: CHANNEL_ID,
      title: "Long-form strategy & systems",
      description: "Build a durable <discovery> pipeline.",
      publishedAt: "2026-12-22T10:00:00.000Z",
      url: "https://www.youtube.com/watch?v=longVid0001",
      views: 42000,
      likes: 1200,
      mediaKind: "video",
      feedKind: "long",
    });
    expect(entries[0].thumbnailUrl).toBe(youtubeThumbnailUrl("longVid0001", "hqdefault"));
    expect(entries[0].thumbnailCandidates).toEqual(youtubeThumbnailCandidates("longVid0001"));
    expect(entries[1].thumbnailUrl).toBe("https://i9.ytimg.com/vi/longVid0002/hqdefault.jpg");
    expect(entries[1].views).toBe(100);
    expect(entries[1].likes).toBeNull();
  });

  it("parses a UUSH Shorts feed as short media", () => {
    const entries = parseYouTubeAtomFeed(fixture("uush-shorts.xml"), { feedKind: "shorts" });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      videoId: "shortVid001",
      title: "Quick Short & tip",
      mediaKind: "short",
      views: 9000,
      likes: 450,
      feedKind: "shorts",
    });
    expect(entries[0].thumbnailUrl).toBe(youtubeThumbnailUrl("shortVid001", "hqdefault"));
  });

  it("detects Shorts links inside the main channel feed fallback", () => {
    const entries = parseYouTubeAtomFeed(fixture("main-feed.xml"), { feedKind: "main" });
    expect(entries.map((entry) => [entry.videoId, entry.mediaKind])).toEqual([
      ["mainVid0001", "video"],
      ["mainShort001", "short"],
    ]);
  });

  it("rejects bad XML and DOCTYPE/ENTITY declarations safely", () => {
    expect(parseYouTubeAtomFeed("<feed><entry><broken>", { feedKind: "long" })).toEqual([]);
    expect(parseYouTubeAtomFeed("not xml at all")).toEqual([]);
    expect(parseYouTubeAtomFeed(fixture("unsafe-doctype.xml"))).toEqual([]);
  });

  it("sanitizes feed thumbnails and never returns watch-page URLs", () => {
    expect(sanitizeYouTubeThumbnailUrl("https://www.youtube.com/watch?v=abc123")).toBeNull();
    expect(sanitizeYouTubeThumbnailUrl("https://evil.test/thumb.jpg")).toBeNull();
    expect(sanitizeYouTubeThumbnailUrl("https://i.ytimg.com/vi/abc123/hqdefault.jpg")).toBe(
      "https://i.ytimg.com/vi/abc123/hqdefault.jpg",
    );
    expect(sanitizeYouTubeThumbnailUrl("https://i9.ytimg.com/vi/abc123/hqdefault.jpg")).toBe(
      "https://i9.ytimg.com/vi/abc123/hqdefault.jpg",
    );
  });

  it("converts RSS entries into raw adapter input that normalizes title and description cleanly", () => {
    const [entry] = parseYouTubeAtomFeed(fixture("uulf-long.xml"), { feedKind: "long" });
    const raw = youtubeRssEntryToRaw(entry, {
      handle: "demo_channel",
      name: "Demo Channel",
      channelId: CHANNEL_ID,
    });
    const normalized = getAdapter("youtube").normalizeDatasetItem(raw, {
      platform: "youtube",
      actor: "streamers/youtube-channel-scraper",
      workspaceId: "ws-test",
      asOf: new Date("2026-12-24T00:00:00Z"),
    });
    expect(normalized).not.toBeNull();
    expect(normalized!.post).toMatchObject({
      platformPostId: "longVid0001",
      title: "Long-form strategy & systems",
      text: "Build a durable <discovery> pipeline.",
      mediaKind: "video",
      thumbnailUrl: "https://i.ytimg.com/vi/longVid0001/hqdefault.jpg",
    });
    expect(normalized!.post.text).not.toContain("Long-form strategy & systems");
  });
});

describe("YouTube RSS fetch safety and fallbacks", () => {
  it("refuses non-youtube feed URLs without calling fetch", async () => {
    const fetchImpl = vi.fn();
    const result = await fetchYouTubeAtomFeed({
      url: "https://evil.test/feeds/videos.xml?channel_id=" + CHANNEL_ID,
      feedKind: "long",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("SSRF_BLOCKED");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects unsafe XML and oversized responses", async () => {
    const unsafe = await fetchYouTubeAtomFeed({
      url: buildYouTubeRssUrls(CHANNEL_ID).longForm,
      feedKind: "long",
      fetchImpl: (async () => fetchResponse(fixture("unsafe-doctype.xml"))) as unknown as typeof fetch,
    });
    expect(unsafe.ok).toBe(false);
    if (!unsafe.ok) expect(unsafe.code).toBe("UNSAFE_XML");

    const tooLarge = await fetchYouTubeAtomFeed({
      url: buildYouTubeRssUrls(CHANNEL_ID).longForm,
      feedKind: "long",
      maxBytes: 2000,
      fetchImpl: (async () =>
        fetchResponse(fixture("uulf-long.xml"), {
          headers: { "content-length": "999999" },
        })) as unknown as typeof fetch,
    });
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) expect(tooLarge.code).toBe("RESPONSE_TOO_LARGE");
  });

  it("fetches UULF and UUSH feeds and falls back to the main channel feed when both fail", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(String(url));
      if (String(url).includes("playlist_id=UULF")) return fetchResponse(fixture("uulf-long.xml"));
      if (String(url).includes("playlist_id=UUSH")) return fetchResponse(fixture("uush-shorts.xml"));
      return fetchResponse("not found", { status: 404 });
    }) as unknown as typeof fetch;
    const combined = await fetchYouTubeChannelRss({ channelId: CHANNEL_ID, fetchImpl });
    expect(combined.ok).toBe(true);
    expect(combined.feeds).toEqual(["long", "shorts"]);
    expect(combined.entries.map((entry) => entry.videoId)).toEqual([
      "longVid0001",
      "longVid0002",
      "shortVid001",
    ]);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("playlist_id=UULF");
    expect(calls[1]).toContain("playlist_id=UUSH");

    const fallbackCalls: string[] = [];
    const fallbackFetch = (async (url: string) => {
      fallbackCalls.push(String(url));
      if (String(url).includes("channel_id=")) return fetchResponse(fixture("main-feed.xml"));
      return fetchResponse("unavailable", { status: 500 });
    }) as unknown as typeof fetch;
    const fallback = await fetchYouTubeChannelRss({
      channelId: CHANNEL_ID,
      fetchImpl: fallbackFetch,
    });
    expect(fallback.ok).toBe(true);
    expect(fallback.feeds).toEqual(["main"]);
    expect(fallback.entries.map((entry) => entry.videoId)).toEqual(["mainVid0001", "mainShort001"]);
    expect(fallbackCalls).toHaveLength(3);
    expect(fallbackCalls[2]).toBe(
      "https://www.youtube.com/feeds/videos.xml?channel_id=UCdemo0000000000000001",
    );
  });
});
