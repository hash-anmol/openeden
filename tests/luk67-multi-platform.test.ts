import { describe, expect, it } from "vitest";
import { ADAPTERS, getActorSpec, getAdapter, resolveAdapter } from "@/lib/adapters";
import {
  PLATFORMS,
  getPlatformActorOption,
  getPlatformActorOptions,
  isSupportedPlatformActor,
} from "@/lib/adapters/registry";
import { canonicalizePostUrl } from "@/lib/scraping/canonical-url";
import {
  computeAccountSince,
  LAST_SCRAPED_FALLBACK_HOURS,
  WATERMARK_OVERLAP_HOURS,
} from "@/lib/scraping/watermark";
import { creatorProfileUrl, normalizeCreatorHandle } from "@/lib/creators/handle";
import { buildScrapeBatches } from "@/server/jobs/scrape-processor";
import type { ScrapeTarget } from "@/lib/scraping/run-plan";
import type { AccountWatermarkState } from "@/server/scraping/watermarks";

const SINCE = new Date("2026-12-20T00:00:00.000Z");

function target(overrides: Partial<ScrapeTarget> & { accountId: string; handle: string }): ScrapeTarget {
  return {
    configId: `tc-${overrides.accountId}`,
    creatorId: `cr-${overrides.accountId}`,
    platform: "x",
    name: overrides.handle,
    bio: null,
    avatarUrl: null,
    followers: 100,
    medianViews: null,
    maxItems: 25,
    includeReposts: false,
    profileUrl: null,
    ...overrides,
  };
}

function watermark(since?: Date): AccountWatermarkState {
  return {
    accountId: "acc",
    newestPostAt: null,
    newestPostId: null,
    lastScrapedAt: null,
    hasPosts: Boolean(since),
    since,
    seenPostIds: new Set(),
  };
}

describe("LUK-67 account watermarks and batch splitting", () => {
  it("uses newest_post_at minus 24h, falls back to last_scraped_at minus 48h only with posts, and leaves first backfill undefined", () => {
    expect(WATERMARK_OVERLAP_HOURS).toBe(24);
    expect(LAST_SCRAPED_FALLBACK_HOURS).toBe(48);
    const newest = new Date("2026-12-26T12:00:00.000Z");
    expect(computeAccountSince({ newestPostAt: newest })?.toISOString()).toBe(
      "2026-12-25T12:00:00.000Z",
    );
    const lastScraped = new Date("2026-12-26T00:00:00.000Z");
    expect(
      computeAccountSince({ newestPostAt: null, lastScrapedAt: lastScraped, hasPosts: true })?.toISOString(),
    ).toBe("2026-12-24T00:00:00.000Z");
    expect(
      computeAccountSince({ newestPostAt: null, lastScrapedAt: lastScraped, hasPosts: false }),
    ).toBeUndefined();
    expect(computeAccountSince({})).toBeUndefined();
  });

  it("splits backfill and incremental targets into separate actor batches", () => {
    const incrementalTarget = target({
      accountId: "acc-inc",
      handle: "inc_creator",
      platform: "linkedin",
      maxItems: 50,
      includeReposts: true,
      profileUrl: "https://www.linkedin.com/company/acme/",
    });
    const backfillTarget = target({
      accountId: "acc-new",
      handle: "new_creator",
      platform: "linkedin",
      maxItems: 50,
    });
    const watermarks = new Map<string, AccountWatermarkState>([
      ["acc-inc", { ...watermark(SINCE), accountId: "acc-inc" }],
      ["acc-new", { ...watermark(undefined), accountId: "acc-new" }],
    ]);
    const batches = buildScrapeBatches(
      [
        {
          platform: "linkedin",
          actor: PLATFORMS.linkedin.actor,
          isFallback: false,
          maxItems: 50,
          targets: [backfillTarget, incrementalTarget],
        },
      ],
      watermarks,
    );
    expect(batches).toHaveLength(2);
    const backfill = batches.find((batch) => !batch.since);
    const incremental = batches.find((batch) => batch.since);
    expect(backfill?.targets.map((t) => t.handle)).toEqual(["new_creator"]);
    expect(incremental?.targets.map((t) => t.handle)).toEqual(["inc_creator"]);
    expect(incremental?.since?.toISOString()).toBe(SINCE.toISOString());
    expect(incremental?.includeReposts).toBe(true);
    expect(backfill?.includeReposts).toBe(false);
  });

  it("passes since to all four adapters and includeReposts into X and LinkedIn", () => {
    expect(ADAPTERS.x.buildInput(["@alice"], 25, SINCE).since).toBe(SINCE.toISOString());
    expect(ADAPTERS.linkedin.buildInput(["alice"], 25, SINCE).postedLimitDate).toBe(
      SINCE.toISOString(),
    );
    expect(ADAPTERS.instagram.buildInput(["alice"], 25, SINCE).newerThan).toBe(
      SINCE.toISOString(),
    );
    expect(ADAPTERS.youtube.buildInput(["alice"], 25, SINCE).oldestPostDate).toBe("2026-12-20");

    const xPrimary = ADAPTERS.x.buildInput(["@alice"], 25, SINCE, ADAPTERS.x.metadata.actor, {
      includeReposts: false,
    });
    expect(xPrimary.includeReposts).toBe(false);
    const xFallback = ADAPTERS.x.buildInput(["@alice"], 15, SINCE, PLATFORMS.x.fallback, {
      includeReposts: true,
    });
    expect(xFallback).toMatchObject({ maxItems: 15, maxItemsPerTarget: 15, includeReposts: true });
    const liPrimary = ADAPTERS.linkedin.buildInput(
      ["https://www.linkedin.com/company/acme/"],
      25,
      SINCE,
      PLATFORMS.linkedin.actor,
      { includeReposts: false },
    );
    expect(liPrimary).toMatchObject({
      scrapeReactions: false,
      scrapeComments: false,
      includeReposts: false,
    });
  });
});

