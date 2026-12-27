import { describe, expect, it } from "vitest";
import {
  ADAPTERS,
  getAdapter,
  getActorSpec,
  listAdapters,
  resolveAdapter,
} from "@/lib/adapters";
import {
  DEFAULT_LIBRARY_CREATORS,
  getPlatformActor,
  isPlatformEnabled,
  PLATFORMS,
  PLATFORM_ORDER,
  type Platform,
} from "@/lib/adapters/registry";
import {
  cleanHandle,
  firstCount,
  handleFromTarget,
  parseDateValue,
  stripAt,
} from "@/lib/adapters/common";

const SINCE = new Date("2026-12-20T00:00:00.000Z");

describe("adapter registry contract", () => {
  it("exposes five platforms with exact approved actors, fallbacks, prices and units", () => {
    expect(PLATFORM_ORDER).toEqual(["x", "linkedin", "instagram", "youtube", "substack"]);
    expect(PLATFORMS.x).toMatchObject({
      name: "X (Twitter)",
      short: "X",
      actor: "altimis/scweet",
      fallback: "xquik/x-tweet-scraper",
      price: "$0.30",
      unit: "1,000 results",
      handleHint: "@handle or x.com/handle",
    });
    expect(PLATFORMS.linkedin).toMatchObject({
      name: "LinkedIn",
      short: "LinkedIn",
      actor: "harvestapi/linkedin-profile-posts",
      fallback: "supreme_coder/linkedin-post",
      price: "$2.00",
      unit: "1,000 posts",
      handleHint: "linkedin.com/in/… or company URL",
    });
    expect(PLATFORMS.instagram).toMatchObject({
      name: "Instagram",
      short: "Instagram",
      actor: "sones/instagram-posts-scraper-lowcost",
      fallback: "apify/instagram-post-scraper",
      price: "$0.30",
      unit: "1,000 posts",
      handleHint: "@handle or instagram.com/handle",
    });
    expect(PLATFORMS.youtube).toMatchObject({
      name: "YouTube",
      short: "YouTube",
      actor: "streamers/youtube-channel-scraper",
      fallback: "apidojo/youtube-scraper",
      price: "$1.00",
      unit: "1,000 videos",
      handleHint: "@handle or youtube.com/@handle",
    });
    expect(PLATFORMS.substack).toMatchObject({
      name: "Substack",
      short: "Substack",
      actor: "rss",
      fallback: "rss",
      price: "$0",
      unit: "Apify cost",
      handleHint: "publication.substack.com, substack.com/@handle or custom newsletter URL",
    });
    for (const key of PLATFORM_ORDER) {
      expect(PLATFORMS[key].note.length).toBeGreaterThan(10);
    }
  });

  it("resolves actor overrides from string or object workspace config", () => {
    expect(getPlatformActor("x")).toBe("altimis/scweet");
    expect(getPlatformActor("x", { x: "xquik/x-tweet-scraper" })).toBe("xquik/x-tweet-scraper");
    expect(getPlatformActor("youtube", { youtube: { actor: "apidojo/youtube-scraper" } })).toBe(
      "apidojo/youtube-scraper",
    );
    expect(getPlatformActor("linkedin", null)).toBe("harvestapi/linkedin-profile-posts");
    expect(isPlatformEnabled("instagram")).toBe(true);
    expect(isPlatformEnabled("instagram", { instagram: { enabled: false } })).toBe(false);
    expect(isPlatformEnabled("instagram", { instagram: { enabled: true, actor: "x" } })).toBe(true);
  });

  it("includes six demo library creators", () => {
    expect(DEFAULT_LIBRARY_CREATORS).toHaveLength(6);
    expect(DEFAULT_LIBRARY_CREATORS.find((c) => c.id === "lib-1")?.name).toBe("Maya Chen");
    expect(DEFAULT_LIBRARY_CREATORS.map((c) => c.platform)).toEqual([
      "linkedin",
      "instagram",
      "youtube",
      "x",
      "linkedin",
      "instagram",
    ]);
  });
});

