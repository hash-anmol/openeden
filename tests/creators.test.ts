import { describe, expect, it } from "vitest";
import {
  creatorIdentityKey,
  creatorProfileUrl,
  detectPlatformFromInput,
  extractCreatorHandle,
  looksLikeProfileUrl,
  normalizeCreatorHandle,
  normalizePlatform,
} from "@/lib/creators/handle";
import { platformDisplayName } from "@/lib/adapters/registry";
import {
  computeDirectoryStats,
  filterAndSortDirectoryCreators,
  mergeCreatorTypes,
  normalizeDirectorySort,
  type DirectorySortKey,
} from "@/lib/creators/directory";
import {
  fmtDate,
  fmtDateTime,
  fmtInt,
  fmtNum,
  fmtRatio,
  ratioTone,
  relTime,
  typeTagClass,
} from "@/lib/creators/format";
import {
  normalizeBaseline,
  normalizeFrequency,
  normalizeMaxPosts,
  normalizeTrackingPatch,
  trackingDraftFrom,
  trackingPatchFromDraft,
} from "@/lib/creators/tracking";
import type { DirectoryCreator } from "@/lib/creators/types";

describe("normalizePlatform", () => {
  it("accepts supported platforms case-insensitively", () => {
    expect(normalizePlatform("x")).toBe("x");
    expect(normalizePlatform(" Twitter ")).toBe("x");
    expect(normalizePlatform("LINKEDIN")).toBe("linkedin");
    expect(normalizePlatform("instagram")).toBe("instagram");
    expect(normalizePlatform("YouTube")).toBe("youtube");
  });

  it("rejects unknown or missing platforms", () => {
    expect(normalizePlatform("tiktok")).toBeNull();
    expect(normalizePlatform("")).toBeNull();
    expect(normalizePlatform(null)).toBeNull();
    expect(normalizePlatform(42)).toBeNull();
  });
});

describe("detectPlatformFromInput", () => {
  it("detects supported platforms from full and bare URLs", () => {
    const cases: Array<[string, string | null]> = [
      ["https://x.com/Alice_GTM", "x"],
      ["x.com/Alice_GTM", "x"],
      ["https://twitter.com/Alice_GTM/status/123", "x"],
      ["https://mobile.twitter.com/Alice_GTM", "x"],
      ["mobile.twitter.com/Alice_GTM", "x"],
      ["https://mobile.x.com/Alice_GTM", "x"],
      ["www.twitter.com/Alice_GTM", "x"],
      ["https://www.linkedin.com/in/maya-chen-gtm/", "linkedin"],
      ["linkedin.com/company/Acme-Co", "linkedin"],
      ["https://www.instagram.com/Lena.Codes/?hl=en", "instagram"],
      ["instagram.com/lena.codes", "instagram"],
      ["https://www.youtube.com/@SystemsWithSam", "youtube"],
      ["youtube.com/channel/UC123abc", "youtube"],
      ["https://m.youtube.com/@SystemsWithSam", "youtube"],
      ["https://studio.youtube.com/channel/UC123abc", "youtube"],
      ["https://youtu.be/dQw4w9WgXcQ", "youtube"],
      ["youtu.be/dQw4w9WgXcQ", "youtube"],
      ["HTTPS://WWW.YOUTUBE.COM/@SystemsWithSam", "youtube"],
    ];
    for (const [input, expected] of cases) {
      expect(detectPlatformFromInput(input), input).toBe(expected);
    }
  });

  it("returns null for handles and unsupported or malformed inputs", () => {
    for (const input of [
      "",
      "   ",
      "SystemsWithSam",
      "@SystemsWithSam",
      "https://example.com/alice",
      "x.com.evil.com/alice",
      "notyoutube.com/@alice",
      "ftp://x.com/alice",
      "http://",
    ]) {
      expect(detectPlatformFromInput(input), input).toBeNull();
    }
  });
});

