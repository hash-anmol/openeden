import { describe, expect, it } from "vitest";
import {
  ALLOWED_DAILY_TIMES,
  DEFAULT_CREATOR_TYPES,
  DEFAULT_OUTLIER_RULES,
  mergeOutlierRules,
  readCreatorTypes,
  shouldUseDemoApify,
  validateActorConfigPatch,
  validateApifyTokenFormat,
  validateBudgetCap,
  validateCreatorTypes,
  validateDailyTime,
  validateMaxPostsPerRun,
  validateOutlierRulesPatch,
  validateRunFrequency,
  validateTimezone,
  validateWorkspaceName,
  SettingsValidationError,
} from "@/server/settings/rules";
import { categorizePost, DEFAULT_RULES } from "@/lib/scoring";
import { computeScoresForPosts, type FeedPostRow } from "@/lib/scoring-db";
import { PLATFORMS } from "@/lib/adapters/registry";

const AS_OF = new Date("2026-12-23T12:00:00Z");

describe("outlier rules defaults and merging", () => {
  it("returns defaults for empty, null or garbage input", () => {
    expect(mergeOutlierRules(null)).toEqual(DEFAULT_RULES);
    expect(mergeOutlierRules(undefined)).toEqual(DEFAULT_RULES);
    expect(mergeOutlierRules([])).toEqual(DEFAULT_RULES);
    expect(mergeOutlierRules("nope")).toEqual(DEFAULT_RULES);
  });

  it("merges partial JSONB values and ignores unknown or non-numeric fields", () => {
    const merged = mergeOutlierRules({
      breakoutX: 8,
      hiddenFollowers: 25000,
      includeReplies: true,
      unknown: 42,
      viralX: "4",
    });
    expect(merged.breakoutX).toBe(8);
    expect(merged.hiddenFollowers).toBe(25000);
    expect(merged.viralX).toBe(4);
    expect(merged.hiddenGemX).toBe(DEFAULT_RULES.hiddenGemX);
    expect(merged.allTimePercentile).toBe(DEFAULT_RULES.allTimePercentile);
    expect("includeReplies" in merged).toBe(false);
    expect("unknown" in merged).toBe(false);
  });

  it("validates a partial patch against ranges while preserving current values", () => {
    const current = { ...DEFAULT_OUTLIER_RULES, breakoutX: 6 };
    const next = validateOutlierRulesPatch(
      {
        hiddenGemX: 2.5,
        hiddenFollowers: 25000,
        viralDays: 21,
        viralX: 4,
        allTimePercentile: 0.95,
      },
      current,
    );
    expect(next).toEqual({
      ...current,
      hiddenGemX: 2.5,
      hiddenFollowers: 25000,
      viralDays: 21,
      viralX: 4,
      allTimePercentile: 0.95,
    });
    expect(() => validateOutlierRulesPatch({ breakoutX: 0 }, current)).toThrow(SettingsValidationError);
    expect(() => validateOutlierRulesPatch({ breakoutX: 1000 }, current)).toThrow(SettingsValidationError);
    expect(() => validateOutlierRulesPatch({ viralDays: 7.5 }, current)).toThrow(SettingsValidationError);
    expect(() => validateOutlierRulesPatch({ hiddenFollowers: 10.5 }, current)).toThrow(SettingsValidationError);
    expect(() => validateOutlierRulesPatch({ allTimePercentile: 99 }, current)).toThrow(SettingsValidationError);
    expect(() => validateOutlierRulesPatch({ breakoutX: "5" }, current)).toThrow(SettingsValidationError);
    expect(() => validateOutlierRulesPatch([], current)).toThrow(SettingsValidationError);
  });
});

