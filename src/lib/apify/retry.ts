export interface RetryAttempt {
  attempt: number;
  maxAttempts: number;
  delayMs: number;
  error: unknown;
}

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  retryOn?: (error: unknown, attempt: number) => boolean;
  retryAfterMs?: (error: unknown) => number | null | undefined;
  onRetry?: (info: RetryAttempt) => void;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export interface ApifyHttpErrorInit {
  status: number;
  method?: string;
  path?: string;
  retryAfterMs?: number | null;
  bodySnippet?: string;
}

export class ApifyHttpError extends Error {
  readonly status: number;
  readonly method?: string;
  readonly path?: string;
  readonly retryAfterMs: number | null;
  readonly bodySnippet?: string;

  constructor(message: string, init: ApifyHttpErrorInit) {
    super(message);
    this.name = "ApifyHttpError";
    this.status = init.status;
    this.method = init.method;
    this.path = init.path;
    this.retryAfterMs = init.retryAfterMs ?? null;
    this.bodySnippet = init.bodySnippet;
  }
}

export class ApifyTimeoutError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ApifyTimeoutError";
  }
}

export class ApifyNetworkError extends Error {
  readonly retryable = true;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ApifyNetworkError";
  }
}

const RETRYABLE_STATUSES = new Set([408, 425, 429]);

export function isRetryableStatus(status: number): boolean {
  if (!Number.isFinite(status)) return false;
  return RETRYABLE_STATUSES.has(status) || (status >= 500 && status <= 599);
}

export function isRetryableError(error: unknown): boolean {
  if (error instanceof ApifyHttpError) return isRetryableStatus(error.status);
  if (error instanceof ApifyTimeoutError) return true;
  if (error instanceof ApifyNetworkError) return true;
  if (!error || typeof error !== "object") return false;
  const e = error as {
    name?: unknown;
    message?: unknown;
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
    retryable?: unknown;
  };
  if (e.retryable === true) return true;
  if (typeof e.status === "number" && isRetryableStatus(e.status)) return true;
  if (typeof e.statusCode === "number" && isRetryableStatus(e.statusCode)) return true;
  const name = typeof e.name === "string" ? e.name : "";
  if (name === "TimeoutError" || name === "AbortError") return true;
  const code = typeof e.code === "string" ? e.code : "";
  if (
    [
      "ECONNRESET",
      "ECONNREFUSED",
      "ETIMEDOUT",
      "EAI_AGAIN",
      "ENOTFOUND",
      "EPIPE",
      "UND_ERR_SOCKET",
      "UND_ERR_CONNECT_TIMEOUT",
      "ABORT_ERR",
    ].includes(code)
  ) {
    return true;
  }
  const message = typeof e.message === "string" ? e.message.toLowerCase() : "";
  return /timeout|timed out|network|fetch failed|socket|econnreset|econnrefused|eai_again|temporarily unavailable|service unavailable/.test(
    message,
  );
}

export function parseRetryAfter(
  headerValue: string | null | undefined,
  nowMs: number = Date.now(),
): number | null {
  if (headerValue === null || headerValue === undefined) return null;
  const text = String(headerValue).trim();
  if (!text) return null;
  if (/^\d+(\.\d+)?$/.test(text)) {
    return Math.max(0, Math.round(Number(text) * 1000));
  }
  const dateMs = Date.parse(text);
  if (Number.isNaN(dateMs)) return null;
  return Math.max(0, dateMs - nowMs);
}

export function computeBackoffDelay(
  attempt: number,
  options: { baseDelayMs?: number; maxDelayMs?: number; random?: () => number } = {},
): number {
  const base = Math.max(0, options.baseDelayMs ?? 250);
  const max = Math.max(base, options.maxDelayMs ?? 4000);
  const random = options.random ?? Math.random;
  const exponential = Math.min(max, base * 2 ** Math.max(0, attempt - 1));
  const jitter = 0.5 + 0.5 * Math.min(1, Math.max(0, random()));
  return Math.round(exponential * jitter);
}

export function sleep(ms: number): Promise<void> {
  const delay = Math.max(0, Math.round(ms));
  if (delay === 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, delay));
}

export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? 4));
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 250);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? 4000);
  const retryOn = options.retryOn ?? isRetryableError;
  const sleepFn = options.sleep ?? sleep;
  const random = options.random ?? Math.random;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts || !retryOn(error, attempt)) throw error;
      const serverDelay = options.retryAfterMs?.(error);
      const delayMs =
        typeof serverDelay === "number" && Number.isFinite(serverDelay) && serverDelay >= 0
          ? Math.round(serverDelay)
          : computeBackoffDelay(attempt, { baseDelayMs, maxDelayMs, random });
      options.onRetry?.({ attempt, maxAttempts, delayMs, error });
      if (delayMs > 0) await sleepFn(delayMs);
    }
  }
  throw lastError;
}
