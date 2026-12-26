import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { and, eq, inArray } from "drizzle-orm";

const auth = vi.hoisted(() => ({ ctx: null as Record<string, unknown> | null }));

vi.mock("@/server/auth/helpers", () => ({
  getActiveContext: async () => auth.ctx,
  requireActiveContext: async () => auth.ctx,
}));

import { env } from "@/lib/env";
import { db, pool } from "@/lib/db";
import {
  creatorPlatformAccounts,
  creators,
  listPosts,
  posts,
  savedPosts,
  tags,
  trackingConfigs,
  users,
  workspaceSettings,
  workspaces,
} from "@/db/schema";
import { DEFAULT_OUTLIER_RULES } from "@/server/settings/rules";
import {
  DEFAULT_RULES,
  baselineKindForPost,
} from "@/lib/scoring";
import { computeScoresForPosts, type FeedPostRow } from "@/lib/scoring-db";
import {
  FOLLOWERS_RANGES,
  buildDiscoverSearch,
  matchesPostFormat,
  parseDiscoverParams,
} from "@/lib/discover/filters";
import { getDiscoverPageData } from "@/server/discover/query";
import {
  getListDetail,
  updateSavedPostNote,
} from "@/server/lists/service";
import {
  MAX_USER_NOTE_LENGTH,
  validateUserNoteInput,
} from "@/server/lists/service";
import {
  MAX_BULK_IMPORT_LINES,
  parseBulkCreatorInput,
} from "@/lib/creators/bulk-parse";
import {
  buildTitleFramePrompt,
  buildTitleFrameSkeleton,
} from "@/lib/discover/title-frame";
import {
  buildPackagingItem,
  buildPackagingItems,
} from "@/lib/discover/packaging";
import { PackagingGallery } from "@/components/discover/PackagingGallery";

import {
  DELETE as deleteSavedPostRoute,
  GET as getSavedPostsRoute,
  PATCH as patchSavedPostsRoute,
  POST as postSavedPostRoute,
} from "@/app/api/saved-posts/route";
import { PATCH as patchPostSaveRoute } from "@/app/api/posts/[id]/save/route";
import { PATCH as patchSavedByIdRoute } from "@/app/api/saved/[postId]/route";
import { POST as postListRoute } from "@/app/api/lists/route";
import {
  PATCH as patchListItemsRoute,
  POST as postListItemRoute,
} from "@/app/api/lists/[id]/items/route";
import { PATCH as patchListItemRoute } from "@/app/api/lists/[id]/items/[postId]/route";
import { POST as postBulkCreatorsRoute } from "@/app/api/creators/bulk/route";

let dbAvailable = false;
const probe = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 1500 });
try {
  await probe.connect();
  await probe.query("select user_note from saved_posts limit 0");
  await probe.query("select user_note from list_posts limit 0");
  await probe.query("select id from tags limit 0");
  await probe.query("select title from posts limit 0");
  dbAvailable = true;
} catch {
  dbAvailable = false;
} finally {
  await probe.end().catch(() => {});
}

