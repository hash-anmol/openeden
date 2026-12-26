import { DEMO_FIXTURES } from "./demo-fixtures";
import {
  ApifyHttpError,
  ApifyNetworkError,
  ApifyTimeoutError,
  isRetryableError,
  parseRetryAfter,
  sleep,
  withRetry,
  type RetryOptions,
} from "./retry";

export {
  ApifyHttpError,
  ApifyNetworkError,
  ApifyTimeoutError,
  computeBackoffDelay,
  isRetryableError,
  isRetryableStatus,
  parseRetryAfter,
  sleep,
  withRetry,
  type RetryOptions,
} from "./retry";

export interface ApifyTestResult {
  ok: boolean;
  username?: string;
  plan?: string;
  error?: string;
}

export interface StartRunParams {
  token: string;
  actor: string;
  input: Record<string, unknown>;
  maxTotalChargeUsd: number;
  build?: string;
}

export type ApifyRunStatusValue =
  | "READY"
  | "RUNNING"
  | "SUCCEEDED"
  | "FAILED"
  | "ABORTED"
  | "TIMED-OUT";

export interface ApifyRunStatus {
  id: string;
  status: ApifyRunStatusValue;
  datasetId?: string;
  usageTotalUsd?: number;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
}

export interface ApifyClient {
  readonly mode: "real" | "demo";
  testConnection(token: string): Promise<ApifyTestResult>;
  startActorRun(params: StartRunParams): Promise<ApifyRunStatus>;
  getRun(runId: string, token: string): Promise<ApifyRunStatus>;
  fetchDatasetItems(datasetId: string, token: string): Promise<Record<string, unknown>[]>;
}

interface RawActorRun {
  id?: unknown;
  status?: unknown;
  defaultDatasetId?: unknown;
  datasetId?: unknown;
  usageTotalUsd?: unknown;
  usageUsd?: unknown;
  usage?: unknown;
  startedAt?: unknown;
  finishedAt?: unknown;
  statusMessage?: unknown;
  error?: unknown;
}

function validateTokenShape(token: string): string | null {
  const value = (token || "").trim();
  if (value.length < 15) return "Apify token looks too short (expected apify_api_…)";
  if (!value.startsWith("apify_api_")) return "Apify token must start with apify_api_";
  return null;
}

function normalizeRunStatus(value: unknown): ApifyRunStatusValue | undefined {
  if (typeof value !== "string") return undefined;
  const upper = value.trim().toUpperCase().replace(/_/g, "-");
  const allowed: ApifyRunStatusValue[] = [
    "READY",
    "RUNNING",
    "SUCCEEDED",
    "FAILED",
    "ABORTED",
    "TIMED-OUT",
  ];
  return (allowed as string[]).includes(upper) ? (upper as ApifyRunStatusValue) : undefined;
}

function extractUsage(raw: RawActorRun): number | undefined {
  const direct = raw.usageTotalUsd;
  if (typeof direct === "number" && Number.isFinite(direct)) return direct;
  if (direct && typeof direct === "object" && !Array.isArray(direct)) {
    const total = (direct as { totalUsd?: unknown }).totalUsd;
    if (typeof total === "number" && Number.isFinite(total)) return total;
  }
  if (typeof raw.usageUsd === "number" && Number.isFinite(raw.usageUsd)) return raw.usageUsd;
  if (raw.usage && typeof raw.usage === "object" && !Array.isArray(raw.usage)) {
    const total = (raw.usage as { totalUsd?: unknown }).totalUsd;
    if (typeof total === "number" && Number.isFinite(total)) return total;
  }
  return undefined;
}

