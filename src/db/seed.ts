import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { db, pool } from "@/lib/db";
import { env } from "@/lib/env";
import { recomputeWorkspaceScores } from "@/lib/scoring-db";
import { DEFAULT_LIBRARY_CREATORS, PLATFORMS } from "@/lib/adapters/registry";
import { sha256Hex } from "@/lib/crypto";
import { deterministicTagColor, normalizeTagSlug } from "@/lib/tags";
import {
  DEFAULT_CREATOR_TYPES,
  DEFAULT_OUTLIER_RULES,
  accounts,
  changeLog,
  creatorPlatformAccounts,
  creatorTags,
  creators,
  instanceSettings,
  libraryCreators,
  listCreators,
  listPosts,
  lists,
  postMetrics,
  posts,
  providerConnections,
  savedPosts,
  scrapeRuns,
  tags,
  trackingConfigs,
  usageEvents,
  users,
  workspaceMembers,
  workspaceSettings,
  workspaces,
} from "@/db/schema";

interface PrototypeCreator {
  handle: string;
  name: string;
  bio: string;
  followers: number;
  verified: boolean;
  location: string;
  joined: string;
  profileUrl: string;
  avatar: string;
  type: string;
  postsScraped: number;
  repliesScraped: number;
  medianViews: number;
  maxViews: number;
  medianLikes: number;
  accountPosts: number;
  tracking: boolean;
  frequency: string;
  maxPosts: number;
  includeReplies: boolean;
  includeReposts: boolean;
  lastScraped: string;
  coverageNote: string;
}

interface PrototypePost {
  id: string;
  url: string;
  handle: string;
  creatorName: string;
  postedAt: string;
  text: string;
  views: number;
  likes: number;
  replies: number;
  reposts: number;
  quotes: number;
  bookmarks: number;
  isReply: boolean;
  isQuote: boolean;
  replyTo: string;
  ratio: number;
  topPct: number;
  hasMedia: boolean;
  media: { type: string; src: string } | null;
}

interface PrototypeList {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  creators: string[];
  posts: string[];
  updatedAt: string;
}

interface PrototypeData {
  meta: {
    snapshotLabel: string;
    snapshotISO: string;
    asOfISO: string;
    totalPostsAll: number;
    totalCreatorsAll: number;
  };
  creators: PrototypeCreator[];
  posts: PrototypePost[];
  lists: PrototypeList[];
}

export function loadPrototypeData(root = process.cwd()): PrototypeData {
  const txt = readFileSync(join(root, "prototype-reference", "data.js"), "utf8");
  const start = txt.indexOf("{");
  const end = txt.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Invalid prototype data.js");
  return JSON.parse(txt.slice(start, end + 1)) as PrototypeData;
}

const WORKSPACE_ID = "ws-demo";
const CONNECTION_ID = "conn-demo-apify";

function assetUrl(path?: string | null): string | null {
  if (!path) return null;
  return path.startsWith("/") ? path : `/${path}`;
}

function parseDurationMs(label: string): number {
  const m = label.match(/(\d+)m\s*(\d+)s/);
  if (m) return (Number(m[1]) * 60 + Number(m[2])) * 1000;
  const s = label.match(/(\d+)s/);
  return s ? Number(s[1]) * 1000 : 0;
}

function parseRunStarted(label: string): Date {
  const m = label.match(/^(\d+) ([A-Za-z]+), (\d+):(\d+) IST$/);
  if (!m) return new Date(label);
  const day = m[1];
  const month = m[2];
  const hour = m[3];
  const minute = m[4];
  return new Date(`${month} ${day}, 2026 ${hour}:${minute}:00 GMT+0530`);
}

async function batchInsert<T extends Record<string, unknown>>(
  rows: T[],
  insert: (chunk: T[]) => Promise<unknown>,
  size = 200,
) {
  for (let i = 0; i < rows.length; i += size) {
    await insert(rows.slice(i, i + size));
  }
}