const suffix = `luk65-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const shortToken = Math.random().toString(36).slice(2, 8);
const USER_ID = `usr-${suffix}`;
const WS_A = `ws-a-${suffix}`;
const WS_B = `ws-b-${suffix}`;

const createdCreatorIds = new Set<string>();
const createdPostIds = new Set<string>();
const createdListIds = new Set<string>();

function makeCtx(workspaceId: string) {
  const workspaceName = workspaceId === WS_A ? "LUK65 A" : workspaceId === WS_B ? "LUK65 B" : "LUK65";
  return {
    user: {
      id: USER_ID,
      name: "LUK65 Tester",
      email: `${suffix}@openeden.test`,
      role: "admin",
    },
    workspace: {
      id: workspaceId,
      name: workspaceName,
      slug: workspaceId,
      onboardingComplete: true,
      settings: {
        outlierRules: DEFAULT_OUTLIER_RULES,
        creatorTypes: ["Founder"],
        defaultIncludeReplies: true,
        defaultIncludeReposts: false,
        dailyTime: "06:00",
        timezone: "UTC",
      },
    },
    instance: {},
  };
}

function jsonRequest(url: string, method: string, body: unknown): Request {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function cleanupDb() {
  const workspaceIds = [WS_A, WS_B];
  await pool.query("delete from saved_posts where workspace_id = any($1::text[])", [workspaceIds]);
  await pool.query("delete from lists where workspace_id = any($1::text[])", [workspaceIds]);
  await pool.query("delete from tags where workspace_id = any($1::text[])", [workspaceIds]);
  await pool.query("delete from tracking_configs where workspace_id = any($1::text[])", [
    workspaceIds,
  ]);
  if (createdPostIds.size > 0) {
    const ids = [...createdPostIds];
    await pool.query("delete from post_scores where post_id = any($1::text[])", [ids]);
    await pool.query("delete from posts where id = any($1::text[])", [ids]);
  }
  if (createdCreatorIds.size > 0) {
    const ids = [...createdCreatorIds];
    await pool.query(
      "delete from creator_platform_accounts where creator_id = any($1::text[])",
      [ids],
    );
    await pool.query("delete from creators where id = any($1::text[])", [ids]);
  }
  const bulkCreators = await pool.query<{ id: string }>(
    "select id from creators where handle like $1 or handle like $2 or handle like $3",
    [`lk65_${shortToken}%`, `lk65e_${shortToken}%`, `lk65yt_${shortToken}%`],
  );
  for (const row of bulkCreators.rows) createdCreatorIds.add(row.id);
  if (bulkCreators.rows.length > 0) {
    const ids = bulkCreators.rows.map((row) => row.id);
    await pool.query(
      "delete from creator_platform_accounts where creator_id = any($1::text[])",
      [ids],
    );
    await pool.query("delete from creators where id = any($1::text[])", [ids]);
  }
  createdPostIds.clear();
  createdCreatorIds.clear();
  createdListIds.clear();
}

async function insertCreatorWithAccount(input: {
  handle: string;
  platform?: string;
  followers: number;
  workspace?: string | null;
}) {
  const creatorId = `cr-${input.handle}-${randomUUID().slice(0, 6)}`;
  const accountId = `acc-${input.handle}-${randomUUID().slice(0, 6)}`;
  const platform = input.platform ?? "x";
  await db.insert(creators).values({
    id: creatorId,
    name: input.handle,
    handle: input.handle,
    bio: "",
    type: "Founder",
    origin: "local",
  });
  await db.insert(creatorPlatformAccounts).values({
    id: accountId,
    creatorId,
    platform,
    handle: input.handle,
    platformUserId: input.handle,
    followers: input.followers,
    enabled: true,
  });
  if (input.workspace) {
    await db.insert(trackingConfigs).values({
      id: `tc-${randomUUID()}`,
      workspaceId: input.workspace,
      accountId,
      platform,
      targetHandle: input.handle,
    });
  }
  createdCreatorIds.add(creatorId);
  return { creatorId, accountId };
}

async function insertPost(input: {
  id?: string;
  platform?: string;
  kind?: string;
  text?: string;
  title?: string | null;
  url?: string | null;
  mediaKind?: string | null;
  media?: unknown;
  views?: number | null;
  createdAt?: Date;
  accountId?: string | null;
  creatorId?: string | null;
}) {
  const postId = input.id ?? `post-${randomUUID()}`;
  await db.insert(posts).values({
    id: postId,
    platform: input.platform ?? "x",
    platformPostId: postId,
    kind: input.kind ?? "post",
    text: input.text ?? "LUK65 test post",
    title: input.title ?? null,
    url: input.url ?? null,
    mediaKind: (input.mediaKind ?? null) as "video" | "short" | "image" | "carousel" | "text" | null,
    media: input.media ?? null,
    views: input.views ?? 1000,
    likes: 10,
    replies: 1,
    postedAt: input.createdAt ?? new Date("2026-12-20T12:00:00Z"),
    origin: "local",
    accountId: input.accountId ?? null,
    creatorId: input.creatorId ?? null,
  });
  createdPostIds.add(postId);
  return postId;
}

describe("LUK-65 separate YouTube video vs Shorts baselines", () => {
  const asOf = new Date("2026-12-24T00:00:00Z");
  const ACCOUNT = "acc-yt-baseline-test";

  function ytPost(
    index: number,
    kind: "post" | "reel" | "repost",
    views: number,
    idPrefix: string,
  ): FeedPostRow {
    return {
      id: `${idPrefix}-${index}`,
      accountId: ACCOUNT,
      platform: "youtube",
      kind,
      mediaKind: kind === "reel" ? "short" : "video",
      url:
        kind === "reel"
          ? `https://www.youtube.com/shorts/${idPrefix}${index}`
          : `https://www.youtube.com/watch?v=${idPrefix}${index}`,
      title: kind === "reel" ? `Short ${index}` : `Video ${index}`,
      views,
      likes: 50,
      replies: 4,
      media: { type: "video", src: `/media/${idPrefix}-${index}.jpg` },
      postedAt: new Date(asOf.getTime() - (index + 1) * 86_400_000 * 2),
      origin: "local",
    };
  }

  function buildLongForm(): FeedPostRow[] {
    return Array.from({ length: 24 }, (_, i) => ytPost(i, "post", 1_000, "video"));
  }

  function buildShorts(views = 100): FeedPostRow[] {
    return Array.from({ length: 24 }, (_, i) => ytPost(i, "reel", views, "short"));
  }

  it("namespaces YouTube long-form as video and Shorts as reel", () => {
    expect(
      baselineKindForPost({ platform: "youtube", kind: "post", mediaKind: "video" }),
    ).toBe("video");
    expect(
      baselineKindForPost({ platform: "youtube", kind: "reel", mediaKind: "short" }),
    ).toBe("reel");
    expect(
      baselineKindForPost({
        platform: "youtube",
        kind: "post",
        url: "https://www.youtube.com/shorts/abc123",
      }),
    ).toBe("reel");
    expect(baselineKindForPost({ platform: "x", kind: "post" })).toBe("post");
    expect(baselineKindForPost({ platform: "linkedin", kind: "reply" })).toBe("reply");
  });

  it("keeps long-form video multiple unchanged when viral Shorts are added", () => {
    const longForm = [...buildLongForm(), ytPost(99, "post", 5_000, "video")];
    const withShorts = [...longForm, ...buildShorts(1_000_000)];

    const without = computeScoresForPosts(longForm, DEFAULT_RULES, asOf);
    const withShortsScores = computeScoresForPosts(withShorts, DEFAULT_RULES, asOf);

    expect(without.baselines.get(`${ACCOUNT}:video`)?.median).toBe(1_000);
    expect(withShortsScores.baselines.get(`${ACCOUNT}:video`)?.median).toBe(1_000);
    expect(withShortsScores.baselines.get(`${ACCOUNT}:reel`)?.median).toBe(1_000_000);

    const outlierId = "video-99";
    expect(without.scores.find((s) => s.postId === outlierId)?.multiple).toBe(5);
    expect(withShortsScores.scores.find((s) => s.postId === outlierId)?.multiple).toBe(5);
    expect(
      withShortsScores.scores.find((s) => s.postId === outlierId)?.baselineId,
    ).toContain(":video:");
  });

  it("keeps Shorts multiple unchanged when viral long-form videos are added", () => {
    const shorts = [...buildShorts(100), ytPost(99, "reel", 500, "short")];
    const withVideos = [...shorts, ...buildLongForm().map((post) => ({ ...post, views: 10_000_000 }))];

    const without = computeScoresForPosts(shorts, DEFAULT_RULES, asOf);
    const combined = computeScoresForPosts(withVideos, DEFAULT_RULES, asOf);

    expect(combined.baselines.get(`${ACCOUNT}:reel`)?.median).toBe(100);
    expect(combined.baselines.get(`${ACCOUNT}:video`)?.median).toBe(10_000_000);
    expect(without.scores.find((s) => s.postId === "short-99")?.multiple).toBe(5);
    expect(combined.scores.find((s) => s.postId === "short-99")?.multiple).toBe(5);
  });

  it("excludes reposts from baselines and leaves their score ineligible", () => {
    const base = [...buildLongForm(), ytPost(99, "post", 4_000, "video")];
    const withRepost = [...base, ytPost(1, "repost", 50_000_000, "repost")];
    const computed = computeScoresForPosts(withRepost, DEFAULT_RULES, asOf);
    expect(computed.baselines.get(`${ACCOUNT}:video`)?.median).toBe(1_000);
    expect(computed.scores.find((s) => s.postId === "video-99")?.multiple).toBe(4);
    const repostScore = computed.scores.find((s) => s.postId === "repost-1");
    expect(repostScore?.baselineId).toBeNull();
    expect(repostScore?.multiple).toBeNull();
    expect(repostScore?.eligible).toBe(false);
  });
});

