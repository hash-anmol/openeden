export const WATERMARK_OVERLAP_HOURS = 24;
export const LAST_SCRAPED_FALLBACK_HOURS = 48;
export const DEFAULT_METRIC_REFRESH_DAYS = 7;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function toValidDate(value: Date | string | number | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export interface AccountWatermarkInput {
  newestPostAt?: Date | string | null;
  lastScrapedAt?: Date | string | null;
  hasPosts?: boolean;
}

export interface ComputeAccountSinceOptions {
  overlapHours?: number;
  fallbackHours?: number;
}

/**
 * Incremental scrape cutoff for an account:
 * - newest post (minus the overlap buffer, default 24h) when known
 * - last_scraped_at minus 48h only when the account already has posts but no watermark
 * - undefined for a true first-time backfill (no posts / no watermark)
 */
export function computeAccountSince(
  input: AccountWatermarkInput,
  options: ComputeAccountSinceOptions = {},
): Date | undefined {
  const overlapHours = Number.isFinite(options.overlapHours)
    ? Math.max(0, Number(options.overlapHours))
    : WATERMARK_OVERLAP_HOURS;
  const fallbackHours = Number.isFinite(options.fallbackHours)
    ? Math.max(0, Number(options.fallbackHours))
    : LAST_SCRAPED_FALLBACK_HOURS;

  const newest = toValidDate(input.newestPostAt);
  if (newest) return new Date(newest.getTime() - overlapHours * HOUR_MS);

  const lastScraped = toValidDate(input.lastScrapedAt);
  if (input.hasPosts && lastScraped) {
    return new Date(lastScraped.getTime() - fallbackHours * HOUR_MS);
  }
  return undefined;
}

export function metricRefreshCutoff(now: Date, days = DEFAULT_METRIC_REFRESH_DAYS): Date {
  const safeDays = Number.isFinite(days) ? Math.max(0, Number(days)) : DEFAULT_METRIC_REFRESH_DAYS;
  return new Date(now.getTime() - safeDays * DAY_MS);
}

export function isOlderThanMetricRefreshWindow(
  postedAt: Date | string | null | undefined,
  now: Date,
  days = DEFAULT_METRIC_REFRESH_DAYS,
): boolean {
  const date = toValidDate(postedAt);
  if (!date) return false;
  return date.getTime() < metricRefreshCutoff(now, days).getTime();
}

export interface WatermarkUpdateInput {
  existingNewestPostAt?: Date | string | null;
  existingNewestPostId?: string | null;
  postedAt: Date | string;
  postId: string;
}

export function nextWatermark(input: WatermarkUpdateInput): {
  newestPostAt: Date | null;
  newestPostId: string | null;
} {
  const posted = toValidDate(input.postedAt);
  const existingAt = toValidDate(input.existingNewestPostAt);
  if (!posted) {
    return {
      newestPostAt: existingAt,
      newestPostId: input.existingNewestPostId ?? null,
    };
  }
  if (!existingAt || posted.getTime() > existingAt.getTime()) {
    return { newestPostAt: posted, newestPostId: input.postId };
  }
  if (posted.getTime() === existingAt.getTime() && !input.existingNewestPostId) {
    return { newestPostAt: existingAt, newestPostId: input.postId };
  }
  return {
    newestPostAt: existingAt,
    newestPostId: input.existingNewestPostId ?? null,
  };
}
