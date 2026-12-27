import { describe, expect, it } from "vitest";
import {
  ALL_PLATFORMS,
  DEFAULT_DISCOVER_PARAMS,
  DISCOVER_PAGE_SIZE,
  type DiscoverParams,
} from "@/lib/discover/types";
import {
  buildDiscoverSearch,
  buildOutlierMath,
  categoryFlagsForPost,
  countActiveFilters,
  distributeMasonry,
  estimateCardHeight,
  matchesDiscoverCategory,
  matchesPostFormat,
  matchesSearchTokens,
  matchesTopPercentile,
  parseDiscoverParams,
  passesDiscoverFilters,
  resolveOutlierRules,
  type DiscoverFilterablePost,
} from "@/lib/discover/filters";
import {
  creatorTypeClass,
  formatDateShort,
  formatDateTimeUtc,
  formatInt,
  formatNumber,
  formatRatio,
  linkifySegments,
  mediaSummary,
  percentileLabel,
  percentileTier,
  ratioTier,
  relativeTime,
} from "@/lib/discover/format";
import {
  defaultSavedListOption,
  parseCreatedList,
  parseListOptions,
  parseSavedPostIds,
  postTargetLists,
} from "@/lib/discover/client-api";
import { DEFAULT_RULES } from "@/lib/scoring";

const AS_OF = new Date("2026-12-23T23:59:59Z");

function makeParams(overrides: Partial<DiscoverParams> = {}): DiscoverParams {
  return { ...DEFAULT_DISCOVER_PARAMS, platforms: [...ALL_PLATFORMS], ...overrides };
}

function makePost(overrides: Partial<DiscoverFilterablePost> = {}): DiscoverFilterablePost {
  return {
    id: "post-1",
    platform: "x",
    kind: "post",
    text: "How to build an outbound system that books calls",
    creatorName: "Danni Chen",
    creatorHandle: "DanniChenGTM",
    creatorType: "GTM Engineer",
    creatorBio: "GTM systems and outbound experiments",
    followers: 2_555,
    views: 30_000,
    likes: 900,
    replies: 40,
    reposts: 25,
    quotes: 8,
    bookmarks: 120,
    media: null,
    postedAt: "2026-12-18T12:00:00Z",
    multiple: 6,
    percentile: 0.995,
    saved: false,
    ...overrides,
  };
}

describe("parseDiscoverParams", () => {
  it("returns defaults for empty input", () => {
    const params = parseDiscoverParams({});
    expect(params).toEqual(DEFAULT_DISCOVER_PARAMS);
    expect(params.platforms).toEqual([...ALL_PLATFORMS]);
    expect(params.limit).toBe(DISCOVER_PAGE_SIZE);
    expect(params.includeReplies).toBe(false);
  });

  it("parses filters, search, sort and layout from search params", () => {
    const params = parseDiscoverParams({
      q: "  outbound systems  ",
      category: "hidden",
      format: "video",
      replies: "1",
      platforms: "x,youtube",
      followersMin: "1000",
      followersMax: "10000",
      minOutlier: "10",
      pctTop: "1",
      withinDays: "30",
      sort: "views",
      layout: "list",
      limit: "72",
      post: "2127536574074159130",
    });
    expect(params).toEqual({
      q: "outbound systems",
      category: "hidden",
      format: "video",
      includeReplies: true,
      platforms: ["x", "youtube"],
      followersMin: 1000,
      followersMax: 10000,
      minOutlier: 10,
      pctTop: 1,
      withinDays: 30,
      sort: "views",
      layout: "list",
      limit: 72,
      post: "2127536574074159130",
      tags: [],
      tagMode: "any",
    });
  });

  it("supports legacy filter/media aliases and rejects invalid values", () => {
    const params = parseDiscoverParams({
      filter: "breakouts",
      media: "media",
      sort: "bogus",
      layout: "nope",
      category2: "x",
      replies: "nope",
      minOutlier: "-5",
      followersMin: "abc",
      pctTop: "150",
      withinDays: "0",
      limit: "2",
      platforms: "x,tiktok,invalid",
    });
    expect(params.category).toBe("breakouts");
    expect(params.format).toBe("media");
    expect(params.sort).toBe("outlier");
    expect(params.layout).toBe("masonry");
    expect(params.includeReplies).toBe(false);
    expect(params.minOutlier).toBeNull();
    expect(params.followersMin).toBeNull();
    expect(params.pctTop).toBeNull();
    expect(params.withinDays).toBeNull();
    expect(params.limit).toBe(DISCOVER_PAGE_SIZE);
    expect(params.platforms).toEqual(["x"]);
  });

  it("distinguishes empty platform selection from absent platforms", () => {
    expect(parseDiscoverParams({ platforms: "" }).platforms).toEqual([]);
    expect(parseDiscoverParams({}).platforms).toEqual([...ALL_PLATFORMS]);
  });

  it("clamps limit and truncates long queries", () => {
    expect(parseDiscoverParams({ limit: "5000" }).limit).toBe(720);
    expect(parseDiscoverParams({ limit: "72" }).limit).toBe(72);
    expect(parseDiscoverParams({ q: "a".repeat(400) }).q.length).toBe(200);
  });
});

