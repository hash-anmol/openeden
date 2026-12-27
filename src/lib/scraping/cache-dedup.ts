import { DEFAULT_CACHE_DEDUP_TTL_HOURS } from "./constants";

const HOUR_MS = 60 * 60 * 1000;

export type CacheDedupScope = "workspace" | "library";

export function normalizeCacheHandle(value: string | null | undefined): string {
  if (!value) return "";
  return String(value)
    .trim()
    .replace(/^https?:\/\/(?:www\.)?(?:x|twitter|linkedin|instagram|youtube)\.com\//i, "")
    .replace(/^@+/, "")
    .replace(/[/?#]+$/g, "")
    .trim()
    .toLowerCase();
}

export function normalizeCacheTtlHours(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return DEFAULT_CACHE_DEDUP_TTL_HOURS;
  return Math.max(0, Math.min(720, Math.floor(n)));
}

export function cacheFreshnessCutoff(now: Date, ttlHours: number): Date {
  return new Date(now.getTime() - normalizeCacheTtlHours(ttlHours) * HOUR_MS);
}

export function isCacheEntryFresh(input: {
  lastSeenAt: Date | string | null | undefined;
  now: Date;
  ttlHours: number;
}): boolean {
  if (!input.lastSeenAt) return false;
  const seen = input.lastSeenAt instanceof Date ? input.lastSeenAt : new Date(input.lastSeenAt);
  if (Number.isNaN(seen.getTime())) return false;
  const ttl = normalizeCacheTtlHours(input.ttlHours);
  if (ttl <= 0) return false;
  const cutoff = cacheFreshnessCutoff(input.now, ttl).getTime();
  return seen.getTime() >= cutoff && seen.getTime() <= input.now.getTime() + 60_000;
}
