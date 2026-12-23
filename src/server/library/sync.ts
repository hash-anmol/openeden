import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { workspaceSettings, librarySyncState } from "@/db/schema";
import { recomputeWorkspaceScores } from "@/lib/scoring-db";
import {
  LIBRARY_PLATFORMS,
  libraryUrl,
  parseDate,
} from "@/lib/library/public";
import type { MetricFields, MetricsPayload, TombstoneFields } from "@/lib/library/schemas";
import {
  applyPulledCreator,
  applyPulledPost,
  emptyMergeCounts,
  mergeMetricItem,
  mergeTombstoneItem,
  type DbLike,
  type MergeContext,
} from "./merge";
import { resolveLibraryRuntime } from "./outbox";

export interface LibrarySyncOptions {
  workspaceId: string;
  baseUrl?: string;
  demoMode?: boolean;
  fetchImpl?: typeof fetch;
  maxPages?: number;
  now?: Date;
}

export interface LibrarySyncSummary {
  skipped?: "workspace_missing" | "opted_out" | "demo_mode" | "no_library_base_url";
  pulled: number;
  pages: number;
  cursor: number;
  hasMore: boolean;
  applied: {
    creatorsCreated: number;
    creatorsUpdated: number;
    postsCreated: number;
    postsUpdated: number;
    metricsAppended: number;
  };
  warnings: string[];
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

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseMetricPayload(payload: Record<string, unknown>): MetricFields | null {
  const platform = typeof payload.platform === "string" ? payload.platform : "";
  const platformPostId =
    typeof payload.platformPostId === "string" ? payload.platformPostId : "";
  if (!platform || !platformPostId) return null;
  if (!(LIBRARY_PLATFORMS as readonly string[]).includes(platform)) return null;
  const metrics: MetricsPayload = {};
  const nested = asRecord(payload.metrics);
  if (nested) {
    for (const key of METRIC_KEYS) {
      const value = nested[key];
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
        metrics[key] = Math.round(value);
      }
    }
    const comments = nested.comments;
    if (typeof comments === "number" && Number.isFinite(comments) && comments >= 0) {
      metrics.comments = Math.round(comments);
    }
  }
  for (const key of METRIC_KEYS) {
    const value = payload[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
      metrics[key] = Math.round(value);
    }
  }
  if (!Object.keys(metrics).length) return null;
  const capturedAt =
    typeof payload.capturedAt === "string"
      ? payload.capturedAt
      : typeof payload.collectedAt === "string"
        ? payload.collectedAt
        : undefined;
  return {
    platform: platform as MetricFields["platform"],
    platformPostId,
    capturedAt,
    collectedAt: typeof payload.collectedAt === "string" ? payload.collectedAt : undefined,
    metrics,
    actor: typeof payload.actor === "string" ? payload.actor : null,
  };
}

function parsePullTombstone(
  entity: string,
  payload: Record<string, unknown>,
): TombstoneFields | null {
  const platformRaw = typeof payload.platform === "string" ? payload.platform : undefined;
  const platform =
    platformRaw && (LIBRARY_PLATFORMS as readonly string[]).includes(platformRaw)
      ? (platformRaw as TombstoneFields["platform"])
      : undefined;
  const deletedAt = typeof payload.deletedAt === "string" ? payload.deletedAt : undefined;
  const collectedAt =
    typeof payload.collectedAt === "string" ? payload.collectedAt : undefined;
  if (entity === "post") {
    const platformPostId =
      typeof payload.platformPostId === "string" ? payload.platformPostId : undefined;
    if (!platform || !platformPostId) return null;
    return { entity: "post", platform, platformPostId, deletedAt, collectedAt };
  }
  if (entity === "creator" || entity === "library_creator") {
    const handle = typeof payload.handle === "string" ? payload.handle : undefined;
    const id = typeof payload.id === "string" ? payload.id : undefined;
    if (!platform && !handle && !id) return null;
    return {
      entity: entity === "library_creator" ? "library_creator" : "creator",
      platform,
      handle,
      id,
      deletedAt,
      collectedAt,
    };
  }
  return null;
}