describe("LUK-67 canonical URL dedupe", () => {
  it("strips tracking params and trailing slashes while preserving YouTube ?v=", () => {
    expect(
      canonicalizePostUrl("https://example.com/post/?utm_source=x&s=20&t=abc&id=42#frag"),
    ).toBe("https://example.com/post?id=42");
    expect(canonicalizePostUrl("https://www.youtube.com/watch?v=abc123&t=42s&utm_medium=x")).toBe(
      "https://www.youtube.com/watch?v=abc123",
    );
    expect(canonicalizePostUrl("https://youtu.be/abc123?si=xyz")).toBe(
      "https://www.youtube.com/watch?v=abc123",
    );
    expect(canonicalizePostUrl(null)).toBeNull();
    expect(canonicalizePostUrl("   ")).toBeNull();
  });
});

describe("LUK-67 LinkedIn subtype preservation", () => {
  it("preserves /in/, /company/, /school/ and /showcase/ in handles and profile URLs", () => {
    expect(normalizeCreatorHandle("linkedin", "https://www.linkedin.com/in/maya-chen-gtm/")).toMatchObject({
      ok: true,
      handle: "maya-chen-gtm",
      profileUrl: "https://www.linkedin.com/in/maya-chen-gtm",
    });
    expect(normalizeCreatorHandle("linkedin", "linkedin.com/company/Acme-Co/about/")).toMatchObject({
      ok: true,
      handle: "acme-co",
      profileUrl: "https://www.linkedin.com/company/acme-co",
    });
    expect(normalizeCreatorHandle("linkedin", "https://www.linkedin.com/school/stanford-university/")).toMatchObject({
      ok: true,
      handle: "stanford-university",
      profileUrl: "https://www.linkedin.com/school/stanford-university",
    });
    expect(normalizeCreatorHandle("linkedin", "https://www.linkedin.com/showcase/gtm-radars/")).toMatchObject({
      ok: true,
      handle: "gtm-radars",
      profileUrl: "https://www.linkedin.com/showcase/gtm-radars",
    });
    expect(creatorProfileUrl("linkedin", "acme", "company")).toBe(
      "https://www.linkedin.com/company/acme",
    );
    const companyInput = ADAPTERS.linkedin.buildInput(
      ["https://www.linkedin.com/company/acme/"],
      25,
      undefined,
      PLATFORMS.linkedin.actor,
    );
    expect(companyInput.targetUrls).toEqual(["https://www.linkedin.com/company/acme/"]);
  });

  it("normalizes LinkedIn items with school/showcase URLs to matching profile paths", () => {
    const adapter = getAdapter("linkedin");
    const company = adapter.normalizeDatasetItem(
      {
        id: "7391573088309511111",
        content: "Company update",
        author: {
          publicIdentifier: "acme",
          type: "company",
          name: "Acme",
          linkedinUrl: "https://www.linkedin.com/company/acme/",
        },
        postedAt: { date: "2026-12-20T00:00:00.000Z" },
        engagement: { likes: 10 },
      },
      { platform: "linkedin", actor: PLATFORMS.linkedin.actor, workspaceId: "ws-test", asOf: SINCE },
    );
    expect(company?.creator.profileUrl).toBe("https://www.linkedin.com/company/acme/");
    const showcase = adapter.normalizeDatasetItem(
      {
        id: "7391573088309511112",
        content: "Showcase update",
        author: {
          publicIdentifier: "gtm-radars",
          name: "GTM Radars",
          linkedinUrl: "https://www.linkedin.com/showcase/gtm-radars/",
        },
        postedAt: { date: "2026-12-20T00:00:00.000Z" },
        engagement: { likes: 5 },
      },
      { platform: "linkedin", actor: PLATFORMS.linkedin.actor, workspaceId: "ws-test", asOf: SINCE },
    );
    expect(showcase?.creator.profileUrl).toBe("https://www.linkedin.com/showcase/gtm-radars/");
  });
});

