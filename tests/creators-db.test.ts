import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { Client } from "pg";
import { eq, inArray, sql } from "drizzle-orm";
import { env } from "@/lib/env";
import { db, pool } from "@/lib/db";
import {
  creatorPlatformAccounts,
  creators,
  listCreators,
  lists,
  trackingConfigs,
} from "@/db/schema";
import {
  addCreatorToList,
  createCreatorForWorkspace,
  CreatorServiceError,
  removeCreatorFromList,
  updateCreatorTracking,
} from "@/server/creators/service";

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

const suffix = Math.random().toString(36).slice(2, 8).padEnd(6, "x");

let createdCreatorIds: string[] = [];
let createdAccountIds: string[] = [];
let createdListIds: string[] = [];

async function cleanup() {
  if (createdListIds.length) {
    await db.delete(listCreators).where(inArray(listCreators.listId, createdListIds));
  }
  if (createdCreatorIds.length) {
    await db.delete(listCreators).where(inArray(listCreators.creatorId, createdCreatorIds));
  }
  if (createdAccountIds.length) {
    await db.delete(trackingConfigs).where(inArray(trackingConfigs.accountId, createdAccountIds));
  }
  if (createdCreatorIds.length) {
    await db
      .delete(creatorPlatformAccounts)
      .where(inArray(creatorPlatformAccounts.creatorId, createdCreatorIds));
    await db.delete(creators).where(inArray(creators.id, createdCreatorIds));
  }
  if (createdListIds.length) {
    await db.delete(lists).where(inArray(lists.id, createdListIds));
  }
  createdCreatorIds = [];
  createdAccountIds = [];
  createdListIds = [];
}