describe("adapter metadata and actor specs", () => {
  const fallbackPrices: Record<Platform, string> = {
    x: "$0.15",
    linkedin: "$2.00",
    instagram: "$2.30",
    youtube: "$0.50",
    substack: "$0",
  };

  it("exposes PLATFORMS metadata plus primary/fallback actor specs", () => {
    for (const platform of PLATFORM_ORDER) {
      const adapter = ADAPTERS[platform];
      const metadata = PLATFORMS[platform];
      expect(adapter.platform).toBe(platform);
      expect(adapter.metadata).toBe(metadata);
      if (platform === "substack") {
        expect(adapter.actors.primary).toMatchObject({
          slug: metadata.actor,
          label: "Free RSS",
          priceNote: metadata.note,
          price: metadata.price,
          unit: metadata.unit,
        });
        expect(adapter.actors.fallback).toMatchObject({
          slug: metadata.fallback,
          label: "Free RSS",
          price: "$0",
          unit: metadata.unit,
        });
      } else {
        expect(adapter.actors.primary).toMatchObject({
          slug: metadata.actor,
          label: "Recommended",
          priceNote: metadata.note,
          price: metadata.price,
          unit: metadata.unit,
        });
        expect(adapter.actors.fallback).toMatchObject({
          slug: metadata.fallback,
          label: "Fallback",
          price: fallbackPrices[platform],
          unit: metadata.unit,
        });
      }
      expect(adapter.actors.fallback.priceNote.length).toBeGreaterThan(20);
      expect(metadata.handleHint.length).toBeGreaterThan(3);
      if (platform === "linkedin") {
        expect(adapter.actors.primary.costNotes?.join(" ")).toContain("$0.001");
        expect(adapter.actors.primary.costNotes?.join(" ")).toContain("$0.002");
      }
    }
  });

  it("lists all adapters with their metadata and actor options", () => {
    const listed = listAdapters();
    expect(listed.map((a) => a.platform)).toEqual(PLATFORM_ORDER);
    const x = listed.find((a) => a.platform === "x");
    expect(x?.actor).toBe("altimis/scweet");
    expect(x?.fallback).toBe("xquik/x-tweet-scraper");
    expect(x?.actors.primary.slug).toBe("altimis/scweet");
  });

  it("drives adapter and actor selection from resolveAdapter", () => {
    for (const platform of PLATFORM_ORDER) {
      const metadata = PLATFORMS[platform];
      const primary = resolveAdapter(platform);
      expect(primary.adapter).toBe(ADAPTERS[platform]);
      expect(primary.actor).toBe(metadata.actor);
      expect(primary.isFallback).toBe(false);
      expect(primary.metadata).toBe(metadata);

      const explicitPrimary = resolveAdapter(platform, metadata.actor);
      expect(explicitPrimary.isFallback).toBe(false);

      const fallback = resolveAdapter(platform, metadata.fallback);
      expect(fallback.actor).toBe(metadata.fallback);
      expect(fallback.isFallback).toBe(metadata.fallback !== metadata.actor);

      const blank = resolveAdapter(platform, "   ");
      expect(blank.actor).toBe(metadata.actor);
      expect(blank.isFallback).toBe(false);

      const custom = resolveAdapter(platform, "someone/custom-actor");
      expect(custom.actor).toBe("someone/custom-actor");
      expect(custom.isFallback).toBe(false);

      expect(getActorSpec(platform).slug).toBe(metadata.actor);
      expect(getActorSpec(platform, metadata.fallback).slug).toBe(metadata.fallback);
    }
    expect(getAdapter("LINKEDIN")).toBe(ADAPTERS.linkedin);
    expect(getAdapter("unknown-platform")).toBe(ADAPTERS.x);
  });
});