function stringField(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function mapRun(
  raw: RawActorRun,
  fallbackStatus: ApifyRunStatusValue,
  fallbackUsage = 0,
): ApifyRunStatus {
  const id = stringField(raw.id);
  if (!id) throw new Error("Apify run response missing id");
  const status = normalizeRunStatus(raw.status) ?? fallbackStatus;
  const datasetId = stringField(raw.defaultDatasetId) ?? stringField(raw.datasetId);
  const usageTotalUsd = extractUsage(raw) ?? fallbackUsage;
  const startedAt = stringField(raw.startedAt);
  const finishedAt = stringField(raw.finishedAt);
  const error = stringField(raw.statusMessage) ?? stringField(raw.error);
  return {
    id,
    status,
    ...(datasetId ? { datasetId } : {}),
    usageTotalUsd,
    ...(startedAt ? { startedAt } : {}),
    ...(finishedAt ? { finishedAt } : {}),
    ...(error ? { error } : {}),
  };
}

export interface RealApifyClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retry?: RetryOptions;
}

export class RealApifyClient implements ApifyClient {
  readonly mode = "real" as const;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly retry: RetryOptions;

  constructor(options: string | RealApifyClientOptions = "https://api.apify.com/v2") {
    if (typeof options === "string") {
      this.baseUrl = options.replace(/\/$/, "");
      this.fetchImpl = fetch;
      this.timeoutMs = 30000;
      this.retry = {};
      return;
    }
    this.baseUrl = (options.baseUrl ?? "https://api.apify.com/v2").replace(/\/$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 30000;
    this.retry = options.retry ?? {};
  }

  async testConnection(token: string): Promise<ApifyTestResult> {
    const invalid = validateTokenShape(token);
    if (invalid) return { ok: false, error: invalid };
    try {
      const body = await this.request<{
        username?: string;
        plan?: { name?: string } | string;
      }>("GET", "/users/me", token, undefined, { maxAttempts: 1 });
      const plan = typeof body?.plan === "string" ? body.plan : body?.plan?.name;
      return {
        ok: true,
        username: body?.username,
        plan,
      };
    } catch (err) {
      if (err instanceof ApifyHttpError) {
        if (err.status === 401 || err.status === 403) {
          return { ok: false, error: `Apify rejected the token (HTTP ${err.status})` };
        }
        return { ok: false, error: `Apify test failed (HTTP ${err.status})` };
      }
      if (err instanceof ApifyTimeoutError) {
        return { ok: false, error: "Apify test timed out" };
      }
      const message = err instanceof Error ? err.message : "unknown error";
      return { ok: false, error: `Could not reach Apify: ${message}` };
    }
  }

  async startActorRun(params: StartRunParams): Promise<ApifyRunStatus> {
    const cap = Number(params.maxTotalChargeUsd);
    if (!Number.isFinite(cap) || cap < 0) {
      throw new Error("maxTotalChargeUsd must be a non-negative number");
    }
    const query = new URLSearchParams();
    query.set("maxTotalChargeUsd", String(cap));
    if (params.build) query.set("build", params.build);
    if (!params.actor || !params.actor.trim()) throw new Error("Apify actor is required");
    const actorId = params.actor.replace(/\//g, "~").replace(/^~+|~+$/g, "");
    if (!actorId) throw new Error("Apify actor is required");
    const path = `/actors/${encodeURIComponent(actorId)}/runs?${query.toString()}`;
    const run = await this.request<RawActorRun>("POST", path, params.token, params.input);
    return mapRun(run, "RUNNING", 0);
  }

  async getRun(runId: string, token: string): Promise<ApifyRunStatus> {
    const run = await this.request<RawActorRun>(
      "GET",
      `/actor-runs/${encodeURIComponent(runId)}`,
      token,
    );
    return mapRun(run, "RUNNING", 0);
  }

  async fetchDatasetItems(datasetId: string, token: string): Promise<Record<string, unknown>[]> {
    const res = await this.request<unknown>(
      "GET",
      `/datasets/${encodeURIComponent(datasetId)}/items`,
      token,
    );
    if (!Array.isArray(res)) return [];
    return res.filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === "object" && !Array.isArray(item),
    );
  }

  private async request<T>(
    method: string,
    path: string,
    token: string,
    body?: Record<string, unknown>,
    retryOverride?: Partial<RetryOptions>,
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const retryOptions: RetryOptions = {
      maxAttempts: 4,
      baseDelayMs: 250,
      maxDelayMs: 4000,
      ...this.retry,
      ...retryOverride,
      retryOn: retryOverride?.retryOn ?? this.retry.retryOn ?? isRetryableError,
      retryAfterMs:
        retryOverride?.retryAfterMs ??
        this.retry.retryAfterMs ??
        ((error: unknown) => (error instanceof ApifyHttpError ? error.retryAfterMs : null)),
    };

    return withRetry(async () => {
      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          method,
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${token}`,
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(this.timeoutMs),
          cache: "no-store",
        });
      } catch (error) {
        const name = error instanceof Error ? error.name : "";
        if (name === "TimeoutError" || name === "AbortError") {
          throw new ApifyTimeoutError(
            `Apify ${method} ${path} timed out after ${this.timeoutMs}ms`,
            { cause: error },
          );
        }
        const message = error instanceof Error ? error.message : "unknown error";
        throw new ApifyNetworkError(`Apify ${method} ${path} request failed: ${message}`, {
          cause: error,
        });
      }

      if (!res.ok) {
        const retryAfter = parseRetryAfter(res.headers?.get?.("retry-after") ?? null);
        let snippet = "";
        try {
          if (typeof res.text === "function") snippet = (await res.text()).slice(0, 300);
        } catch {
          snippet = "";
        }
        throw new ApifyHttpError(`Apify ${method} ${path} failed (HTTP ${res.status})`, {
          status: res.status,
          method,
          path,
          retryAfterMs: retryAfter,
          bodySnippet: snippet,
        });
      }

      const json = (await res.json()) as { data?: T } | T;
      if (
        json &&
        typeof json === "object" &&
        !Array.isArray(json) &&
        "data" in (json as Record<string, unknown>)
      ) {
        const data = (json as { data?: T }).data;
        if (data !== undefined) return data;
      }
      return json as T;
    }, retryOptions);
  }
}

export interface MockApifyOptions {
  fixtures?: Record<string, Record<string, unknown>[]>;
  items?: Record<string, unknown>[];
  usageTotalUsd?: number;
  pollsBeforeComplete?: number;
  finalStatus?: ApifyRunStatusValue;
  errorMessage?: string;
  now?: () => Date;
}

interface MockRun {
  status: ApifyRunStatus;
  items: Record<string, unknown>[];
  polls: number;
  startParams: StartRunParams;
  finalUsageUsd: number;
}

const ACTOR_PLATFORMS: Record<string, string> = {
  "altimis/scweet": "x",
  "xquik/x-tweet-scraper": "x",
  "harvestapi/linkedin-profile-posts": "linkedin",
  "rowfinch/linkedin-posts-scraper": "linkedin",
  "supreme_coder/linkedin-post": "linkedin",
  "sones/instagram-posts-scraper-lowcost": "instagram",
  "privatebyte/instagram-scraper": "instagram",
  "apidojo/instagram-scraper": "instagram",
  "apify/instagram-post-scraper": "instagram",
  "streamers/youtube-channel-scraper": "youtube",
  "apidojo/youtube-scraper": "youtube",
};

function inferPlatformFromActor(actor: string): string | null {
  const normalized = actor.trim().toLowerCase();
  if (ACTOR_PLATFORMS[normalized]) return ACTOR_PLATFORMS[normalized];
  if (normalized.includes("linkedin") || normalized.includes("harvestapi")) return "linkedin";
  if (normalized.includes("instagram")) return "instagram";
  if (normalized.includes("youtube") || normalized.includes("apidojo")) return "youtube";
  if (
    normalized.includes("scweet") ||
    normalized.includes("tweet") ||
    normalized.includes("twitter")
  ) {
    return "x";
  }
  return null;
}

function cloneRunStatus(status: ApifyRunStatus): ApifyRunStatus {
  return { ...status };
}

export class MockApifyClient implements ApifyClient {
  readonly mode = "demo" as const;
  private readonly runs = new Map<string, MockRun>();
  private readonly options: MockApifyOptions;
  private counter = 0;

  constructor(options: MockApifyOptions = {}) {
    this.options = options;
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private pollsBeforeComplete(): number {
    return Math.max(0, Math.floor(this.options.pollsBeforeComplete ?? 1));
  }

  private finalStatus(): ApifyRunStatusValue {
    return this.options.finalStatus ?? "SUCCEEDED";
  }

  private resolveFixture(actor: string): Record<string, unknown>[] {
    const fixtures = this.options.fixtures ?? {};
    const candidates = [actor, actor.replace(/\//g, "~"), actor.replace(/\//g, "_")];
    for (const key of candidates) {
      const items = fixtures[key];
      if (Array.isArray(items)) return items.map((item) => ({ ...item }));
    }
    const platform = inferPlatformFromActor(actor);
    if (platform && Array.isArray(fixtures[platform])) {
      return fixtures[platform].map((item) => ({ ...item }));
    }
    if (Array.isArray(fixtures.default)) {
      return fixtures.default.map((item) => ({ ...item }));
    }
    if (this.options.items !== undefined) {
      return this.options.items.map((item) => ({ ...item }));
    }
    if (platform && DEMO_FIXTURES[platform]) {
      return DEMO_FIXTURES[platform].map((item) => ({ ...item }));
    }
    return [];
  }

  async testConnection(token: string): Promise<ApifyTestResult> {
    if (token.startsWith("apify_api_demo_")) {
      return {
        ok: true,
        username: "openeden-demo",
        plan: "DEMO (mocked — no network, no spend)",
      };
    }
    const invalid = validateTokenShape(token);
    if (invalid) return { ok: false, error: invalid };
    return {
      ok: true,
      username: "demo-user",
      plan: "DEMO (mocked — no network, no spend)",
    };
  }

  async startActorRun(params: StartRunParams): Promise<ApifyRunStatus> {
    const cap = Number(params.maxTotalChargeUsd);
    if (!Number.isFinite(cap) || cap < 0) {
      throw new Error("maxTotalChargeUsd must be a non-negative number");
    }
    if (!params.actor || !params.actor.trim()) throw new Error("Apify actor is required");
    this.counter += 1;
    const runId = `demo-run-${this.counter}`;
    const datasetId = `demo-ds-${this.counter}`;
    const finalUsage = Math.min(this.options.usageTotalUsd ?? 0.02, cap);
    const startedAt = this.now().toISOString();
    const pollsBeforeComplete = this.pollsBeforeComplete();
    const finalStatus = this.finalStatus();
    const initialStatus: ApifyRunStatusValue =
      pollsBeforeComplete === 0 ? finalStatus : "RUNNING";
    const terminal = initialStatus !== "READY" && initialStatus !== "RUNNING";
    const status: ApifyRunStatus = {
      id: runId,
      status: initialStatus,
      datasetId,
      usageTotalUsd: terminal ? finalUsage : 0,
      startedAt,
      ...(terminal ? { finishedAt: startedAt } : {}),
      ...(terminal && (finalStatus === "FAILED" || finalStatus === "TIMED-OUT")
        ? { error: this.options.errorMessage ?? `Demo run ${finalStatus.toLowerCase()}` }
        : {}),
    };
    this.runs.set(runId, {
      status,
      items: this.resolveFixture(params.actor),
      polls: 0,
      startParams: { ...params, input: { ...params.input } },
      finalUsageUsd: finalUsage,
    });
    return cloneRunStatus(status);
  }

  async getRun(runId: string): Promise<ApifyRunStatus> {
    const entry = this.runs.get(runId);
    if (!entry) throw new Error(`Unknown demo run ${runId}`);
    if (entry.status.status !== "READY" && isTerminalRunStatus(entry.status.status)) {
      return cloneRunStatus(entry.status);
    }
    entry.polls += 1;
    if (entry.polls >= this.pollsBeforeComplete()) {
      const finalStatus = this.finalStatus();
      const finishedAt = this.now().toISOString();
      const failed = finalStatus === "FAILED" || finalStatus === "TIMED-OUT";
      entry.status = {
        ...entry.status,
        status: finalStatus,
        usageTotalUsd: entry.finalUsageUsd,
        finishedAt,
        ...(failed
          ? { error: this.options.errorMessage ?? `Demo run ${finalStatus.toLowerCase()}` }
          : {}),
      };
    }
    return cloneRunStatus(entry.status);
  }

  async fetchDatasetItems(datasetId: string): Promise<Record<string, unknown>[]> {
    for (const entry of this.runs.values()) {
      if (entry.status.datasetId === datasetId) {
        return entry.items.map((item) => ({ ...item }));
      }
    }
    return [];
  }

  getStartParams(runId: string): StartRunParams | undefined {
    const entry = this.runs.get(runId);
    return entry ? { ...entry.startParams, input: { ...entry.startParams.input } } : undefined;
  }
}

export function isTerminalRunStatus(status: ApifyRunStatusValue): boolean {
  return (
    status === "SUCCEEDED" ||
    status === "FAILED" ||
    status === "ABORTED" ||
    status === "TIMED-OUT"
  );
}

export interface WaitForRunOptions {
  timeoutMs?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
  maxPolls?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export async function waitForRun(
  client: ApifyClient,
  runId: string,
  token: string,
  options: WaitForRunOptions = {},
): Promise<ApifyRunStatus> {
  const timeoutMs = Math.max(0, options.timeoutMs ?? 10 * 60 * 1000);
  const initialDelayMs = Math.max(0, options.initialDelayMs ?? 1000);
  const maxDelayMs = Math.max(initialDelayMs, options.maxDelayMs ?? 10000);
  const maxPolls = Math.max(1, Math.floor(options.maxPolls ?? 1000));
  const sleepFn = options.sleep ?? sleep;
  const now = options.now ?? Date.now;
  const deadline = now() + timeoutMs;
  let delay = initialDelayMs;

  for (let polls = 1; polls <= maxPolls; polls += 1) {
    const run = await client.getRun(runId, token);
    if (isTerminalRunStatus(run.status)) return run;
    const remaining = deadline - now();
    if (remaining <= 0) {
      throw new ApifyTimeoutError(
        `Timed out waiting for Apify run ${runId} (last status: ${run.status})`,
      );
    }
    const waitMs = Math.min(delay, remaining);
    if (waitMs > 0) await sleepFn(waitMs);
    delay = Math.min(maxDelayMs, Math.max(initialDelayMs, delay === 0 ? initialDelayMs : delay * 2));
  }
  throw new ApifyTimeoutError(`Gave up waiting for Apify run ${runId} after ${maxPolls} polls`);
}

export interface GetApifyClientOptions {
  demoMode?: boolean;
  token?: string;
  fixtures?: Record<string, Record<string, unknown>[]>;
  items?: Record<string, unknown>[];
  mock?: MockApifyOptions;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retry?: RetryOptions;
}

export function getApifyClient(options?: GetApifyClientOptions): ApifyClient {
  const token = options?.token ?? "";
  if (options?.demoMode || token.startsWith("apify_api_demo_")) {
    const mock: MockApifyOptions = {
      ...(options?.mock ?? {}),
      ...(options?.fixtures ? { fixtures: options.fixtures } : {}),
      ...(options?.items !== undefined ? { items: options.items } : {}),
    };
    return new MockApifyClient(mock);
  }
  return new RealApifyClient({
    baseUrl: options?.baseUrl,
    fetchImpl: options?.fetchImpl,
    timeoutMs: options?.timeoutMs,
    retry: options?.retry,
  });
}