describe("LUK-65 discover format aliases, audience bounds and title frame helpers", () => {
  it("parses video/shorts format filters and min/max follower aliases", () => {
    expect(parseDiscoverParams({ format: "shorts" }).format).toBe("reel");
    expect(parseDiscoverParams({ format: "reel" }).format).toBe("reel");
    expect(parseDiscoverParams({ format: "videos" }).format).toBe("video");
    const params = parseDiscoverParams({
      minFollowers: "10000",
      maxFollowers: "250000",
    });
    expect(params.followersMin).toBe(10_000);
    expect(params.followersMax).toBe(250_000);
    expect(parseDiscoverParams({ minFollowers: "-5", maxFollowers: "nope" })).toMatchObject({
      followersMin: null,
      followersMax: null,
    });
    expect(buildDiscoverSearch(params)).toContain("followersMin=10000");
    expect(buildDiscoverSearch(params)).toContain("followersMax=250000");
    expect(FOLLOWERS_RANGES.map((range) => range.label)).toEqual([
      "<10K",
      "10K–50K",
      "50K–250K",
      "250K+",
    ]);
  });

  it("separates video vs reel matching for YouTube long-form and Shorts", () => {
    const longForm = {
      platform: "youtube",
      kind: "post",
      media: { type: "video", src: "https://i.ytimg.com/vi/abc/hqdefault.jpg" },
      mediaKind: "video",
      url: "https://www.youtube.com/watch?v=abc12345678",
      title: "A long-form video",
    };
    const short = {
      platform: "youtube",
      kind: "reel",
      media: { type: "video", src: "https://i.ytimg.com/vi/xyz/hqdefault.jpg" },
      mediaKind: "short",
      url: "https://www.youtube.com/shorts/xyz98765432",
      title: "A quick Short",
    };
    expect(matchesPostFormat(longForm, "video")).toBe(true);
    expect(matchesPostFormat(longForm, "reel")).toBe(false);
    expect(matchesPostFormat(short, "video")).toBe(false);
    expect(matchesPostFormat(short, "reel")).toBe(true);
    expect(matchesPostFormat(short, "text")).toBe(false);
  });

  it("derives deterministic title-frame skeletons and prompts without an LLM", () => {
    const title = "How I Made $10K in 30 Days with OpenAI";
    const skeleton = buildTitleFrameSkeleton(title);
    expect(skeleton).toBe("How I Made [Number] in [Timeframe] with [Noun]");
    expect(buildTitleFrameSkeleton(title)).toBe(skeleton);
    expect(buildTitleFrameSkeleton("")).toBe("[Title]");
    expect(buildTitleFrameSkeleton("3 AI Tools for 7 Day Growth")).toContain("[Number]");
    expect(buildTitleFrameSkeleton("3 AI Tools for 7 Day Growth")).toContain("[Timeframe]");

    const prompt = buildTitleFramePrompt({
      title,
      creatorHandle: "@creatorstudio",
      url: "https://www.youtube.com/watch?v=abc12345678",
      multiple: 4.25,
      views: 120_000,
    });
    expect(prompt).toContain(`Title frame: ${skeleton}`);
    expect(prompt).toContain(`Original title: ${title}`);
    expect(prompt).toContain("Creator: @creatorstudio");
    expect(prompt).toContain("4.25× creator median");
    expect(prompt).toContain("120,000");
    expect(prompt).toContain("Five alternative titles");
    expect(buildTitleFramePrompt({ title })).toBe(buildTitleFramePrompt({ title }));
  });

  it("builds packaging cards safely and renders the gallery/empty state", () => {
    const post = {
      id: "post-pkg-1",
      platform: "youtube",
      platformPostId: "dQw4w9WgXcQ",
      url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      kind: "post",
      title: "Build a repeatable YouTube system",
      thumbnailUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
      durationSeconds: 65,
      mediaKind: "video",
      text: "description",
      postedAt: "2026-12-20T12:00:00Z",
      views: 12000,
      likes: 10,
      replies: 2,
      reposts: null,
      quotes: null,
      bookmarks: null,
      shares: null,
      saves: null,
      multiple: 3.2,
      percentile: 0.9995,
      eligible: true,
      saved: false,
      tags: [],
      creator: {
        id: "c1",
        name: "Creator Studio",
        handle: "creatorstudio",
        avatarUrl: null,
        type: "Founder",
        followers: 2500,
        verified: true,
        medianViews: 1000,
        tags: [],
      },
    } as unknown as Parameters<typeof buildPackagingItem>[0];
    const item = buildPackagingItem(post);
    expect(item).toMatchObject({
      title: "Build a repeatable YouTube system",
      channelName: "Creator Studio",
      channelHandle: "creatorstudio",
      multipleLabel: "3.2×",
      durationLabel: "1:05",
    });
    expect(buildPackagingItems([post, { ...post, id: "p2", platform: "x" }])).toHaveLength(1);

    const html = renderToStaticMarkup(
      createElement(PackagingGallery, {
        posts: [post],
        onOpenPost: () => undefined,
      }),
    );
    expect(html).toContain("packaging-grid");
    expect(html).toContain("Build a repeatable YouTube system");
    expect(html).toContain("Creator Studio");
    expect(html).toContain("3.2×");
    const empty = renderToStaticMarkup(
      createElement(PackagingGallery, {
        posts: [],
        onOpenPost: () => undefined,
      }),
    );
    expect(empty).toContain("packaging-empty");
  });
});

