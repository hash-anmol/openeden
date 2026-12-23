import { and, eq, gte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { ingestIdempotency } from "@/db/schema";
import { recomputeWorkspaceScores } from "@/lib/scoring-db";
import {
  RATE_LIMIT_WINDOW_SECONDS,
} from "@/lib/library/public";
import {
  ContributionValidationError,
  type ParsedContributionPayload,
} from "@/lib/library/schemas";
import type { IngestInstanceRow } from "./instances";
import { mergeContributionItems, type DbLike } from "./merge";

export class IdempotencyConflictError extends Error {
  readonly status = 409;
  readonly code = "idempotency_conflict";
  constructor(message = "Idempotency-Key was already used with a different payload") {
    super(message);
    this.name = "IdempotencyConflictError";
  }
}

export class RateLimitError extends Error {
  readonly status = 429;
  readonly code = "rate_limited";
  readonly retryAfterSeconds: number;
  readonly limit: number;
  constructor(limit: number, retryAfterSeconds = RATE_LIMIT_WINDOW_SECONDS) {
    super("Rate limit exceeded for this ingest instance");
    this.name = "RateLimitError";
    this.limit = limit;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface ContributionResult {
  ok: true;
  instanceId: string;
  idempotencyKey: string;
  accepted: number;
  creators: { created: number; updated: number };
  posts: { created: number; updated: number; skipped: number };
  metrics: { appended: number; updated: number; skipped: number };
  tombstones: { posts: number; creators: number };
  changes: { count: number; firstSeq: number | null; lastSeq: number | null; seqs: number[] };
  warnings: string[];
}

export interface ProcessContributionInput {
  instance: IngestInstanceRow;
  idempotencyKey: string;
  payload: ParsedContributionPayload;
  payloadHash: string;
  now?: Date;
}

export function compositeIdempotencyKey(instanceId: string, idempotencyKey: string): string {
  return `${instanceId}:${idempotencyKey}`;
}

export async function processContribution(
  input: ProcessContributionInput,
): Promise<{ result: ContributionResult; replayed: boolean }> {
  const { instance, idempotencyKey, payload, payloadHash } = input;
  if (payload.instanceId && payload.instanceId !== instance.instanceId) {
    throw new ContributionValidationError(
      "Payload instanceId does not match the ingest token",
      "instance_mismatch",
      403,
    );
  }
  const now = input.now ?? new Date();
  const dbKey = compositeIdempotencyKey(instance.instanceId, idempotencyKey);
  const windowStart = new Date(now.getTime() - RATE_LIMIT_WINDOW_SECONDS * 1000);

  const txResult = await db.transaction(async (tx) => {
    const exec = tx as unknown as DbLike;
    await exec.execute(sql`select pg_advisory_xact_lock(hashtext(${dbKey}))`);

    const [existing] = await exec
      .select()
      .from(ingestIdempotency)
      .where(eq(ingestIdempotency.idempotencyKey, dbKey))
      .limit(1);
    if (existing) {
      if (existing.payloadHash !== payloadHash) {
        throw new IdempotencyConflictError();
      }
      return {
        result: existing.response as unknown as ContributionResult,
        replayed: true,
      };
    }

    const [usage] = await exec
      .select({ used: sql<number>`count(*)::int` })
      .from(ingestIdempotency)
      .where(
        and(
          eq(ingestIdempotency.instanceId, instance.instanceId),
          gte(ingestIdempotency.createdAt, windowStart),
        ),
      );
    const used = Number(usage?.used ?? 0);
    const limit = Math.max(1, instance.rateLimit);
    if (used >= limit) throw new RateLimitError(limit);

    const counts = await mergeContributionItems(exec, payload.items, {
      instanceId: instance.instanceId,
      origin: "library",
      defaultCollectedAt: payload.collectedAt ?? now,
      source: "contribution",
      appendChangeLog: true,
      recordContributor: true,
      now,
    });

    const seqs = counts.changeSeqs;
    const result: ContributionResult = {
      ok: true,
      instanceId: instance.instanceId,
      idempotencyKey,
      accepted: payload.items.length,
      creators: { created: counts.creatorsCreated, updated: counts.creatorsUpdated },
      posts: {
        created: counts.postsCreated,
        updated: counts.postsUpdated,
        skipped: counts.postsSkipped,
      },
      metrics: {
        appended: counts.metricsAppended,
        updated: counts.metricsUpdated,
        skipped: counts.metricsSkipped,
      },
      tombstones: { posts: counts.tombstonePosts, creators: counts.tombstoneCreators },
      changes: {
        count: seqs.length,
        firstSeq: seqs.length ? seqs[0] : null,
        lastSeq: seqs.length ? seqs[seqs.length - 1] : null,
        seqs,
      },
      warnings: counts.warnings,
    };

    await exec.insert(ingestIdempotency).values({
      idempotencyKey: dbKey,
      instanceId: instance.instanceId,
      payloadHash,
      response: result as unknown as Record<string, unknown>,
      createdAt: now,
    });

    return { result, replayed: false };
  });

  if (!txResult.replayed && (txResult.result.posts.created > 0 || txResult.result.posts.updated > 0)) {
    try {
      await recomputeWorkspaceScores();
    } catch (err) {
      txResult.result.warnings.push(
        `Score recompute failed: ${err instanceof Error ? err.message : "unknown error"}`,
      );
    }
  }

  return txResult;
}
