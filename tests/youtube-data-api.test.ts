import { describe, expect, it, vi } from "vitest";
import { parseDurationSeconds, parseIsoDurationToSeconds } from "@/lib/youtube/duration";
import {
  chunkYouTubeIds,
  fetchYouTubeChannelStats,
  fetchYouTubeVideoStats,
} from "@/lib/youtube/data-api";

describe("ISO-8601 YouTube duration parsing", () => {
  it("parses hours, minutes, seconds and day combinations", () => {
    expect(parseIsoDurationToSeconds("PT1H2M3S")).toBe(3723);
    expect(parseIsoDurationToSeconds("PT45S")).toBe(45);
    expect(parseIsoDurationToSeconds("PT2M")).toBe(120);
    expect(parseIsoDurationToSeconds("P1DT2H3M4S")).toBe(93784);
    expect(parseIsoDurationToSeconds("PT1.5S")).toBe(2);
    expect(parseIsoDurationToSeconds("P0D")).toBe(0);
  });

  it("rejects invalid or empty durations", () => {
    expect(parseIsoDurationToSeconds("")).toBeNull();
    expect(parseIsoDurationToSeconds("P")).toBeNull();
    expect(parseIsoDurationToSeconds("PT")).toBeNull();
    expect(parseIsoDurationToSeconds("45S")).toBeNull();
    expect(parseIsoDurationToSeconds("PT-5S")).toBeNull();
    expect(parseIsoDurationToSeconds(null)).toBeNull();
    expect(parseIsoDurationToSeconds(42)).toBeNull();
  });

  it("also accepts numeric seconds and colon timestamps from actors", () => {
    expect(parseDurationSeconds(755)).toBe(755);
    expect(parseDurationSeconds("313")).toBe(313);
    expect(parseDurationSeconds("5:13")).toBe(313);
    expect(parseDurationSeconds("1:02:03")).toBe(3723);
    expect(parseDurationSeconds("bad")).toBeNull();
    expect(parseDurationSeconds("1:99")).toBeNull();
  });
});

describe("YouTube Data API v3 batching", () => {
  it("splits and dedupes IDs into at most 50 per videos.list request", () => {
    const ids = Array.from({ length: 125 }, (_, index) => `vid${String(index).padStart(3, "0")}`);
    const chunks = chunkYouTubeIds([...ids, ids[0], ids[5], " "]);
    expect(chunks).toHaveLength(3);
    expect(chunks.map((chunk) => chunk.length)).toEqual([50, 50, 25]);
    expect(new Set(chunks.flat()).size).toBe(125);
  });

  it("batches videos.list enrichment across 3 quota units for 125 IDs", async () => {
    const requests: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      requests.push(String(url));
      const parsed = new URL(String(url));
      expect(parsed.pathname).toBe("/youtube/v3/videos");
      expect(parsed.searchParams.get("part")).toBe("snippet,statistics,contentDetails");
      expect(parsed.searchParams.get("key")).toBe("AIza-test-key");
      const batchIds = (parsed.searchParams.get("id") ?? "").split(",");
      expect(batchIds.length).toBeLessThanOrEqual(50);
      return new Response(
        JSON.stringify({
          items: batchIds.map((id, index) => ({
            id,
            snippet: {
              title: `Title ${id}`,
              description: `Description ${id}`,
              channelId: "UCdemo0000000000000001",
              publishedAt: "2026-12-22T10:00:00.000Z",
              thumbnails: { high: { url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` } },
            },
            statistics: {
              viewCount: String(index + 100),
              likeCount: String(index + 10),
              commentCount: "3",
            },
            contentDetails: { duration: index % 2 === 0 ? "PT1H2M3S" : "PT45S" },
          })),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const ids = Array.from({ length: 125 }, (_, index) => `vid${String(index).padStart(3, "0")}`);
    const result = await fetchYouTubeVideoStats({
      videoIds: [...ids, ids[1]],
      apiKey: "AIza-test-key",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(requests).toHaveLength(3);
    expect(result.batches).toBe(3);
    expect(result.quotaUnits).toBe(3);
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(Object.keys(result.items)).toHaveLength(125);
    expect(result.items.vid000).toMatchObject({
      title: "Title vid000",
      views: 100,
      likes: 10,
      comments: 3,
      durationSeconds: 3723,
      thumbnailUrl: "https://i.ytimg.com/vi/vid000/hqdefault.jpg",
    });
    expect(result.items.vid001.durationSeconds).toBe(45);
    for (const request of requests) {
      const batchIds = new URL(request).searchParams.get("id")?.split(",") ?? [];
      expect(batchIds.length).toBeLessThanOrEqual(50);
    }
  });

  it("rejects a missing key and surfaces API errors without throwing", async () => {
    const noKey = await fetchYouTubeVideoStats({ videoIds: ["abc"], apiKey: "  " });
    expect(noKey.ok).toBe(false);
    expect(noKey.errors[0]).toMatch(/not configured/i);

    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ error: { message: "quotaExceeded" } }), {
        status: 403,
        headers: { "content-type": "application/json" },
      }),
    );
    const failed = await fetchYouTubeVideoStats({
      videoIds: ["abc"],
      apiKey: "AIza-test-key",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(failed.ok).toBe(false);
    expect(failed.errors[0]).toMatch(/HTTP 403.*quotaExceeded/);
  });

  it("enriches channel subscribers in 50-ID batches", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      const parsed = new URL(String(url));
      expect(parsed.pathname).toBe("/youtube/v3/channels");
      const batchIds = (parsed.searchParams.get("id") ?? "").split(",");
      expect(batchIds.length).toBeLessThanOrEqual(50);
      return new Response(
        JSON.stringify({
          items: batchIds.map((id) => ({
            id,
            snippet: { title: `Channel ${id}` },
            statistics: { subscriberCount: "12345", viewCount: "999", videoCount: "42" },
          })),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const channelIds = Array.from(
      { length: 60 },
      (_, index) => `UC${String(index).padStart(22, "0")}`,
    );
    const result = await fetchYouTubeChannelStats({
      channelIds,
      apiKey: "AIza-test-key",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(result.batches).toBe(2);
    expect(result.items[channelIds[0]]).toMatchObject({
      subscribers: 12345,
      views: 999,
      videoCount: 42,
    });
  });
});