describe("LUK-65 bulk parser", () => {
  it("classifies mixed URLs, handles, comments, duplicates, existing and invalid lines", () => {
    const existing = ["x:lk65_old"];
    const result = parseBulkCreatorInput(
      [
        "# comment line",
        "",
        "https://x.com/LK65_New",
        "https://www.youtube.com/@lk65channel",
        "https://www.linkedin.com/in/lk65-person",
        "instagram.com/lk65_insta",
        "https://lk65news.substack.com",
        "youtube:@lk65prefixed",
        "https://x.com/lk65_new",
        "https://x.com/lk65_old",
        "not a valid handle !!!",
        "@plainhandle",
      ].join("\n"),
      { defaultPlatform: "x", existingKeys: existing },
    );
    expect(result.total).toBe(10);
    expect(result.readyCount).toBe(7);
    expect(result.duplicateCount).toBe(1);
    expect(result.alreadyTrackedCount).toBe(1);
    expect(result.invalidCount).toBe(1);
    expect(result.rows.find((row) => row.handle === "lk65_new")?.statusLabel).toBe("Ready");
    expect(
      result.rows.find((row) => row.raw.includes("LK65_New") && row.status === "ready")
        ?.handle,
    ).toBe("lk65_new");
    const duplicate = result.rows.find((row) => row.status === "duplicate");
    expect(duplicate?.handle).toBe("lk65_new");
    expect(duplicate?.duplicateOf).toBe(3);
    const already = result.rows.find((row) => row.status === "already-tracked");
    expect(already?.handle).toBe("lk65_old");
    expect(already?.statusLabel).toBe("Already tracked");
    const invalid = result.rows.find((row) => row.status === "invalid");
    expect(invalid?.lineNumber).toBe(11);
    expect(invalid?.statusLabel).toBe("Invalid");
    const plain = result.rows.find((row) => row.handle === "plainhandle");
    expect(plain?.platform).toBe("x");
    const substack = result.rows.find((row) => row.handle === "lk65news");
    expect(substack?.platform).toBe("substack");
  });

  it("enforces the 50-line cap and accepts exactly 50 lines", () => {
    const fifty = Array.from({ length: MAX_BULK_IMPORT_LINES }, (_, i) => `@user_${i}`).join("\n");
    const fiftyResult = parseBulkCreatorInput(fifty);
    expect(fiftyResult.tooMany).toBe(false);
    expect(fiftyResult.rows).toHaveLength(50);
    expect(fiftyResult.readyCount).toBe(50);

    const fiftyOne = `${fifty}\n@user_extra`;
    const tooMany = parseBulkCreatorInput(fiftyOne);
    expect(tooMany.tooMany).toBe(true);
    expect(tooMany.rows).toHaveLength(50);
    expect(tooMany.error).toContain("50");
    expect(tooMany.ok).toBe(false);

    const empty = parseBulkCreatorInput("# only a comment\n\n// another");
    expect(empty.rows).toHaveLength(0);
    expect(empty.error).toContain("at least one");
  });
});