describe("buildDiscoverSearch", () => {
  it("omits defaults and round-trips non-default params", () => {
    expect(buildDiscoverSearch(makeParams())).toBe("");
    const params = makeParams({
      q: "gtm engine",
      category: "viral",
      format: "text",
      includeReplies: true,
      platforms: ["x", "linkedin"],
      followersMin: 500,
      followersMax: 50_000,
      minOutlier: 5,
      pctTop: 5,
      withinDays: 90,
      sort: "likes",
      layout: "list",
      limit: 108,
      post: "abc123",
    });
    const search = buildDiscoverSearch(params);
    const record: Record<string, string> = {};
    new URLSearchParams(search.slice(1)).forEach((value, key) => {
      record[key] = value;
    });
    expect(parseDiscoverParams(record)).toEqual(params);
  });

  it("round-trips empty platform selection", () => {
    const search = buildDiscoverSearch(makeParams({ platforms: [] }));
    expect(search).toBe("?platforms=");
    expect(parseDiscoverParams({ platforms: "" }).platforms).toEqual([]);
  });
});

describe("countActiveFilters", () => {
  it("counts advanced filters, format, replies and platform changes", () => {
    expect(countActiveFilters(makeParams())).toBe(0);
    expect(
      countActiveFilters(
        makeParams({
          format: "media",
          includeReplies: true,
          platforms: ["x"],
          followersMin: 100,
          followersMax: 10_000,
          minOutlier: 3,
          pctTop: 10,
          withinDays: 7,
        }),
      ),
    ).toBe(8);
    expect(countActiveFilters(makeParams({ sort: "views", layout: "list", q: "abc" }))).toBe(0);
  });
});

describe("resolveOutlierRules", () => {
  it("returns defaults when settings are missing or malformed", () => {
    expect(resolveOutlierRules(undefined)).toEqual(DEFAULT_RULES);
    expect(resolveOutlierRules(null)).toEqual(DEFAULT_RULES);
    expect(resolveOutlierRules("nope")).toEqual(DEFAULT_RULES);
    expect(resolveOutlierRules({ breakoutX: "5", viralDays: null })).toEqual(DEFAULT_RULES);
  });

  it("merges valid workspace overrides over defaults", () => {
    const rules = resolveOutlierRules({
      breakoutX: 4,
      hiddenGemX: 2.5,
      hiddenFollowers: 25_000,
      viralDays: 21,
      viralX: 4,
      allTimePercentile: 0.95,
      minBaselinePosts: 10,
      minSamples: 8,
    });
    expect(rules).toEqual({
      breakoutX: 4,
      hiddenGemX: 2.5,
      hiddenFollowers: 25_000,
      viralDays: 21,
      viralX: 4,
      allTimePercentile: 0.95,
      minBaselinePosts: 10,
      minSamples: 8,
    });
  });

  it("ignores out-of-range overrides", () => {
    const rules = resolveOutlierRules({
      breakoutX: 0,
      hiddenFollowers: -1,
      allTimePercentile: 2,
      viralDays: Number.NaN,
    });
    expect(rules).toEqual(DEFAULT_RULES);
  });
});