describe("looksLikeProfileUrl", () => {
  it("recognizes profile URLs including youtu.be and platform subdomains", () => {
    for (const input of [
      "https://x.com/Alice_GTM",
      "x.com/Alice_GTM",
      "mobile.twitter.com/Alice_GTM",
      "www.linkedin.com/company/Acme-Co",
      "instagram.com/Lena.Codes",
      "youtube.com/@SystemsWithSam",
      "m.youtube.com/@SystemsWithSam",
      "studio.youtube.com/channel/UC123abc",
      "https://youtu.be/dQw4w9WgXcQ",
      "youtu.be/dQw4w9WgXcQ",
      "https://example.com/alice",
    ]) {
      expect(looksLikeProfileUrl(input), input).toBe(true);
    }
  });

  it("rejects bare handles and lookalike hosts", () => {
    for (const input of [
      "",
      "   ",
      "@alice",
      "alice",
      "x.com.evil.com/alice",
      "notyoutube.com/@alice",
      "mailto:alice@example.com",
    ]) {
      expect(looksLikeProfileUrl(input), input).toBe(false);
    }
  });
});

describe("normalizeCreatorHandle — X", () => {
  it("strips @ and lowercases", () => {
    const result = normalizeCreatorHandle("x", "  @Alice_GTM ");
    expect(result).toEqual({
      ok: true,
      platform: "x",
      handle: "alice_gtm",
      handleKey: "alice_gtm",
      profileUrl: "https://x.com/alice_gtm",
    });
  });

  it("extracts handles from x.com and twitter.com URLs", () => {
    for (const input of [
      "https://x.com/Alice_GTM?s=20",
      "https://twitter.com/Alice_GTM/status/123456",
      "x.com/Alice_GTM",
      "www.x.com/Alice_GTM/",
      "https://mobile.x.com/Alice_GTM",
    ]) {
      const result = normalizeCreatorHandle("x", input);
      expect(result.ok, input).toBe(true);
      if (result.ok) expect(result.handle).toBe("alice_gtm");
    }
  });

  it("rejects empty, too long, hyphenated and reserved inputs", () => {
    for (const input of ["", "   ", "@", "abcdefghijklmnop", "bad-handle", "two words", "bad!handle"]) {
      const result = normalizeCreatorHandle("x", input);
      expect(result.ok, input).toBe(false);
    }
    const reserved = normalizeCreatorHandle("x", "https://x.com/home");
    expect(reserved.ok).toBe(false);
  });

  it("rejects a profile URL from a different platform", () => {
    const result = normalizeCreatorHandle("x", "https://www.linkedin.com/in/maya-chen-gtm/");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/LinkedIn/i);
  });

  it("rejects unknown hosts", () => {
    const result = normalizeCreatorHandle("x", "https://example.com/alice");
    expect(result.ok).toBe(false);
  });
});