describe.skipIf(!dbAvailable)("LUK-65 database integration", () => {
  beforeAll(async () => {
    await cleanupDb();
    await pool.query("delete from workspace_settings where workspace_id = any($1::text[])", [
      [WS_A, WS_B],
    ]);
    await pool.query("delete from workspaces where id = any($1::text[])", [[WS_A, WS_B]]);
    await pool.query("delete from users where id = $1", [USER_ID]);
    await db.insert(users).values({
      id: USER_ID,
      name: "LUK65 Tester",
      email: `${suffix}@openeden.test`,
      role: "admin",
    });
    await db.insert(workspaces).values([
      {
        id: WS_A,
        name: "LUK65 A",
        slug: WS_A,
        ownerId: USER_ID,
        onboardingComplete: true,
      },
      {
        id: WS_B,
        name: "LUK65 B",
        slug: WS_B,
        ownerId: USER_ID,
        onboardingComplete: true,
      },
    ]);
    await db.insert(workspaceSettings).values([
      {
        workspaceId: WS_A,
        outlierRules: DEFAULT_OUTLIER_RULES,
        creatorTypes: ["Founder"],
      },
      {
        workspaceId: WS_B,
        outlierRules: DEFAULT_OUTLIER_RULES,
        creatorTypes: ["Founder"],
      },
    ]);
  });

  afterEach(async () => {
    await cleanupDb();
    auth.ctx = null;
  });

  afterAll(async () => {
    await cleanupDb();
    await pool.query("delete from workspace_settings where workspace_id = any($1::text[])", [
      [WS_A, WS_B],
    ]);
    await pool.query("delete from workspaces where id = any($1::text[])", [[WS_A, WS_B]]);
    await pool.query("delete from users where id = $1", [USER_ID]);
    await pool.end();
  });

  it("filters followers/subscribers via SQL min/max bounds and audience buckets", async () => {
    const asOf = new Date("2026-12-24T00:00:00Z");
    const c5k = await insertCreatorWithAccount({
      handle: `lk65f5k_${shortToken}`,
      followers: 5_000,
      workspace: WS_A,
    });
    const c25k = await insertCreatorWithAccount({
      handle: `lk65f25k_${shortToken}`,
      followers: 25_000,
      workspace: WS_A,
    });
    const c100k = await insertCreatorWithAccount({
      handle: `lk65f100k_${shortToken}`,
      followers: 100_000,
      workspace: WS_A,
    });
    const c500k = await insertCreatorWithAccount({
      handle: `lk65f500k_${shortToken}`,
      followers: 500_000,
      workspace: WS_A,
    });
    const cNull = await insertCreatorWithAccount({
      handle: `lk65fnull_${shortToken}`,
      followers: 10,
      workspace: null,
    });
    const post5k = await insertPost({
      accountId: c5k.accountId,
      creatorId: c5k.creatorId,
      text: "five k",
      createdAt: new Date("2026-12-20T00:00:00Z"),
    });
    const post25k = await insertPost({
      accountId: c25k.accountId,
      creatorId: c25k.creatorId,
      text: "twenty five k",
      createdAt: new Date("2026-12-20T00:00:00Z"),
    });
    const post100k = await insertPost({
      accountId: c100k.accountId,
      creatorId: c100k.creatorId,
      text: "hundred k",
      createdAt: new Date("2026-12-20T00:00:00Z"),
    });
    const post500k = await insertPost({
      accountId: c500k.accountId,
      creatorId: c500k.creatorId,
      text: "five hundred k",
      createdAt: new Date("2026-12-20T00:00:00Z"),
    });
    const postNull = await insertPost({
      accountId: null,
      creatorId: cNull.creatorId,
      text: "null account followers",
      createdAt: new Date("2026-12-20T00:00:00Z"),
    });

    async function queryIds(search: Record<string, string>) {
      const data = await getDiscoverPageData(
        WS_A,
        { outlierRules: DEFAULT_OUTLIER_RULES },
        { ...search, limit: "720" },
        { asOf },
      );
      return data.posts
        .filter((post) => createdPostIds.has(post.id))
        .map((post) => post.id)
        .sort();
    }

    expect(
      await queryIds({ minFollowers: "10000", maxFollowers: "50000" }),
    ).toEqual([post25k]);
    const under10k = FOLLOWERS_RANGES.find((range) => range.id === "under-10k")!;
    expect(
      await queryIds({ maxFollowers: String(under10k.max) }),
    ).toEqual([post5k, postNull].sort());
    expect(await queryIds({ minFollowers: "1" })).not.toContain(postNull);
    expect(
      await queryIds({
        minFollowers: String(FOLLOWERS_RANGES[1].min),
        maxFollowers: String(FOLLOWERS_RANGES[1].max),
      }),
    ).toEqual([post25k]);
    expect(
      await queryIds({
        minFollowers: String(FOLLOWERS_RANGES[2].min),
        maxFollowers: String(FOLLOWERS_RANGES[2].max),
      }),
    ).toEqual([post100k]);
    expect(
      await queryIds({ minFollowers: String(FOLLOWERS_RANGES[3].min) }),
    ).toEqual([post500k]);
    expect(await queryIds({ minFollowers: "30000", maxFollowers: "120000" })).toEqual([
      post100k,
    ]);

    const filteredParams = parseDiscoverParams({
      minFollowers: "10000",
      maxFollowers: "50000",
    });
    const direct = await getDiscoverPageData(
      WS_A,
      { outlierRules: DEFAULT_OUTLIER_RULES },
      {
        minFollowers: String(filteredParams.followersMin),
        maxFollowers: String(filteredParams.followersMax),
        limit: "720",
      },
      { asOf },
    );
    expect(direct.posts.filter((post) => createdPostIds.has(post.id)).map((p) => p.id)).toEqual([
      post25k,
    ]);
  });

  it("persists userNote on saved posts, rejects >2000 chars and isolates workspaces", async () => {
    auth.ctx = makeCtx(WS_A);
    const creator = await insertCreatorWithAccount({
      handle: `lk65n_${shortToken}`,
      followers: 1_000,
      workspace: WS_A,
    });
    const postId = await insertPost({
      accountId: creator.accountId,
      creatorId: creator.creatorId,
      text: "saved note target",
    });

    const saveRes = await postSavedPostRoute(
      jsonRequest("http://localhost/api/saved-posts", "POST", { postId }),
    );
    expect(saveRes.status).toBe(200);

    const note = "Why this matters: strong hook and proof.";
    const patchRes = await patchSavedPostsRoute(
      jsonRequest("http://localhost/api/saved-posts", "PATCH", { postId, userNote: note }),
    );
    expect(patchRes.status).toBe(200);
    await expect(patchRes.json()).resolves.toMatchObject({ ok: true, postId, userNote: note });

    const [row] = await db
      .select({ userNote: savedPosts.userNote })
      .from(savedPosts)
      .where(and(eq(savedPosts.workspaceId, WS_A), eq(savedPosts.postId, postId)));
    expect(row?.userNote).toBe(note);

    const getRes = await getSavedPostsRoute();
    expect(getRes.status).toBe(200);
    const payload = (await getRes.json()) as {
      postIds: string[];
      savedPosts: Array<{ postId: string; userNote: string | null }>;
    };
    expect(payload.postIds).toContain(postId);
    expect(payload.savedPosts.find((item) => item.postId === postId)?.userNote).toBe(note);

    const discover = await getDiscoverPageData(
      WS_A,
      { outlierRules: DEFAULT_OUTLIER_RULES },
      { category: "saved", post: postId, limit: "720" },
      { asOf: new Date("2026-12-24T00:00:00Z") },
    );
    expect(discover.posts.find((post) => post.id === postId)?.userNote).toBe(note);
    expect(discover.detail?.userNote).toBe(note);

    const altRes = await patchPostSaveRoute(
      jsonRequest(`http://localhost/api/posts/${postId}/save`, "PATCH", {
        userNote: "Updated via posts save alias",
      }),
      { params: Promise.resolve({ id: postId }) },
    );
    expect(altRes.status).toBe(200);
    const aliasRes = await patchSavedByIdRoute(
      jsonRequest(`http://localhost/api/saved/${postId}`, "PATCH", {
        userNote: "Updated via saved alias",
      }),
      { params: Promise.resolve({ postId }) },
    );
    expect(aliasRes.status).toBe(200);

    const overLimit = "x".repeat(MAX_USER_NOTE_LENGTH + 1);
    const tooLongRes = await patchSavedPostsRoute(
      jsonRequest("http://localhost/api/saved-posts", "PATCH", {
        postId,
        userNote: overLimit,
      }),
    );
    expect(tooLongRes.status).toBe(400);
    const overAliasRes = await patchPostSaveRoute(
      jsonRequest(`http://localhost/api/posts/${postId}/save`, "PATCH", {
        userNote: overLimit,
      }),
      { params: Promise.resolve({ id: postId }) },
    );
    expect(overAliasRes.status).toBe(400);
    await expect(
      updateSavedPostNote(WS_A, postId, overLimit),
    ).rejects.toMatchObject({ status: 400 });
    expect(validateUserNoteInput("  ok  ")).toBe("ok");
    expect(validateUserNoteInput("   ")).toBeNull();

    const [afterRejected] = await db
      .select({ userNote: savedPosts.userNote })
      .from(savedPosts)
      .where(and(eq(savedPosts.workspaceId, WS_A), eq(savedPosts.postId, postId)));
    expect(afterRejected?.userNote).toBe("Updated via saved alias");

    auth.ctx = makeCtx(WS_B);
    const crossRes = await patchPostSaveRoute(
      jsonRequest(`http://localhost/api/posts/${postId}/save`, "PATCH", {
        userNote: "Cross workspace overwrite",
      }),
      { params: Promise.resolve({ id: postId }) },
    );
    expect(crossRes.status).toBe(404);
    const crossSavedRes = await patchSavedPostsRoute(
      jsonRequest("http://localhost/api/saved-posts", "PATCH", {
        postId,
        userNote: "Cross workspace overwrite",
      }),
    );
    expect(crossSavedRes.status).toBe(404);
    const [unchanged] = await db
      .select({ userNote: savedPosts.userNote })
      .from(savedPosts)
      .where(and(eq(savedPosts.workspaceId, WS_A), eq(savedPosts.postId, postId)));
    expect(unchanged?.userNote).toBe("Updated via saved alias");

    auth.ctx = makeCtx(WS_A);
    const createListRes = await postListRoute(
      jsonRequest("http://localhost/api/lists", "POST", {
        name: `lk65 note list ${shortToken}`,
        kind: "posts",
      }),
    );
    expect(createListRes.status).toBe(201);
    const createdList = (await createListRes.json()) as { list: { id: string } };
    const listId = createdList.list.id;
    createdListIds.add(listId);
    const addItemRes = await postListItemRoute(
      jsonRequest(`http://localhost/api/lists/${listId}/items`, "POST", { postId }),
      { params: Promise.resolve({ id: listId }) },
    );
    expect(addItemRes.status).toBe(200);

    const listNoteRes = await patchListItemRoute(
      jsonRequest(`http://localhost/api/lists/${listId}/items/${postId}`, "PATCH", {
        userNote: "List scoped note",
      }),
      { params: Promise.resolve({ id: listId, postId }) },
    );
    expect(listNoteRes.status).toBe(200);
    await expect(listNoteRes.json()).resolves.toMatchObject({
      ok: true,
      listId,
      postId,
      userNote: "List scoped note",
    });

    const [listRow] = await db
      .select({ userNote: listPosts.userNote })
      .from(listPosts)
      .where(and(eq(listPosts.listId, listId), eq(listPosts.postId, postId)));
    expect(listRow?.userNote).toBe("List scoped note");
    const detail = await getListDetail(WS_A, listId);
    expect(detail?.posts.find((post) => post.id === postId)?.userNote).toBe("List scoped note");

    const listAliasPatch = await patchListItemsRoute(
      jsonRequest(`http://localhost/api/lists/${listId}/items`, "PATCH", {
        postId,
        userNote: "List alias note",
      }),
      { params: Promise.resolve({ id: listId }) },
    );
    expect(listAliasPatch.status).toBe(200);

    const listTooLong = await patchListItemRoute(
      jsonRequest(`http://localhost/api/lists/${listId}/items/${postId}`, "PATCH", {
        userNote: overLimit,
      }),
      { params: Promise.resolve({ id: listId, postId }) },
    );
    expect(listTooLong.status).toBe(400);

    auth.ctx = makeCtx(WS_B);
    const crossList = await patchListItemRoute(
      jsonRequest(`http://localhost/api/lists/${listId}/items/${postId}`, "PATCH", {
        userNote: "Cross workspace list note",
      }),
      { params: Promise.resolve({ id: listId, postId }) },
    );
    expect(crossList.status).toBe(404);
    const [listUnchanged] = await db
      .select({ userNote: listPosts.userNote })
      .from(listPosts)
      .where(and(eq(listPosts.listId, listId), eq(listPosts.postId, postId)));
    expect(listUnchanged?.userNote).toBe("List alias note");
  });

  it("dry-runs and imports mixed creators with counts, tags and target list", async () => {
    auth.ctx = makeCtx(WS_A);
    const existingHandle = `lk65e_${shortToken}`;
    const existing = await insertCreatorWithAccount({
      handle: existingHandle,
      followers: 100,
      workspace: null,
    });

    const xHandle = `lk65_${shortToken}`;
    const ytHandle = `lk65yt_${shortToken}`;
    const paste = [
      "# mixed paste",
      "",
      `https://x.com/${xHandle.toUpperCase()}`,
      `https://www.youtube.com/@${ytHandle}`,
      `https://www.linkedin.com/in/lk65-li-${shortToken}`,
      `instagram.com/lk65_ig_${shortToken}`,
      `https://lk65news-${shortToken}.substack.com`,
      `youtube:@lk65_pref_${shortToken}`,
      `https://x.com/${xHandle}`,
      `https://x.com/${existingHandle}`,
      "not a valid handle !!!",
    ].join("\n");

    const dryRes = await postBulkCreatorsRoute(
      jsonRequest("http://localhost/api/creators/bulk?dryRun=1", "POST", { text: paste }),
    );
    expect(dryRes.status).toBe(200);
    const dry = (await dryRes.json()) as {
      ok: boolean;
      dryRun: boolean;
      rows: Array<{ status: string; statusLabel: string; handle: string | null }>;
      counts: Record<string, number>;
      readyCount: number;
    };
    expect(dry.ok).toBe(true);
    expect(dry.dryRun).toBe(true);
    expect(dry.readyCount).toBe(6);
    expect(dry.counts).toMatchObject({
      created: 0,
      ready: 6,
      alreadyTracked: 1,
      duplicate: 1,
      invalid: 1,
      skipped: 2,
      failed: 1,
    });
    expect(dry.rows.find((row) => row.status === "duplicate")?.statusLabel).toBe("Duplicate");
    expect(dry.rows.find((row) => row.status === "already-tracked")?.handle).toBe(
      existingHandle,
    );
    const existingCreatorCheck = await db
      .select({ id: creators.id })
      .from(creators)
      .where(eq(creators.id, existing.creatorId));
    expect(existingCreatorCheck).toHaveLength(1);
    const noCreatedYet = await db
      .select({ id: creators.id })
      .from(creators)
      .where(eq(creators.handle, xHandle));
    expect(noCreatedYet).toHaveLength(0);

    const tooManyText = Array.from(
      { length: MAX_BULK_IMPORT_LINES + 1 },
      (_, i) => `@lk65_over_${i}`,
    ).join("\n");
    const tooManyRes = await postBulkCreatorsRoute(
      jsonRequest("http://localhost/api/creators/bulk", "POST", { text: tooManyText }),
    );
    expect(tooManyRes.status).toBe(400);
    await expect(tooManyRes.json()).resolves.toMatchObject({
      error: expect.stringContaining("50"),
    });

    const listRes = await postListRoute(
      jsonRequest("http://localhost/api/lists", "POST", {
        name: `lk65 bulk list ${shortToken}`,
        kind: "creators",
      }),
    );
    expect(listRes.status).toBe(201);
    const listId = ((await listRes.json()) as { list: { id: string } }).list.id;
    createdListIds.add(listId);

    const importText = [
      `https://x.com/${xHandle}`,
      `https://www.youtube.com/@${ytHandle}`,
      `https://x.com/${existingHandle}`,
      "not a valid handle !!!",
    ].join("\n");
    const importRes = await postBulkCreatorsRoute(
      jsonRequest("http://localhost/api/creators/bulk", "POST", {
        text: importText,
        tagNames: ["LUK65 Bulk Tag"],
        listId,
        track: true,
        autoScrape: false,
      }),
    );
    expect(importRes.status).toBe(200);
    const imported = (await importRes.json()) as {
      ok: boolean;
      created: number;
      skipped: number;
      failed: number;
      rows: Array<{ status: string; outcome: string; handle: string | null; creatorId?: string }>;
      counts: Record<string, number>;
    };
    expect(imported.ok).toBe(true);
    expect(imported.created).toBe(2);
    expect(imported.skipped).toBe(1);
    expect(imported.failed).toBe(1);
    expect(imported.counts).toMatchObject({
      created: 2,
      skipped: 1,
      failed: 1,
      invalid: 1,
      alreadyTracked: 1,
    });
    const createdX = imported.rows.find(
      (row) => row.outcome === "created" && row.handle === xHandle,
    );
    const createdYt = imported.rows.find(
      (row) => row.outcome === "created" && row.handle === ytHandle,
    );
    expect(createdX?.creatorId).toBeTruthy();
    expect(createdYt?.creatorId).toBeTruthy();
    if (createdX?.creatorId) createdCreatorIds.add(createdX.creatorId);
    if (createdYt?.creatorId) createdCreatorIds.add(createdYt.creatorId);

    const xRow = await db
      .select({ id: creators.id, handle: creators.handle })
      .from(creators)
      .where(eq(creators.id, createdX!.creatorId!));
    expect(xRow[0]?.handle).toBe(xHandle);
    const tagRows = await db
      .select({ name: tags.name })
      .from(tags)
      .where(eq(tags.workspaceId, WS_A));
    expect(tagRows.some((tag) => tag.name === "LUK65 Bulk Tag")).toBe(true);
    const listDetail = await getListDetail(WS_A, listId);
    const listCreatorIds = (listDetail?.creators ?? []).map((creator) => creator.id);
    expect(listCreatorIds).toContain(createdX!.creatorId);
    expect(listCreatorIds).toContain(createdYt!.creatorId);

    const tracking = await db
      .select({ id: trackingConfigs.id })
      .from(trackingConfigs)
      .where(
        and(
          eq(trackingConfigs.workspaceId, WS_A),
          inArray(trackingConfigs.accountId, [
            // ensure created accounts produced tracking configs
            ...(await db
              .select({ id: creatorPlatformAccounts.id })
              .from(creatorPlatformAccounts)
              .where(inArray(creatorPlatformAccounts.creatorId, [createdX!.creatorId!, createdYt!.creatorId!]))).map((a) => a.id),
          ]),
        ),
      );
    expect(tracking.length).toBe(2);
  });

  it("returns 401 for unauthenticated bulk and note endpoints", async () => {
    auth.ctx = null;
    const responses = await Promise.all([
      postBulkCreatorsRoute(
        jsonRequest("http://localhost/api/creators/bulk", "POST", { text: "@x" }),
      ),
      patchSavedPostsRoute(
        jsonRequest("http://localhost/api/saved-posts", "PATCH", { postId: "p", userNote: "n" }),
      ),
      patchPostSaveRoute(
        jsonRequest("http://localhost/api/posts/p/save", "PATCH", { userNote: "n" }),
        { params: Promise.resolve({ id: "p" }) },
      ),
      patchSavedByIdRoute(
        jsonRequest("http://localhost/api/saved/p", "PATCH", { userNote: "n" }),
        { params: Promise.resolve({ postId: "p" }) },
      ),
      patchListItemRoute(
        jsonRequest("http://localhost/api/lists/l/items/p", "PATCH", { userNote: "n" }),
        { params: Promise.resolve({ id: "l", postId: "p" }) },
      ),
      deleteSavedPostRoute(
        new Request("http://localhost/api/saved-posts?postId=p", { method: "DELETE" }),
      ),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(401);
    }
  });
});