export async function runLibrarySync(
  options: LibrarySyncOptions,
): Promise<LibrarySyncSummary> {
  const runtime = resolveLibraryRuntime();
  const now = options.now ?? new Date();

  const [settings] = await db
    .select()
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, options.workspaceId))
    .limit(1);
  const emptyApplied = {
    creatorsCreated: 0,
    creatorsUpdated: 0,
    postsCreated: 0,
    postsUpdated: 0,
    metricsAppended: 0,
  };
  if (!settings) {
    return {
      skipped: "workspace_missing",
      pulled: 0,
      pages: 0,
      cursor: 0,
      hasMore: false,
      applied: emptyApplied,
      warnings: [],
    };
  }
  const demoMode =
    options.demoMode !== undefined
      ? options.demoMode
      : runtime.demoMode || settings.demoMode;
  const baseUrl =
    options.baseUrl !== undefined ? options.baseUrl.trim() || null : runtime.baseUrl;

  const existingState = await db
    .select()
    .from(librarySyncState)
    .where(eq(librarySyncState.workspaceId, options.workspaceId))
    .limit(1);
  let cursor = Number(existingState[0]?.cursor ?? 0);

  if (!settings.contributorOptIn) {
    return {
      skipped: "opted_out",
      pulled: 0,
      pages: 0,
      cursor,
      hasMore: false,
      applied: emptyApplied,
      warnings: [],
    };
  }
  if (demoMode) {
    return {
      skipped: "demo_mode",
      pulled: 0,
      pages: 0,
      cursor,
      hasMore: false,
      applied: emptyApplied,
      warnings: [],
    };
  }
  if (!baseUrl) {
    return {
      skipped: "no_library_base_url",
      pulled: 0,
      pages: 0,
      cursor,
      hasMore: false,
      applied: emptyApplied,
      warnings: [],
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const maxPages = Math.max(1, options.maxPages ?? 20);
  const total = {
    creatorsCreated: 0,
    creatorsUpdated: 0,
    postsCreated: 0,
    postsUpdated: 0,
    metricsAppended: 0,
  };
  const warnings: string[] = [];
  let pulled = 0;
  let pages = 0;
  let hasMore = false;

  for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
    const url = libraryUrl(baseUrl, `/changes?since=${cursor}&limit=500`);
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `Library changes request failed: HTTP ${res.status} ${text.slice(0, 200)}`.trim(),
      );
    }
    const json = (await res.json()) as {
      items?: unknown;
      tombstones?: unknown;
      nextSeq?: unknown;
      hasMore?: unknown;
    };
    const items = Array.isArray(json.items) ? json.items : [];
    const tombstones = Array.isArray(json.tombstones) ? json.tombstones : [];
    const rawNext = Number(json.nextSeq);
    const nextSeq = Number.isFinite(rawNext) ? Math.max(cursor, Math.floor(rawNext)) : cursor;
    hasMore = json.hasMore === true;
    pages += 1;

    const pageCounts = await db.transaction(async (tx) => {
      const exec = tx as unknown as DbLike;
      const counts = emptyMergeCounts();
      const pullCtx: MergeContext = {
        instanceId: null,
        origin: "library",
        defaultCollectedAt: now,
        source: "pull",
        appendChangeLog: false,
        recordContributor: false,
        now,
      };
      for (const rawItem of items) {
        const item = asRecord(rawItem);
        if (!item) continue;
        const payload = asRecord(item.payload);
        if (!payload) continue;
        const changedAt = parseDate(typeof item.changedAt === "string" ? item.changedAt : null) ?? now;
        const entity = typeof item.entity === "string" ? item.entity : "";
        if (entity === "creator" || entity === "library_creator") {
          await applyPulledCreator(exec, payload, changedAt, options.workspaceId, counts);
        } else if (entity === "post" || entity === "library_post") {
          await applyPulledPost(exec, payload, changedAt, counts);
        } else if (entity === "metric") {
          const metric = parseMetricPayload(payload);
          if (metric) await mergeMetricItem(exec, metric, pullCtx, counts);
        }
      }
      for (const rawTomb of tombstones) {
        const tomb = asRecord(rawTomb);
        if (!tomb) continue;
        const payload = asRecord(tomb.payload);
        if (!payload) continue;
        const entity = typeof tomb.entity === "string" ? tomb.entity : "";
        const fields = parsePullTombstone(entity, payload);
        if (!fields) continue;
        await mergeTombstoneItem(exec, fields, pullCtx, counts);
      }
      await exec
        .insert(librarySyncState)
        .values({ workspaceId: options.workspaceId, cursor: nextSeq, updatedAt: now })
        .onConflictDoUpdate({
          target: librarySyncState.workspaceId,
          set: { cursor: nextSeq, updatedAt: now },
        });
      return counts;
    });

    pulled += items.length + tombstones.length;
    total.creatorsCreated += pageCounts.creatorsCreated;
    total.creatorsUpdated += pageCounts.creatorsUpdated;
    total.postsCreated += pageCounts.postsCreated;
    total.postsUpdated += pageCounts.postsUpdated;
    total.metricsAppended += pageCounts.metricsAppended;
    warnings.push(...pageCounts.warnings);

    const previousCursor = cursor;
    cursor = nextSeq;
    if (!hasMore || cursor <= previousCursor) break;
  }

  if (total.postsCreated > 0 || total.postsUpdated > 0) {
    try {
      await recomputeWorkspaceScores(options.workspaceId);
    } catch (err) {
      warnings.push(
        `Score recompute failed: ${err instanceof Error ? err.message : "unknown error"}`,
      );
    }
  }

  return {
    pulled,
    pages,
    cursor,
    hasMore,
    applied: total,
    warnings,
  };
}