describe("normalizeCreatorHandle — other platforms", () => {
  it("extracts LinkedIn profile and company URLs", () => {
    const profile = normalizeCreatorHandle("linkedin", "https://www.linkedin.com/in/maya-chen-gtm/");
    expect(profile.ok && profile.handle).toBe("maya-chen-gtm");
    const company = normalizeCreatorHandle("linkedin", "linkedin.com/company/Acme-Co");
    expect(company.ok && company.handle).toBe("acme-co");
    const bare = normalizeCreatorHandle("linkedin", "@Maya_Chen.GTM");
    expect(bare.ok && bare.handle).toBe("maya_chen.gtm");
    if (profile.ok) {
      expect(profile.profileUrl).toBe("https://www.linkedin.com/in/maya-chen-gtm");
    }
    expect(normalizeCreatorHandle("linkedin", "https://www.linkedin.com/feed/").ok).toBe(false);
  });

  it("extracts Instagram handles and profile URLs", () => {
    const url = normalizeCreatorHandle("instagram", "https://www.instagram.com/Lena.Codes/?hl=en");
    expect(url.ok && url.handle).toBe("lena.codes");
    const bare = normalizeCreatorHandle("instagram", "@Lena.Codes");
    expect(bare.ok && bare.handle).toBe("lena.codes");
    if (url.ok) expect(url.profileUrl).toBe("https://www.instagram.com/lena.codes");
    expect(normalizeCreatorHandle("instagram", "https://instagram.com/p/abc123").ok).toBe(false);
    expect(normalizeCreatorHandle("instagram", "bad handle").ok).toBe(false);
  });

  it("extracts YouTube handles, channel URLs and rejects video links", () => {
    const at = normalizeCreatorHandle("youtube", "https://www.youtube.com/@SystemsWithSam");
    expect(at.ok && at.handle).toBe("systemswithsam");
    const videos = normalizeCreatorHandle("youtube", "youtube.com/@SystemsWithSam/videos");
    expect(videos.ok && videos.handle).toBe("systemswithsam");
    const channel = normalizeCreatorHandle("youtube", "https://www.youtube.com/channel/UC123abc");
    expect(channel.ok && channel.handle).toBe("uc123abc");
    const studio = normalizeCreatorHandle(
      "youtube",
      "https://studio.youtube.com/channel/UCAbCdEf123/videos",
    );
    expect(studio.ok && studio.handle).toBe("ucabcdef123");
    const mobile = normalizeCreatorHandle("youtube", "https://m.youtube.com/@SystemsWithSam");
    expect(mobile.ok && mobile.handle).toBe("systemswithsam");
    const custom = normalizeCreatorHandle("youtube", "https://www.youtube.com/c/SystemsWithSam");
    expect(custom.ok && custom.handle).toBe("systemswithsam");
    const bare = normalizeCreatorHandle("youtube", "@Systems-With.Sam");
    expect(bare.ok && bare.handle).toBe("systems-with.sam");
    if (at.ok) expect(at.profileUrl).toBe("https://www.youtube.com/@systemswithsam");
    for (const videoLink of [
      "https://youtu.be/abc123",
      "youtu.be/abc123?si=xyz",
      "https://www.youtube.com/watch?v=abc",
      "https://www.youtube.com/shorts/abc123",
    ]) {
      const result = normalizeCreatorHandle("youtube", videoLink);
      expect(result.ok, videoLink).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/video link/i);
    }
  });

  it("parses LinkedIn company and showcase URLs with normalized keys", () => {
    const company = normalizeCreatorHandle(
      "linkedin",
      "https://www.linkedin.com/company/Acme-Co/about/",
    );
    expect(company.ok && company.handle).toBe("acme-co");
    const showcase = normalizeCreatorHandle("linkedin", "linkedin.com/showcase/GTM-Radars/");
    expect(showcase.ok && showcase.handle).toBe("gtm-radars");
  });

  it("normalizes case consistently and keeps identity keys unique per platform", () => {
    const upper = normalizeCreatorHandle("youtube", "https://www.youtube.com/@SystemsWithSam");
    const lower = normalizeCreatorHandle("youtube", "https://www.youtube.com/@systemswithsam");
    expect(upper.ok && upper.handle).toBe("systemswithsam");
    expect(lower.ok && lower.handle).toBe("systemswithsam");
    if (upper.ok && lower.ok) {
      expect(upper.handleKey).toBe(lower.handleKey);
      expect(upper.profileUrl).toBe(lower.profileUrl);
    }
    expect(creatorIdentityKey("youtube", "@SystemsWithSam")).toBe(
      creatorIdentityKey("youtube", "systemswithsam"),
    );
    expect(creatorIdentityKey("x", "@Alice_GTM")).toBe(creatorIdentityKey("x", "alice_gtm"));
    expect(creatorIdentityKey("x", "alice_gtm")).not.toBe(
      creatorIdentityKey("youtube", "alice_gtm"),
    );
    expect(creatorProfileUrl("youtube", "SystemsWithSam")).toBe(
      "https://www.youtube.com/@SystemsWithSam",
    );
  });

  it("extractCreatorHandle returns null on invalid input", () => {
    expect(extractCreatorHandle("x", "https://x.com/Alice_GTM")).toBe("alice_gtm");
    expect(extractCreatorHandle("x", "not a handle")).toBeNull();
    expect(extractCreatorHandle("nope", "alice")).toBeNull();
  });

  it("builds profile URLs and identity keys per platform", () => {
    expect(creatorProfileUrl("x", "@Alice")).toBe("https://x.com/Alice");
    expect(creatorProfileUrl("linkedin", "maya")).toBe("https://www.linkedin.com/in/maya");
    expect(creatorProfileUrl("instagram", "lena")).toBe("https://www.instagram.com/lena");
    expect(creatorProfileUrl("youtube", "sam")).toBe("https://www.youtube.com/@sam");
    expect(creatorIdentityKey("x", "@Alice")).toBe(creatorIdentityKey("x", "alice"));
    expect(creatorIdentityKey("x", "alice")).not.toBe(creatorIdentityKey("instagram", "alice"));
  });
});