describe.skipIf(!dbAvailable)("creators service (database)", () => {
  afterEach(async () => {
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await pool.end();
  });

  it("creates a creator, platform account and tracking config with workspace defaults", async () => {
    const handle = `zz_${suffix}_a`;
    const result = await createCreatorForWorkspace({
      workspaceId: "ws-demo",
      platform: "x",
      profileUrl: `https://x.com/${handle.toUpperCase()}?s=20`,
      autoScrape: false,
    });
    createdCreatorIds.push(result.creator.id);
    createdAccountIds.push(result.account.id);

    expect(result.creator.handle).toBe(handle);
    expect(result.creator.name).toBe(handle);
    expect(result.creator.origin).toBe("local");
    expect(result.creator.type).toBe("GTM Engineer");
    expect(result.account.platform).toBe("x");
    expect(result.account.handle).toBe(handle);
    expect(result.account.profileUrl).toBe(`https://x.com/${handle}`);
    expect(result.account.enabled).toBe(true);
    expect(result.account.frequency).toBe("Daily");
    expect(result.account.maxPosts).toBe(200);
    expect(result.account.includeReplies).toBe(true);
    expect(result.account.includeReposts).toBe(false);
    expect(result.account.excludeFromFeed).toBe(false);
    expect(result.account.baseline).toBe("all");
    expect(result.account.lastScrapedAt).toBeNull();

    const configs = await db
      .select()
      .from(trackingConfigs)
      .where(eq(trackingConfigs.accountId, result.account.id));
    expect(configs).toHaveLength(1);
    expect(configs[0]).toMatchObject({
      workspaceId: "ws-demo",
      platform: "x",
      targetHandle: handle,
      enabled: true,
      cadence: "Daily",
      maxItems: 200,
    });
    expect(configs[0].actor).toBe("altimis/scweet");
  });

  it("honors explicit LinkedIn options and paused track state", async () => {
    const handle = `zz-${suffix}-b`;
    const result = await createCreatorForWorkspace({
      workspaceId: "ws-demo",
      platform: "linkedin",
      profileUrl: `https://www.linkedin.com/in/${handle}/`,
      name: "ZZ Test Person",
      type: "Founder",
      track: false,
      frequency: "Weekly",
      maxPosts: 100,
      includeReplies: false,
      includeReposts: true,
      autoScrape: false,
    });
    createdCreatorIds.push(result.creator.id);
    createdAccountIds.push(result.account.id);

    expect(result.creator.handle).toBe(handle);
    expect(result.creator.name).toBe("ZZ Test Person");
    expect(result.creator.type).toBe("Founder");
    expect(result.account.platform).toBe("linkedin");
    expect(result.account.profileUrl).toBe(`https://www.linkedin.com/in/${handle}`);
    expect(result.account.enabled).toBe(false);
    expect(result.account.frequency).toBe("Weekly");
    expect(result.account.maxPosts).toBe(100);
    expect(result.account.includeReplies).toBe(false);
    expect(result.account.includeReposts).toBe(true);

    const [config] = await db
      .select()
      .from(trackingConfigs)
      .where(eq(trackingConfigs.accountId, result.account.id));
    expect(config).toMatchObject({
      enabled: false,
      cadence: "Weekly",
      maxItems: 100,
      platform: "linkedin",
    });
  });

  it("rejects duplicate handles case-insensitively and points at the existing creator", async () => {
    const handle = `zz_${suffix}_d`;
    const first = await createCreatorForWorkspace({
      workspaceId: "ws-demo",
      platform: "x",
      handle: `@${handle}`,
      autoScrape: false,
    });
    createdCreatorIds.push(first.creator.id);
    createdAccountIds.push(first.account.id);

    await expect(
      createCreatorForWorkspace({
        workspaceId: "ws-demo",
        platform: "x",
        profileUrl: `https://twitter.com/${handle.toUpperCase()}/status/42`,
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: "DUPLICATE",
      existingHandle: handle,
    });

    const count = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(creators)
      .where(sql`lower(${creators.handle}) = ${handle}`);
    expect(count[0].n).toBe(1);
  });

  it("rejects a duplicate platform account even when the creator handle differs", async () => {
    const creatorHandle = `zz_${suffix}_z`;
    const accountHandle = `zz_${suffix}_y`;
    const creatorId = `zzc-${randomUUID()}`;
    const accountId = `zza-${randomUUID()}`;
    await db.insert(creators).values({
      id: creatorId,
      name: "ZZ Account Duplicate",
      handle: creatorHandle,
      type: "Founder",
    });
    await db.insert(creatorPlatformAccounts).values({
      id: accountId,
      creatorId,
      platform: "x",
      handle: accountHandle,
      profileUrl: `https://x.com/${accountHandle}`,
    });
    createdCreatorIds.push(creatorId);
    createdAccountIds.push(accountId);

    const error = await createCreatorForWorkspace({
      workspaceId: "ws-demo",
      platform: "x",
      handle: accountHandle.toUpperCase(),
      autoScrape: false,
    }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(CreatorServiceError);
    expect(error).toMatchObject({
      status: 409,
      code: "DUPLICATE",
      existingHandle: creatorHandle,
    });
  });

  it("persists tracking updates to the account, tracking config and creator type", async () => {
    const handle = `zz_${suffix}_t`;
    const created = await createCreatorForWorkspace({
      workspaceId: "ws-demo",
      platform: "x",
      handle,
      autoScrape: false,
    });
    createdCreatorIds.push(created.creator.id);
    createdAccountIds.push(created.account.id);

    const updated = await updateCreatorTracking("ws-demo", handle.toUpperCase(), {
      enabled: false,
      frequency: "Weekly",
      maxPosts: 100,
      includeReplies: false,
      includeReposts: true,
      excludeFromFeed: true,
      baseline: "last30",
      type: "Founder",
    });
    expect(updated.creator.type).toBe("Founder");
    expect(updated.account).toMatchObject({
      enabled: false,
      frequency: "Weekly",
      maxPosts: 100,
      includeReplies: false,
      includeReposts: true,
      excludeFromFeed: true,
      baseline: "last30",
    });

    const [dbAccount] = await db
      .select()
      .from(creatorPlatformAccounts)
      .where(eq(creatorPlatformAccounts.id, created.account.id));
    expect(dbAccount).toMatchObject({
      enabled: false,
      frequency: "Weekly",
      maxPosts: 100,
      includeReplies: false,
      includeReposts: true,
      excludeFromFeed: true,
      baseline: "last30",
    });
    const [dbConfig] = await db
      .select()
      .from(trackingConfigs)
      .where(eq(trackingConfigs.accountId, created.account.id));
    expect(dbConfig).toMatchObject({
      workspaceId: "ws-demo",
      enabled: false,
      cadence: "Weekly",
      maxItems: 100,
    });
    const [dbCreator] = await db
      .select()
      .from(creators)
      .where(eq(creators.id, created.creator.id));
    expect(dbCreator.type).toBe("Founder");

    const enabledAgain = await updateCreatorTracking("ws-demo", handle, { enabled: true });
    expect(enabledAgain.account.enabled).toBe(true);
    expect(enabledAgain.account.frequency).toBe("Weekly");
    const [dbConfigAgain] = await db
      .select()
      .from(trackingConfigs)
      .where(eq(trackingConfigs.accountId, created.account.id));
    expect(dbConfigAgain.enabled).toBe(true);
  });

  it("validates tracking patches and reports missing creators", async () => {
    const handle = `zz_${suffix}_v`;
    const created = await createCreatorForWorkspace({
      workspaceId: "ws-demo",
      platform: "x",
      handle,
      autoScrape: false,
    });
    createdCreatorIds.push(created.creator.id);
    createdAccountIds.push(created.account.id);

    await expect(
      updateCreatorTracking("ws-demo", handle, { frequency: "Hourly" }),
    ).rejects.toMatchObject({ status: 400, code: "INVALID_PATCH" });
    await expect(updateCreatorTracking("ws-demo", handle, {})).rejects.toMatchObject({
      status: 400,
      code: "INVALID_PATCH",
    });
    await expect(
      updateCreatorTracking("ws-demo", handle, { type: "Not a real type" }),
    ).rejects.toMatchObject({ status: 400, code: "INVALID_TYPE" });
    await expect(
      updateCreatorTracking("ws-demo", `zz_${suffix}_missing`, { enabled: true }),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
  });

  it("adds and removes creators from workspace-scoped lists", async () => {
    const handle = `zz_${suffix}_l`;
    const created = await createCreatorForWorkspace({
      workspaceId: "ws-demo",
      platform: "x",
      handle,
      autoScrape: false,
    });
    createdCreatorIds.push(created.creator.id);
    createdAccountIds.push(created.account.id);

    const creatorListId = `zz-list-${suffix}-a`;
    const otherWorkspaceListId = `zz-list-${suffix}-b`;
    const postsListId = `zz-list-${suffix}-c`;
    await db.insert(lists).values([
      {
        id: creatorListId,
        workspaceId: "ws-demo",
        name: `ZZ Test List ${suffix}`,
        description: "test list",
        kind: "creators",
      },
      {
        id: otherWorkspaceListId,
        workspaceId: `ws-other-${suffix}`,
        name: "ZZ Other Workspace",
        kind: "creators",
      },
      {
        id: postsListId,
        workspaceId: "ws-demo",
        name: "ZZ Posts List",
        kind: "posts",
      },
    ]);
    createdListIds.push(creatorListId, otherWorkspaceListId, postsListId);

    const added = await addCreatorToList("ws-demo", handle, creatorListId);
    expect(added.added).toBe(true);
    expect(added.creatorHandle).toBe(handle);

    const again = await addCreatorToList("ws-demo", handle, creatorListId);
    expect(again.added).toBe(false);

    const rows = await db
      .select()
      .from(listCreators)
      .where(eq(listCreators.listId, creatorListId));
    expect(rows).toHaveLength(1);
    expect(rows[0].creatorId).toBe(created.creator.id);

    await expect(
      addCreatorToList("ws-demo", handle, otherWorkspaceListId),
    ).rejects.toMatchObject({ status: 404, code: "LIST_NOT_FOUND" });
    await expect(
      addCreatorToList("ws-demo", handle, postsListId),
    ).rejects.toMatchObject({ status: 400, code: "INVALID_LIST" });

    const removed = await removeCreatorFromList("ws-demo", handle, creatorListId);
    expect(removed.removed).toBe(true);
    const after = await db
      .select()
      .from(listCreators)
      .where(eq(listCreators.listId, creatorListId));
    expect(after).toHaveLength(0);
  });
});
