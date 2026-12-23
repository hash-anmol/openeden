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

export interface ApifyRunStatus {
  id: string;
  status: "READY" | "RUNNING" | "SUCCEEDED" | "FAILED" | "ABORTED" | "TIMED-OUT";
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

function validateTokenShape(token: string): string | null {
  const value = (token || "").trim();
  if (value.length < 15) return "Apify token looks too short (expected apify_api_…)";
  if (!value.startsWith("apify_api_")) return "Apify token must start with apify_api_";
  return null;
}

export class RealApifyClient implements ApifyClient {
  readonly mode = "real" as const;
  private readonly baseUrl: string;

  constructor(baseUrl = "https://api.apify.com/v2") {
    this.baseUrl = baseUrl.replace(/\/$/, "");
  }

  async testConnection(token: string): Promise<ApifyTestResult> {
    const invalid = validateTokenShape(token);
    if (invalid) return { ok: false, error: invalid };
    try {
      const res = await fetch(`${this.baseUrl}/users/me`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(8000),
        cache: "no-store",
      });
      if (!res.ok) return { ok: false, error: `Apify rejected the token (HTTP ${res.status})` };
      const body = (await res.json()) as { data?: { username?: string; plan?: { name?: string } } };
      return {
        ok: true,
        username: body.data?.username,
        plan: body.data?.plan?.name,
      };
    } catch (err) {
      return { ok: false, error: `Could not reach Apify: ${(err as Error).message}` };
    }
  }

  async startActorRun(params: StartRunParams): Promise<ApifyRunStatus> {
    const run = await this.request<{ id: string; defaultDatasetId: string }>(
      `POST`,
      `/acts/${encodeURIComponent(params.actor)}/runs`,
      params.token,
      { ...params.input, maxTotalChargeUsd: params.maxTotalChargeUsd },
    );
    return {
      id: run.id,
      status: "RUNNING",
      datasetId: run.defaultDatasetId,
      usageTotalUsd: 0,
    };
  }

  async getRun(runId: string, token: string): Promise<ApifyRunStatus> {
    const run = await this.request<{
      id: string;
      status: ApifyRunStatus["status"];
      defaultDatasetId: string;
      usageTotalUsd?: { totalUsd?: number };
      statusMessage?: string;
    }>("GET", `/actor-runs/${encodeURIComponent(runId)}`, token);
    return {
      id: run.id,
      status: run.status,
      datasetId: run.defaultDatasetId,
      usageTotalUsd: run.usageTotalUsd?.totalUsd ?? 0,
      error: run.statusMessage,
    };
  }

  async fetchDatasetItems(datasetId: string, token: string): Promise<Record<string, unknown>[]> {
    const res = await this.request<unknown>("GET", `/datasets/${encodeURIComponent(datasetId)}/items`, token);
    return Array.isArray(res) ? (res as Record<string, unknown>[]) : [];
  }

  private async request<T>(
    method: string,
    path: string,
    token: string,
    body?: Record<string, unknown>,
  ): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(30000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`Apify ${method} ${path} failed (HTTP ${res.status})`);
    const json = (await res.json()) as { data?: T };
    return json.data ?? (json as T);
  }
}

export class MockApifyClient implements ApifyClient {
  readonly mode = "demo" as const;
  private readonly runs = new Map<string, { status: ApifyRunStatus; items: Record<string, unknown>[] }>();

  async testConnection(token: string): Promise<ApifyTestResult> {
    if (token.startsWith("apify_api_demo_")) {
      return { ok: true, username: "openeden-demo", plan: "DEMO (mocked — no network, no spend)" };
    }
    const invalid = validateTokenShape(token);
    if (invalid) return { ok: false, error: invalid };
    return { ok: true, username: "demo-user", plan: "DEMO (mocked — no network, no spend)" };
  }

  async startActorRun(_params: StartRunParams): Promise<ApifyRunStatus> {
    const runId = `demo-run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const datasetId = `demo-ds-${runId}`;
    const status: ApifyRunStatus = {
      id: runId,
      status: "SUCCEEDED",
      datasetId,
      usageTotalUsd: 0.02,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
    };
    this.runs.set(runId, { status, items: [] });
    return status;
  }

  async getRun(runId: string): Promise<ApifyRunStatus> {
    const found = this.runs.get(runId);
    if (!found) throw new Error(`Unknown demo run ${runId}`);
    return found.status;
  }

  async fetchDatasetItems(datasetId: string): Promise<Record<string, unknown>[]> {
    for (const entry of this.runs.values()) {
      if (entry.status.datasetId === datasetId) return entry.items;
    }
    return [];
  }
}

export function getApifyClient(opts?: { demoMode?: boolean; token?: string }): ApifyClient {
  const token = opts?.token ?? "";
  if (opts?.demoMode || token.startsWith("apify_api_demo_")) return new MockApifyClient();
  return new RealApifyClient();
}
