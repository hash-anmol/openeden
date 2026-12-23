import { describe, expect, it } from "vitest";
import {
  categorizePost,
  computeBaseline,
  computeMultiple,
  DEFAULT_RULES,
  formatMultiple,
  median,
  percentRank,
  primaryMetric,
  selectBaselinePosts,
  topPercentileLabel,
} from "@/lib/scoring";

describe("median", () => {
  it("handles odd and even counts", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
  it("handles empty and single values", () => {
    expect(median([])).toBe(0);
    expect(median([42])).toBe(42);
  });
});

describe("primaryMetric", () => {
  it("uses views with likes fallback on X", () => {
    expect(primaryMetric({ platform: "x", views: 100, likes: 5 })).toEqual({ metric: "views", value: 100 });
    expect(primaryMetric({ platform: "x", likes: 5 })).toEqual({ metric: "likes", value: 5 });
  });
  it("sums likes and comments on LinkedIn", () => {
    expect(primaryMetric({ platform: "linkedin", likes: 10, comments: 4 })).toEqual({ metric: "engagement", value: 14 });
  });
  it("prefers views for Instagram reels, likes otherwise", () => {
    expect(primaryMetric({ platform: "instagram", kind: "reel", views: 500, likes: 20 })).toEqual({ metric: "views", value: 500 });
    expect(primaryMetric({ platform: "instagram", kind: "post", views: 500, likes: 20 })).toEqual({ metric: "likes", value: 20 });
  });
  it("uses views on YouTube", () => {
    expect(primaryMetric({ platform: "youtube", views: 900 })).toEqual({ metric: "views", value: 900 });
  });
});

describe("baseline", () => {
  const asOf = new Date("2026-12-23T00:00:00Z");
  const makePosts = (n: number, value: number, startDaysAgo = n) =>
    Array.from({ length: n }, (_, i) => ({
      postedAt: new Date(asOf.getTime() - (startDaysAgo - i) * 86400000).toISOString(),
      platform: "x",
      views: value,
      kind: i % 3 === 0 ? "reply" : "post",
    }));

  it("requires >= 20 baseline posts, >= 5 non-null samples, median > 0", () => {
    expect(computeBaseline(makePosts(19, 100), DEFAULT_RULES, asOf).eligible).toBe(false);
    const twenty = computeBaseline(makePosts(20, 100), DEFAULT_RULES, asOf);
    expect(twenty.eligible).toBe(true);
    expect(twenty.median).toBe(100);
    expect(computeBaseline(makePosts(25, 0), DEFAULT_RULES, asOf).eligible).toBe(false);
    expect(computeBaseline(makePosts(25, null as unknown as number), DEFAULT_RULES, asOf).eligible).toBe(false);
  });

  it("keeps replies in the baseline while Discover hides them by default", () => {
    const rows = Array.from({ length: 22 }, (_, i) => ({
      postedAt: new Date(asOf.getTime() - (22 - i) * 86400000).toISOString(),
      platform: "x",
      views: i === 0 ? 100000 : 100,
      kind: i % 2 === 0 ? "reply" : "post",
    }));
    const result = computeBaseline(rows, DEFAULT_RULES, asOf);
    expect(result.sampleSize).toBe(22);
    expect(result.nonNullSamples).toBe(22);
    const discoverVisible = rows.filter((r) => r.kind !== "reply");
    expect(discoverVisible).toHaveLength(11);
  });

  it("selects last 30 posts plus posts from the past 7 days", () => {
    const recent = Array.from({ length: 34 }, (_, i) => ({
      postedAt: new Date(asOf.getTime() - (7 - i / 5) * 86400000).toISOString(),
      platform: "x",
      views: 20,
      kind: "post",
    }));
    expect(selectBaselinePosts([...makePosts(5, 10, 60), ...recent], asOf)).toHaveLength(34);
  });

  it("computes ratio and handles zero medians", () => {
    expect(computeMultiple(500, { ...computeBaseline(makePosts(20, 100), DEFAULT_RULES, asOf) })).toBe(5);
    const zero = computeBaseline(makePosts(20, 0), DEFAULT_RULES, asOf);
    expect(computeMultiple(500, zero)).toBeNull();
  });
});

describe("percentile", () => {
  it("ranks values with percent_rank semantics", () => {
    const sorted = [10, 20, 30, 40];
    expect(percentRank(sorted, 10)).toBe(0);
    expect(percentRank(sorted, 25)).toBeCloseTo(2 / 3);
    expect(percentRank(sorted, 40)).toBe(1);
    expect(percentRank([10], 10)).toBe(0);
  });

  it("formats top percentile labels", () => {
    expect(topPercentileLabel(0.9999)).toBe("Top 0.1%");
    expect(topPercentileLabel(0.995)).toBe("Top 1%");
    expect(topPercentileLabel(0.98)).toBe("Top 3%");
    expect(topPercentileLabel(0.5)).toBeNull();
  });
});

describe("category boundaries", () => {
  const asOf = new Date("2026-12-23T00:00:00Z");
  const base = { followers: 50000, percentile: 0.5, postedAt: asOf, asOf, rules: DEFAULT_RULES };

  it("breakout requires >= 5x", () => {
    expect(categorizePost({ ...base, multiple: 4.99 }).breakout).toBe(false);
    expect(categorizePost({ ...base, multiple: 5 }).breakout).toBe(true);
  });
  it("hidden gem requires >= 3x and followers < 10000", () => {
    expect(categorizePost({ ...base, multiple: 3, followers: 9999 }).hiddenGem).toBe(true);
    expect(categorizePost({ ...base, multiple: 3, followers: 10000 }).hiddenGem).toBe(false);
    expect(categorizePost({ ...base, multiple: 2.99, followers: 100 }).hiddenGem).toBe(false);
  });
  it("viral now requires within 14 days and >= 3x", () => {
    expect(categorizePost({ ...base, multiple: 3, postedAt: new Date(asOf.getTime() - 14 * 86400000) }).viralNow).toBe(true);
    expect(categorizePost({ ...base, multiple: 3, postedAt: new Date(asOf.getTime() - 15 * 86400000) }).viralNow).toBe(false);
    expect(categorizePost({ ...base, multiple: 2.99 }).viralNow).toBe(false);
  });
  it("all-time great requires percentile >= 0.99", () => {
    expect(categorizePost({ ...base, multiple: null, percentile: 0.989 }).allTimeGreat).toBe(false);
    expect(categorizePost({ ...base, multiple: null, percentile: 0.99 }).allTimeGreat).toBe(true);
  });
  it("respects custom thresholds", () => {
    const custom = { ...DEFAULT_RULES, breakoutX: 10, hiddenFollowers: 5000 };
    expect(categorizePost({ ...base, multiple: 5, rules: custom }).breakout).toBe(false);
    expect(categorizePost({ ...base, multiple: 10, followers: 4999, rules: custom }).hiddenGem).toBe(true);
  });
});

describe("formatMultiple", () => {
  it("formats null, small and large multiples", () => {
    expect(formatMultiple(null)).toBe("—");
    expect(formatMultiple(3.456)).toBe("3.46×");
    expect(formatMultiple(202.7)).toBe("203×");
  });
});