describe("creator types validation", () => {
  it("trims, preserves order and returns a clean list", () => {
    expect(validateCreatorTypes(["  GTM Engineer ", "Founder", "RevOps"])).toEqual([
      "GTM Engineer",
      "Founder",
      "RevOps",
    ]);
    expect(readCreatorTypes(null)).toEqual(DEFAULT_CREATOR_TYPES);
    expect(readCreatorTypes([])).toEqual(DEFAULT_CREATOR_TYPES);
  });

  it("rejects empty, duplicate, overly long and non-string entries", () => {
    expect(() => validateCreatorTypes([])).toThrow(/at least one/i);
    expect(() => validateCreatorTypes(["GTM Engineer", "  "])).toThrow(/empty/i);
    expect(() => validateCreatorTypes(["Founder", "founder"])).toThrow(/Duplicate/i);
    expect(() => validateCreatorTypes(["x".repeat(41)])).toThrow(/40 characters/i);
    expect(() => validateCreatorTypes([1, 2] as unknown[])).toThrow(SettingsValidationError);
    expect(() => validateCreatorTypes(Array.from({ length: 21 }, (_, i) => `Type ${i}`))).toThrow(
      /20 creator types/i,
    );
    expect(() => validateCreatorTypes(["Bad\nName"])).toThrow(/control/i);
  });
});

describe("schedule, workspace and budget validation", () => {
  it("accepts prototype daily time choices and range endpoints", () => {
    for (const time of ALLOWED_DAILY_TIMES) {
      expect(validateDailyTime(time)).toBe(time);
    }
    expect(() => validateDailyTime("04:00")).toThrow(SettingsValidationError);
    expect(() => validateDailyTime("6:00")).toThrow(SettingsValidationError);
  });

  it("validates timezone via Intl", () => {
    expect(validateTimezone("Asia/Kolkata")).toBe("Asia/Kolkata");
    expect(validateTimezone(" UTC ")).toBe("UTC");
    expect(() => validateTimezone("Mars/Olympus")).toThrow(/Unknown timezone/i);
    expect(() => validateTimezone("")).toThrow(SettingsValidationError);
  });

  it("validates max posts and run frequency", () => {
    expect(validateMaxPostsPerRun(100)).toBe(100);
    expect(validateMaxPostsPerRun(200)).toBe(200);
    expect(validateMaxPostsPerRun(500)).toBe(500);
    expect(() => validateMaxPostsPerRun(150)).toThrow(/100, 200, 500/);
    expect(() => validateMaxPostsPerRun(200.5)).toThrow(SettingsValidationError);
    expect(validateRunFrequency("daily")).toBe("daily");
    expect(() => validateRunFrequency("hourly")).toThrow(SettingsValidationError);
  });

  it("validates workspace names and budget caps", () => {
    expect(validateWorkspaceName("  Anmol's GTM Lab  ")).toBe("Anmol's GTM Lab");
    expect(() => validateWorkspaceName("   ")).toThrow(/required/i);
    expect(() => validateWorkspaceName("x".repeat(81))).toThrow(/80 characters/);
    expect(validateBudgetCap(5)).toBe(5);
    expect(validateBudgetCap(12.345)).toBe(12.35);
    expect(() => validateBudgetCap(0.99)).toThrow(/\$1 and \$100/);
    expect(() => validateBudgetCap(101)).toThrow(/\$1 and \$100/);
    expect(() => validateBudgetCap(Number.NaN)).toThrow(/number/i);
  });
});

describe("Apify token validation and demo-mode routing", () => {
  it("validates token shape without touching the network", () => {
    expect(validateApifyTokenFormat("apify_api_demo_1234567890")).toBeNull();
    expect(validateApifyTokenFormat("apify_api_x")).toMatch(/apify_api_/);
    expect(validateApifyTokenFormat("")).toMatch(/required/i);
    expect(validateApifyTokenFormat("not_an_apify_token")).toMatch(/start with apify_api_/);
  });

  it("routes demo tokens/workspaces to the mocked client and real tokens to the real client", () => {
    expect(shouldUseDemoApify({ token: "apify_api_demo_abc123456789" })).toBe(true);
    expect(shouldUseDemoApify({ token: "apify_api_real1234567890", workspaceDemoMode: true })).toBe(true);
    expect(shouldUseDemoApify({ token: "apify_api_real1234567890", instanceDemoMode: true })).toBe(true);
    expect(shouldUseDemoApify({ token: "apify_api_real1234567890", connectionStatus: "demo" })).toBe(true);
    expect(
      shouldUseDemoApify({
        token: "apify_api_real1234567890",
        workspaceDemoMode: false,
        instanceDemoMode: false,
        connectionStatus: "connected",
      }),
    ).toBe(false);
  });
});

