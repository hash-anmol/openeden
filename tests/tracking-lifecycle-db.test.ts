import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { Client } from "pg";
import { eq } from "drizzle-orm";
import { env } from "@/lib/env";
import { db, pool } from "@/lib/db";
import {
  creatorPlatformAccounts,
  creators,
  trackingConfigs,
  workspaceSettings,
} from "@/db/schema";
import { nextDailyRunAt } from "@/lib/scraping/time";
import { createCreatorForWorkspace, syncCreatorMetadata } from "@/server/creators/service";
import { upsertNormalizedItems } from "@/server/scraping/post-upsert";
import { updateWorkspaceSettings } from "@/server/settings/service";
import type { NormalizedDatasetItem } from "@/lib/adapters/types";
import { readMetadataState } from "@/lib/creators/metadata-state";
import type { YouTubeMetadataFetchResult } from "@/lib/creators/youtube-metadata";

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

const suffix = randomUUID().slice(0, 8);
const workspaceId = `ws-track-${suffix}`;
const userId = `usr-track-${suffix}`;
const createdCreators: string[] = [];
const createdPostIds: string[] = [];

async function setupWorkspace() {
  await pool.query(
    `insert into users (id, name, email, email_verified, role, created_at, updated_at)
     values ($1, 'Tracking Test', $2, true, 'admin', now(), now())`,
    [userId, `tracking-${suffix}@openeden.test`],
  );
  await pool.query(
    `insert into workspaces (id, name, slug, owner_id, onboarding_complete, created_at, updated_at)
     values ($1, 'Tracking Test Lab', $2, $3, true, now(), now())`,
    [workspaceId, `ws-track-${suffix}`, userId],
  );
  await pool.query(
    `insert into workspace_settings
       (workspace_id, timezone, daily_time, max_posts_per_run, budget_cap_usd, demo_mode,
        default_include_replies, default_include_reposts, contributor_opt_in, actor_choices,
        created_at, updated_at)
     values ($1, 'Asia/Kolkata', '06:00', 200, '5', true, true, false, false, '{}'::jsonb, now(), now())`,
    [workspaceId],
  );
}

async function cleanup() {
  if (createdPostIds.length) {
    await pool.query("delete from posts where platform_post_id = any($1::text[])", [createdPostIds]);
    createdPostIds.length = 0;
  }
  if (createdCreators.length) {
    await pool.query("delete from creators where id = any($1::text[])", [createdCreators]);
    createdCreators.length = 0;
  }
  await pool.query("delete from usage_events where workspace_id = $1", [workspaceId]);
  await pool.query("delete from scrape_runs where workspace_id = $1", [workspaceId]);
  await pool.query("delete from scrape_jobs where workspace_id = $1", [workspaceId]);
  await pool.query("delete from tracking_configs where workspace_id = $1", [workspaceId]);
  await pool.query("delete from provider_connections where workspace_id = $1", [workspaceId]);
  await pool.query("delete from workspace_settings where workspace_id = $1", [workspaceId]);
  await pool.query("delete from workspace_members where workspace_id = $1", [workspaceId]);
  await pool.query("delete from workspaces where id = $1", [workspaceId]);
  await pool.query("delete from users where id = $1", [userId]);
}