export async function seed(root = process.cwd()) {
  const data = loadPrototypeData(root);
  const adminEmail = env.SEED_ADMIN_EMAIL || "admin@openeden.local";
  const adminPassword = env.SEED_ADMIN_PASSWORD || "openeden-demo";
  const snapshotISO = new Date(data.meta.snapshotISO);
  const asOfISO = new Date(data.meta.asOfISO);
  const userId = "usr-seed-admin";
  const passwordHash = await hashPassword(adminPassword);

  await db.transaction(async (tx) => {
    await tx.execute(sql`
      truncate table
        post_scores, creator_baselines, post_metrics, saved_posts, list_posts, list_creators,
        post_tags, creator_tags, tags,
        lists, topics, post_topics, usage_events, scrape_runs, scrape_jobs, tracking_configs,
        provider_connections, library_contributions, library_sync_state, change_log,
        library_creators, ingest_instances, posts, creator_platform_accounts, creators,
        workspace_settings, workspace_members, invitations, workspaces, instance_settings,
        sessions, accounts, verifications, users
      restart identity cascade
    `);

    await tx.insert(users).values({
      id: userId,
      name: "Anmol",
      email: adminEmail,
      emailVerified: true,
      role: "admin",
    });
    await tx.insert(accounts).values({
      id: `acc-auth-${userId}`,
      accountId: userId,
      providerId: "credential",
      userId,
      password: passwordHash,
    });
    await tx.insert(workspaces).values({
      id: WORKSPACE_ID,
      name: "Anmol's GTM Lab",
      slug: "anmol-gtm-lab",
      ownerId: userId,
      role: "Founder / GTM",
      goal: "Find outlier posts",
      onboardingComplete: true,
    });
    await tx.insert(workspaceMembers).values({
      id: "mem-seed-admin",
      workspaceId: WORKSPACE_ID,
      userId,
      role: "owner",
    });
    await tx.insert(instanceSettings).values({
      id: "singleton",
      instanceId: env.OPENEDEN_INSTANCE_ID,
      setupLocked: true,
      adminUserId: userId,
      defaultWorkspaceId: WORKSPACE_ID,
      demoMode: true,
    });
    await tx.insert(workspaceSettings).values({
      workspaceId: WORKSPACE_ID,
      timezone: "Asia/Kolkata",
      dailyTime: "06:00",
      maxPostsPerRun: 200,
      budgetCapUsd: "5",
      defaultIncludeReplies: true,
      defaultIncludeReposts: false,
      demoMode: true,
      contributorOptIn: true,
      outlierRules: DEFAULT_OUTLIER_RULES,
      creatorTypes: DEFAULT_CREATOR_TYPES,
      actorChoices: {},
    });
    await tx.insert(providerConnections).values({
      id: CONNECTION_ID,
      workspaceId: WORKSPACE_ID,
      provider: "apify",
      label: "Apify (demo)",
      status: "demo",
      last4: "demo",
      keyVersion: 1,
      budgetCapUsd: "5",
      testedAt: asOfISO,
      actorConfig: {},
    });

    const creatorIdByHandle = new Map<string, string>();
    const accountIdByHandle = new Map<string, string>();

    await tx.insert(creators).values(
      data.creators.map((c) => {
        const id = `cr-${c.handle}`;
        creatorIdByHandle.set(c.handle, id);
        return {
          id,
          name: c.name,
          handle: c.handle,
          bio: c.bio,
          avatarUrl: assetUrl(c.avatar),
          type: c.type,
          origin: "local",
          profileSnapshot: c as unknown as Record<string, unknown>,
        };
      }),
    );

    const seedTagTypes = [...new Set(data.creators.map((c) => c.type).filter(Boolean))];
    const seedTagRows = seedTagTypes.map((type) => {
      const slug = normalizeTagSlug(type);
      return {
        id: `tag-seed-${slug}`,
        workspaceId: WORKSPACE_ID,
        name: type,
        slug,
        color: deterministicTagColor(slug),
        source: "user",
      };
    });
    if (seedTagRows.length) {
      await tx.insert(tags).values(seedTagRows).onConflictDoNothing();
      const tagIdBySlug = new Map(seedTagRows.map((row) => [row.slug, row.id]));
      const creatorTagRows = data.creators
        .map((c) => {
          const slug = normalizeTagSlug(c.type);
          const tagId = tagIdBySlug.get(slug);
          return tagId ? { creatorId: `cr-${c.handle}`, tagId } : null;
        })
        .filter((row): row is { creatorId: string; tagId: string } => Boolean(row));
      if (creatorTagRows.length) {
        await tx.insert(creatorTags).values(creatorTagRows).onConflictDoNothing();
      }
    }

    await tx.insert(creatorPlatformAccounts).values(
      data.creators.map((c) => {
        const id = `acc-x-${c.handle}`;
        accountIdByHandle.set(c.handle, id);
        return {
          id,
          creatorId: `cr-${c.handle}`,
          platform: "x",
          handle: c.handle,
          platformUserId: c.handle,
          profileUrl: c.profileUrl,
          followers: c.followers,
          postsCount: c.accountPosts,
          verified: c.verified,
          location: c.location || null,
          joined: c.joined || null,
          medianViews: c.medianViews,
          maxViews: c.maxViews,
          medianLikes: c.medianLikes,
          lastScrapedAt: new Date(c.lastScraped),
          enabled: c.tracking,
          frequency: c.frequency,
          maxPosts: c.maxPosts,
          includeReplies: c.includeReplies,
          includeReposts: c.includeReposts,
          raw: c as unknown as Record<string, unknown>,
        };
      }),
    );

    await tx.insert(trackingConfigs).values(
      data.creators.map((c) => ({
        id: `tc-${c.handle}`,
        workspaceId: WORKSPACE_ID,
        accountId: `acc-x-${c.handle}`,
        connectionId: CONNECTION_ID,
        platform: "x",
        targetHandle: c.handle,
        enabled: c.tracking,
        cadence: c.frequency,
        actor: PLATFORMS.x.actor,
        maxItems: c.maxPosts,
        nextRunAt: new Date(asOfISO.getTime() + 24 * 3600000),
      })),
    );

    const postRows = data.posts.map((p) => ({
      id: p.id,
      creatorId: creatorIdByHandle.get(p.handle) ?? null,
      accountId: accountIdByHandle.get(p.handle) ?? null,
      platform: "x",
      platformPostId: p.id,
      url: p.url,
      kind: p.isReply ? "reply" : p.isQuote ? "quote" : "post",
      creatorName: p.creatorName,
      text: p.text,
      postedAt: new Date(p.postedAt),
      firstSeenAt: snapshotISO,
      lastSeenAt: snapshotISO,
      views: p.views ?? 0,
      likes: p.likes ?? 0,
      replies: p.replies ?? 0,
      reposts: p.reposts ?? 0,
      quotes: p.quotes ?? 0,
      bookmarks: p.bookmarks ?? 0,
      media: p.media ? { ...p.media, src: assetUrl(p.media.src) } : null,
      raw: p as unknown as Record<string, unknown>,
      origin: "local",
      collectedByInstanceId: env.OPENEDEN_INSTANCE_ID,
    }));

    await batchInsert(postRows, (chunk) => tx.insert(posts).values(chunk));

    const metricRows = postRows.map((p) => ({
      id: `pm-${p.id}`,
      postId: p.id,
      capturedAt: snapshotISO,
      views: p.views,
      likes: p.likes,
      replies: p.replies,
      reposts: p.reposts,
      quotes: p.quotes,
      bookmarks: p.bookmarks,
      source: "seed",
    }));
    await batchInsert(metricRows, (chunk) => tx.insert(postMetrics).values(chunk));

    await tx.execute(sql`
      update posts set search = to_tsvector('english', coalesce(title, '') || ' ' || coalesce(text, '') || ' ' || coalesce(creator_name, ''))
    `);

    for (const list of data.lists) {
      await tx.insert(lists).values({
        id: list.id,
        workspaceId: WORKSPACE_ID,
        name: list.name,
        description: list.description,
        builtin: list.builtin,
        kind: list.builtin ? "posts" : "creators",
      });
      const listCreatorRows = list.creators
        .filter((h) => creatorIdByHandle.has(h))
        .map((h) => ({ listId: list.id, creatorId: creatorIdByHandle.get(h)! }));
      if (listCreatorRows.length) await tx.insert(listCreators).values(listCreatorRows);
      const validPostIds = new Set(postRows.map((p) => p.id));
      const listPostRows = list.posts
        .filter((id) => validPostIds.has(id))
        .map((id) => ({ listId: list.id, postId: id }));
      if (listPostRows.length) await tx.insert(listPosts).values(listPostRows);
      if (list.builtin) {
        await tx.insert(savedPosts).values(
          listPostRows.map((r) => ({ workspaceId: WORKSPACE_ID, postId: r.postId })),
        );
      }
    }

    const fixtureRuns = [
      {
        id: "RUN-1008",
        started: "23 Dec, 06:00 IST",
        trigger: "scheduled",
        duration: "3m 41s",
        status: "succeeded",
        posts: 64,
        fresh: 64,
        cost: 0.02,
        creators: 19,
        contributed: 64,
        platforms: ["x"],
      },
      {
        id: "RUN-1007",
        started: "22 Dec, 06:00 IST",
        trigger: "scheduled",
        duration: "3m 12s",
        status: "succeeded",
        posts: 51,
        fresh: 51,
        cost: 0.02,
        creators: 19,
        contributed: 51,
        platforms: ["x"],
      },
      {
        id: "RUN-1006",
        started: "21 Dec, 06:00 IST",
        trigger: "scheduled",
        duration: "2m 58s",
        status: "succeeded",
        posts: 38,
        fresh: 38,
        cost: 0.01,
        creators: 19,
        contributed: 38,
        platforms: ["x"],
      },
      {
        id: "RUN-1005",
        started: "20 Dec, 06:00 IST",
        trigger: "scheduled",
        duration: "3m 05s",
        status: "partial",
        posts: 43,
        fresh: 43,
        cost: 0.02,
        creators: 19,
        contributed: 43,
        platforms: ["x"],
        note: "2 creators returned fewer posts than requested; 17 completed",
      },
      {
        id: "RUN-1004",
        started: "18 Dec, 16:28 IST",
        trigger: "manual",
        duration: "41m 20s",
        status: "partial",
        posts: 2031,
        fresh: 2031,
        cost: 0.72,
        creators: 19,
        contributed: 2031,
        platforms: ["x"],
        note: "Tara's Dec 18 export · some creators hit the scrape cap; 175 posts had unverified media",
      },
    ];

    for (const r of fixtureRuns) {
      const startedAt = parseRunStarted(r.started);
      const durationMs = parseDurationMs(r.duration);
      const steps = [
        { name: "Reserve budget", status: "done", ms: 40 },
        { name: "Decrypt key", status: "done", ms: 12 },
        { name: "Start actor", status: "done", ms: 210 },
        { name: "Poll dataset", status: "done", ms: durationMs - 400 },
        { name: "Normalize & upsert", status: "done", ms: 138 },
        { name: "Recompute scores", status: "done", ms: 95 },
      ];
      const logs = [
        `[${r.started}] Trigger: ${r.trigger} · demo mode (mocked Apify, no external spend)`,
        `Reserved $${(r.cost + 0.01).toFixed(2)} for ${r.creators} creators on x`,
        `Actor ${PLATFORMS.x.actor} returned ${r.posts} items (${r.fresh} new)`,
        r.note ?? "Completed successfully",
        `Settled observed cost $${r.cost.toFixed(2)} · contributed ${r.contributed} public rows`,
      ];
      await tx.insert(scrapeRuns).values({
        id: r.id,
        workspaceId: WORKSPACE_ID,
        provider: "apify",
        connectionId: CONNECTION_ID,
        status: r.status,
        trigger: r.trigger,
        startedAt,
        finishedAt: new Date(startedAt.getTime() + durationMs),
        durationMs,
        creators: r.creators,
        postsScanned: r.posts,
        postsNew: r.fresh,
        postsByPlatform: { x: r.posts },
        costUsd: r.cost.toFixed(4),
        reservedUsd: (r.cost + 0.01).toFixed(4),
        contributedCount: r.contributed,
        note: r.note ?? null,
        logs,
        steps,
      });
      await tx.insert(usageEvents).values({
        id: `ue-${r.id}`,
        workspaceId: WORKSPACE_ID,
        runId: r.id,
        kind: "settle",
        amountUsd: r.cost.toFixed(6),
        idempotencyKey: `seed:${r.id}:settle`,
        createdAt: startedAt,
      });
    }

    for (const lib of DEFAULT_LIBRARY_CREATORS) {
      const [first, ...rest] = lib.name.split(" ");
      const creatorId = `cr-${lib.id}`;
      await tx.insert(libraryCreators).values({
        id: lib.id,
        platform: lib.platform,
        handle: lib.handle,
        name: lib.name,
        followers: lib.followers,
        publicPostCount: lib.posts,
        contributorCount: lib.contributors,
        actor: PLATFORMS[lib.platform].actor,
        lastContributedAt: asOfISO,
      });
      await tx.insert(creators).values({
        id: creatorId,
        name: lib.name,
        handle: `${lib.handle}-${lib.platform}`,
        bio: `OpenEden Library sample creator (${lib.name})`,
        type: "Content & Creative",
        origin: "library",
        contributorCount: lib.contributors,
        publicPostCount: lib.posts,
        lastContributedAt: asOfISO,
      });
      await tx.insert(creatorPlatformAccounts).values({
        id: `acc-lib-${lib.id}`,
        creatorId,
        platform: lib.platform,
        handle: lib.handle,
        platformUserId: lib.id,
        followers: lib.followers,
        postsCount: lib.posts,
        enabled: false,
      });
      await tx.insert(changeLog).values({
        entity: "library_creator",
        entityId: lib.id,
        op: "upsert",
        payload: {
          id: lib.id,
          platform: lib.platform,
          name: lib.name,
          handle: lib.handle,
          followers: lib.followers,
          publicPostCount: lib.posts,
          contributorCount: lib.contributors,
          updated: lib.updated,
          first: first ?? lib.name,
          last: rest.join(" "),
        },
        changedAt: asOfISO,
      });
    }

    await tx.insert(changeLog).values({
      entity: "workspace",
      entityId: WORKSPACE_ID,
      op: "upsert",
      payload: { hash: sha256Hex("seed:" + WORKSPACE_ID) },
      changedAt: asOfISO,
    });
  });

  const scoreSummary = await recomputeWorkspaceScores(WORKSPACE_ID, { asOf: asOfISO });
  return {
    workspaceId: WORKSPACE_ID,
    adminEmail,
    adminPassword,
    creators: data.creators.length,
    posts: scoreSummary.posts,
    replies: data.posts.filter((p) => p.isReply).length,
    lists: data.lists.length,
    libraryCreators: DEFAULT_LIBRARY_CREATORS.length,
    fixtureRuns: 5,
    baselines: scoreSummary.baselines,
    asOf: scoreSummary.asOf,
  };
}

if (require.main === module) {
  seed()
    .then((summary) => {
      console.log("Seed complete:", JSON.stringify(summary, null, 2));
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await pool.end();
    });
}