describe("actor configuration validation", () => {
  it("merges platform actor and toggle patches with canonical slugs", () => {
    const merged = validateActorConfigPatch(
      { youtube: { enabled: false } },
      {
        platform: "x",
        actor: PLATFORMS.x.fallback,
        enabled: false,
      },
    );
    expect(merged.x).toEqual({ actor: PLATFORMS.x.fallback, enabled: false });
    expect(merged.youtube).toEqual({ enabled: false });

    const batch = validateActorConfigPatch(merged, {
      actorConfig: {
        linkedin: { actor: PLATFORMS.linkedin.actor, enabled: true },
        instagram: { actor: PLATFORMS.instagram.fallback },
      },
    });
    expect(batch.linkedin).toEqual({ actor: PLATFORMS.linkedin.actor, enabled: true });
    expect(batch.instagram.actor).toBe(PLATFORMS.instagram.fallback);
  });

  it("rejects unknown platforms, arbitrary actors and malformed entries", () => {
    expect(() =>
      validateActorConfigPatch({}, { platform: "myspace", enabled: true }),
    ).toThrow(/Unknown platform/);
    expect(() =>
      validateActorConfigPatch({}, { platform: "x", actor: "someone/random-actor" }),
    ).toThrow(/must be .*primary.*or.*fallback/i);
    expect(() =>
      validateActorConfigPatch({}, { platform: "x", enabled: "yes" as unknown as boolean }),
    ).toThrow(/boolean/i);
    expect(() => validateActorConfigPatch({}, { platform: "x" })).toThrow(/Provide an actor/i);
    expect(() =>
      validateActorConfigPatch({}, { actorConfig: { x: { enabled: "no" as unknown as boolean } } }),
    ).toThrow(/boolean/i);
    expect(() => validateActorConfigPatch({}, {})).toThrow(/No actor configuration/i);
    expect(() => validateActorConfigPatch({}, { actor: PLATFORMS.x.actor })).toThrow(/Platform is required/);
  });
});

describe("custom outlier rules drive scoring gates and categories", () => {
  const posts: FeedPostRow[] = Array.from({ length: 25 }, (_, index) => ({
    id: `post-${index}`,
    accountId: "acct-1",
    platform: "x",
    kind: "post",
    views: index === 0 ? 6000 : 1000,
    likes: 10,
    replies: 1,
    postedAt: new Date("2026-12-20T00:00:00Z"),
    media: null,
    origin: "local",
  }));

  it("honors minBaselinePosts and minSamples from custom rules", () => {
    const normal = computeScoresForPosts(posts, DEFAULT_RULES, AS_OF);
    const normalTop = normal.scores.find((score) => score.postId === "post-0");
    expect(normalTop?.eligible).toBe(true);
    expect(normalTop?.multiple).toBeCloseTo(6, 5);

    const strictBaseline = computeScoresForPosts(
      posts,
      { ...DEFAULT_RULES, minBaselinePosts: 26 },
      AS_OF,
    );
    const baselineTop = strictBaseline.scores.find((score) => score.postId === "post-0");
    expect(baselineTop?.eligible).toBe(false);
    expect(baselineTop?.multiple).toBeNull();

    const strictSamples = computeScoresForPosts(
      posts,
      { ...DEFAULT_RULES, minSamples: 30 },
      AS_OF,
    );
    expect(strictSamples.scores.every((score) => score.multiple === null)).toBe(true);
  });

  it("categorizes posts with custom breakout, hidden gem, viral and percentile thresholds", () => {
    const postedAt = new Date("2026-12-13T00:00:00Z");
    const multiple = 6;
    const followers = 15000;
    const percentile = 0.96;

    const defaultFlags = categorizePost({
      multiple,
      followers,
      percentile,
      postedAt,
      asOf: AS_OF,
      rules: DEFAULT_RULES,
    });
    expect(defaultFlags).toEqual({
      breakout: true,
      hiddenGem: false,
      viralNow: true,
      allTimeGreat: false,
    });

    const customFlags = categorizePost({
      multiple: 6,
      followers,
      percentile,
      postedAt,
      asOf: AS_OF,
      rules: {
        ...DEFAULT_RULES,
        breakoutX: 10,
        hiddenGemX: 3,
        hiddenFollowers: 20000,
        viralDays: 7,
        viralX: 3,
        allTimePercentile: 0.95,
      },
    });
    expect(customFlags).toEqual({
      breakout: false,
      hiddenGem: true,
      viralNow: false,
      allTimeGreat: true,
    });
  });
});
