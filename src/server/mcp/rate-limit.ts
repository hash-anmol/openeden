export const API_TOKEN_RATE_LIMIT = 120;
export const API_TOKEN_RATE_WINDOW_MS = 60_000;

interface Bucket {
  count: number;
  resetAt: number;
}

const globalKey = "__openedenMcpRateLimitBuckets";
const globalStore = globalThis as typeof globalThis & {
  [globalKey]?: Map<string, Bucket>;
};

function buckets(): Map<string, Bucket> {
  if (!globalStore[globalKey]) globalStore[globalKey] = new Map();
  return globalStore[globalKey] as Map<string, Bucket>;
}

export type RateLimitResult =
  | { allowed: true; remaining: number; resetAt: number; limit: number }
  | { allowed: false; remaining: 0; resetAt: number; retryAfterSeconds: number; limit: number };

export function consumeRateLimit(
  key: string,
  options: { limit?: number; windowMs?: number; now?: number } = {},
): RateLimitResult {
  const limit = options.limit ?? API_TOKEN_RATE_LIMIT;
  const windowMs = options.windowMs ?? API_TOKEN_RATE_WINDOW_MS;
  const now = options.now ?? Date.now();
  const store = buckets();
  const existing = store.get(key);
  if (!existing || existing.resetAt <= now) {
    const resetAt = now + windowMs;
    store.set(key, { count: 1, resetAt });
    return { allowed: true, remaining: Math.max(0, limit - 1), resetAt, limit };
  }
  if (existing.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      resetAt: existing.resetAt,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
      limit,
    };
  }
  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, limit - existing.count),
    resetAt: existing.resetAt,
    limit,
  };
}

export function resetRateLimits(key?: string): void {
  if (key === undefined) {
    buckets().clear();
    return;
  }
  buckets().delete(key);
}
