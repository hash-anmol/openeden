import { describe, expect, it } from "vitest";
import { PLATFORM_ORDER, PLATFORMS } from "@/lib/adapters/registry";
import { getAdapter } from "@/lib/adapters";
import {
  buildRunPlan,
  estimatePlatformReserveUsd,
  mergeActorOverrides,
  resolvePlatformActor,
  type PlanConfigInput,
} from "@/lib/scraping/run-plan";
import { buildDemoDatasetItems } from "@/lib/scraping/demo-dataset";
import { formatDurationMs } from "@/lib/scraping/format";

function xConfig(i: number, overrides: Partial<PlanConfigInput> = {}): PlanConfigInput {
  return {
    configId: `tc-${i}`,
    accountId: `acc-${i}`,
    creatorId: `cr-${i}`,
    platform: "x",
    handle: `creator${i}`,
    name: `Creator ${i}`,
    followers: 1000 + i,
    medianViews: 500,
    maxItems: 200,
    enabled: true,
    ...overrides,
  };
}

describe("run plan", () => {
  it("builds a 19-creator X plan using actual backfill caps for its reserve", () => {
    const configs = Array.from({ length: 19 }, (_, i) => xConfig(i));
    const plan = buildRunPlan({ configs, overrides: {} });
    expect(plan.creatorsCount).toBe(19);
    expect(plan.platforms).toHaveLength(1);
    expect(plan.platforms[0].platform).toBe("x");
    expect(plan.platforms[0].actor).toBe(PLATFORMS.x.actor);
    expect(plan.reserveUsd).toBe(0.59);
    expect(plan.excludedPlatforms).toEqual(["linkedin", "instagram", "youtube", "substack"]);
  });

  it("respects actor overrides and excludes disabled platforms from runs", () => {
    const configs = [
      xConfig(1),
      xConfig(2, { platform: "linkedin", configId: "tc-li", accountId: "acc-li" }),
    ];
    const overrides = mergeActorOverrides(
      { x: { actor: PLATFORMS.x.fallback } },
      { linkedin: { enabled: false } },
    );
    expect(resolvePlatformActor("x", overrides)).toBe(PLATFORMS.x.fallback);
    const plan = buildRunPlan({ configs, overrides });
    expect(plan.platforms.map((p) => p.platform)).toEqual(["x"]);
    expect(plan.platforms[0].actor).toBe("xquik/x-tweet-scraper");
    expect(plan.platforms[0].isFallback).toBe(true);
    expect(plan.excludedPlatforms).toContain("linkedin");
    expect(plan.creatorsCount).toBe(1);

    const disabledX = buildRunPlan({
      configs,
      overrides: { x: { enabled: false }, linkedin: { enabled: false } },
    });
    expect(disabledX.platforms).toHaveLength(0);
    expect(disabledX.creatorsCount).toBe(0);
  });

  it("ignores invalid actor overrides and disabled configs", () => {
    const configs = [xConfig(1, { enabled: false }), xConfig(2, { accountId: "" })];
    const overlaps = mergeActorOverrides({ x: { actor: "evil/actor" } });
    expect(resolvePlatformActor("x", overlaps)).toBe(PLATFORMS.x.actor);
    const plan = buildRunPlan({ configs, overrides: overlaps });
    expect(plan.platforms).toHaveLength(0);
  });

  it("estimates reserves per platform from actual caps plus start fee", () => {
    expect(estimatePlatformReserveUsd("x", 19)).toBe(0.59);
    expect(estimatePlatformReserveUsd("linkedin", 19)).toBe(1.15);
    expect(estimatePlatformReserveUsd("x", 0)).toBe(0);
    expect(estimatePlatformReserveUsd("youtube", 2)).toBe(0.11);
    expect(estimatePlatformReserveUsd("x", 19, 50)).toBe(0.31);
  });
});

describe("formatDurationMs", () => {
  it("formats fixture-like durations", () => {
    expect(formatDurationMs(185000)).toBe("3m 05s");
    expect(formatDurationMs(184600)).toBe("3m 05s");
    expect(formatDurationMs(2480000)).toBe("41m 20s");
    expect(formatDurationMs(40)).toBe("40ms");
    expect(formatDurationMs(1200)).toBe("1.2s");
  });
});

describe("demo dataset fixtures", () => {
  const now = new Date("2026-12-24T00:00:00Z");

  it("is deterministic per run and normalizes through all adapters", () => {
    for (const platform of PLATFORM_ORDER) {
      const target = {
        configId: `tc-${platform}`,
        accountId: `acc-${platform}`,
        creatorId: `cr-${platform}`,
        platform,
        handle: `demo_${platform}`,
        name: `Demo ${platform}`,
        bio: "bio",
        avatarUrl: null,
        followers: 5000,
        medianViews: 800,
        maxItems: 50,
      };
      const a = buildDemoDatasetItems({
        platform,
        actor: PLATFORMS[platform].actor,
        runId: "RUN-DEMO-1",
        targets: [target],
        now,
      });
      const b = buildDemoDatasetItems({
        platform,
        actor: PLATFORMS[platform].actor,
        runId: "RUN-DEMO-1",
        targets: [target],
        now,
      });
      expect(a).toHaveLength(2);
      expect(a).toEqual(b);
      expect(new Set(a.map((item) => String(item.id))).size).toBe(a.length);

      const adapter = getAdapter(platform);
      for (const raw of a) {
        const normalized = adapter.normalizeDatasetItem(raw, {
          platform,
          actor: PLATFORMS[platform].actor,
          workspaceId: "ws-test",
          asOf: now,
        });
        expect(normalized, `${platform} item should normalize`).not.toBeNull();
        expect(normalized!.post.platformPostId).toBe(String(raw.id));
        expect(normalized!.creator.handle).toBe(`demo_${platform}`);
        expect(normalized!.post.text.length).toBeGreaterThan(0);
      }
    }
  });

  it("produces unique post ids across runs", () => {
    const target = {
      configId: "tc-x",
      accountId: "acc-x",
      creatorId: "cr-x",
      platform: "x" as const,
      handle: "someone",
      name: "Someone",
      bio: null,
      avatarUrl: null,
      followers: 1000,
      medianViews: 300,
      maxItems: 50,
    };
    const runA = buildDemoDatasetItems({
      platform: "x",
      actor: PLATFORMS.x.actor,
      runId: "RUN-2001",
      targets: [target],
      now,
    });
    const runB = buildDemoDatasetItems({
      platform: "x",
      actor: PLATFORMS.x.actor,
      runId: "RUN-2002",
      targets: [target],
      now,
    });
    const idsA = new Set(runA.map((i) => String(i.id)));
    for (const item of runB) expect(idsA.has(String(item.id))).toBe(false);
  });
});
