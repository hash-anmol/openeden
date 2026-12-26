import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { eq } from "drizzle-orm";
import { env } from "@/lib/env";
import { db, pool } from "@/lib/db";
import {
  creatorPlatformAccounts,
  creatorTags,
  creators,
  posts,
  postTags,
  trackingConfigs,
  users,
  workspaceSettings,
  workspaces,
} from "@/db/schema";
import {
  TAG_COLORS,
  deterministicTagColor,
  normalizeTagSlug,
  resolveTagTokens,
  tagColorClass,
  type TagSummary,
} from "@/lib/tags";
import {
  creatorTypeClass,
  legacyCreatorTypeClass,
  tagColorClass as formatTagColorClass,
} from "@/lib/discover/format";
import {
  buildDiscoverSearch,
  parseDiscoverParams,
  passesDiscoverFilters,
} from "@/lib/discover/filters";
import { ALL_PLATFORMS, DEFAULT_DISCOVER_PARAMS } from "@/lib/discover/types";
import { DEFAULT_OUTLIER_RULES } from "@/server/settings/rules";
import {
  createTag,
  deleteTag,
  listTags,
  mergeTags,
  replaceCreatorTags,
  replacePostTags,
  updateTag,
} from "@/server/tags/service";
import { getDiscoverPageData } from "@/server/discover/query";
import {
  getFilteredDirectoryCreators,
  getCreatorsDirectoryData,
} from "@/server/creators/service";
import { filterAndSortDirectoryCreators } from "@/lib/creators/directory";
import type { DirectoryCreator } from "@/lib/creators/types";

let dbAvailable = false;
const probe = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 1500 });
try {
  await probe.connect();
  await probe.query("select 1");
  dbAvailable = true;
} catch {
  dbAvailable = false;
} finally {
  await probe.end().catch(() => {});
}