describe.skipIf(!dbAvailable)("creator tracking lifecycle (database)", () => {
  afterEach(async () => {
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await pool.end();
  });

  it("sets next_run_at to now for auto-scrape and the next daily slot when opted out", async () => {
    await setupWorkspace();
    const before = new Date();
    const handle = `zz_${suffix.slice(0, 6)}_s`;
    const created = await createCreatorForWorkspace(
      {
        workspaceId,
        platform: "x",
        handle,
        syncMetadata: false,
      },
      { enqueueJob: async () => "job-track-auto", updateJob: async () => null },
    );
    createdCreators.push(created.creator.id);
    const after = new Date();

    const [config] = await db
      .select()
      .from(trackingConfigs)
      .where(eq(trackingConfigs.accountId, created.account.id));
    expect(config).toBeTruthy();
    expect(config.nextRunAt).toBeInstanceOf(Date);
    expect(config.nextRunAt!.getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect(config.nextRunAt!.getTime()).toBeLessThanOrEqual(after.getTime());

    const scheduledHandle = `zz_${suffix.slice(0, 6)}_n`;
    const scheduled = await createCreatorForWorkspace(
      {
        workspaceId,
        platform: "x",
        handle: scheduledHandle,
        syncMetadata: false,
        autoScrape: false,
      },
      { enqueueJob: async () => null, updateJob: async () => null },
    );
    createdCreators.push(scheduled.creator.id);
    const [scheduledConfig] = await db
      .select()
      .from(trackingConfigs)
      .where(eq(trackingConfigs.accountId, scheduled.account.id));
    expect(scheduledConfig.nextRunAt).toBeInstanceOf(Date);
    const expectedLower = nextDailyRunAt("06:00", "Asia/Kolkata", before).getTime();
    const expectedUpper = nextDailyRunAt("06:00", "Asia/Kolkata", after).getTime();
    expect(scheduledConfig.nextRunAt!.getTime()).toBeGreaterThanOrEqual(expectedLower);
    expect(scheduledConfig.nextRunAt!.getTime()).toBeLessThanOrEqual(expectedUpper);
  });

  it("backfills creator profile metadata on existing creators during a scrape upsert", async () => {
    await setupWorkspace();
    const handle = `zz_${suffix}_backfill`;
    const creatorId = `cr-track-${suffix}-a`;
    const accountId = `acc-track-${suffix}-a`;
    createdCreators.push(creatorId);

    await db.insert(creators).values({
      id: creatorId,
      name: handle,
      handle,
      bio: "",
      avatarUrl: null,
      type: "Founder",
      origin: "local",
    });
    await db.insert(creatorPlatformAccounts).values({
      id: accountId,
      creatorId,
      platform: "youtube",
      platformUserId: handle,
      handle,
      followers: 0,
      postsCount: 0,
      verified: false,
    });

    const postId = `track-post-${suffix}-a`;
    createdPostIds.push(postId);
    const item: NormalizedDatasetItem = {
      creator: {
        handle,
        name: "Backfilled Creator",
        bio: "Bio captured from the channel page.",
        avatarUrl: "https://yt3.googleusercontent.com/backfilled-avatar.jpg",
        followers: 4321,
        verified: true,
      },
      account: {
        platform: "youtube",
        handle,
        platformUserId: "UCBackfillChannelId12345",
        followers: 4321,
        postsCount: 37,
        verified: true,
      },
      post: {
        platform: "youtube",
        platformPostId: postId,
        url: `https://www.youtube.com/watch?v=${postId}`,
        kind: "post",
        text: "A scraped video",
        postedAt: "2026-12-24T00:00:00.000Z",
        views: 1000,
        likes: 50,
      },
      metrics: {
        views: 1000,
        likes: 50,
        replies: null,
        comments: null,
        reposts: null,
        quotes: null,
        bookmarks: null,
        shares: null,
        saves: null,
      },
      warnings: [],
    };

    const client = await pool.connect();
    try {
      await client.query("begin");
      await upsertNormalizedItems(client, {
        workspaceId,
        runId: `RUN-TRACK-${suffix}`,
        items: [item],
        now: new Date("2026-12-24T01:00:00.000Z"),
      });
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }

    const [creator] = await db.select().from(creators).where(eq(creators.id, creatorId));
    expect(creator).toMatchObject({
      name: "Backfilled Creator",
      bio: "Bio captured from the channel page.",
      avatarUrl: "https://yt3.googleusercontent.com/backfilled-avatar.jpg",
    });
    const [account] = await db
      .select()
      .from(creatorPlatformAccounts)
      .where(eq(creatorPlatformAccounts.id, accountId));
    expect(account).toMatchObject({
      platformUserId: "UCBackfillChannelId12345",
      followers: 4321,
      postsCount: 37,
      verified: true,
    });
    expect(account.lastScrapedAt).toBeInstanceOf(Date);
  });

  it("does not overwrite valid avatar, custom name, existing bio or platform id on scrape", async () => {
    await setupWorkspace();
    const handle = `zz_${suffix}_preserve`;
    const creatorId = `cr-track-${suffix}-b`;
    const accountId = `acc-track-${suffix}-b`;
    createdCreators.push(creatorId);

    await db.insert(creators).values({
      id: creatorId,
      name: "Custom Name",
      handle,
      bio: "Existing bio",
      avatarUrl: "https://yt3.googleusercontent.com/existing-avatar.jpg",
      type: "Founder",
      origin: "local",
    });
    await db.insert(creatorPlatformAccounts).values({
      id: accountId,
      creatorId,
      platform: "youtube",
      platformUserId: "UCExistingChannelId99999",
      handle,
      followers: 100,
      postsCount: 4,
      verified: true,
    });

    const postId = `track-post-${suffix}-b`;
    createdPostIds.push(postId);
    const item: NormalizedDatasetItem = {
      creator: {
        handle,
        name: "New Name Should Not Replace",
        bio: "New bio should not replace",
        avatarUrl: "",
        followers: null,
        verified: false,
      },
      account: {
        platform: "youtube",
        handle,
        platformUserId: "UCNewChannelId77777",
        followers: null,
        postsCount: 9,
        verified: false,
      },
      post: {
        platform: "youtube",
        platformPostId: postId,
        url: `https://www.youtube.com/watch?v=${postId}`,
        kind: "post",
        text: "Another scraped video",
        postedAt: "2026-12-24T00:00:00.000Z",
        views: 10,
        likes: 1,
      },
      metrics: {
        views: 10,
        likes: 1,
        replies: null,
        comments: null,
        reposts: null,
        quotes: null,
        bookmarks: null,
        shares: null,
        saves: null,
      },
      warnings: [],
    };

    const client = await pool.connect();
    try {
      await client.query("begin");
      await upsertNormalizedItems(client, {
        workspaceId,
        runId: `RUN-TRACK-${suffix}`,
        items: [item],
        now: new Date("2026-12-24T02:00:00.000Z"),
      });
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }

    const [creator] = await db.select().from(creators).where(eq(creators.id, creatorId));
    expect(creator).toMatchObject({
      name: "Custom Name",
      bio: "Existing bio",
      avatarUrl: "https://yt3.googleusercontent.com/existing-avatar.jpg",
    });
    const [account] = await db
      .select()
      .from(creatorPlatformAccounts)
      .where(eq(creatorPlatformAccounts.id, accountId));
    expect(account).toMatchObject({
      platformUserId: "UCExistingChannelId99999",
      followers: 100,
      postsCount: 9,
      verified: true,
    });
  });

  it("persists switching workspace demo mode off", async () => {
    await setupWorkspace();
    const updated = await updateWorkspaceSettings({
      workspaceId,
      patch: { demoMode: false },
    });
    expect(updated.settings.demoMode).toBe(false);
    const [row] = await db
      .select()
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, workspaceId));
    expect(row.demoMode).toBe(false);
  });

  it("enriches a new YouTube creator from public channel metadata and stores the channel id", async () => {
    await setupWorkspace();
    const fetchedUrls: string[] = [];
    const metadataFetcher = async (url: string): Promise<YouTubeMetadataFetchResult> => {
      fetchedUrls.push(url);
      return {
        ok: true,
        finalUrl: url,
        metadata: {
          channelId: "UCAbCdEfGhIjKlMnOpQrStUv",
          handle: "canonical_channel",
          canonicalHandle: "canonical_channel",
          name: "Canonical Channel",
          displayName: "Canonical Channel",
          avatarUrl: "https://yt3.googleusercontent.com/canonical.jpg",
          bio: "Public channel bio.",
          description: "Public channel bio.",
          subscriberCount: 12400,
          verified: true,
          canonicalUrl: "https://www.youtube.com/channel/UCAbCdEfGhIjKlMnOpQrStUv",
        },
      };
    };

    const created = await createCreatorForWorkspace({
      workspaceId,
      platform: "youtube",
      profileUrl: `https://www.youtube.com/channel/UCAbCdEfGhIjKlMnOpQrStUv`,
      syncMetadata: true,
      metadataFetcher,
      autoScrape: false,
    });
    createdCreators.push(created.creator.id);

    expect(fetchedUrls).toEqual([
      "https://www.youtube.com/channel/UCAbCdEfGhIjKlMnOpQrStUv",
    ]);
    expect(created.creator).toMatchObject({
      handle: "canonical_channel",
      name: "Canonical Channel",
      avatarUrl: "https://yt3.googleusercontent.com/canonical.jpg",
      bio: "Public channel bio.",
    });
    expect(created.account).toMatchObject({
      platform: "youtube",
      platformUserId: "UCAbCdEfGhIjKlMnOpQrStUv",
      handle: "canonical_channel",
      followers: 12400,
      verified: true,
    });
    expect(readMetadataState(created.account.raw, "youtube")).toMatchObject({
      status: "synced",
      pending: false,
      error: null,
    });

    const [config] = await db
      .select()
      .from(trackingConfigs)
      .where(eq(trackingConfigs.accountId, created.account.id));
    expect(config.targetHandle).toBe("canonical_channel");
    expect(config.nextRunAt).toBeInstanceOf(Date);
  });

  it("still creates a YouTube creator when profile metadata fetch fails and marks it retryable", async () => {
    await setupWorkspace();
    const handle = `zz${suffix.slice(0, 6)}fb`;
    const created = await createCreatorForWorkspace({
      workspaceId,
      platform: "youtube",
      handle,
      syncMetadata: true,
      autoScrape: false,
      metadataFetcher: async () => ({
        ok: false,
        code: "CONSENT",
        error: "YouTube returned a consent page; public profile metadata could not be read.",
        retryable: true,
      }),
    });
    createdCreators.push(created.creator.id);

    expect(created.creator.handle).toBe(handle);
    expect(created.account.platformUserId).toBe(handle);
    const state = readMetadataState(created.account.raw, "youtube");
    expect(state.status).toBe("pending");
    expect(state.pending).toBe(true);
    expect(state.error).toMatch(/consent page/i);

    const retried = await syncCreatorMetadata(handle, {
      metadataFetcher: async () => ({
        ok: true,
        finalUrl: "https://www.youtube.com/@retriedchannel",
        metadata: {
          channelId: "UCRetriedChannelId12345",
          handle: "retriedchannel",
          canonicalHandle: "retriedchannel",
          name: "Retried Channel",
          displayName: "Retried Channel",
          avatarUrl: "https://yt3.googleusercontent.com/retried.jpg",
          bio: "Recovered bio.",
          description: "Recovered bio.",
          subscriberCount: 777,
          verified: false,
          canonicalUrl: "https://www.youtube.com/@retriedchannel",
        },
      }),
    });
    expect(retried.creator).toMatchObject({
      handle: "retriedchannel",
      name: "Retried Channel",
      avatarUrl: "https://yt3.googleusercontent.com/retried.jpg",
      bio: "Recovered bio.",
    });
    expect(retried.account).toMatchObject({
      handle: "retriedchannel",
      platformUserId: "UCRetriedChannelId12345",
      followers: 777,
    });
    expect(readMetadataState(retried.account.raw, "youtube")).toMatchObject({
      status: "synced",
      pending: false,
      error: null,
    });
  });
});