describe("tracking helpers", () => {
  it("normalizes frequency, baseline and max posts", () => {
    expect(normalizeFrequency("daily")).toBe("Daily");
    expect(normalizeFrequency("12h")).toBe("Every 12h");
    expect(normalizeFrequency("2x daily")).toBe("Every 12h");
    expect(normalizeFrequency("Weekly")).toBe("Weekly");
    expect(normalizeFrequency("hourly")).toBeNull();

    expect(normalizeBaseline("all")).toBe("all");
    expect(normalizeBaseline("Last 30 posts")).toBe("last30");
    expect(normalizeBaseline("last30")).toBe("last30");
    expect(normalizeBaseline("year")).toBeNull();

    expect(normalizeMaxPosts(200)).toBe(200);
    expect(normalizeMaxPosts("500")).toBe(500);
    expect(normalizeMaxPosts(9)).toBeNull();
    expect(normalizeMaxPosts(5001)).toBeNull();
    expect(normalizeMaxPosts(12.5)).toBeNull();
    expect(normalizeMaxPosts("abc")).toBeNull();
  });

  it("validates a tracking patch and rejects bad values", () => {
    const ok = normalizeTrackingPatch({
      enabled: false,
      frequency: "weekly",
      maxPosts: "100",
      includeReplies: false,
      includeReposts: true,
      excludeFromFeed: true,
      baseline: "last30",
    });
    expect(ok).toEqual({
      ok: true,
      patch: {
        enabled: false,
        frequency: "Weekly",
        maxPosts: 100,
        includeReplies: false,
        includeReposts: true,
        excludeFromFeed: true,
        baseline: "last30",
      },
    });

    expect(normalizeTrackingPatch({ enabled: "yes" }).ok).toBe(false);
    expect(normalizeTrackingPatch({ frequency: "hourly" }).ok).toBe(false);
    expect(normalizeTrackingPatch({ maxPosts: 5 }).ok).toBe(false);
    expect(normalizeTrackingPatch({ baseline: "forever" }).ok).toBe(false);
    expect(normalizeTrackingPatch({}).ok).toBe(false);
    expect(normalizeTrackingPatch({ unknown: true }).ok).toBe(false);
  });

  it("round-trips a tracking draft", () => {
    const draft = trackingDraftFrom({
      enabled: true,
      frequency: "Every 12h",
      maxPosts: 50,
      includeReplies: true,
      includeReposts: false,
      excludeFromFeed: false,
      baseline: "last30",
    });
    expect(draft).toEqual({
      enabled: true,
      frequency: "Every 12h",
      maxPosts: 50,
      includeReplies: true,
      includeReposts: false,
      excludeFromFeed: false,
      baseline: "last30",
    });
    expect(trackingPatchFromDraft(draft)).toMatchObject({
      frequency: "Every 12h",
      baseline: "last30",
      maxPosts: 50,
    });
  });
});

function makeCreator(overrides: Partial<DirectoryCreator> & { id: string; handle: string }): DirectoryCreator {
  return {
    accountId: `acc-${overrides.id}`,
    name: overrides.handle,
    accountHandle: overrides.handle,
    platform: "x",
    bio: "",
    avatarUrl: null,
    type: "Founder",
    verified: false,
    profileUrl: null,
    followers: 0,
    postsTracked: 0,
    replies: 0,
    medianViews: null,
    maxViews: null,
    breakouts: 0,
    bestMultiple: null,
    lastScrapedAt: "2026-12-18T16:28:04.000Z",
    location: null,
    joined: null,
    pending: false,
    enabled: true,
    frequency: "Daily",
    maxPosts: 200,
    includeReplies: true,
    includeReposts: false,
    excludeFromFeed: false,
    baseline: "all",
    ...overrides,
  } as DirectoryCreator;
}