describe("category predicate", () => {
  const rules = DEFAULT_RULES;

  it("computes breakout, hidden gem, viral and all-time flags", () => {
    const flags = categoryFlagsForPost(
      {
        multiple: 5,
        percentile: 0.995,
        followers: 4_000,
        postedAt: "2026-12-18T00:00:00Z",
      },
      rules,
      AS_OF,
    );
    expect(flags).toEqual({
      breakout: true,
      hiddenGem: true,
      viralNow: true,
      allTimeGreat: true,
    });
  });

  it("uses strict follower ceiling and hidden gem multiple", () => {
    const atCeiling = categoryFlagsForPost(
      { multiple: 3, percentile: 0.5, followers: 10_000, postedAt: "2026-12-01T00:00:00Z" },
      rules,
      AS_OF,
    );
    expect(atCeiling.hiddenGem).toBe(false);
    expect(atCeiling.breakout).toBe(false);
    expect(atCeiling.viralNow).toBe(false);

    const underCeiling = categoryFlagsForPost(
      { multiple: 3, percentile: 0.5, followers: 9_999, postedAt: "2026-12-01T00:00:00Z" },
      rules,
      AS_OF,
    );
    expect(underCeiling.hiddenGem).toBe(true);
  });

  it("requires viral posts inside the window and excludes future-dated posts", () => {
    const old = categoryFlagsForPost(
      { multiple: 8, percentile: 0.5, followers: 20_000, postedAt: "2026-12-01T00:00:00Z" },
      rules,
      AS_OF,
    );
    expect(old.viralNow).toBe(false);
    expect(old.breakout).toBe(true);

    const future = categoryFlagsForPost(
      { multiple: 8, percentile: 0.5, followers: 20_000, postedAt: "2026-12-24T00:00:00Z" },
      rules,
      AS_OF,
    );
    expect(future.viralNow).toBe(false);
  });

  it("handles null multiple and null percentile gracefully", () => {
    const flags = categoryFlagsForPost(
      { multiple: null, percentile: 0.999, followers: 100, postedAt: "2026-12-20T00:00:00Z" },
      rules,
      AS_OF,
    );
    expect(flags.breakout).toBe(false);
    expect(flags.hiddenGem).toBe(false);
    expect(flags.viralNow).toBe(false);
    expect(flags.allTimeGreat).toBe(true);

    const noPct = categoryFlagsForPost(
      { multiple: 12, percentile: null, followers: 100, postedAt: "2026-12-20T00:00:00Z" },
      rules,
      AS_OF,
    );
    expect(noPct.allTimeGreat).toBe(false);
  });

  it("respects custom workspace thresholds", () => {
    const custom = resolveOutlierRules({ breakoutX: 10, hiddenGemX: 2, viralDays: 3 });
    const flags = categoryFlagsForPost(
      { multiple: 6, percentile: 0.9, followers: 1_000, postedAt: "2026-12-22T00:00:00Z" },
      custom,
      AS_OF,
    );
    expect(flags.breakout).toBe(false);
    expect(flags.hiddenGem).toBe(true);
    expect(flags.viralNow).toBe(true);
  });

  it("matches categories including saved", () => {
    const flags = { breakout: true, hiddenGem: false, viralNow: false, allTimeGreat: false };
    expect(matchesDiscoverCategory("all", flags, false)).toBe(true);
    expect(matchesDiscoverCategory("breakouts", flags, false)).toBe(true);
    expect(matchesDiscoverCategory("hidden", flags, false)).toBe(false);
    expect(matchesDiscoverCategory("viral", flags, false)).toBe(false);
    expect(matchesDiscoverCategory("greats", flags, false)).toBe(false);
    expect(matchesDiscoverCategory("saved", flags, true)).toBe(true);
    expect(matchesDiscoverCategory("saved", flags, false)).toBe(false);
  });
});

