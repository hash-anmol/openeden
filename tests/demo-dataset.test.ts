import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildDemoDatasetItems } from "@/lib/scraping/demo-dataset";
import { youtubeAdapter } from "@/lib/adapters/youtube";
import { DemoModeBanner } from "@/components/DemoModeBanner";

function isSafeImageUrl(value: unknown): boolean {
  if (typeof value !== "string" || !value.trim()) return false;
  if (/youtube\.com\/watch\?v=|youtu\.be\//i.test(value)) return false;
  return value.startsWith("data:image/svg+xml") || /^https?:\/\//i.test(value) || value.startsWith("/");
}

describe("demo dataset YouTube placeholders", () => {
  it("gives every mock YouTube item valid local thumbnail and avatar placeholders", () => {
    const items = buildDemoDatasetItems({
      platform: "youtube",
      actor: "streamers/youtube-channel-scraper",
      runId: "demo-run-test",
      now: new Date("2026-12-24T06:00:00.000Z"),
      targets: [
        {
          configId: "tc-1",
          accountId: "acc-1",
          creatorId: "cr-1",
          platform: "youtube",
          handle: "newcreator",
          name: "New Creator",
          bio: null,
          avatarUrl: null,
          followers: 0,
          medianViews: null,
          maxItems: 10,
        },
      ],
    });

    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(isSafeImageUrl(item.thumbnailUrl), String(item.thumbnailUrl)).toBe(true);
      expect(isSafeImageUrl(item.channelAvatar), String(item.channelAvatar)).toBe(true);
      expect(String(item.thumbnailUrl)).toMatch(/^data:image\/svg\+xml/);
      expect(String(item.channelAvatar)).toMatch(/^data:image\/svg\+xml/);
    }
  });
});

describe("YouTube adapter thumbnail guard", () => {
  const context = {
    platform: "youtube" as const,
    actor: "streamers/youtube-channel-scraper",
    workspaceId: "ws-test",
    asOf: new Date("2026-12-24T00:00:00.000Z"),
  };

  function rawItem(thumbnailUrl: unknown) {
    return {
      id: "video12345",
      title: "A valid video",
      description: "Description",
      channelName: "Channel",
      channelUsername: "channel",
      channelUrl: "https://www.youtube.com/@channel",
      publishDate: "2026-12-23T00:00:00.000Z",
      url: "https://www.youtube.com/watch?v=video12345",
      viewCount: 100,
      thumbnailUrl,
      type: "video",
    };
  }

  it("never uses a YouTube watch-page or youtu.be URL as a media image source", () => {
    for (const bad of [
      "https://www.youtube.com/watch?v=video12345",
      "https://youtu.be/video12345",
      "https://youtube.com/shorts/video12345",
    ]) {
      const normalized = youtubeAdapter.normalizeDatasetItem(rawItem(bad), context);
      expect(normalized, bad).not.toBeNull();
      if (!normalized) continue;
      expect(normalized.post.media?.src).toBe(
        "https://i.ytimg.com/vi/video12345/hqdefault.jpg",
      );
      expect(normalized.post.thumbnailUrl).toBe(
        "https://i.ytimg.com/vi/video12345/hqdefault.jpg",
      );
      for (const item of normalized.post.media?.items ?? []) {
        expect(item.src).not.toMatch(/watch\?v=|youtu\.be\//);
        expect(item.thumbnailUrl ?? "").not.toMatch(/watch\?v=|youtu\.be\//);
      }
    }
  });

  it("still uses real image CDN thumbnails", () => {
    const normalized = youtubeAdapter.normalizeDatasetItem(
      rawItem("https://i.ytimg.com/vi/video12345/hqdefault.jpg"),
      context,
    );
    expect(normalized?.post.media?.src).toBe("https://i.ytimg.com/vi/video12345/hqdefault.jpg");
    expect(normalized?.post.media?.thumbnailUrl).toBe(
      "https://i.ytimg.com/vi/video12345/hqdefault.jpg",
    );
  });
});

describe("Demo mode banner", () => {
  it("renders the persistent demo-mode message with a live-mode settings link", () => {
    const html = renderToStaticMarkup(createElement(DemoModeBanner, { demoMode: true }));
    expect(html).toContain("Demo Mode — simulated posts (no live scraping)");
    expect(html).toContain("/settings#set-account");
    expect(html).toContain("Switch to Live Mode");
    expect(html).toContain('id="demo-mode-banner"');
  });

  it("renders nothing when demo mode is off", () => {
    const html = renderToStaticMarkup(createElement(DemoModeBanner, { demoMode: false }));
    expect(html).toBe("");
  });
});
