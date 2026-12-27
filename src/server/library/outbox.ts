import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import {
  creatorPlatformAccounts,
  creators,
  libraryContributions,
  posts,
  workspaceSettings,
} from "@/db/schema";
import { PLATFORMS, type Platform } from "@/lib/adapters/registry";
import {
  hashPayload,
  libraryUrl,
  MAX_CONTRIBUTION_ITEMS,
  parseBoolEnv,
  sanitizeMedia,
} from "@/lib/library/public";
import { resolveLibraryRegisterToken, resolveLocalIngestToken } from "./instances";

export interface LibraryOutboxOptions {
  workspaceId: string;
  baseUrl?: string;
  instanceId?: string;
  token?: string;
  demoMode?: boolean;
  fetchImpl?: typeof fetch;
  batchSize?: number;
  maxBatches?: number;
  now?: Date;
  registerInstance?: boolean;
  registerToken?: string;
}

export interface LibraryOutboxSummary {
  skipped?: "workspace_missing" | "opted_out" | "demo_mode" | "no_library_base_url";
  optedIn: boolean;
  demoMode: boolean;
  baseUrl: string | null;
  enqueued: number;
  batches: number;
  sent: number;
  failed: number;
}

export function resolveLibraryRuntime(): {
  demoMode: boolean;
  baseUrl: string | null;
  instanceId: string;
} {
  const demoRaw = process.env.OPENEDEN_DEMO_MODE ?? env.OPENEDEN_DEMO_MODE;
  const demoMode = parseBoolEnv(
    demoRaw,
    env.OPENEDEN_DEMO_MODE === "1" || env.OPENEDEN_DEMO_MODE === "true",
  );
  const baseRaw =
    process.env.LIBRARY_BASE_URL !== undefined
      ? process.env.LIBRARY_BASE_URL
      : env.LIBRARY_BASE_URL;
  const baseUrl = baseRaw?.trim() ? baseRaw.trim() : null;
  const instanceId =
    process.env.OPENEDEN_INSTANCE_ID?.trim() || env.OPENEDEN_INSTANCE_ID;
  return { demoMode, baseUrl, instanceId };
}

const registeredInstances = new Set<string>();