describe("passesDiscoverFilters", () => {
  const rules = DEFAULT_RULES;

  it("hides replies by default and always hides reposts", () => {
    const reply = makePost({ kind: "reply" });
    const quote = makePost({ kind: "quote" });
    const repost = makePost({ kind: "repost" });
    const base = makeParams();
    expect(passesDiscoverFilters(reply, base, rules, AS_OF)).toBe(false);
    expect(passesDiscoverFilters(quote, base, rules, AS_OF)).toBe(true);
    expect(passesDiscoverFilters(repost, base, rules, AS_OF)).toBe(false);
    expect(
      passesDiscoverFilters(repost, makeParams({ includeReplies: true }), rules, AS_OF),
    ).toBe(false);
    expect(
      passesDiscoverFilters(reply, makeParams({ includeReplies: true }), rules, AS_OF),
    ).toBe(true);
  });

  it("filters by format", () => {
    const textPost = makePost({ media: null });
    const imagePost = makePost({ media: { type: "image", src: "/a.jpg" } });
    const videoPost = makePost({ media: { type: "video", src: "/b.jpg" } });
    expect(matchesPostFormat(imagePost, "media")).toBe(true);
    expect(matchesPostFormat(textPost, "media")).toBe(false);
    expect(matchesPostFormat(videoPost, "video")).toBe(true);
    expect(matchesPostFormat(imagePost, "video")).toBe(false);
    expect(matchesPostFormat(textPost, "text")).toBe(true);
    expect(matchesPostFormat(imagePost, "text")).toBe(false);
    expect(matchesPostFormat(textPost, "all")).toBe(true);
  });

  it("matches search tokens across text, creator name, handle, type and bio", () => {
    const post = makePost();
    expect(matchesSearchTokens(post, "")).toBe(true);
    expect(matchesSearchTokens(post, "OUTBOUND")).toBe(true);
    expect(matchesSearchTokens(post, "outbound danni")).toBe(true);
    expect(matchesSearchTokens(post, "outbound gtm")).toBe(true); // creator type
    expect(matchesSearchTokens(post, "handle:dannichen")).toBe(false);
    expect(matchesSearchTokens(makePost({ text: "hello" }), "gtm")).toBe(true); // bio/type
    expect(
      matchesSearchTokens(
        makePost({ text: "hello", creatorBio: "", creatorType: "", creatorHandle: "DanniChen" }),
        "gtm",
      ),
    ).toBe(false);
  });

  it("filters by platform, followers and outlier score", () => {
    const post = makePost({ platform: "x", followers: 8_000, multiple: 4 });
    expect(
      passesDiscoverFilters(post, makeParams({ platforms: ["youtube"] }), rules, AS_OF),
    ).toBe(false);
    expect(passesDiscoverFilters(post, makeParams({ platforms: [] }), rules, AS_OF)).toBe(false);
    expect(
      passesDiscoverFilters(post, makeParams({ platforms: ["x", "linkedin"] }), rules, AS_OF),
    ).toBe(true);
    expect(
      passesDiscoverFilters(post, makeParams({ followersMin: 8_000 }), rules, AS_OF),
    ).toBe(true);
    expect(
      passesDiscoverFilters(post, makeParams({ followersMin: 8_001 }), rules, AS_OF),
    ).toBe(false);
    expect(
      passesDiscoverFilters(post, makeParams({ followersMax: 8_000 }), rules, AS_OF),
    ).toBe(true);
    expect(
      passesDiscoverFilters(post, makeParams({ followersMax: 7_999 }), rules, AS_OF),
    ).toBe(false);
    expect(
      passesDiscoverFilters(post, makeParams({ minOutlier: 4 }), rules, AS_OF),
    ).toBe(true);
    expect(
      passesDiscoverFilters(post, makeParams({ minOutlier: 5 }), rules, AS_OF),
    ).toBe(false);
    expect(
      passesDiscoverFilters(makePost({ multiple: null }), makeParams({ minOutlier: 1 }), rules, AS_OF),
    ).toBe(false);
  });

  it("filters by top percentile, posted within and categories", () => {
    const topPost = makePost({ percentile: 0.995 });
    expect(matchesTopPercentile(0.995, 1)).toBe(true);
    expect(matchesTopPercentile(0.985, 1)).toBe(false);
    expect(matchesTopPercentile(0.96, 5)).toBe(true);
    expect(matchesTopPercentile(0.89, 10)).toBe(false);
    expect(matchesTopPercentile(null, 10)).toBe(false);
    expect(matchesTopPercentile(null, null)).toBe(true);
    expect(
      passesDiscoverFilters(topPost, makeParams({ pctTop: 1 }), rules, AS_OF),
    ).toBe(true);

    const recent = makePost({ postedAt: "2026-12-20T00:00:00Z" });
    expect(
      passesDiscoverFilters(recent, makeParams({ withinDays: 7 }), rules, AS_OF),
    ).toBe(true);
    expect(
      passesDiscoverFilters(
        makePost({ postedAt: "2026-11-01T00:00:00Z" }),
        makeParams({ withinDays: 7 }),
        rules,
        AS_OF,
      ),
    ).toBe(false);

    expect(
      passesDiscoverFilters(makePost({ multiple: 5 }), makeParams({ category: "breakouts" }), rules, AS_OF),
    ).toBe(true);
    expect(
      passesDiscoverFilters(makePost({ multiple: 4 }), makeParams({ category: "breakouts" }), rules, AS_OF),
    ).toBe(false);
    expect(
      passesDiscoverFilters(
        makePost({ multiple: 3, followers: 500 }),
        makeParams({ category: "hidden" }),
        rules,
        AS_OF,
      ),
    ).toBe(true);
    expect(
      passesDiscoverFilters(
        makePost({ multiple: 4 }),
        makeParams({ category: "viral" }),
        rules,
        AS_OF,
      ),
    ).toBe(true);
    expect(
      passesDiscoverFilters(
        makePost({ postedAt: "2026-10-01T00:00:00Z" }),
        makeParams({ category: "viral" }),
        rules,
        AS_OF,
      ),
    ).toBe(false);
    expect(
      passesDiscoverFilters(
        makePost({ percentile: 0.99 }),
        makeParams({ category: "greats" }),
        rules,
        AS_OF,
      ),
    ).toBe(true);
    expect(
      passesDiscoverFilters(
        makePost({ saved: true }),
        makeParams({ category: "saved" }),
        rules,
        AS_OF,
      ),
    ).toBe(true);
    expect(
      passesDiscoverFilters(
        makePost({ saved: false }),
        makeParams({ category: "saved" }),
        rules,
        AS_OF,
      ),
    ).toBe(false);
  });
});