describe("adapter buildInput", () => {
  it("builds actor-appropriate X inputs for primary and fallback", () => {
    const x = ADAPTERS.x;
    const targets = ["@alice", "https://x.com/bob/status/123", "alice", "  "];
    expect(
      x.buildInput(targets, 200, SINCE, x.actors.primary.slug),
    ).toEqual({
      scrape: "tweets",
      urls: ["https://x.com/alice", "https://x.com/bob"],
      max_items: 400,
      tweet_type: "all",
      search_sort: "Latest",
      since: "2026-12-20T00:00:00.000Z",
    });
    expect(
      x.buildInput(targets, 200, SINCE, x.actors.fallback.slug),
    ).toEqual({
      twitterHandles: ["alice", "bob"],
      maxItems: 400,
      maxItemsPerTarget: 200,
      since: "2026-12-20T00:00:00.000Z",
    });
    const minimum = x.buildInput(["@solo"], 25, undefined);
    expect(minimum).toEqual({
      scrape: "tweets",
      urls: ["https://x.com/solo"],
      max_items: 25,
      tweet_type: "all",
      search_sort: "Latest",
    });
    expect(x.buildInput(["@solo"], 15, undefined).max_items).toBe(15);
    expect(minimum).not.toHaveProperty("since");
    expect(x.buildInput(["@solo"], 25, undefined, x.actors.fallback.slug)).toEqual({
      twitterHandles: ["solo"],
      maxItems: 25,
      maxItemsPerTarget: 25,
    });
    expect(x.buildInput([], 200, SINCE)).toMatchObject({
      urls: [],
      max_items: 200,
    });
  });

  it("builds actor-appropriate LinkedIn inputs for primary and fallback", () => {
    const linkedin = ADAPTERS.linkedin;
    const targets = [
      "maya-chen-gtm",
      "https://www.linkedin.com/in/priya-nair-ai/",
      "https://www.linkedin.com/company/acme/",
      "maya-chen-gtm",
    ];
    const urls = [
      "https://www.linkedin.com/in/maya-chen-gtm/",
      "https://www.linkedin.com/in/priya-nair-ai/",
      "https://www.linkedin.com/company/acme/",
    ];
    expect(linkedin.buildInput(targets, 120, SINCE, linkedin.metadata.actor)).toEqual({
      targetUrls: urls,
      maxPosts: 120,
      scrapeReactions: false,
      scrapeComments: false,
      includeQuotePosts: true,
      includeReposts: true,
      postedLimitDate: "2026-12-20T00:00:00.000Z",
    });
    expect(linkedin.buildInput(targets, 120, SINCE, linkedin.metadata.fallback)).toEqual({
      urls,
      limitPerSource: 120,
      deepScrape: true,
      rawData: false,
      fetchDocumentDetails: false,
      scrapeUntil: "2026-12-20T00:00:00.000Z",
    });
    const noSince = linkedin.buildInput(["maya-chen-gtm"], 50, undefined);
    expect(noSince).not.toHaveProperty("postedLimitDate");
    expect(noSince).not.toHaveProperty("scrapeUntil");
    expect(linkedin.buildInput(["maya-chen-gtm"], 50, undefined, linkedin.metadata.fallback)).not.toHaveProperty(
      "scrapeUntil",
    );
  });

  it("builds actor-appropriate Instagram inputs and clamps the primary cap", () => {
    const instagram = ADAPTERS.instagram;
    const targets = [
      "@natgeo",
      "https://instagram.com/cristiano/",
      "natgeo",
      "",
    ];
    expect(instagram.buildInput(targets, 200, SINCE, instagram.metadata.actor)).toEqual({
      usernames: ["natgeo", "cristiano"],
      postsPerProfile: 200,
      newerThan: "2026-12-20T00:00:00.000Z",
    });
    expect(instagram.buildInput(targets, 900, SINCE, instagram.metadata.fallback)).toEqual({
      username: ["natgeo", "cristiano"],
      resultsLimit: 900,
      skipPinnedPosts: false,
      onlyPostsNewerThan: "2026-12-20T00:00:00.000Z",
    });
    expect(instagram.buildInput(targets, 900, SINCE, instagram.metadata.actor).postsPerProfile).toBe(500);
    const noSince = instagram.buildInput(["natgeo"], 50, undefined);
    expect(noSince).toEqual({ usernames: ["natgeo"], postsPerProfile: 50 });
    const fallbackNoSince = instagram.buildInput(
      ["natgeo"],
      50,
      undefined,
      instagram.metadata.fallback,
    );
    expect(fallbackNoSince).toEqual({
      username: ["natgeo"],
      resultsLimit: 50,
      skipPinnedPosts: false,
    });
    expect(fallbackNoSince).not.toHaveProperty("onlyPostsNewerThan");
  });

  it("builds actor-appropriate YouTube inputs with date support only on primary", () => {
    const youtube = ADAPTERS.youtube;
    const targets = [
      "@Apify",
      "https://youtube.com/@MrBeast/videos",
      "https://www.youtube.com/channel/UC123",
      "Apify",
    ];
    const urls = [
      "https://www.youtube.com/@Apify",
      "https://youtube.com/@MrBeast/videos",
      "https://www.youtube.com/channel/UC123",
    ];
    expect(youtube.buildInput(targets, 100, SINCE, youtube.metadata.actor)).toEqual({
      startUrls: urls.map((url) => ({ url })),
      maxResults: 100,
      maxResultsShorts: 100,
      maxResultStreams: 0,
      sortVideosBy: "NEWEST",
      downloadSubtitles: false,
      oldestPostDate: "2026-12-20",
    });
    const fallback = youtube.buildInput(targets, 100, SINCE, youtube.metadata.fallback);
    expect(fallback).toEqual({
      startUrls: urls,
      maxItems: 300,
      includeShorts: true,
      fetchLatestMetadata: true,
      downloadSubtitles: false,
    });
    expect(fallback).not.toHaveProperty("oldestPostDate");
    expect(fallback).not.toHaveProperty("uploadDate");
    expect(fallback).not.toHaveProperty("since");
    const noSince = youtube.buildInput(["Apify"], 50, undefined);
    expect(noSince).not.toHaveProperty("oldestPostDate");
    expect(youtube.buildInput(["Apify"], 50, undefined, youtube.metadata.fallback)).toEqual({
      startUrls: ["https://www.youtube.com/@Apify"],
      maxItems: 50,
      includeShorts: true,
      fetchLatestMetadata: true,
      downloadSubtitles: false,
    });
  });
});

