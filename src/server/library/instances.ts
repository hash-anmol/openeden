import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, gte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { sha256Hex } from "@/lib/crypto";
import { ingestIdempotency, ingestInstances } from "@/db/schema";
import {
  DEFAULT_RATE_LIMIT,
  parseBoolEnv,
  RATE_LIMIT_WINDOW_SECONDS,
} from "@/lib/library/public";

export type IngestInstanceRow = typeof ingestInstances.$inferSelect;

export class InstanceConflictError extends Error {
  readonly status = 409;
  constructor(message: string) {
    super(message);
    this.name = "InstanceConflictError";
  }
}

export function generateInstanceId(): string {
  return `inst_${randomBytes(12).toString("hex")}`;
}

export function generateIngestToken(): string {
  return `oe_lib_${randomBytes(32).toString("base64url")}`;
}

export function hashIngestToken(token: string): string {
  return sha256Hex(token);
}

export interface CreateInstanceInput {
  instanceId?: string;
  token?: string;
  rateLimit?: number;
}

export interface CreateInstanceResult {
  created: boolean;
  instance: IngestInstanceRow;
  /** Plaintext token, returned only when the instance is created with a server-generated token. */
  token?: string;
}

export async function createIngestInstance(
  input: CreateInstanceInput = {},
): Promise<CreateInstanceResult> {
  const trimmedId = input.instanceId?.trim();
  const trimmedToken = input.token?.trim();
  const instanceId = trimmedId || generateInstanceId();
  if (instanceId.length > 128) throw new InstanceConflictError("instanceId is too long");
  if (trimmedToken && trimmedToken.length < 16) {
    throw new InstanceConflictError("token must be at least 16 characters");
  }
  const plaintext = trimmedToken || generateIngestToken();
  const tokenHash = hashIngestToken(plaintext);

  const [existingById] = await db
    .select()
    .from(ingestInstances)
    .where(eq(ingestInstances.instanceId, instanceId))
    .limit(1);
  if (existingById) {
    if (trimmedToken && existingById.tokenHash === tokenHash) {
      return { created: false, instance: existingById };
    }
    throw new InstanceConflictError("Instance already exists with a different token");
  }

  const [existingByHash] = await db
    .select()
    .from(ingestInstances)
    .where(eq(ingestInstances.tokenHash, tokenHash))
    .limit(1);
  if (existingByHash) {
    throw new InstanceConflictError("Token is already registered to another instance");
  }

  try {
    const [instance] = await db
      .insert(ingestInstances)
      .values({
        instanceId,
        tokenHash,
        status: "active",
        rateLimit: input.rateLimit ?? DEFAULT_RATE_LIMIT,
      })
      .returning();
    return {
      created: true,
      instance,
      token: trimmedToken ? undefined : plaintext,
    };
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "23505") {
      const [again] = await db
        .select()
        .from(ingestInstances)
        .where(eq(ingestInstances.instanceId, instanceId))
        .limit(1);
      if (again && trimmedToken && again.tokenHash === tokenHash) {
        return { created: false, instance: again };
      }
      throw new InstanceConflictError("Instance or token already exists");
    }
    throw err;
  }
}

export async function verifyIngestToken(token: string | null | undefined): Promise<IngestInstanceRow | null> {
  if (!token) return null;
  const trimmed = token.trim();
  if (!trimmed) return null;
  const tokenHash = hashIngestToken(trimmed);
  const [instance] = await db
    .select()
    .from(ingestInstances)
    .where(and(eq(ingestInstances.tokenHash, tokenHash), eq(ingestInstances.status, "active")))
    .limit(1);
  return instance ?? null;
}

export function extractBearerToken(header: string | null): string | null {
  if (!header) return null;
  const match = header.match(/^\s*Bearer\s+(.+?)\s*$/i);
  return match ? match[1] : null;
}

export function isLibraryOpenRegistrationEnabled(): boolean {
  const raw = process.env.LIBRARY_OPEN_REGISTRATION ?? env.LIBRARY_OPEN_REGISTRATION;
  return parseBoolEnv(raw, false);
}

export function resolveLibraryRegisterToken(explicit?: string): string {
  if (explicit && explicit.trim()) return explicit.trim();
  return (process.env.LIBRARY_REGISTER_TOKEN ?? env.LIBRARY_REGISTER_TOKEN ?? "").trim();
}

export function validateLibraryRegisterToken(token: string | null | undefined): boolean {
  const expected = resolveLibraryRegisterToken();
  if (!expected || !token) return false;
  const expectedBytes = Buffer.from(expected, "utf8");
  const actualBytes = Buffer.from(token, "utf8");
  return (
    expectedBytes.length === actualBytes.length &&
    timingSafeEqual(expectedBytes, actualBytes)
  );
}

/**
 * Deterministic local ingest token derived from the master key + instance id.
 * Avoids storing plaintext tokens on the contributing instance while still
 * allowing self-registration against the hosted Library.
 */
export function resolveLocalIngestToken(instanceId: string, explicitToken?: string): string {
  if (explicitToken && explicitToken.trim()) return explicitToken.trim();
  const envToken = process.env.LIBRARY_INGEST_TOKEN?.trim();
  if (envToken) return envToken;
  return (
    "oe_lib_" +
    createHmac("sha256", env.OPENEDEN_MASTER_KEY)
      .update(`openeden:library-ingest:${instanceId}`)
      .digest("hex")
  );
}

export interface RateLimitStatus {
  allowed: boolean;
  used: number;
  limit: number;
  retryAfterSeconds: number;
}

export async function getRateLimitStatus(instance: IngestInstanceRow): Promise<RateLimitStatus> {
  const since = new Date(Date.now() - RATE_LIMIT_WINDOW_SECONDS * 1000);
  const [row] = await db
    .select({ used: sql<number>`count(*)::int` })
    .from(ingestIdempotency)
    .where(
      and(
        eq(ingestIdempotency.instanceId, instance.instanceId),
        gte(ingestIdempotency.createdAt, since),
      ),
    );
  const used = Number(row?.used ?? 0);
  const limit = Math.max(1, instance.rateLimit);
  return {
    allowed: used < limit,
    used,
    limit,
    retryAfterSeconds: RATE_LIMIT_WINDOW_SECONDS,
  };
}