describe("outlier math box", () => {
  it("formats the division formula with baseline and percentile context", () => {
    const summary = buildOutlierMath({
      views: 30_000,
      multiple: 6,
      baseline: {
        median: 5_000,
        sampleSize: 30,
        nonNullSamples: 30,
        windowDays: 30,
        methodVersion: "v1",
        metric: "views",
      },
      percentile: 0.995,
      totalPosts: 2_031,
    });
    expect(summary.headline).toBe("6×");
    expect(summary.formula).toBe("30,000 views ÷ 5,000 creator median = 6×");
    expect(summary.detail).toContain("sample size 30 posts");
    expect(summary.detail).toContain("30-day window");
    expect(summary.detail).toContain("Top 1% of all 2,031 posts by views.");
  });

  it("handles null multiple and missing baseline gracefully", () => {
    const summary = buildOutlierMath({
      views: 120,
      multiple: null,
      baseline: null,
      percentile: null,
      totalPosts: 2_031,
    });
    expect(summary.headline).toBe("—");
    expect(summary.formula).toContain("No eligible creator baseline");
    expect(summary.detail).toContain("20 posts");
  });

  it("handles missing views and fallback median", () => {
    expect(
      buildOutlierMath({
        views: null,
        multiple: null,
        baseline: null,
        percentile: 0.5,
        totalPosts: 100,
      }).formula,
    ).toContain("No view count");
    const withFallback = buildOutlierMath({
      views: 10_000,
      multiple: 4,
      baseline: null,
      percentile: null,
      totalPosts: 100,
      fallbackMedian: 2_500,
    });
    expect(withFallback.formula).toBe("10,000 views ÷ 2,500 creator median = 4×");
  });
});