describe("shared adapter helpers", () => {
  it("extracts handles from handles and profile/post URLs", () => {
    expect(stripAt("@@Maya")).toBe("Maya");
    expect(cleanHandle("/@kurzgesagt")).toBe("kurzgesagt");
    expect(handleFromTarget("@Maya", "x")).toBe("Maya");
    expect(handleFromTarget("https://x.com/bob/status/123", "x")).toBe("bob");
    expect(handleFromTarget("https://www.linkedin.com/company/acme/", "linkedin")).toBe("acme");
    expect(handleFromTarget("https://www.linkedin.com/in/maya-chen-gtm/?x=1", "linkedin")).toBe(
      "maya-chen-gtm",
    );
    expect(handleFromTarget("https://www.youtube.com/@Apify/videos", "youtube")).toBe("Apify");
    expect(handleFromTarget("https://www.youtube.com/channel/UC123", "youtube")).toBe("UC123");
    expect(handleFromTarget("https://instagram.com/lena.codes/", "instagram")).toBe("lena.codes");
  });

  it("parses ISO, epoch and relative timestamps deterministically", () => {
    const asOf = new Date("2026-12-24T00:00:00.000Z");
    expect(parseDateValue("2026-12-22T15:04:00.000Z")).toBe("2026-12-22T15:04:00.000Z");
    expect(parseDateValue(1797930000)).toBe("2026-12-22T09:00:00.000Z");
    expect(parseDateValue(1797930000000)).toBe("2026-12-22T09:00:00.000Z");
    expect(parseDateValue("1797930000")).toBe("2026-12-22T09:00:00.000Z");
    expect(parseDateValue("2 days ago", asOf)).toBe("2026-12-22T00:00:00.000Z");
    expect(parseDateValue("6 days ago • Visible to anyone", asOf)).toBe(
      "2026-12-18T00:00:00.000Z",
    );
    expect(parseDateValue("2d", asOf)).toBe("2026-12-22T00:00:00.000Z");
    expect(parseDateValue("2 days ago")).toBeNull();
    expect(parseDateValue(0)).toBeNull();
    expect(parseDateValue("not a date")).toBeNull();
    expect(parseDateValue(null)).toBeNull();
  });

  it("parses compact and numeric engagement counts", () => {
    expect(firstCount("1.7M", 5)).toBe(1_700_000);
    expect(firstCount("177K subscribers")).toBe(177_000);
    expect(firstCount("1,234")).toBe(1234);
    expect(firstCount("9695")).toBe(9695);
    expect(firstCount(null, undefined, "6 days ago")).toBeNull();
    expect(firstCount(0, 12)).toBe(0);
  });
});