const suffix = `tags-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const USER_ID = `usr-${suffix}`;
const WORKSPACE_ID = `ws-${suffix}`;

let createdCreatorIds: string[] = [];
let createdPostIds: string[] = [];

async function cleanupData() {
  await pool.query("delete from tags where workspace_id = $1", [WORKSPACE_ID]);
  await pool.query("delete from tracking_configs where workspace_id = $1", [WORKSPACE_ID]);
  if (createdCreatorIds.length) {
    await pool.query("delete from creator_platform_accounts where creator_id = ANY($1::text[])", [
      createdCreatorIds,
    ]);
    await pool.query("delete from creators where id = ANY($1::text[])", [createdCreatorIds]);
  }
  if (createdPostIds.length) {
    await pool.query("delete from posts where id = ANY($1::text[])", [createdPostIds]);
  }
  createdCreatorIds = [];
  createdPostIds = [];
}

async function makeCreator(handle: string, type = "Founder") {
  const creatorId = `cr-${handle}-${randomUUID().slice(0, 6)}`;
  const accountId = `acc-${handle}-${randomUUID().slice(0, 6)}`;
  await db.insert(creators).values({
    id: creatorId,
    name: handle,
    handle,
    bio: "",
    type,
    origin: "local",
  });
  await db.insert(creatorPlatformAccounts).values({
    id: accountId,
    creatorId,
    platform: "x",
    handle,
    platformUserId: handle,
    followers: 100,
  });
  await db.insert(trackingConfigs).values({
    id: `tc-${randomUUID()}`,
    workspaceId: WORKSPACE_ID,
    accountId,
    platform: "x",
    targetHandle: handle,
  });
  createdCreatorIds.push(creatorId);
  return { creatorId, accountId, handle };
}

async function makePost(text = "hello world") {
  const postId = `post-${randomUUID()}`;
  await db.insert(posts).values({
    id: postId,
    platform: "x",
    platformPostId: postId,
    text,
    postedAt: new Date("2026-12-20T12:00:00Z"),
    origin: "local",
  });
  createdPostIds.push(postId);
  return postId;
}

function makeFilterablePost(overrides: Partial<Parameters<typeof passesDiscoverFilters>[0]> = {}) {
  return {
    id: "p1",
    platform: "x",
    kind: "post",
    text: "hello world",
    creatorName: "Alice",
    creatorHandle: "alice",
    creatorType: "Founder",
    creatorBio: "bio",
    followers: 1000,
    views: 5000,
    likes: 100,
    replies: 10,
    reposts: 2,
    quotes: 0,
    bookmarks: 4,
    media: null,
    postedAt: "2026-12-20T12:00:00Z",
    multiple: 4,
    percentile: 0.99,
    saved: false,
    ...overrides,
  };
}

describe.skipIf(!dbAvailable)("tags schema backfill migration", () => {
  it("backfills creators.type and workspace_settings.creator_types idempotently", async () => {
    const client = new Client({ connectionString: env.DATABASE_URL });
    await client.connect();
    const migrationSql = readFileSync(
      join(process.cwd(), "drizzle", "0002_multi_tags.sql"),
      "utf8",
    );
    const start = migrationSql.indexOf("-- tag-backfill:start");
    const end = migrationSql.indexOf("-- tag-backfill:end");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const statements = migrationSql
      .slice(start, end)
      .split("--> statement-breakpoint")
      .map((statement) =>
        statement
          .split("\n")
          .filter((line) => !line.trim().startsWith("--"))
          .join("\n")
          .trim(),
      )
      .filter(Boolean);

    const testSuffix = randomUUID().slice(0, 8);
    const wsId = `ws-backfill-${testSuffix}`;
    const userId = `usr-backfill-${testSuffix}`;
    const existingTagId = `tag-existing-${testSuffix}`;

    try {
      await client.query("begin");
      await client.query(
        `insert into users (id, name, email, role) values ($1, 'Backfill', $2, 'admin')`,
        [userId, `backfill-${testSuffix}@openeden.test`],
      );
      await client.query(
        `insert into workspaces (id, name, slug, owner_id) values ($1, 'Backfill WS', $2, $3)`,
        [wsId, `backfill-${testSuffix}`, userId],
      );
      await client.query(
        `insert into workspace_settings (workspace_id, creator_types)
         values ($1, '["Founder","Content & Creative"]'::jsonb)`,
        [wsId],
      );
      await client.query(
        `insert into tags (id, workspace_id, name, slug, color, source)
         values ($1, $2, 'Founder Custom', 'founder', 'red', 'user')`,
        [existingTagId, wsId],
      );
      await client.query(
        `insert into creators (id, name, handle, type, origin)
         values ($1, 'Tracked', $2, 'Storyteller', 'local'),
                ($3, 'Founder Person', $4, 'Founder', 'local'),
                ($5, 'Untracked', $6, 'Solo Creator', 'local')`,
        [
          `cr-bf-1-${testSuffix}`,
          `bf1_${testSuffix}`,
          `cr-bf-2-${testSuffix}`,
          `bf2_${testSuffix}`,
          `cr-bf-3-${testSuffix}`,
          `bf3_${testSuffix}`,
        ],
      );
      await client.query(
        `insert into creator_platform_accounts (id, creator_id, platform, handle)
         values ($1, $2, 'x', $3), ($4, $5, 'x', $6)`,
        [
          `acc-bf-1-${testSuffix}`,
          `cr-bf-1-${testSuffix}`,
          `bf1_${testSuffix}`,
          `acc-bf-2-${testSuffix}`,
          `cr-bf-2-${testSuffix}`,
          `bf2_${testSuffix}`,
        ],
      );
      await client.query(
        `insert into tracking_configs (id, workspace_id, account_id, platform)
         values ($1, $2, $3, 'x'), ($4, $2, $5, 'x')`,
        [
          `tc-bf-1-${testSuffix}`,
          wsId,
          `acc-bf-1-${testSuffix}`,
          `tc-bf-2-${testSuffix}`,
          `acc-bf-2-${testSuffix}`,
        ],
      );

      for (const statement of statements) await client.query(statement);
      for (const statement of statements) await client.query(statement);

      const tagRows = await client.query<{
        id: string;
        name: string;
        slug: string;
        color: string;
        source: string;
      }>(
        `select id, name, slug, color, source from tags
          where workspace_id = $1 and source = 'user' order by slug`,
        [wsId],
      );
      const bySlug = new Map(tagRows.rows.map((row) => [row.slug, row]));
      expect([...bySlug.keys()].sort()).toEqual([
        "content-creative",
        "founder",
        "solo-creator",
        "storyteller",
      ]);
      expect(bySlug.get("founder")?.id).toBe(existingTagId);
      expect(bySlug.get("founder")?.name).toBe("Founder Custom");
      expect(bySlug.get("founder")?.color).toBe("red");
      expect(bySlug.get("content-creative")?.color).toBe(
        deterministicTagColor("content-creative"),
      );
      expect(bySlug.get("storyteller")?.color).toBe(deterministicTagColor("storyteller"));

      const links = await client.query<{ creator_id: string; slug: string }>(
        `select ct.creator_id, t.slug
           from creator_tags ct
           join tags t on t.id = ct.tag_id
          where t.workspace_id = $1
          order by ct.creator_id, t.slug`,
        [wsId],
      );
      const linked = links.rows.map((row) => `${row.creator_id}:${row.slug}`);
      expect(linked).toContain(`cr-bf-1-${testSuffix}:storyteller`);
      expect(linked).toContain(`cr-bf-2-${testSuffix}:founder`);
      expect(linked).toContain(`cr-bf-3-${testSuffix}:solo-creator`);
      expect(links.rows).toHaveLength(3);
      await client.query("rollback");
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      await client.end().catch(() => {});
    }
  });
});

describe.skipIf(!dbAvailable)("tags service", () => {
  beforeAll(async () => {
    await cleanupData();
    await pool.query("delete from users where id = $1", [USER_ID]);
    await pool.query("delete from workspaces where id = $1", [WORKSPACE_ID]);
    await db.insert(users).values({
      id: USER_ID,
      name: "Tags Tester",
      email: `${suffix}@openeden.test`,
      role: "admin",
    });
    await db.insert(workspaces).values({
      id: WORKSPACE_ID,
      name: "Tags Test Workspace",
      slug: `${suffix}-ws`,
      ownerId: USER_ID,
      onboardingComplete: true,
    });
    await db.insert(workspaceSettings).values({
      workspaceId: WORKSPACE_ID,
      outlierRules: DEFAULT_OUTLIER_RULES,
    });
  });

  afterEach(async () => {
    await cleanupData();
  });

  afterAll(async () => {
    await cleanupData();
    await pool.query("delete from workspace_settings where workspace_id = $1", [WORKSPACE_ID]);
    await pool.query("delete from workspaces where id = $1", [WORKSPACE_ID]);
    await pool.query("delete from users where id = $1", [USER_ID]);
    await pool.end();
  });

  it("dedupes tags case-insensitively by slug and assigns deterministic palette colors", async () => {
    const first = await createTag(WORKSPACE_ID, { name: "Great Hook" });
    expect(first.created).toBe(true);
    expect(first.tag.slug).toBe("great-hook");
    expect(TAG_COLORS).toContain(first.tag.color);
    expect(first.tag.color).toBe(deterministicTagColor("great-hook"));

    const duplicate = await createTag(WORKSPACE_ID, { name: "  great   hook!  " });
    expect(duplicate.created).toBe(false);
    expect(duplicate.tag.id).toBe(first.tag.id);

    const explicit = await createTag(WORKSPACE_ID, { name: "Red Alert", color: "red" });
    expect(explicit.tag.color).toBe("red");

    const aiSameName = await createTag(WORKSPACE_ID, { name: "Great Hook", source: "ai" });
    expect(aiSameName.created).toBe(true);
    expect(aiSameName.tag.id).not.toBe(first.tag.id);
    expect(aiSameName.tag.source).toBe("ai");

    const listed = await listTags(WORKSPACE_ID);
    expect(listed).toHaveLength(3);
    const searched = await listTags(WORKSPACE_ID, { q: "great hook" });
    expect(searched).toHaveLength(2);
  });

  it("auto-creates inline tags on creators and posts and preserves ai tags", async () => {
    const creator = await makeCreator(`tag_auto_${suffix}`);
    const postId = await makePost("post with tags");

    const userTag = await createTag(WORKSPACE_ID, { name: "Voice" });
    const aiTag = await createTag(WORKSPACE_ID, { name: "Voice", source: "ai" });

    const created = await replaceCreatorTags(WORKSPACE_ID, creator.handle, {
      tagIds: [aiTag.tag.id],
    });
    expect(created.tags.map((tag) => tag.id)).toEqual([aiTag.tag.id]);

    const withUser = await replaceCreatorTags(WORKSPACE_ID, creator.handle, {
      tagIds: [userTag.tag.id],
      tagNames: ["Inline New", "inline new"],
    });
    expect(withUser.tags.map((tag) => tag.id)).toContain(userTag.tag.id);
    expect(withUser.tags.map((tag) => tag.id)).toContain(aiTag.tag.id);
    const inline = withUser.tags.find((tag) => tag.name === "Inline New");
    expect(inline).toBeDefined();
    expect(inline?.source).toBe("user");
    expect(inline?.color).toBe(deterministicTagColor(normalizeTagSlug("Inline New")));

    const second = await replaceCreatorTags(WORKSPACE_ID, creator.handle, {
      tagNames: ["INLINE NEW"],
      includeAi: false,
    });
    const allTags = await listTags(WORKSPACE_ID, { source: "user" });
    expect(allTags.filter((tag) => tag.slug === "inline-new")).toHaveLength(1);
    expect(second.tags.some((tag) => tag.source === "ai")).toBe(true);

    const removedAi = await replaceCreatorTags(WORKSPACE_ID, creator.handle, {
      tagNames: ["INLINE NEW"],
      replaceAll: true,
    });
    expect(removedAi.tags.some((tag) => tag.source === "ai")).toBe(false);

    const postResult = await replacePostTags(WORKSPACE_ID, postId, {
      tagNames: ["Great Hook", "Thumbnail Ref"],
    });
    expect(postResult.tags.map((tag) => tag.name).sort()).toEqual([
      "Great Hook",
      "Thumbnail Ref",
    ]);
    const postAgain = await replacePostTags(WORKSPACE_ID, postId, {
      tagNames: ["great hook"],
    });
    expect(postAgain.tags).toHaveLength(1);
    const postMetadata = await db
      .select()
      .from(postTags)
      .where(eq(postTags.postId, postId));
    expect(postMetadata).toHaveLength(1);
    const creatorLinks = await db
      .select()
      .from(creatorTags)
      .where(eq(creatorTags.creatorId, creator.creatorId));
    expect(creatorLinks).toHaveLength(1);
  });

  it("merges duplicate tags across creators and posts without primary-key conflicts", async () => {
    const creatorA = await makeCreator(`tag_merge_a_${suffix}`);
    const creatorB = await makeCreator(`tag_merge_b_${suffix}`);
    const postA = await makePost("merge a");
    const postB = await makePost("merge b");

    const target = (await createTag(WORKSPACE_ID, { name: "Hooks" })).tag;
    const sourceA = (await createTag(WORKSPACE_ID, { name: "Hook Alpha" })).tag;
    const sourceB = (await createTag(WORKSPACE_ID, { name: "Hook Beta" })).tag;

    await replaceCreatorTags(WORKSPACE_ID, creatorA.handle, {
      tagIds: [target.id, sourceA.id],
    });
    await replaceCreatorTags(WORKSPACE_ID, creatorB.handle, {
      tagIds: [sourceA.id],
    });
    await replacePostTags(WORKSPACE_ID, postA, { tagIds: [target.id, sourceB.id] });
    await replacePostTags(WORKSPACE_ID, postB, { tagIds: [sourceB.id] });

    const merged = await mergeTags(WORKSPACE_ID, {
      sourceIds: [sourceA.id, sourceB.id],
      targetId: target.id,
    });
    expect(merged.merged).toBe(2);
    expect(merged.tag.creatorCount).toBe(2);
    expect(merged.tag.postCount).toBe(2);
    expect(merged.movedCreators).toBe(2);
    expect(merged.movedPosts).toBe(2);

    const remainingTags = await listTags(WORKSPACE_ID);
    expect(remainingTags.map((tag) => tag.id)).toEqual([target.id]);

    const targetCreatorLinks = await db
      .select()
      .from(creatorTags)
      .where(eq(creatorTags.tagId, target.id));
    expect(targetCreatorLinks).toHaveLength(2);
    const targetPostLinks = await db
      .select()
      .from(postTags)
      .where(eq(postTags.tagId, target.id));
    expect(targetPostLinks).toHaveLength(2);

    await expect(
      mergeTags(WORKSPACE_ID, { sourceIds: [], targetId: target.id }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects merging tags across user and ai namespaces and updates/deletes safely", async () => {
    const userTag = (await createTag(WORKSPACE_ID, { name: "Voice" })).tag;
    const aiTag = (await createTag(WORKSPACE_ID, { name: "Voice", source: "ai" })).tag;
    await expect(
      mergeTags(WORKSPACE_ID, { sourceIds: [aiTag.id], targetId: userTag.id }),
    ).rejects.toMatchObject({ status: 400, code: "SOURCE_MISMATCH" });

    const renamed = await updateTag(WORKSPACE_ID, {
      id: userTag.id,
      name: "Voice Notes",
      color: "teal",
    });
    expect(renamed.name).toBe("Voice Notes");
    expect(renamed.slug).toBe("voice-notes");
    expect(renamed.color).toBe("teal");

    const other = (await createTag(WORKSPACE_ID, { name: "Voice Notes" })).tag;
    expect(other.id).toBe(userTag.id);

    await deleteTag(WORKSPACE_ID, userTag.id);
    expect((await listTags(WORKSPACE_ID)).map((tag) => tag.id)).not.toContain(userTag.id);
    await expect(deleteTag(WORKSPACE_ID, userTag.id)).rejects.toMatchObject({ status: 404 });
  });

  it("filters creators and discover posts by tags in ANY and ALL modes", async () => {
    const creatorA = await makeCreator(`tag_filter_a_${suffix}`);
    const creatorB = await makeCreator(`tag_filter_b_${suffix}`);
    const tagA = (await createTag(WORKSPACE_ID, { name: "Filter Alpha" })).tag;
    const tagB = (await createTag(WORKSPACE_ID, { name: "Filter Beta" })).tag;

    await replaceCreatorTags(WORKSPACE_ID, creatorA.handle, {
      tagIds: [tagA.id, tagB.id],
    });
    await replaceCreatorTags(WORKSPACE_ID, creatorB.handle, {
      tagIds: [tagA.id],
    });

    const anyCreators = await getFilteredDirectoryCreators(WORKSPACE_ID, 5, {
      tags: `${tagA.id},${tagB.id}`,
      tagMode: "any",
    });
    expect(anyCreators.map((row) => row.handle).sort()).toEqual(
      [creatorA.handle, creatorB.handle].sort(),
    );
    const allCreators = await getFilteredDirectoryCreators(WORKSPACE_ID, 5, {
      tags: `${tagA.id},${tagB.id}`,
      tagMode: "all",
    });
    expect(allCreators.map((row) => row.handle)).toEqual([creatorA.handle]);

    const directoryData = await getCreatorsDirectoryData(
      WORKSPACE_ID,
      { outlierRules: DEFAULT_OUTLIER_RULES, creatorTypes: ["Founder"] },
      { tags: tagA.id, tagMode: "any" },
    );
    expect(directoryData.creators).toHaveLength(2);
    expect(directoryData.tags.map((tag) => tag.id)).toEqual(
      expect.arrayContaining([tagA.id, tagB.id]),
    );

    const postOne = await makePost("tagged with alpha");
    const postTwo = await makePost("tagged with alpha and beta");
    const postThree = await makePost("untagged");
    await replacePostTags(WORKSPACE_ID, postOne, { tagIds: [tagA.id] });
    await replacePostTags(WORKSPACE_ID, postTwo, { tagIds: [tagA.id, tagB.id] });
    void postThree;

    const anyDiscover = await getDiscoverPageData(
      WORKSPACE_ID,
      { outlierRules: DEFAULT_OUTLIER_RULES },
      { tags: `${tagA.id},${tagB.id}`, tagMode: "any" },
    );
    expect(anyDiscover.posts.map((post) => post.id).sort()).toEqual(
      [postOne, postTwo].sort(),
    );
    expect(anyDiscover.posts.find((post) => post.id === postTwo)?.tags).toHaveLength(2);

    const allDiscover = await getDiscoverPageData(
      WORKSPACE_ID,
      { outlierRules: DEFAULT_OUTLIER_RULES },
      { tags: `${tagA.id},${tagB.id}`, tagMode: "all" },
    );
    expect(allDiscover.posts.map((post) => post.id)).toEqual([postTwo]);

    const bySlugAll = await getDiscoverPageData(
      WORKSPACE_ID,
      { outlierRules: DEFAULT_OUTLIER_RULES },
      { tags: `${tagA.slug},${tagB.slug}`, tagMode: "all" },
    );
    expect(bySlugAll.posts.map((post) => post.id)).toEqual([postTwo]);
  });

  it("filters creators by tags in pure directory helpers", () => {
    const rows = [
      {
        id: "c1",
        handle: "one",
        name: "One",
        accountHandle: "one",
        bio: "",
        type: "Founder",
        tags: [
          { id: "t1", name: "Alpha", slug: "alpha", color: "red", source: "user" },
          { id: "t2", name: "Beta", slug: "beta", color: "blue", source: "user" },
        ],
        enabled: true,
        pending: false,
        followers: 1,
        bestMultiple: 1,
        postsTracked: 1,
        replies: 0,
        breakouts: 0,
        lastScrapedAt: null,
        platform: "x",
      },
      {
        id: "c2",
        handle: "two",
        name: "Two",
        accountHandle: "two",
        bio: "",
        type: "Founder",
        tags: [{ id: "t1", name: "Alpha", slug: "alpha", color: "red", source: "user" }],
        enabled: true,
        pending: false,
        followers: 1,
        bestMultiple: 1,
        postsTracked: 1,
        replies: 0,
        breakouts: 0,
        lastScrapedAt: null,
        platform: "x",
      },
    ] as unknown as DirectoryCreator[];
    expect(filterAndSortDirectoryCreators(rows, { tags: "alpha,beta", tagMode: "any" })).toHaveLength(2);
    expect(
      filterAndSortDirectoryCreators(rows, { tags: "alpha,beta", tagMode: "all" }).map((row) => row.id),
    ).toEqual(["c1"]);
  });
});

describe("tag palette and discover tag filter helpers", () => {
  it("maps all ten palette swatches and falls back safely for unknown values", () => {
    for (const color of TAG_COLORS) {
      expect(tagColorClass(color)).toBe(`t-${color}`);
      expect(formatTagColorClass(color)).toBe(`t-${color}`);
      expect(creatorTypeClass(color)).toBe(`t-${color}`);
    }
    expect(tagColorClass("not-a-color")).toBe("t-muted");
    expect(tagColorClass(undefined)).toBe("t-muted");
    expect(creatorTypeClass("Unknown Tag Name")).toBe("t-muted");
    expect(creatorTypeClass("GTM Engineer")).toBe("t-gtm");
    expect(legacyCreatorTypeClass("Founder")).toBe("t-founder");
    expect(legacyCreatorTypeClass("Other")).toBe("t-muted");
  });

  it("parses and serializes tag filters, resolves tokens and matches ANY/ALL", () => {
    const params = parseDiscoverParams({
      tags: "Great Hook,Thumbnail Ref, great hook ",
      tagMode: "all",
    });
    expect(params.tags).toEqual(["Great Hook", "Thumbnail Ref"]);
    expect(params.tagMode).toBe("all");
    expect(buildDiscoverSearch(params)).toContain("tags=Great+Hook%2CThumbnail+Ref");
    expect(buildDiscoverSearch(params)).toContain("tagMode=all");

    const allTags: TagSummary[] = [
      { id: "t-hook", name: "Great Hook", slug: "great-hook", color: "teal", source: "user" },
      { id: "t-thumb", name: "Thumbnail Ref", slug: "thumbnail-ref", color: "amber", source: "user" },
    ];
    const resolved = resolveTagTokens(allTags, ["great-hook", "t-thumb", "missing"]);
    expect(resolved.ids).toEqual(["t-hook", "t-thumb"]);
    expect(resolved.missing).toEqual(["missing"]);

    const baseParams = {
      ...DEFAULT_DISCOVER_PARAMS,
      platforms: [...ALL_PLATFORMS],
      tags: ["t-hook", "t-thumb"],
      tagMode: "any" as const,
    };
    const post = makeFilterablePost({
      tags: [
        { id: "t-hook", name: "Great Hook", slug: "great-hook" },
      ],
    });
    expect(passesDiscoverFilters(post, baseParams, DEFAULT_OUTLIER_RULES, new Date("2026-12-24T00:00:00Z"))).toBe(true);
    expect(
      passesDiscoverFilters(
        post,
        { ...baseParams, tagMode: "all" },
        DEFAULT_OUTLIER_RULES,
        new Date("2026-12-24T00:00:00Z"),
      ),
    ).toBe(false);
    expect(
      passesDiscoverFilters(
        makeFilterablePost({ tags: post.tags }),
        { ...baseParams, tags: [], tagMode: "any" },
        DEFAULT_OUTLIER_RULES,
        new Date("2026-12-24T00:00:00Z"),
      ),
    ).toBe(true);
  });
});