describe("masonry column distribution", () => {
  it("preserves every post and returns the requested column count", () => {
    const posts = Array.from({ length: 13 }, (_, index) => ({
      id: `p-${index}`,
      text: "x".repeat(index % 2 === 0 ? 80 : 420),
      media: index % 3 === 0 ? { type: "video", src: "/m.jpg" } : null,
      kind: index === 5 ? "reply" : "post",
    }));
    const columns = distributeMasonry(posts, 4);
    expect(columns).toHaveLength(4);
    const ids = columns.flat().map((post) => post.id);
    expect(ids).toHaveLength(posts.length);
    expect(new Set(ids).size).toBe(posts.length);
    expect(distributeMasonry(posts, 4)).toEqual(columns);
    expect(distributeMasonry(posts, 2)).toHaveLength(2);
  });

  it("estimates taller cards for media and replies", () => {
    const plain = estimateCardHeight({ text: "abc", media: null, kind: "post" });
    const media = estimateCardHeight({
      text: "abc",
      media: { type: "video", src: "/m.jpg" },
      kind: "post",
    });
    const reply = estimateCardHeight({ text: "abc", media: null, kind: "reply" });
    expect(media).toBeGreaterThan(plain);
    expect(reply).toBe(plain + 22);
  });

  it("places the first item in column 0", () => {
    const posts = [
      { id: "a", text: "short", media: null, kind: "post" },
      { id: "b", text: "short", media: null, kind: "post" },
    ];
    const columns = distributeMasonry(posts, 4);
    expect(columns[0][0].id).toBe("a");
    expect(columns[1][0].id).toBe("b");
  });
});

