import { RETRY_BACKOFF_BASE_MS, RETRY_BACKOFF_MAX_MS, TRANSIENT_RETRY_LIMIT } from "./constants";

export type ScrapeErrorKind = "transient" | "permanent";

export interface ClassifiedScrapeError {
  kind: ScrapeErrorKind;
  code: string;
  message: string;
  retryable: boolean;
}

export interface RetryPlanInput {
  error: unknown;
  priorRetries: number;
  now: Date;
  retryLimit?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

export interface RetryDecision extends ClassifiedScrapeError {
  attempt: number;
  retry: boolean;
  deadLetter: boolean;
  delayMs: number;
  nextRetryAt: Date | null;
}

function rawMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return String(error ?? "Unknown scrape error");
}

export function sanitizeScrapeErrorMessage(error: unknown, maxLength = 500): string {
  const cleaned = rawMessage(error).replace(/\s+/g, " ").trim();
  return (cleaned || "Unknown scrape error").slice(0, maxLength);
}

const PERMANENT_PATTERNS: Array<{ code: string; pattern: RegExp }> = [
  { code: "auth", pattern: /\(http\s*40[13]\)|\b401\b|\b403\b|unauthor(i[sz]ed|ized)|invalid token|token.{0,20}invalid|authentication|forbidden/i },
  { code: "not_found", pattern: /\(http\s*404\)|\b404\b|not[ _-]?found|does not exist|no longer (available|exists)/i },
  { code: "private", pattern: /\bprivate\b|account is private|private account/i },
  { code: "deleted", pattern: /\bdeleted\b|post.{0,20}deleted|account.{0,20}deleted|removed by/i },
  { code: "invalid_handle", pattern: /invalid[ _-]?handle|invalid[ _-]?(user|profile|url)|bad handle/i },
  { code: "suspended", pattern: /\bsuspended\b|account.{0,20}suspend/i },
];

const TRANSIENT_PATTERNS: Array<{ code: string; pattern: RegExp }> = [
  { code: "rate_limited", pattern: /\(http\s*429\)|\b429\b|rate[ _-]?limit|too many requests/i },
  { code: "server_error", pattern: /\(http\s*5\d\d\)|\b5\d\d\b|server error|bad gateway|service unavailable/i },
  { code: "timeout", pattern: /timeout|timed out|etimedout|aborterror/i },
  { code: "network", pattern: /fetch failed|econnreset|econnrefused|enotfound|eai_again|socket hang up|network error/i },
];

export function classifyScrapeError(error: unknown): ClassifiedScrapeError {
  const message = sanitizeScrapeErrorMessage(error);
  for (const entry of PERMANENT_PATTERNS) {
    if (entry.pattern.test(message)) {
      return { kind: "permanent", code: entry.code, message, retryable: false };
    }
  }
  for (const entry of TRANSIENT_PATTERNS) {
    if (entry.pattern.test(message)) {
      return { kind: "transient", code: entry.code, message, retryable: true };
    }
  }
  return { kind: "transient", code: "system", message, retryable: true };
}

export function computeRetryBackoffMs(
  attempt: number,
  options: { baseMs?: number; maxMs?: number } = {},
): number {
  const base = Math.max(1, options.baseMs ?? RETRY_BACKOFF_BASE_MS);
  const max = Math.max(base, options.maxMs ?? RETRY_BACKOFF_MAX_MS);
  const safeAttempt = Math.max(1, Math.floor(Number.isFinite(attempt) ? attempt : 1));
  const raw = base * 2 ** (safeAttempt - 1);
  return Math.min(max, Math.round(raw));
}

export function planScrapeFailure(input: RetryPlanInput): RetryDecision {
  const classified = classifyScrapeError(input.error);
  const prior = Math.max(0, Math.floor(Number.isFinite(input.priorRetries) ? input.priorRetries : 0));
  if (classified.kind === "permanent") {
    return {
      ...classified,
      attempt: prior,
      retry: false,
      deadLetter: true,
      delayMs: 0,
      nextRetryAt: null,
    };
  }
  const retryLimit = Math.max(0, input.retryLimit ?? TRANSIENT_RETRY_LIMIT);
  const attempt = prior + 1;
  if (attempt > retryLimit) {
    return {
      ...classified,
      attempt,
      retry: false,
      deadLetter: true,
      delayMs: 0,
      nextRetryAt: null,
    };
  }
  const delayMs = computeRetryBackoffMs(attempt, {
    baseMs: input.baseDelayMs ?? RETRY_BACKOFF_BASE_MS,
    maxMs: input.maxDelayMs ?? RETRY_BACKOFF_MAX_MS,
  });
  return {
    ...classified,
    attempt,
    retry: true,
    deadLetter: false,
    delayMs,
    nextRetryAt: new Date(input.now.getTime() + delayMs),
  };
}
