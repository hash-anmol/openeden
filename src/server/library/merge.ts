import { and, eq, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { appendChangeLog, appendCreatorChange, appendPostChange } from "@/lib/changelog";
import { sha256Hex } from "@/lib/crypto";
import {
  creatorPlatformAccounts,
  creators,
  libraryContributorMarks,
  libraryCreators,
  postMetrics,
  posts,
} from "@/db/schema";
import {
  creatorPublicPayload,
  normalizeHandle,
  parseDate,
  sanitizeMedia,
  sanitizeRawRecord,
  stableStringify,
  stripPrivateFields,
} from "@/lib/library/public";
import type {
  AuthorFields,
  CreatorFields,
  MetricFields,
  MetricsPayload,
  PostFields,
  TombstoneFields,
} from "@/lib/library/schemas";

export type DbLike = Pick<typeof db, "select" | "insert" | "update" | "delete" | "execute">;

export interface MergeContext {
  instanceId: string | null;
  origin: "library";
  defaultCollectedAt: Date;
  source: "contribution" | "pull";
  appendChangeLog: boolean;
  recordContributor: boolean;
  now?: Date;
}

export interface MergeCounts {
  creatorsCreated: number;
  creatorsUpdated: number;
  postsCreated: number;
  postsUpdated: number;
  postsSkipped: number;
  metricsAppended: number;
  metricsUpdated: number;
  metricsSkipped: number;
  tombstonePosts: number;
  tombstoneCreators: number;
  changeSeqs: number[];
  warnings: string[];
}

export function emptyMergeCounts(): MergeCounts {
  return {
    creatorsCreated: 0,
    creatorsUpdated: 0,
    postsCreated: 0,
    postsUpdated: 0,
    postsSkipped: 0,
    metricsAppended: 0,
    metricsUpdated: 0,
    metricsSkipped: 0,
    tombstonePosts: 0,
    tombstoneCreators: 0,
    changeSeqs: [],
    warnings: [],
  };
}

const METRIC_KEYS = [
  "views",
  "likes",
  "replies",
  "reposts",
  "quotes",
  "bookmarks",
  "shares",
  "saves",
] as const;
type MetricKey = (typeof METRIC_KEYS)[number];
type MetricSnapshot = Record<MetricKey, number | null>;

export interface NormalizedCreatorInput {
  platform: string;
  handle: string;
  platformUserId?: string | null;
  name: string;
  bio?: string | null;
  avatarUrl?: string | null;
  profileUrl?: string | null;
  followers?: number | null;
  publicPostCount?: number | null;
  location?: string | null;
  joined?: string | null;
  verified?: boolean;
  actor?: string | null;
  raw?: Record<string, unknown> | null;
  profileSnapshot?: Record<string, unknown> | null;
  contributorCount?: number | null;
  collectedAt: Date;
  providedId?: string | null;
}

interface AuthorSummary {
  platform: string;
  handle: string;
  name: string;
  avatarUrl: string | null;
  bio: string;
  followers: number;
  publicPostCount: number;
  contributorCount: number;
  actor: string | null;
  libraryCreatorId: string;
}

interface PostChangePayload extends Record<string, unknown> {
  id: string;
  platform: string;
  platformPostId: string;
  url: string | null;
  kind: string;
  text: string;
  language: string | null;
  media: unknown;
  postedAt: string;
  firstSeenAt: string;
  lastSeenAt: string;
  views: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  quotes: number | null;
  bookmarks: number | null;
  shares: number | null;
  saves: number | null;
  creatorName: string | null;
  author: AuthorSummary | null;
  actor: string | null;
  collectedAt: string;
}

export function incomingCollectionWins(args: {
  incomingAt: Date;
  existingAt: Date;
  existingOrigin: string;
  incomingOrigin: string;
  existingInstanceId?: string | null;
  incomingInstanceId?: string | null;
}): boolean {
  const cmp = args.incomingAt.getTime() - args.existingAt.getTime();
  if (cmp > 0) return true;
  if (cmp < 0) return false;
  if (args.existingOrigin === "local" && args.incomingOrigin !== "local") return false;
  if (args.existingOrigin !== "local" && args.incomingOrigin === "local") return true;
  if (
    args.existingInstanceId &&
    args.incomingInstanceId &&
    args.existingInstanceId !== args.incomingInstanceId
  ) {
    return args.incomingInstanceId < args.existingInstanceId;
  }
  return true;
}

function normalizeMetricsPayload(metrics: MetricsPayload | null | undefined): {
  snapshot: MetricSnapshot;
  update: Partial<Record<MetricKey, number>>;
  hasValue: boolean;
} | null {
  if (!metrics) return null;
  const replies = metrics.replies !== undefined ? metrics.replies : metrics.comments;
  const snapshot: MetricSnapshot = {
    views: metrics.views ?? null,
    likes: metrics.likes ?? null,
    replies: replies ?? null,
    reposts: metrics.reposts ?? null,
    quotes: metrics.quotes ?? null,
    bookmarks: metrics.bookmarks ?? null,
    shares: metrics.shares ?? null,
    saves: metrics.saves ?? null,
  };
  const update: Partial<Record<MetricKey, number>> = {};
  let hasValue = false;
  for (const key of METRIC_KEYS) {
    const value = snapshot[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
      update[key] = Math.round(value);
      hasValue = true;
    }
  }
  return { snapshot, update, hasValue };
}

function normalizeCreatorInput(
  fields: CreatorFields | AuthorFields,
  fallbackPlatform: string | undefined,
  fallbackCollectedAt: Date,
): NormalizedCreatorInput | null {
  const platform = (fields.platform ?? fallbackPlatform)?.trim().toLowerCase();
  if (!platform) return null;
  const handle = normalizeHandle(fields.handle);
  if (!handle) return null;
  const name = ("name" in fields && fields.name?.trim()) || handle;
  return {
    platform,
    handle,
    platformUserId: fields.platformUserId ?? null,
    name,
    bio: fields.bio ?? null,
    avatarUrl: fields.avatarUrl ?? null,
    profileUrl: fields.profileUrl ?? null,
    followers: fields.followers ?? null,
    publicPostCount:
      "publicPostCount" in fields && fields.publicPostCount !== undefined
        ? fields.publicPostCount
        : "postsCount" in fields
          ? (fields as CreatorFields).postsCount ?? null
          : null,
    location: fields.location ?? null,
    joined: fields.joined ?? null,
    verified: fields.verified,
    actor: fields.actor ?? null,
    raw: "raw" in fields ? sanitizeRawRecord(fields.raw) : null,
    profileSnapshot:
      "profileSnapshot" in fields
        ? sanitizeRawRecord((fields as CreatorFields).profileSnapshot)
        : "profile" in fields
          ? sanitizeRawRecord((fields as CreatorFields).profile)
          : null,
    contributorCount: null,
    collectedAt:
      ("collectedAt" in fields ? parseDate(fields.collectedAt) : null) ?? fallbackCollectedAt,
    providedId: null,
  };
}

function readProfileTimestamp(
  creator: typeof creators.$inferSelect,
  account: typeof creatorPlatformAccounts.$inferSelect,
): Date {
  const snap = creator.profileSnapshot;
  if (snap && typeof snap === "object") {
    const raw = (snap as Record<string, unknown>).libraryCollectedAt;
    if (typeof raw === "string") {
      const parsed = parseDate(raw);
      if (parsed) return parsed;
    }
  }
  if (creator.origin === "local" && account.lastScrapedAt) return account.lastScrapedAt;
  return creator.updatedAt;
}

async function appendChange(
  exec: DbLike,
  ctx: MergeContext,
  counts: MergeCounts,
  entry: Parameters<typeof appendChangeLog>[0],
): Promise<void> {
  if (!ctx.appendChangeLog) return;
  const seqs = await appendChangeLog(entry, exec as unknown as Pick<typeof db, "insert">);
  counts.changeSeqs.push(...seqs);
}

async function upsertLibraryCreatorRow(
  exec: DbLike,
  input: NormalizedCreatorInput,
  ctx: MergeContext,
  counts: MergeCounts,
): Promise<{ row: typeof libraryCreators.$inferSelect; created: boolean; changed: boolean }> {
  const now = ctx.now ?? new Date();
  const [existing] = await exec
    .select()
    .from(libraryCreators)
    .where(
      and(
        eq(libraryCreators.platform, input.platform),
        eq(libraryCreators.handle, input.handle),
      ),
    )
    .limit(1);

  if (!existing) {
    let id: string | null = null;
    if (ctx.source === "pull" && input.providedId) {
      const [idTaken] = await exec
        .select({ id: libraryCreators.id })
        .from(libraryCreators)
        .where(eq(libraryCreators.id, input.providedId))
        .limit(1);
      if (!idTaken) id = input.providedId;
    }
    if (!id) {
      id = `lib-${sha256Hex(`${input.platform}:${input.handle}`).slice(0, 16)}`;
    }
    const isContrib = ctx.source === "contribution";
    const [inserted] = await exec
      .insert(libraryCreators)
      .values({
        id,
        platform: input.platform,
        handle: input.handle,
        name: input.name,
        avatarUrl: input.avatarUrl ?? null,
        followers: input.followers ?? 0,
        publicPostCount: input.publicPostCount ?? 0,
        contributorCount: isContrib ? 0 : (input.contributorCount ?? 0),
        actor: input.actor ?? null,
        lastContributedAt: isContrib ? null : input.collectedAt,
        createdAt: now,
      })
      .returning();
    counts.creatorsCreated += 1;
    return { row: inserted, created: true, changed: true };
  }

  const updates: Partial<typeof libraryCreators.$inferInsert> = {};
  const existingAt = existing.lastContributedAt ?? existing.createdAt;
  const incomingWins =
    ctx.source === "contribution"
      ? input.collectedAt.getTime() >= existingAt.getTime()
      : input.collectedAt.getTime() >= existingAt.getTime();
  if (incomingWins) {
    if (input.name && input.name !== existing.name) updates.name = input.name;
    if (input.avatarUrl !== undefined && input.avatarUrl !== null && input.avatarUrl !== existing.avatarUrl) {
      updates.avatarUrl = input.avatarUrl;
    }
    if (input.followers !== undefined && input.followers !== null && input.followers !== existing.followers) {
      updates.followers = input.followers;
    }
    if (
      input.publicPostCount !== undefined &&
      input.publicPostCount !== null &&
      input.publicPostCount !== existing.publicPostCount
    ) {
      updates.publicPostCount = input.publicPostCount;
    }
    if (input.actor !== undefined && input.actor !== null && input.actor !== existing.actor) {
      updates.actor = input.actor;
    }
  }
  if (ctx.source === "pull") {
    if (
      input.contributorCount !== undefined &&
      input.contributorCount !== null &&
      input.contributorCount !== existing.contributorCount
    ) {
      updates.contributorCount = input.contributorCount;
    }
    if (input.collectedAt.getTime() >= existingAt.getTime()) {
      if (!existing.lastContributedAt || input.collectedAt > existing.lastContributedAt) {
        updates.lastContributedAt = input.collectedAt;
      }
    }
  }
  if (!Object.keys(updates).length) return { row: existing, created: false, changed: false };
  const [updated] = await exec
    .update(libraryCreators)
    .set(updates)
    .where(eq(libraryCreators.id, existing.id))
    .returning();
  counts.creatorsUpdated += 1;
  return { row: updated, created: false, changed: true };
}

async function recordContributor(
  exec: DbLike,
  libraryCreatorId: string,
  input: NormalizedCreatorInput,
  ctx: MergeContext,
): Promise<{ row: typeof libraryCreators.$inferSelect; added: boolean; changed: boolean }> {
  const [before] = await exec
    .select()
    .from(libraryCreators)
    .where(eq(libraryCreators.id, libraryCreatorId))
    .limit(1);
  if (!before) throw new Error("Library creator disappeared during merge");
  if (!ctx.recordContributor || !ctx.instanceId) {
    return { row: before, added: false, changed: false };
  }
  const now = ctx.now ?? new Date();
  const inserted = await exec
    .insert(libraryContributorMarks)
    .values({
      entityType: "creator",
      entityId: libraryCreatorId,
      instanceId: ctx.instanceId,
      firstAt: now,
    })
    .onConflictDoNothing()
    .returning({ entityId: libraryContributorMarks.entityId });
  const added = inserted.length > 0;
  const nextCount = before.contributorCount + (added ? 1 : 0);
  const nextLast =
    before.lastContributedAt && before.lastContributedAt > input.collectedAt
      ? before.lastContributedAt
      : input.collectedAt;
  const changed =
    nextCount !== before.contributorCount ||
    !before.lastContributedAt ||
    before.lastContributedAt.getTime() !== nextLast.getTime();
  if (!changed) return { row: before, added, changed: false };
  const [updated] = await exec
    .update(libraryCreators)
    .set({ contributorCount: nextCount, lastContributedAt: nextLast })
    .where(eq(libraryCreators.id, libraryCreatorId))
    .returning();
  return { row: updated, added, changed: true };
}

async function ensureCanonicalCreator(
  exec: DbLike,
  lc: typeof libraryCreators.$inferSelect,
  input: NormalizedCreatorInput,
  ctx: MergeContext,
  counts: MergeCounts,
): Promise<{ creatorId: string; accountId: string; bio: string }> {
  const now = ctx.now ?? new Date();
  const [joined] = await exec
    .select({ account: creatorPlatformAccounts, creator: creators })
    .from(creatorPlatformAccounts)
    .innerJoin(creators, eq(creatorPlatformAccounts.creatorId, creators.id))
    .where(
      and(
        eq(creatorPlatformAccounts.platform, lc.platform),
        eq(creatorPlatformAccounts.handle, lc.handle),
      ),
    )
    .limit(1);

  if (!joined) {
    let creatorId = `cr-${lc.id}`;
    const [existingById] = await exec
      .select()
      .from(creators)
      .where(eq(creators.id, creatorId))
      .limit(1);
    if (existingById) {
      creatorId = existingById.id;
    } else {
      let creatorHandle = `${lc.handle}-${lc.platform}`;
      const [handleTaken] = await exec
        .select({ id: creators.id })
        .from(creators)
        .where(eq(creators.handle, creatorHandle))
        .limit(1);
      if (handleTaken) creatorHandle = `${lc.handle}-${lc.platform}-${lc.id.slice(-6)}`;
      await exec.insert(creators).values({
        id: creatorId,
        name: lc.name,
        handle: creatorHandle,
        bio: input.bio ?? "",
        avatarUrl: lc.avatarUrl,
        type: "Content & Creative",
        origin: "library",
        profileSnapshot: {
          ...(input.profileSnapshot ?? {}),
          ...(input.raw ?? {}),
          platform: lc.platform,
          handle: lc.handle,
          name: lc.name,
          ...(input.bio !== undefined && input.bio !== null ? { bio: input.bio } : {}),
          ...(input.followers !== undefined && input.followers !== null
            ? { followers: input.followers }
            : {}),
          libraryCollectedAt: input.collectedAt.toISOString(),
        },
        contributorCount: lc.contributorCount,
        publicPostCount: lc.publicPostCount,
        lastContributedAt: lc.lastContributedAt,
        createdAt: now,
        updatedAt: now,
      });
    }
    const accountId = `acc-lib-${lc.id}`;
    await exec.insert(creatorPlatformAccounts).values({
      id: accountId,
      creatorId,
      platform: lc.platform,
      handle: lc.handle,
      platformUserId: input.platformUserId ?? null,
      profileUrl: input.profileUrl ?? null,
      followers: input.followers ?? lc.followers,
      postsCount: input.publicPostCount ?? lc.publicPostCount,
      verified: input.verified ?? false,
      location: input.location ?? null,
      joined: input.joined ?? null,
      enabled: false,
      raw: null,
      createdAt: now,
      updatedAt: now,
    });
    return { creatorId, accountId, bio: input.bio ?? "" };
  }

  const { account, creator } = joined;
  const profileAt = readProfileTimestamp(creator, account);
  const profileWins = incomingCollectionWins({
    incomingAt: input.collectedAt,
    existingAt: profileAt,
    existingOrigin: creator.origin,
    incomingOrigin: ctx.origin,
    existingInstanceId: null,
    incomingInstanceId: ctx.instanceId,
  });

  const creatorUpdates: Partial<typeof creators.$inferInsert> = {};
  const accountUpdates: Partial<typeof creatorPlatformAccounts.$inferInsert> = {};
  let profileChanged = false;

  if (profileWins) {
    if (input.name && input.name !== creator.name) {
      creatorUpdates.name = input.name;
      profileChanged = true;
    }
    if (input.bio !== undefined && input.bio !== null && input.bio !== creator.bio) {
      creatorUpdates.bio = input.bio;
      profileChanged = true;
    }
    if (
      input.avatarUrl !== undefined &&
      input.avatarUrl !== null &&
      input.avatarUrl !== creator.avatarUrl
    ) {
      creatorUpdates.avatarUrl = input.avatarUrl;
      profileChanged = true;
    }
    if (input.platformUserId && input.platformUserId !== account.platformUserId) {
      accountUpdates.platformUserId = input.platformUserId;
      profileChanged = true;
    }
    if (input.profileUrl && input.profileUrl !== account.profileUrl) {
      accountUpdates.profileUrl = input.profileUrl;
      profileChanged = true;
    }
    if (
      input.followers !== undefined &&
      input.followers !== null &&
      input.followers !== account.followers
    ) {
      accountUpdates.followers = input.followers;
      profileChanged = true;
    }
    if (
      input.publicPostCount !== undefined &&
      input.publicPostCount !== null &&
      input.publicPostCount !== account.postsCount
    ) {
      accountUpdates.postsCount = input.publicPostCount;
      profileChanged = true;
    }
    if (input.verified !== undefined && input.verified !== account.verified) {
      accountUpdates.verified = input.verified;
      profileChanged = true;
    }
    if (input.location && input.location !== account.location) {
      accountUpdates.location = input.location;
      profileChanged = true;
    }
    if (input.joined && input.joined !== account.joined) {
      accountUpdates.joined = input.joined;
      profileChanged = true;
    }
    const incomingSnapshot =
      input.profileSnapshot || input.raw
        ? sanitizeRawRecord({
            ...(input.profileSnapshot ?? {}),
            ...(input.raw ?? {}),
          })
        : null;
    const existingSnapshot = sanitizeRawRecord(creator.profileSnapshot) ?? {};
    if (incomingSnapshot && stableStringify(incomingSnapshot) !== stableStringify(existingSnapshot)) {
      creatorUpdates.profileSnapshot = {
        ...existingSnapshot,
        ...incomingSnapshot,
        ...(input.bio !== undefined && input.bio !== null ? { bio: input.bio } : {}),
        ...(input.avatarUrl !== undefined && input.avatarUrl !== null
          ? { avatarUrl: input.avatarUrl }
          : {}),
        ...(input.followers !== undefined && input.followers !== null
          ? { followers: input.followers }
          : {}),
        libraryCollectedAt: input.collectedAt.toISOString(),
      };
      profileChanged = true;
    } else if (profileChanged) {
      creatorUpdates.profileSnapshot = {
        ...existingSnapshot,
        libraryCollectedAt: input.collectedAt.toISOString(),
      };
    }
  }

  if (creator.contributorCount !== lc.contributorCount) {
    creatorUpdates.contributorCount = lc.contributorCount;
  }
  if (creator.publicPostCount !== lc.publicPostCount) {
    creatorUpdates.publicPostCount = lc.publicPostCount;
  }
  if (
    lc.lastContributedAt &&
    (!creator.lastContributedAt || creator.lastContributedAt < lc.lastContributedAt)
  ) {
    creatorUpdates.lastContributedAt = lc.lastContributedAt;
  }
  if (Object.keys(creatorUpdates).length) {
    creatorUpdates.updatedAt = now;
    await exec.update(creators).set(creatorUpdates).where(eq(creators.id, creator.id));
  }
  if (Object.keys(accountUpdates).length) {
    accountUpdates.updatedAt = now;
    await exec
      .update(creatorPlatformAccounts)
      .set(accountUpdates)
      .where(eq(creatorPlatformAccounts.id, account.id));
  }
  if (profileChanged) counts.creatorsUpdated += 1;
  return {
    creatorId: creator.id,
    accountId: account.id,
    bio: (creatorUpdates.bio as string | undefined) ?? creator.bio ?? "",
  };
}

async function applyCreatorProfile(
  exec: DbLike,
  input: NormalizedCreatorInput,
  ctx: MergeContext,
  counts: MergeCounts,
): Promise<{
  lc: typeof libraryCreators.$inferSelect;
  row: typeof libraryCreators.$inferSelect;
  creatorId: string;
  accountId: string;
  bio: string;
  created: boolean;
  profileChanged: boolean;
  contributorAdded: boolean;
}> {
  const upserted = await upsertLibraryCreatorRow(exec, input, ctx, counts);
  const marked = await recordContributor(exec, upserted.row.id, input, ctx);
  const lc = marked.row;
  const canonical = await ensureCanonicalCreator(exec, lc, input, ctx, counts);
  const changed = upserted.created || upserted.changed || marked.added || marked.changed;
  if (ctx.appendChangeLog && changed) {
    const payload = creatorPublicPayload({
      id: lc.id,
      platform: lc.platform,
      handle: lc.handle,
      name: lc.name,
      avatarUrl: lc.avatarUrl,
      bio: canonical.bio,
      followers: lc.followers,
      publicPostCount: lc.publicPostCount,
      contributorCount: lc.contributorCount,
      actor: lc.actor,
      updatedAt: lc.lastContributedAt ?? ctx.now ?? new Date(),
    });
    const seqs = await appendCreatorChange(
      { id: canonical.creatorId, platform: lc.platform, handle: lc.handle },
      "upsert",
      payload,
      exec as unknown as Pick<typeof db, "insert">,
    );
    counts.changeSeqs.push(...seqs);
  }
  return {
    lc,
    row: lc,
    creatorId: canonical.creatorId,
    accountId: canonical.accountId,
    bio: canonical.bio,
    created: upserted.created,
    profileChanged: upserted.changed || marked.changed,
    contributorAdded: marked.added,
  };
}

function buildAuthorSummary(
  lc: typeof libraryCreators.$inferSelect,
  bio: string,
): AuthorSummary {
  return {
    platform: lc.platform,
    handle: lc.handle,
    name: lc.name,
    avatarUrl: lc.avatarUrl,
    bio,
    followers: lc.followers,
    publicPostCount: lc.publicPostCount,
    contributorCount: lc.contributorCount,
    actor: lc.actor,
    libraryCreatorId: lc.id,
  };
}

function buildPostPayload(row: {
  id: string;
  platform: string;
  platformPostId: string;
  url: string | null;
  kind: string;
  text: string;
  language: string | null;
  media: unknown;
  postedAt: Date;
  firstSeenAt: Date;
  lastSeenAt: Date;
  views: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  quotes: number | null;
  bookmarks: number | null;
  shares: number | null;
  saves: number | null;
  creatorName: string | null;
}, author: AuthorSummary | null, actor: string | null, collectedAt: Date): PostChangePayload {
  return {
    id: row.id,
    platform: row.platform,
    platformPostId: row.platformPostId,
    url: row.url,
    kind: row.kind,
    text: row.text,
    language: row.language,
    media: sanitizeMedia(row.media),
    postedAt: row.postedAt.toISOString(),
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    views: row.views,
    likes: row.likes,
    replies: row.replies,
    reposts: row.reposts,
    quotes: row.quotes,
    bookmarks: row.bookmarks,
    shares: row.shares,
    saves: row.saves,
    creatorName: row.creatorName,
    author,
    actor,
    collectedAt: collectedAt.toISOString(),
  };
}

async function appendMetricSnapshot(
  exec: DbLike,
  postId: string,
  capturedAt: Date,
  snapshot: MetricSnapshot,
  counts: MergeCounts,
): Promise<boolean> {
  const id =
    "pm-lib-" +
    sha256Hex(
      stableStringify({
        postId,
        capturedAt: capturedAt.toISOString(),
        metrics: snapshot,
      }),
    ).slice(0, 24);
  const inserted = await exec
    .insert(postMetrics)
    .values({
      id,
      postId,
      capturedAt,
      views: snapshot.views,
      likes: snapshot.likes,
      replies: snapshot.replies,
      reposts: snapshot.reposts,
      quotes: snapshot.quotes,
      bookmarks: snapshot.bookmarks,
      shares: snapshot.shares,
      saves: snapshot.saves,
      source: "library",
      scrapeRunId: null,
    })
    .onConflictDoNothing()
    .returning({ id: postMetrics.id });
  if (inserted.length) {
    counts.metricsAppended += 1;
    return true;
  }
  return false;
}

async function refreshPostSearch(exec: DbLike, postId: string): Promise<void> {
  await exec.execute(sql`
    update posts
    set search = to_tsvector('english', coalesce(title, '') || ' ' || coalesce(text, '') || ' ' || coalesce(creator_name, ''))
    where id = ${postId}
  `);
}

async function incrementLibraryCreatorPostCount(
  exec: DbLike,
  lc: typeof libraryCreators.$inferSelect,
  amounts: { lc: number; canonical: number },
  canonicalCreatorId?: string | null,
): Promise<void> {
  if (amounts.lc !== 0) {
    await exec
      .update(libraryCreators)
      .set({
        publicPostCount: sql`greatest(0, ${libraryCreators.publicPostCount} + ${amounts.lc})`,
      })
      .where(eq(libraryCreators.id, lc.id));
  }
  const targetCreatorId = canonicalCreatorId ?? `cr-${lc.id}`;
  if (amounts.canonical !== 0) {
    await exec
      .update(creators)
      .set({
        publicPostCount: sql`greatest(0, coalesce(${creators.publicPostCount}, 0) + ${amounts.canonical})`,
      })
      .where(eq(creators.id, targetCreatorId));
  }
}

export async function mergePostItem(
  exec: DbLike,
  item: PostFields,
  ctx: MergeContext,
  counts: MergeCounts,
  preAuthor?: Awaited<ReturnType<typeof applyCreatorProfile>> | null,
): Promise<void> {
  const now = ctx.now ?? new Date();
  const collectedAt = parseDate(item.collectedAt) ?? ctx.defaultCollectedAt;
  const postedAt = parseDate(item.postedAt);
  if (!postedAt) {
    counts.postsSkipped += 1;
    counts.warnings.push(`Skipped post ${item.platform}:${item.platformPostId}: invalid postedAt`);
    return;
  }
  let authorInfo: Awaited<ReturnType<typeof applyCreatorProfile>> | null = preAuthor ?? null;
  if (!authorInfo && item.author) {
    const normalizedAuthor = normalizeCreatorInput(
      item.author,
      item.platform,
      collectedAt,
    );
    if (normalizedAuthor) {
      authorInfo = await applyCreatorProfile(exec, normalizedAuthor, ctx, counts);
    }
  }

  const mediaInput =
    item.media !== undefined
      ? item.media
      : item.mediaUrls !== undefined
        ? item.mediaUrls.map((url) => ({ type: "image", src: url }))
        : undefined;
  const media = mediaInput === undefined ? undefined : sanitizeMedia(mediaInput);
  const raw = item.raw !== undefined ? sanitizeRawRecord(item.raw) : undefined;
  const metrics = normalizeMetricsPayload(item.metrics);
  const firstSeenInput = parseDate(item.firstSeenAt) ?? collectedAt;
  const lastSeenInput = parseDate(item.lastSeenAt) ?? collectedAt;
  const kind = item.kind ?? "post";
  const text = item.text ?? "";

  const [existing] = await exec
    .select()
    .from(posts)
    .where(and(eq(posts.platform, item.platform), eq(posts.platformPostId, item.platformPostId)))
    .limit(1);

  if (!existing) {
    const postId = `post-lib-${sha256Hex(`${item.platform}:${item.platformPostId}`).slice(0, 24)}`;
    const creatorId = authorInfo?.creatorId ?? null;
    const accountId = authorInfo?.accountId ?? null;
    const creatorName = authorInfo?.lc.name ?? item.author?.name ?? null;
    const counters: Partial<Record<MetricKey, number | null>> = {};
    for (const key of METRIC_KEYS) counters[key] = metrics?.update[key] ?? null;
    const [inserted] = await exec
      .insert(posts)
      .values({
        id: postId,
        creatorId,
        accountId,
        platform: item.platform,
        platformPostId: item.platformPostId,
        url: item.url ?? null,
        kind,
        creatorName,
        text,
        language: item.language ?? null,
        media: media ?? null,
        postedAt,
        firstSeenAt: firstSeenInput < collectedAt ? firstSeenInput : collectedAt,
        lastSeenAt: lastSeenInput > collectedAt ? lastSeenInput : collectedAt,
        views: counters.views ?? null,
        likes: counters.likes ?? null,
        replies: counters.replies ?? null,
        reposts: counters.reposts ?? null,
        quotes: counters.quotes ?? null,
        bookmarks: counters.bookmarks ?? null,
        shares: counters.shares ?? null,
        saves: counters.saves ?? null,
        raw: raw ?? null,
        origin: "library",
        collectedByInstanceId: ctx.instanceId ?? null,
        createdAt: now,
      })
      .returning();
    counts.postsCreated += 1;
    await refreshPostSearch(exec, postId);
    if (metrics && metrics.hasValue) {
      await appendMetricSnapshot(
        exec,
        postId,
        parseDate(item.metricsCapturedAt) ?? collectedAt,
        metrics.snapshot,
        counts,
      );
    }
    if (authorInfo) {
      // Profile-supplied publicPostCount already reflects this post; only bump when omitted.
      const suppliedCount =
        item.author?.publicPostCount !== undefined && item.author?.publicPostCount !== null
          ? true
          : item.author?.postsCount !== undefined && item.author?.postsCount !== null;
      if (!suppliedCount) {
        await incrementLibraryCreatorPostCount(
          exec,
          authorInfo.lc,
          { lc: 1, canonical: 1 },
          authorInfo.creatorId,
        );
        authorInfo.lc = { ...authorInfo.lc, publicPostCount: authorInfo.lc.publicPostCount + 1 };
      }
    }
    const payload = buildPostPayload(
      inserted,
      authorInfo ? buildAuthorSummary(authorInfo.lc, authorInfo.bio) : null,
      item.actor ?? authorInfo?.lc.actor ?? null,
      collectedAt,
    );
    if (ctx.appendChangeLog) {
      const seqs = await appendPostChange(
        { id: inserted.id, platform: inserted.platform, platformPostId: inserted.platformPostId },
        "upsert",
        payload,
        exec as unknown as Pick<typeof db, "insert">,
      );
      counts.changeSeqs.push(...seqs);
    }
    return;
  }

  const winner = incomingCollectionWins({
    incomingAt: collectedAt,
    existingAt: existing.lastSeenAt,
    existingOrigin: existing.origin,
    incomingOrigin: ctx.origin,
    existingInstanceId: existing.collectedByInstanceId,
    incomingInstanceId: ctx.instanceId,
  });

  const firstSeenAt =
    firstSeenInput < existing.firstSeenAt ? firstSeenInput : existing.firstSeenAt;
  const lastSeenAt = collectedAt > existing.lastSeenAt ? collectedAt : existing.lastSeenAt;
  const firstSeenChanged = firstSeenAt.getTime() !== existing.firstSeenAt.getTime();

  const updateSet: Partial<typeof posts.$inferInsert> = {};
  let contentChanged = false;

  if (winner) {
    const candidateUrl = item.url !== undefined ? item.url : existing.url;
    const candidateKind = kind;
    const candidateText = text;
    const candidateLanguage = item.language !== undefined ? item.language : existing.language;
    const candidateMedia = media !== undefined ? media : existing.media;
    const candidatePostedAt = postedAt;
    const candidateRaw = raw !== undefined ? raw : existing.raw;
    const candidateCreatorId = authorInfo ? authorInfo.creatorId : existing.creatorId;
    const candidateAccountId = authorInfo ? authorInfo.accountId : existing.accountId;
    const candidateCreatorName = authorInfo
      ? authorInfo.lc.name
      : existing.creatorName;

    if (candidateUrl !== existing.url) {
      updateSet.url = candidateUrl;
      contentChanged = true;
    }
    if (candidateKind !== existing.kind) {
      updateSet.kind = candidateKind;
      contentChanged = true;
    }
    if (candidateText !== existing.text) {
      updateSet.text = candidateText;
      contentChanged = true;
    }
    if (candidateLanguage !== existing.language) {
      updateSet.language = candidateLanguage;
      contentChanged = true;
    }
    if (stableStringify(candidateMedia ?? null) !== stableStringify(existing.media ?? null)) {
      updateSet.media = candidateMedia;
      contentChanged = true;
    }
    if (candidatePostedAt.getTime() !== existing.postedAt.getTime()) {
      updateSet.postedAt = candidatePostedAt;
      contentChanged = true;
    }
    if (
      stableStringify(candidateRaw ?? null) !== stableStringify(existing.raw ?? null)
    ) {
      updateSet.raw = candidateRaw;
      contentChanged = true;
    }
    if (candidateCreatorId !== existing.creatorId) {
      updateSet.creatorId = candidateCreatorId;
      contentChanged = true;
    }
    if (candidateAccountId !== existing.accountId) {
      updateSet.accountId = candidateAccountId;
      contentChanged = true;
    }
    if (candidateCreatorName !== existing.creatorName) {
      updateSet.creatorName = candidateCreatorName;
      contentChanged = true;
    }
    if (metrics) {
      let countersChanged = false;
      for (const key of METRIC_KEYS) {
        const incomingValue = metrics.update[key];
        if (incomingValue !== undefined && existing[key] !== incomingValue) {
          updateSet[key] = incomingValue;
          countersChanged = true;
        }
      }
      if (countersChanged) {
        counts.metricsUpdated += 1;
        contentChanged = true;
      }
    }
    if (existing.origin !== "library") {
      updateSet.origin = "library";
      updateSet.collectedByInstanceId = ctx.instanceId ?? existing.collectedByInstanceId;
      contentChanged = true;
    } else if (ctx.instanceId && ctx.instanceId !== existing.collectedByInstanceId) {
      updateSet.collectedByInstanceId = ctx.instanceId;
    }
  }

  if (firstSeenChanged) updateSet.firstSeenAt = firstSeenAt;
  if (lastSeenAt.getTime() !== existing.lastSeenAt.getTime()) updateSet.lastSeenAt = lastSeenAt;

  const snapshotCapturedAt = parseDate(item.metricsCapturedAt) ?? collectedAt;
  let snapshotAppended = false;
  if (metrics && metrics.hasValue) {
    snapshotAppended = await appendMetricSnapshot(
      exec,
      existing.id,
      snapshotCapturedAt,
      metrics.snapshot,
      counts,
    );
  }

  if (!Object.keys(updateSet).length) {
    if (!snapshotAppended) counts.postsSkipped += 1;
    else counts.postsUpdated += 1;
  } else {
    await exec.update(posts).set(updateSet).where(eq(posts.id, existing.id));
    if (contentChanged) await refreshPostSearch(exec, existing.id);
    counts.postsUpdated += 1;
  }

  const shouldLog = contentChanged || snapshotAppended || firstSeenChanged;
  if (shouldLog) {
    const [finalRow] = await exec.select().from(posts).where(eq(posts.id, existing.id)).limit(1);
    const row = finalRow ?? { ...existing, ...updateSet } as typeof posts.$inferSelect;
    const payload = buildPostPayload(
      row,
      authorInfo ? buildAuthorSummary(authorInfo.lc, authorInfo.bio) : null,
      item.actor ?? authorInfo?.lc.actor ?? null,
      collectedAt,
    );
    if (ctx.appendChangeLog) {
      const seqs = await appendPostChange(
        { id: row.id, platform: row.platform, platformPostId: row.platformPostId },
        "upsert",
        payload,
        exec as unknown as Pick<typeof db, "insert">,
      );
      counts.changeSeqs.push(...seqs);
    }
  }
}

export async function mergeCreatorItem(
  exec: DbLike,
  item: CreatorFields,
  ctx: MergeContext,
  counts: MergeCounts,
): Promise<void> {
  const collectedAt = parseDate(item.collectedAt) ?? ctx.defaultCollectedAt;
  const normalized = normalizeCreatorInput(item, item.platform, collectedAt);
  if (!normalized) {
    counts.warnings.push(`Skipped creator with invalid platform/handle`);
    return;
  }
  const result = await applyCreatorProfile(exec, normalized, ctx, counts);
  // Contributor count changes but no changed row fields? applyCreatorProfile logs when lc changed.
  void result;
}

export async function mergeMetricItem(
  exec: DbLike,
  item: MetricFields,
  ctx: MergeContext,
  counts: MergeCounts,
): Promise<void> {
  const [existing] = await exec
    .select()
    .from(posts)
    .where(and(eq(posts.platform, item.platform), eq(posts.platformPostId, item.platformPostId)))
    .limit(1);
  if (!existing) {
    counts.metricsSkipped += 1;
    counts.warnings.push(`Metric for unknown post ${item.platform}:${item.platformPostId}`);
    return;
  }
  const capturedAt =
    parseDate(item.capturedAt) ?? parseDate(item.collectedAt) ?? ctx.defaultCollectedAt;
  const metrics = normalizeMetricsPayload(item.metrics);
  if (!metrics) {
    counts.metricsSkipped += 1;
    return;
  }
  const snapshotAppended = metrics.hasValue
    ? await appendMetricSnapshot(exec, existing.id, capturedAt, metrics.snapshot, counts)
    : false;

  const winner = incomingCollectionWins({
    incomingAt: capturedAt,
    existingAt: existing.lastSeenAt,
    existingOrigin: existing.origin,
    incomingOrigin: ctx.origin,
    existingInstanceId: existing.collectedByInstanceId,
    incomingInstanceId: ctx.instanceId,
  });

  const updateSet: Partial<typeof posts.$inferInsert> = {};
  let countersChanged = false;
  let originChanged = false;
  if (winner) {
    for (const key of METRIC_KEYS) {
      const value = metrics.update[key];
      if (value !== undefined && existing[key] !== value) {
        updateSet[key] = value;
        countersChanged = true;
      }
    }
    if (capturedAt > existing.lastSeenAt) updateSet.lastSeenAt = capturedAt;
    if (existing.origin !== "library") {
      updateSet.origin = "library";
      updateSet.collectedByInstanceId = ctx.instanceId ?? existing.collectedByInstanceId;
      originChanged = true;
    }
  }
  if (!Object.keys(updateSet).length) {
    if (!snapshotAppended) counts.metricsSkipped += 1;
    return;
  }
  await exec.update(posts).set(updateSet).where(eq(posts.id, existing.id));
  if (countersChanged) counts.metricsUpdated += 1;
  if (countersChanged || originChanged || snapshotAppended) {
    const [finalRow] = await exec.select().from(posts).where(eq(posts.id, existing.id)).limit(1);
    const row = finalRow ?? ({ ...existing, ...updateSet } as typeof posts.$inferSelect);
    let author: AuthorSummary | null = null;
    if (row.accountId) {
      const [acct] = await exec
        .select()
        .from(creatorPlatformAccounts)
        .where(eq(creatorPlatformAccounts.id, row.accountId))
        .limit(1);
      if (acct) {
        const [bi] = await exec
          .select()
          .from(libraryCreators)
          .where(
            and(
              eq(libraryCreators.platform, acct.platform),
              eq(libraryCreators.handle, acct.handle),
            ),
          )
          .limit(1);
        if (bi) author = buildAuthorSummary(bi, "");
      }
    }
    const payload = buildPostPayload(row, author, item.actor ?? author?.actor ?? null, capturedAt);
    if (ctx.appendChangeLog) {
      const seqs = await appendPostChange(
        { id: row.id, platform: row.platform, platformPostId: row.platformPostId },
        "upsert",
        payload,
        exec as unknown as Pick<typeof db, "insert">,
      );
      counts.changeSeqs.push(...seqs);
    }
  }
}

export async function mergeTombstoneItem(
  exec: DbLike,
  item: TombstoneFields,
  ctx: MergeContext,
  counts: MergeCounts,
): Promise<void> {
  const now = ctx.now ?? new Date();
  if (item.entity === "post") {
    if (!item.platform || !item.platformPostId) return;
    const [existing] = await exec
      .select()
      .from(posts)
      .where(
        and(eq(posts.platform, item.platform), eq(posts.platformPostId, item.platformPostId)),
      )
      .limit(1);
    let entityId = `post-lib-${sha256Hex(`${item.platform}:${item.platformPostId}`).slice(0, 24)}`;
    if (existing) {
      entityId = existing.id;
      if (existing.origin === "library") {
        if (existing.accountId) {
          const [acct] = await exec
            .select()
            .from(creatorPlatformAccounts)
            .where(eq(creatorPlatformAccounts.id, existing.accountId))
            .limit(1);
          if (acct) {
            const [bi] = await exec
              .select()
              .from(libraryCreators)
              .where(
                and(
                  eq(libraryCreators.platform, acct.platform),
                  eq(libraryCreators.handle, acct.handle),
                ),
              )
              .limit(1);
            if (bi) {
              await incrementLibraryCreatorPostCount(
                exec,
                bi,
                { lc: -1, canonical: -1 },
                acct.creatorId,
              );
            }
          }
        }
        await exec.delete(posts).where(eq(posts.id, existing.id));
        counts.tombstonePosts += 1;
      }
    }
    const payload = {
      id: existing?.id ?? null,
      platform: item.platform,
      platformPostId: item.platformPostId,
      deletedAt: (parseDate(item.deletedAt) ?? now).toISOString(),
      collectedAt: (parseDate(item.collectedAt) ?? ctx.defaultCollectedAt).toISOString(),
    };
    await appendChange(
      exec,
      ctx,
      counts,
      {
        entity: "post",
        entityId,
        op: "delete",
        payload: stripPrivateFields(payload) as Record<string, unknown>,
      },
    );
    return;
  }

  const handle = item.handle ? normalizeHandle(item.handle) : null;
  const platform = item.platform ?? null;
  const conditions = [];
  if (item.id) conditions.push(eq(libraryCreators.id, item.id));
  if (platform && handle) {
    conditions.push(
      and(eq(libraryCreators.platform, platform), eq(libraryCreators.handle, handle)),
    );
  }
  let lc: typeof libraryCreators.$inferSelect | undefined;
  if (conditions.length) {
    const [row] = await exec
      .select()
      .from(libraryCreators)
      .where(conditions.length === 1 ? conditions[0] : or(...conditions))
      .limit(1);
    lc = row;
  }
  const finalPlatform = lc?.platform ?? platform ?? null;
  const finalHandle = lc?.handle ?? handle ?? null;
  if (lc) {
    await exec.delete(libraryCreators).where(eq(libraryCreators.id, lc.id));
    counts.tombstoneCreators += 1;
  }
  if (finalPlatform && finalHandle) {
    const [joined] = await exec
      .select({ account: creatorPlatformAccounts, creator: creators })
      .from(creatorPlatformAccounts)
      .innerJoin(creators, eq(creatorPlatformAccounts.creatorId, creators.id))
      .where(
        and(
          eq(creatorPlatformAccounts.platform, finalPlatform),
          eq(creatorPlatformAccounts.handle, finalHandle),
        ),
      )
      .limit(1);
    if (joined && joined.creator.origin === "library") {
      const creatorId = joined.creator.id;
      await exec
        .delete(posts)
        .where(and(eq(posts.creatorId, creatorId), eq(posts.origin, "library")));
      await exec.delete(creators).where(eq(creators.id, creatorId));
    }
  }
  const payload = {
    id: lc?.id ?? item.id ?? null,
    platform: finalPlatform,
    handle: finalHandle,
    deletedAt: (parseDate(item.deletedAt) ?? now).toISOString(),
    collectedAt: (parseDate(item.collectedAt) ?? ctx.defaultCollectedAt).toISOString(),
  };
  await appendChange(
    exec,
    ctx,
    counts,
    {
      entity: "creator",
      entityId: finalPlatform && finalHandle ? `${finalPlatform}:${finalHandle}` : (lc?.id ?? item.id ?? "unknown"),
      op: "delete",
      payload: stripPrivateFields(payload) as Record<string, unknown>,
    },
  );
}

/** Apply a public creator snapshot pulled from the hosted change log. */
export async function applyPulledCreator(
  exec: DbLike,
  payload: Record<string, unknown>,
  changedAt: Date,
  workspaceId: string,
  counts: MergeCounts,
): Promise<void> {
  const platform = typeof payload.platform === "string" ? payload.platform : "";
  const handle = typeof payload.handle === "string" ? payload.handle : "";
  if (!platform || !handle) return;
  const collectedAt =
    parseDate(typeof payload.updatedAt === "string" ? payload.updatedAt : null) ?? changedAt;
  const snapshot = sanitizeRawRecord(payload) ?? {};
  const input: NormalizedCreatorInput = {
    platform,
    handle: normalizeHandle(handle),
    name: typeof payload.name === "string" && payload.name ? payload.name : normalizeHandle(handle),
    bio: typeof payload.bio === "string" ? payload.bio : null,
    avatarUrl: typeof payload.avatarUrl === "string" ? payload.avatarUrl : null,
    followers: typeof payload.followers === "number" ? payload.followers : null,
    publicPostCount:
      typeof payload.publicPostCount === "number" ? payload.publicPostCount : null,
    actor: typeof payload.actor === "string" ? payload.actor : null,
    profileSnapshot: snapshot,
    raw: null,
    collectedAt,
    providedId: typeof payload.id === "string" ? payload.id : null,
  };
  if (typeof payload.contributorCount === "number") {
    input.contributorCount = payload.contributorCount;
  }
  void workspaceId;
  await applyCreatorProfile(exec, input, {
    instanceId: null,
    origin: "library",
    defaultCollectedAt: changedAt,
    source: "pull",
    appendChangeLog: false,
    recordContributor: false,
  }, counts);
}

/** Apply a public post payload pulled from the hosted change log. */
export async function applyPulledPost(
  exec: DbLike,
  payload: Record<string, unknown>,
  changedAt: Date,
  counts: MergeCounts,
): Promise<void> {
  const platform = typeof payload.platform === "string" ? payload.platform : "";
  const platformPostId =
    typeof payload.platformPostId === "string" ? payload.platformPostId : "";
  if (!platform || !platformPostId) return;
  const collectedAt =
    parseDate(typeof payload.collectedAt === "string" ? payload.collectedAt : null) ??
    parseDate(typeof payload.lastSeenAt === "string" ? payload.lastSeenAt : null) ??
    changedAt;

  let author: AuthorFields | null = null;
  const rawAuthor = payload.author;
  if (rawAuthor && typeof rawAuthor === "object" && !Array.isArray(rawAuthor)) {
    const a = rawAuthor as Record<string, unknown>;
    if (typeof a.handle === "string" && a.handle) {
      author = {
        platform:
          typeof a.platform === "string" &&
          ["x", "linkedin", "instagram", "youtube"].includes(a.platform)
            ? (a.platform as AuthorFields["platform"])
            : undefined,
        handle: a.handle,
        name: typeof a.name === "string" ? a.name : undefined,
        bio: typeof a.bio === "string" ? a.bio : null,
        avatarUrl: typeof a.avatarUrl === "string" ? a.avatarUrl : null,
        followers: typeof a.followers === "number" ? a.followers : null,
        publicPostCount:
          typeof a.publicPostCount === "number" ? a.publicPostCount : null,
        actor: typeof a.actor === "string" ? a.actor : null,
      };
      if (typeof a.libraryCreatorId === "string") {
        // Remember provided library id through a side channel on the normalized input.
        (author as AuthorFields & { libraryCreatorId?: string }).libraryCreatorId =
          a.libraryCreatorId;
      }
    }
  }

  let authorInfo: Awaited<ReturnType<typeof applyCreatorProfile>> | null = null;
  if (author) {
    const normalized = normalizeCreatorInput(author, platform, collectedAt);
    if (normalized) {
      const provided = (author as AuthorFields & { libraryCreatorId?: string }).libraryCreatorId;
      if (provided) normalized.providedId = provided;
      authorInfo = await applyCreatorProfile(exec, normalized, {
        instanceId: null,
        origin: "library",
        defaultCollectedAt: changedAt,
        source: "pull",
        appendChangeLog: false,
        recordContributor: false,
      }, counts);
    }
  }

  const metricsObj =
    payload.metrics && typeof payload.metrics === "object" && !Array.isArray(payload.metrics)
      ? (payload.metrics as MetricsPayload)
      : null;
  const topLevelMetrics: MetricsPayload = {};
  for (const key of METRIC_KEYS) {
    const v = payload[key];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
      topLevelMetrics[key] = Math.round(v);
    }
  }
  const mergedMetrics: MetricsPayload | null = metricsObj
    ? { ...topLevelMetrics, ...metricsObj }
    : Object.keys(topLevelMetrics).length
      ? topLevelMetrics
      : null;

  const postFields: PostFields = {
    platform: platform as PostFields["platform"],
    platformPostId,
    url: typeof payload.url === "string" ? payload.url : null,
    kind:
      typeof payload.kind === "string" &&
      ["post", "repost", "reply", "quote", "reel"].includes(payload.kind)
        ? (payload.kind as PostFields["kind"])
        : "post",
    text: typeof payload.text === "string" ? payload.text : "",
    language: typeof payload.language === "string" ? payload.language : null,
    media: payload.media !== undefined ? (payload.media as PostFields["media"]) : undefined,
    postedAt:
      typeof payload.postedAt === "string" ? payload.postedAt : changedAt.toISOString(),
    firstSeenAt:
      typeof payload.firstSeenAt === "string" ? payload.firstSeenAt : undefined,
    lastSeenAt:
      typeof payload.lastSeenAt === "string" ? payload.lastSeenAt : undefined,
    collectedAt: collectedAt.toISOString(),
    author: null,
    metrics: mergedMetrics,
    actor: typeof payload.actor === "string" ? payload.actor : null,
  };

  const ctx: MergeContext = {
    instanceId: null,
    origin: "library",
    defaultCollectedAt: changedAt,
    source: "pull",
    appendChangeLog: false,
    recordContributor: false,
  };
  void collectedAt;
  await mergePostItem(exec, postFields, ctx, counts, authorInfo);
}

export async function mergeContributionItems(
  exec: DbLike,
  items: Array<
    | { type: "creator"; [key: string]: unknown }
    | { type: "post"; [key: string]: unknown }
    | { type: "metric"; [key: string]: unknown }
    | { type: "tombstone"; [key: string]: unknown }
  >,
  ctx: MergeContext,
): Promise<MergeCounts> {
  const counts = emptyMergeCounts();
  for (const item of items) {
    if (item.type === "creator") {
      await mergeCreatorItem(exec, item as unknown as CreatorFields, ctx, counts);
    } else if (item.type === "post") {
      await mergePostItem(exec, item as unknown as PostFields, ctx, counts);
    } else if (item.type === "metric") {
      await mergeMetricItem(exec, item as unknown as MetricFields, ctx, counts);
    } else if (item.type === "tombstone") {
      await mergeTombstoneItem(exec, item as unknown as TombstoneFields, ctx, counts);
    }
  }
  return counts;
}