describe("format helpers", () => {
  it("formats compact numbers and integers", () => {
    expect(formatNumber(999)).toBe("999");
    expect(formatNumber(1_360)).toBe("1.4K");
    expect(formatNumber(125_000)).toBe("125K");
    expect(formatNumber(1_500_000)).toBe("1.5M");
    expect(formatNumber(null)).toBe("—");
    expect(formatInt(2031)).toBe("2,031");
    expect(formatInt(null)).toBe("—");
  });

  it("formats outlier ratios with tiers", () => {
    expect(formatRatio(5)).toBe("5×");
    expect(formatRatio(3.657)).toBe("3.66×");
    expect(formatRatio(12.4)).toBe("12×");
    expect(formatRatio(null)).toBe("—");
    expect(ratioTier(4)).toBe("");
    expect(ratioTier(10)).toBe("mid");
    expect(ratioTier(50)).toBe("top");
    expect(ratioTier(null)).toBe("");
  });

  it("converts DB percentile (0..1) to top percentile labels and tiers", () => {
    expect(percentileLabel(0.9999)).toBe("Top 0.1%");
    expect(percentileLabel(0.995)).toBe("Top 1%");
    expect(percentileLabel(0.97)).toBe("Top 3%");
    expect(percentileLabel(0.9)).toBeNull();
    expect(percentileLabel(null)).toBeNull();
    expect(percentileTier(0.995)).toBe("p1");
    expect(percentileTier(0.97)).toBe("p3");
  });

  it("formats relative timestamps against the provided as-of", () => {
    expect(relativeTime("2026-12-23T20:00:00Z", AS_OF)).toBe("4h");
    expect(relativeTime("2026-12-18T00:00:00Z", AS_OF)).toBe("6d");
    expect(relativeTime("2026-12-01T00:00:00Z", AS_OF)).toBe("3w");
    expect(relativeTime("2026-10-01T00:00:00Z", AS_OF)).toBe("3mo");
    expect(relativeTime("2024-01-01T00:00:00Z", AS_OF)).toBe("3y");
    expect(formatDateShort("2026-12-18T16:28:04Z")).toBe("18 Dec 2026");
    expect(formatDateTimeUtc("2026-12-18T16:28:04Z")).toBe("18 Dec, 16:28 UTC");
  });

  it("splits text into URL and plain segments", () => {
    expect(linkifySegments("see https://t.co/abc now")).toEqual([
      { text: "see ", url: false },
      { text: "https://t.co/abc", url: true },
      { text: " now", url: false },
    ]);
    expect(linkifySegments("plain text")).toEqual([{ text: "plain text", url: false }]);
  });

  it("normalizes media payloads and creator type classes", () => {
    expect(mediaSummary({ type: "video", src: "/media/x.jpg" })).toEqual({
      type: "video",
      src: "/media/x.jpg",
    });
    expect(mediaSummary({ src: "/media/x.jpg" })).toEqual({ type: "image", src: "/media/x.jpg" });
    expect(mediaSummary(null)).toBeNull();
    expect(mediaSummary("bad")).toBeNull();
    expect(mediaSummary({ src: "" })).toBeNull();
    expect(creatorTypeClass("GTM Engineer")).toBe("t-gtm");
    expect(creatorTypeClass("Founder")).toBe("t-founder");
    expect(creatorTypeClass("Content & Creative")).toBe("t-content");
    expect(creatorTypeClass("AI & Automation")).toBe("t-ai");
    expect(creatorTypeClass("Other")).toBe("t-muted");
  });
});

describe("client API parsers", () => {
  it("parses saved post id payload shapes", () => {
    expect(parseSavedPostIds({ postIds: ["a", "b", "a"] })).toEqual(["a", "b"]);
    expect(parseSavedPostIds({ savedPostIds: ["c"] })).toEqual(["c"]);
    expect(parseSavedPostIds(["a", "b"])).toEqual(["a", "b"]);
    expect(parseSavedPostIds({ items: [{ postId: "x" }, { id: "y" }, { nope: 1 }] })).toEqual([
      "x",
      "y",
    ]);
    expect(parseSavedPostIds(null)).toEqual([]);
  });

  it("parses lists and selects post-target lists with Saved first", () => {
    const lists = parseListOptions({
      lists: [
        { id: "gtm-engineers", name: "GTM Engineers", kind: "creators", builtin: false, postCount: 8 },
        { id: "saved", name: "Saved posts", kind: "posts", builtin: true, postCount: 6 },
        { id: "hooks", name: "Hooks", kind: "posts", builtin: false, postCount: 2, description: "x" },
        { id: "bad" },
        { id: "hooks", name: "Duplicate" },
      ],
    });
    expect(lists.map((list) => list.id)).toEqual(["gtm-engineers", "saved", "hooks"]);
    expect(lists[0].kind).toBe("creators");
    const targets = postTargetLists(lists);
    expect(targets.map((list) => list.id)).toEqual(["saved", "hooks"]);
    expect(defaultSavedListOption(4)).toMatchObject({ id: "saved", builtin: true, postCount: 4 });
    expect(parseCreatedList({ list: { id: "new-list", name: "New list", kind: "posts" } })).toMatchObject({
      id: "new-list",
      name: "New list",
      kind: "posts",
    });
    expect(parseCreatedList(null)).toBeNull();
  });
});