describe("LUK-67 cheaper no-cookie actor options", () => {
  it("registers rowfinch, privatebyte/apidojo and xquik as selectable actors with estimated pricing", () => {
    expect(getPlatformActorOptions("linkedin").map((o) => o.slug)).toContain(
      "rowfinch/linkedin-posts-scraper",
    );
    expect(getPlatformActorOptions("instagram").map((o) => o.slug)).toContain(
      "privatebyte/instagram-scraper",
    );
    expect(getPlatformActorOptions("instagram").map((o) => o.slug)).toContain(
      "apidojo/instagram-scraper",
    );
    expect(getPlatformActorOptions("x").map((o) => o.slug)).toContain("xquik/x-tweet-scraper");
    for (const platform of ["linkedin", "instagram", "x"] as const) {
      for (const slug of ["rowfinch/linkedin-posts-scraper", "privatebyte/instagram-scraper", "apidojo/instagram-scraper", "xquik/x-tweet-scraper"]) {
        if (!getPlatformActorOptions(platform).some((o) => o.slug === slug)) continue;
        const option = getPlatformActorOption(platform, slug);
        expect(option?.estimate).toBe(true);
        expect(option?.note.toLowerCase()).toContain("re-verify live");
        expect(isSupportedPlatformActor(platform, slug)).toBe(true);
      }
    }
    expect(isSupportedPlatformActor("linkedin", "TwitterAPI.io")).toBe(false);
    expect(resolveAdapter("linkedin", "rowfinch/linkedin-posts-scraper").actor).toBe(
      "rowfinch/linkedin-posts-scraper",
    );
    expect(getActorSpec("instagram", "privatebyte/instagram-scraper").slug).toBe(
      "privatebyte/instagram-scraper",
    );
  });

  it("builds inputs and normalizes rows for each new actor option", () => {
    const rowfinch = ADAPTERS.linkedin.buildInput(
      ["https://www.linkedin.com/company/acme/"],
      50,
      SINCE,
      "rowfinch/linkedin-posts-scraper",
      { includeReposts: false },
    );
    expect(rowfinch).toEqual({
      targetUrls: ["https://www.linkedin.com/company/acme/"],
      maxPosts: 50,
      postedLimit: "any",
      includeReposts: false,
      includeQuotePosts: true,
      postedLimitDate: SINCE.toISOString(),
    });
    const rowfinchItem = ADAPTERS.linkedin.normalizeDatasetItem(
      {
        type: "post",
        id: "7500000000000000001",
        linkedinUrl: "https://linkedin.com/posts/acme_update-activity-7500000000000000001-abcd",
        content: "Rowfinch row",
        author: {
          publicIdentifier: "acme",
          type: "company",
          name: "Acme",
          linkedinUrl: "https://linkedin.com/company/acme",
        },
        postedAt: { date: "2026-12-22T10:15:47.000Z" },
        engagement: { likes: 1518, comments: 226, shares: 70 },
      },
      {
        platform: "linkedin",
        actor: "rowfinch/linkedin-posts-scraper",
        workspaceId: "ws-test",
        asOf: SINCE,
      },
    );
    expect(rowfinchItem?.post.platformPostId).toBe("7500000000000000001");
    expect(rowfinchItem?.creator.profileUrl).toBe("https://www.linkedin.com/company/acme/");
    expect(rowfinchItem?.metrics.likes).toBe(1518);

    const privatebyte = ADAPTERS.instagram.buildInput(
      ["@natgeo", "https://instagram.com/cristiano/"],
      40,
      SINCE,
      "privatebyte/instagram-scraper",
    );
    expect(privatebyte).toEqual({
      operation: "profile_posts",
      usernames: ["natgeo", "cristiano"],
      enrichPosts: false,
      maxItems: 80,
    });
    const apidojo = ADAPTERS.instagram.buildInput(
      ["natgeo"],
      40,
      SINCE,
      "apidojo/instagram-scraper",
    );
    expect(apidojo).toEqual({
      startUrls: ["https://www.instagram.com/natgeo/"],
      resultsLimit: 40,
      maxItems: 40,
      until: SINCE.toISOString(),
    });
    const igItem = ADAPTERS.instagram.normalizeDatasetItem(
      {
        id: "3284567890123456789",
        shortCode: "DdVSJYSuZoc",
        owner: { id: "25025320", username: "natgeo", full_name: "National Geographic" },
        caption: "PrivateByte row",
        timestamp: "2026-12-23T09:00:00.000Z",
        likes: 45892,
        comments: 1247,
        videoViewCount: 245000,
        type: "video",
        product_type: "clips",
        url: "https://www.instagram.com/reel/DdVSJYSuZoc/?igsh=abc",
      },
      {
        platform: "instagram",
        actor: "privatebyte/instagram-scraper",
        workspaceId: "ws-test",
        asOf: SINCE,
      },
    );
    expect(igItem?.post.platformPostId).toBe("3284567890123456789");
    expect(igItem?.post.kind).toBe("reel");
    expect(igItem?.metrics.likes).toBe(45892);
    expect(igItem?.metrics.comments).toBe(1247);
  });
});