export async function ensureInstanceRegistered(args: {
  baseUrl: string;
  instanceId: string;
  token: string;
  fetchImpl: typeof fetch;
  registerToken?: string;
}): Promise<void> {
  const cacheKey = `${args.baseUrl}|${args.instanceId}|${hashPayload(args.token).slice(0, 12)}`;
  if (registeredInstances.has(cacheKey)) return;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  const registerToken = resolveLibraryRegisterToken(args.registerToken);
  if (registerToken) headers.Authorization = `Bearer ${registerToken}`;
  const res = await args.fetchImpl(libraryUrl(args.baseUrl, "/instances"), {
    method: "POST",
    headers,
    body: JSON.stringify({ instanceId: args.instanceId, token: args.token }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `Library instance registration failed: HTTP ${res.status} ${text.slice(0, 200)}`.trim(),
    );
  }
  registeredInstances.add(cacheKey);
}

function platformActor(platform: string): string | null {
  return PLATFORMS[platform as Platform]?.actor ?? null;
}

function normalizePostKind(kind: string): "post" | "repost" | "reply" | "quote" | "reel" {
  if (kind === "repost" || kind === "reply" || kind === "quote" || kind === "reel") return kind;
  return "post";
}

export async function enqueueLocalOutboxItems(args: {
  workspaceId: string;
  instanceId: string;
  now?: Date;
}): Promise<number> {
  const localPosts = await db
    .select()
    .from(posts)
    .where(
      and(
        eq(posts.origin, "local"),
        eq(posts.collectedByInstanceId, args.instanceId),
      ),
    );
  if (!localPosts.length) return 0;

  const accountIds = [
    ...new Set(localPosts.map((p) => p.accountId).filter((id): id is string => !!id)),
  ];
  const accounts = accountIds.length
    ? await db
        .select()
        .from(creatorPlatformAccounts)
        .where(inArray(creatorPlatformAccounts.id, accountIds))
    : [];
  const accountById = new Map(accounts.map((a) => [a.id, a]));

  const creatorIds = [
    ...new Set([
      ...accounts.map((a) => a.creatorId),
      ...localPosts.map((p) => p.creatorId).filter((id): id is string => !!id),
    ]),
  ];
  const creatorRows = creatorIds.length
    ? await db.select().from(creators).where(inArray(creators.id, creatorIds))
    : [];
  const creatorById = new Map(creatorRows.map((c) => [c.id, c]));

  type OutboxDraft = {
    platform: string;
    platformPostId: string;
    payload: Record<string, unknown>;
    payloadHash: string;
  };
  const drafts = new Map<string, OutboxDraft>();

  const creatorDrafts = new Map<
    string,
    {
      platform: string;
      platformPostId: string;
      payload: Record<string, unknown>;
      maxCollectedAt: Date;
    }
  >();

  for (const post of localPosts) {
    const account = post.accountId ? accountById.get(post.accountId) : undefined;
    const creator = post.creatorId
      ? creatorById.get(post.creatorId)
      : account
        ? creatorById.get(account.creatorId)
        : undefined;
    const platform = account?.platform ?? post.platform;
    const actor = platformActor(platform);

    if (account) {
      const creatorKey = `${account.platform}:${account.handle}`;
      const existingCreator = creatorDrafts.get(creatorKey);
      if (!existingCreator || post.lastSeenAt > existingCreator.maxCollectedAt) {
        const creatorItem: Record<string, unknown> = {
          type: "creator",
          platform: account.platform,
          handle: account.handle,
          name: creator?.name ?? account.handle,
          followers: account.followers,
          publicPostCount: account.postsCount,
          verified: account.verified,
          collectedAt: post.lastSeenAt.toISOString(),
        };
        if (account.platformUserId) creatorItem.platformUserId = account.platformUserId;
        if (creator?.bio) creatorItem.bio = creator.bio;
        if (creator?.avatarUrl) creatorItem.avatarUrl = creator.avatarUrl;
        if (account.profileUrl) creatorItem.profileUrl = account.profileUrl;
        if (account.location) creatorItem.location = account.location;
        if (account.joined) creatorItem.joined = account.joined;
        if (actor) creatorItem.actor = actor;
        creatorDrafts.set(creatorKey, {
          platform: account.platform,
          platformPostId: `creator:${creatorKey}`,
          payload: creatorItem,
          maxCollectedAt: post.lastSeenAt,
        });
      }
    }

    const metrics: Record<string, number> = {};
    const metricKeys = [
      "views",
      "likes",
      "replies",
      "reposts",
      "quotes",
      "bookmarks",
      "shares",
      "saves",
    ] as const;
    for (const key of metricKeys) {
      const value = post[key];
      if (typeof value === "number" && Number.isFinite(value)) metrics[key] = value;
    }
    const media = sanitizeMedia(post.media);
    const postItem: Record<string, unknown> = {
      type: "post",
      platform,
      platformPostId: post.platformPostId,
      kind: normalizePostKind(post.kind),
      text: post.text,
      postedAt: post.postedAt.toISOString(),
      firstSeenAt: post.firstSeenAt.toISOString(),
      collectedAt: post.lastSeenAt.toISOString(),
      lastSeenAt: post.lastSeenAt.toISOString(),
      metricsCapturedAt: post.lastSeenAt.toISOString(),
      actor,
    };
    if (post.url) postItem.url = post.url;
    if (media) postItem.media = media;
    if (post.language) postItem.language = post.language;
    if (account) {
      const author: Record<string, unknown> = {
        platform: account.platform,
        handle: account.handle,
        name: creator?.name ?? account.handle,
        followers: account.followers,
        publicPostCount: account.postsCount,
      };
      if (creator?.bio) author.bio = creator.bio;
      if (creator?.avatarUrl) author.avatarUrl = creator.avatarUrl;
      if (actor) author.actor = actor;
      postItem.author = author;
    }
    if (Object.keys(metrics).length) postItem.metrics = metrics;

    drafts.set(`post:${platform}:${post.platformPostId}`, {
      platform,
      platformPostId: post.platformPostId,
      payload: postItem,
      payloadHash: hashPayload(postItem),
    });
  }

  for (const creatorDraft of creatorDrafts.values()) {
    drafts.set(`creator:${creatorDraft.platform}:${creatorDraft.payload.handle as string}`, {
      platform: creatorDraft.platform,
      platformPostId: creatorDraft.platformPostId,
      payload: creatorDraft.payload,
      payloadHash: hashPayload(creatorDraft.payload),
    });
  }

  const draftList = [...drafts.values()];
  let enqueued = 0;
  const now = args.now ?? new Date();
  for (let i = 0; i < draftList.length; i += 100) {
    const chunk = draftList.slice(i, i + 100);
    const inserted = await db
      .insert(libraryContributions)
      .values(
        chunk.map((draft) => ({
          workspaceId: args.workspaceId,
          platform: draft.platform,
          platformPostId: draft.platformPostId,
          payloadHash: draft.payloadHash,
          payload: draft.payload,
          status: "pending",
          attempts: 0,
          lastError: null,
          createdAt: now,
          sentAt: null,
        })),
      )
      .onConflictDoUpdate({
        target: [libraryContributions.platform, libraryContributions.platformPostId],
        set: {
          workspaceId: sql`excluded.workspace_id`,
          payload: sql`excluded.payload`,
          payloadHash: sql`excluded.payload_hash`,
          status: sql`'pending'`,
          attempts: sql`0`,
          lastError: sql`null`,
          sentAt: sql`null`,
          createdAt: sql`now()`,
        },
        setWhere: sql`${libraryContributions.payloadHash} is distinct from excluded.payload_hash`,
      })
      .returning({ id: libraryContributions.id });
    enqueued += inserted.length;
  }
  return enqueued;
}

export async function runLibraryOutbox(
  options: LibraryOutboxOptions,
): Promise<LibraryOutboxSummary> {
  const runtime = resolveLibraryRuntime();
  const demoMode = options.demoMode ?? runtime.demoMode;
  const baseUrl =
    options.baseUrl !== undefined ? options.baseUrl.trim() || null : runtime.baseUrl;
  const instanceId = options.instanceId ?? runtime.instanceId;

  const [settings] = await db
    .select()
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, options.workspaceId))
    .limit(1);
  if (!settings) {
    return {
      skipped: "workspace_missing",
      optedIn: false,
      demoMode,
      baseUrl,
      enqueued: 0,
      batches: 0,
      sent: 0,
      failed: 0,
    };
  }
  const optedIn = Boolean(settings.contributorOptIn);
  const baseSummary = {
    optedIn,
    demoMode,
    baseUrl,
    enqueued: 0,
    batches: 0,
    sent: 0,
    failed: 0,
  };
  if (!optedIn) return { ...baseSummary, skipped: "opted_out" };
  if (demoMode) return { ...baseSummary, skipped: "demo_mode" };
  if (!baseUrl) return { ...baseSummary, skipped: "no_library_base_url" };

  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? new Date();
  const token = resolveLocalIngestToken(instanceId, options.token);
  const batchSize = Math.min(
    Math.max(1, options.batchSize ?? MAX_CONTRIBUTION_ITEMS),
    MAX_CONTRIBUTION_ITEMS,
  );
  const maxBatches = options.maxBatches ?? 100;

  const enqueued = await enqueueLocalOutboxItems({
    workspaceId: options.workspaceId,
    instanceId,
    now,
  });

  let sent = 0;
  let failed = 0;
  let batches = 0;
  let registered = false;

  for (let batchNo = 0; batchNo < maxBatches; batchNo += 1) {
    const rows = await db
      .select()
      .from(libraryContributions)
      .where(
        and(
          eq(libraryContributions.workspaceId, options.workspaceId),
          inArray(libraryContributions.status, ["pending", "failed"]),
        ),
      )
      .orderBy(asc(libraryContributions.createdAt), asc(libraryContributions.id))
      .limit(batchSize);
    if (!rows.length) break;
    batches += 1;
    const ids = rows.map((r) => r.id);
    const markFailed = async (errorMessage: string) => {
      await db
        .update(libraryContributions)
        .set({
          status: "failed",
          attempts: sql`${libraryContributions.attempts} + 1`,
          lastError: errorMessage.slice(0, 1000),
        })
        .where(inArray(libraryContributions.id, ids));
      failed += rows.length;
    };

    try {
      if (!registered && options.registerInstance !== false) {
        await ensureInstanceRegistered({
          baseUrl,
          instanceId,
          token,
          fetchImpl,
          registerToken: options.registerToken,
        });
      }
      registered = true;

      const idempotencyKey =
        "outbox:" +
        options.workspaceId +
        ":" +
        hashPayload(rows.map((r) => `${r.id}:${r.payloadHash}`)).slice(0, 40);
      const body = {
        schemaVersion: 1,
        contributionId: idempotencyKey,
        instanceId,
        collectedAt: now.toISOString(),
        items: rows.map((r) => r.payload),
      };
      const res = await fetchImpl(libraryUrl(baseUrl, "/contributions"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        await markFailed(`HTTP ${res.status}: ${text.slice(0, 500)}`);
        break;
      }
      await res.text().catch(() => "");
      await db
        .update(libraryContributions)
        .set({
          status: "sent",
          sentAt: new Date(),
          attempts: sql`${libraryContributions.attempts} + 1`,
          lastError: null,
        })
        .where(inArray(libraryContributions.id, ids));
      sent += rows.length;
    } catch (err) {
      await markFailed(err instanceof Error ? err.message : "Unknown send error");
      break;
    }
  }

  return {
    optedIn,
    demoMode,
    baseUrl,
    enqueued,
    batches,
    sent,
    failed,
  };
}