describe("directory helpers", () => {
  const rows: DirectoryCreator[] = [
    makeCreator({ id: "1", handle: "alice", name: "Alice", type: "Founder", followers: 100, bestMultiple: 12, postsTracked: 5, replies: 1, breakouts: 2 }),
    makeCreator({ id: "2", handle: "bob", name: "Bob", type: "GTM Engineer", followers: 500, bestMultiple: 3, postsTracked: 10, replies: 4, breakouts: 0 }),
    makeCreator({ id: "3", handle: "carol", name: "Carol", type: "Founder", followers: 50, bestMultiple: 50, postsTracked: 2, replies: 0, breakouts: 1, enabled: false, pending: true }),
  ];

  it("normalizes sort names", () => {
    const expectations: Array<[string, DirectorySortKey]> = [
      ["name", "name"],
      ["followers", "followers"],
      ["posts", "posts"],
      ["median", "median"],
      ["breakouts", "breakouts"],
      ["outlier", "outlier"],
      ["nonsense", "outlier"],
    ];
    for (const [input, expected] of expectations) {
      expect(normalizeDirectorySort(input)).toBe(expected);
    }
  });

  it("filters by query, type and sorts by best outlier by default", () => {
    expect(filterAndSortDirectoryCreators(rows).map((c) => c.handle)).toEqual([
      "carol",
      "alice",
      "bob",
    ]);
    expect(
      filterAndSortDirectoryCreators(rows, { type: "founder" }).map((c) => c.handle),
    ).toEqual(["carol", "alice"]);
    expect(
      filterAndSortDirectoryCreators(rows, { q: "GTM" }).map((c) => c.handle),
    ).toEqual(["bob"]);
    expect(
      filterAndSortDirectoryCreators(rows, { sort: "followers" }).map((c) => c.handle),
    ).toEqual(["bob", "alice", "carol"]);
    expect(
      filterAndSortDirectoryCreators(rows, { sort: "name", dir: "desc" }).map((c) => c.handle),
    ).toEqual(["carol", "bob", "alice"]);
  });

  it("computes stats and merges creator types", () => {
    const stats = computeDirectoryStats(rows);
    expect(stats.tracked).toBe(2);
    expect(stats.pending).toBe(1);
    expect(stats.postsTotal).toBe(17);
    expect(stats.replies).toBe(5);
    expect(stats.topLevel).toBe(12);
    expect(stats.breakouts).toBe(3);
    expect(stats.breakoutPct).toBe(25);
    expect(stats.scrapedCreators).toBe(3);
    expect(stats.allX).toBe(true);
    expect(mergeCreatorTypes(["Founder"], rows)).toEqual(["Founder", "GTM Engineer"]);
  });
});

describe("platformDisplayName", () => {
  it("returns the correct label for every supported platform", () => {
    expect(platformDisplayName("x")).toBe("X (Twitter)");
    expect(platformDisplayName("linkedin")).toBe("LinkedIn");
    expect(platformDisplayName("instagram")).toBe("Instagram");
    expect(platformDisplayName("youtube")).toBe("YouTube");
  });

  it("normalizes casing and falls back gracefully for unknown platforms", () => {
    expect(platformDisplayName(" X ")).toBe("X (Twitter)");
    expect(platformDisplayName("LINKEDIN")).toBe("LinkedIn");
    expect(platformDisplayName("tiktok")).toBe("Tiktok");
    expect(platformDisplayName("Threads")).toBe("Threads");
    expect(platformDisplayName("")).toBe("Unknown");
    expect(platformDisplayName("   ")).toBe("Unknown");
  });
});

describe("format helpers", () => {
  it("formats counts and ratios like the prototype", () => {
    expect(fmtNum(6259)).toBe("6.3K");
    expect(fmtNum(1364216)).toBe("1.36M");
    expect(fmtNum(null)).toBe("—");
    expect(fmtInt(2031)).toBe("2,031");
    expect(fmtInt(null)).toBe("—");
    expect(fmtRatio(3657.42)).toBe("3,657×");
    expect(fmtRatio(8.4)).toBe("8.4×");
    expect(fmtRatio(null)).toBe("—");
    expect(ratioTone(60)).toBe("top");
    expect(ratioTone(12)).toBe("mid");
    expect(ratioTone(2)).toBe("low");
  });

  it("formats dates in UTC and relative time against a snapshot", () => {
    expect(fmtDate("2026-12-18T16:28:04.000Z")).toBe("18 Dec 2026");
    expect(fmtDateTime("2026-12-18T16:28:04.000Z")).toBe("18 Dec 2026, 16:28");
    expect(relTime("2026-12-13T00:00:00.000Z", "2026-12-23T00:00:00.000Z")).toBe("10d");
    expect(relTime("2026-12-22T12:00:00.000Z", "2026-12-23T00:00:00.000Z")).toBe("12h");
    expect(typeTagClass("GTM Engineer")).toBe("t-gtm");
    expect(typeTagClass("Unknown")).toBe("t-muted");
  });
});
