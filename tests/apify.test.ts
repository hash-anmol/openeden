import { describe, expect, it, vi } from "vitest";
import {
  ApifyHttpError,
  ApifyNetworkError,
  ApifyTimeoutError,
  MockApifyClient,
  RealApifyClient,
  computeBackoffDelay,
  getApifyClient,
  isRetryableStatus,
  isTerminalRunStatus,
  parseRetryAfter,
  waitForRun,
  withRetry,
  type ApifyClient,
  type ApifyRunStatus,
  type RetryOptions,
} from "@/lib/apify/client";
import { isRetryableError } from "@/lib/apify/retry";

const TOKEN = "apify_api_test_fake_token_1234567890";

interface FetchCall {
  url: string;
  init: RequestInit;
}

function fakeFetch(handler: (call: FetchCall, index: number) => Response | Promise<Response>) {
  const calls: FetchCall[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: FetchCall = { url: String(input), init: init ?? {} };
    calls.push(call);
    return handler(call, calls.length - 1);
  }) as unknown as typeof fetch;
  return { impl, calls };
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function header(call: FetchCall, name: string): string | null {
  return new Headers(call.init.headers as HeadersInit | undefined).get(name);
}

function makeClient(fetchImpl: typeof fetch, retry: RetryOptions = {}): RealApifyClient {
  return new RealApifyClient({
    baseUrl: "https://apify.test/v2",
    fetchImpl,
    timeoutMs: 1000,
    retry: {
      maxAttempts: 3,
      baseDelayMs: 0,
      maxDelayMs: 4000,
      sleep: async () => {},
      random: () => 1,
      ...retry,
    },
  });
}

describe("Apify retry helpers", () => {
  it("classifies retryable HTTP statuses", () => {
    for (const status of [408, 425, 429, 500, 501, 502, 503, 504, 599]) {
      expect(isRetryableStatus(status), `status ${status}`).toBe(true);
    }
    for (const status of [400, 401, 403, 404, 409, 422, 600, NaN]) {
      expect(isRetryableStatus(status), `status ${status}`).toBe(false);
    }
  });

  it("parses Retry-After seconds and HTTP dates", () => {
    expect(parseRetryAfter("2")).toBe(2000);
    expect(parseRetryAfter("0.5")).toBe(500);
    expect(parseRetryAfter(" 10 ")).toBe(10000);
    const now = Date.parse("2026-12-24T00:00:00.000Z");
    expect(parseRetryAfter("Thu, 24 Dec 2026 00:00:15 GMT", now)).toBe(15000);
    expect(parseRetryAfter("Thu, 24 Dec 2026 00:00:00 GMT", now)).toBe(0);
    expect(parseRetryAfter("not-a-date")).toBeNull();
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter("")).toBeNull();
  });

  it("computes exponential backoff with jitter and a ceiling", () => {
    expect(computeBackoffDelay(1, { baseDelayMs: 100, maxDelayMs: 350, random: () => 1 })).toBe(100);
    expect(computeBackoffDelay(2, { baseDelayMs: 100, maxDelayMs: 350, random: () => 1 })).toBe(200);
    expect(computeBackoffDelay(3, { baseDelayMs: 100, maxDelayMs: 350, random: () => 1 })).toBe(350);
    expect(computeBackoffDelay(4, { baseDelayMs: 100, maxDelayMs: 350, random: () => 1 })).toBe(350);
    expect(computeBackoffDelay(1, { baseDelayMs: 100, maxDelayMs: 350, random: () => 0 })).toBe(50);
    expect(computeBackoffDelay(1, { baseDelayMs: 0, maxDelayMs: 0 })).toBe(0);
  });

  it("detects retryable errors from Apify, timeout, network and status shapes", () => {
    expect(isRetryableError(new ApifyHttpError("429", { status: 429 }))).toBe(true);
    expect(isRetryableError(new ApifyHttpError("503", { status: 503 }))).toBe(true);
    expect(isRetryableError(new ApifyHttpError("400", { status: 400 }))).toBe(false);
    expect(isRetryableError(new ApifyTimeoutError("timeout"))).toBe(true);
    expect(isRetryableError(new ApifyNetworkError("network"))).toBe(true);
    const timeout = new Error("timed out");
    timeout.name = "TimeoutError";
    expect(isRetryableError(timeout)).toBe(true);
    expect(isRetryableError({ statusCode: 502 })).toBe(true);
    expect(isRetryableError({ code: "ECONNRESET" })).toBe(true);
    expect(isRetryableError(new Error("fetch failed"))).toBe(true);
    expect(isRetryableError(new Error("validation exploded"))).toBe(false);
    expect(isRetryableError("nope")).toBe(false);
  });

  it("retries transient failures and reports attempts and delays", async () => {
    const sleepSpy = vi.fn(async (_ms: number) => {});
    const retries: number[] = [];
    let calls = 0;
    const value = await withRetry(
      async (attempt) => {
        calls += 1;
        if (calls < 3) {
          throw new ApifyHttpError("busy", { status: 503 });
        }
        return { attempt };
      },
      {
        maxAttempts: 4,
        baseDelayMs: 100,
        maxDelayMs: 400,
        random: () => 1,
        sleep: sleepSpy,
        onRetry: (info) => retries.push(info.delayMs),
      },
    );
    expect(value).toEqual({ attempt: 3 });
    expect(calls).toBe(3);
    expect(retries).toEqual([100, 200]);
    expect(sleepSpy.mock.calls.map((c) => c[0])).toEqual([100, 200]);
  });

  it("throws immediately on non-retryable errors", async () => {
    const sleepSpy = vi.fn(async (_ms: number) => {});
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls += 1;
          throw new ApifyHttpError("bad token", { status: 401 });
        },
        { maxAttempts: 5, sleep: sleepSpy },
      ),
    ).rejects.toMatchObject({ name: "ApifyHttpError", status: 401 });
    expect(calls).toBe(1);
    expect(sleepSpy).not.toHaveBeenCalled();
  });

  it("honours Retry-After over computed backoff and exhausts max attempts", async () => {
    const sleepSpy = vi.fn(async (_ms: number) => {});
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls += 1;
          throw new ApifyHttpError("slow down", { status: 429, retryAfterMs: 1500 });
        },
        {
          maxAttempts: 2,
          baseDelayMs: 100,
          sleep: sleepSpy,
          retryAfterMs: (err) => (err instanceof ApifyHttpError ? err.retryAfterMs : null),
        },
      ),
    ).rejects.toMatchObject({ status: 429 });
    expect(calls).toBe(2);
    expect(sleepSpy.mock.calls.map((c) => c[0])).toEqual([1500]);
  });

  it("supports a custom retry predicate", async () => {
    let calls = 0;
    const result = await withRetry(
      async () => {
        calls += 1;
        if (calls === 1) throw new Error("custom-retry-me");
        return "ok";
      },
      {
        maxAttempts: 2,
        sleep: async () => {},
        retryOn: (err) => err instanceof Error && err.message === "custom-retry-me",
      },
    );
    expect(result).toBe("ok");
    expect(calls).toBe(2);
  });
});

describe("RealApifyClient with injected fetch", () => {
  it("validates token shape locally and tests a valid token with no token in the URL", async () => {
    const { impl, calls } = fakeFetch(() =>
      jsonResponse({ data: { username: "demo", plan: { name: "BRONZE" } } }),
    );
    const client = makeClient(impl);

    await expect(client.testConnection("short")).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining("too short"),
    });
    await expect(client.testConnection("not_apify_token_shape_123")).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining("must start with apify_api_"),
    });
    expect(calls).toHaveLength(0);

    const ok = await client.testConnection(TOKEN);
    expect(ok).toEqual({ ok: true, username: "demo", plan: "BRONZE" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://apify.test/v2/users/me");
    expect(calls[0].url).not.toContain(TOKEN);
    expect(calls[0].init.method).toBe("GET");
    expect(header(calls[0], "authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("reports rejected tokens and network failures from testConnection", async () => {
    const unauthorized = fakeFetch(() => new Response("unauthorized", { status: 401 }));
    const c1 = makeClient(unauthorized.impl);
    await expect(c1.testConnection(TOKEN)).resolves.toEqual({
      ok: false,
      error: "Apify rejected the token (HTTP 401)",
    });
    expect(unauthorized.calls).toHaveLength(1);

    const network = fakeFetch(() => {
      throw new TypeError("fetch failed");
    });
    const c2 = makeClient(network.impl);
    await expect(c2.testConnection(TOKEN)).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining("Could not reach Apify"),
    });
    expect(network.calls).toHaveLength(1);
  });

  it("starts an actor run with maxTotalChargeUsd as a query param and pure input body", async () => {
    const { impl, calls } = fakeFetch(() =>
      jsonResponse(
        {
          data: {
            id: "run-1",
            status: "RUNNING",
            defaultDatasetId: "ds-1",
            startedAt: "2026-12-24T00:00:00.000Z",
          },
        },
        201,
      ),
    );
    const client = makeClient(impl);
    const input = { scrape: "tweets", urls: ["https://x.com/a"], max_items: 100 };
    const run = await client.startActorRun({
      token: TOKEN,
      actor: "altimis/scweet",
      input,
      maxTotalChargeUsd: 2.5,
      build: "latest",
    });

    expect(run).toEqual({
      id: "run-1",
      status: "RUNNING",
      datasetId: "ds-1",
      usageTotalUsd: 0,
      startedAt: "2026-12-24T00:00:00.000Z",
    });
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0].url);
    expect(url.pathname).toBe("/v2/actors/altimis~scweet/runs");
    expect(url.searchParams.get("maxTotalChargeUsd")).toBe("2.5");
    expect(url.searchParams.get("build")).toBe("latest");
    expect(calls[0].init.method).toBe("POST");
    expect(header(calls[0], "authorization")).toBe(`Bearer ${TOKEN}`);
    expect(header(calls[0], "content-type")).toBe("application/json");
    expect(JSON.parse(String(calls[0].init.body))).toEqual(input);
  });

  it("rejects invalid maxTotalChargeUsd and missing actor before fetching", async () => {
    const { impl, calls } = fakeFetch(() => jsonResponse({ data: {} }));
    const client = makeClient(impl);
    await expect(
      client.startActorRun({ token: TOKEN, actor: "altimis/scweet", input: {}, maxTotalChargeUsd: -1 }),
    ).rejects.toThrow("maxTotalChargeUsd must be a non-negative number");
    await expect(
      client.startActorRun({ token: TOKEN, actor: " ", input: {}, maxTotalChargeUsd: 1 }),
    ).rejects.toThrow("Apify actor is required");
    expect(calls).toHaveLength(0);
  });

  it("retries 429 using Retry-After and 5xx using exponential backoff", async () => {
    const sleepSpy = vi.fn(async (_ms: number) => {});
    let attempt = 0;
    const { impl, calls } = fakeFetch(() => {
      attempt += 1;
      if (attempt === 1) {
        return jsonResponse({ error: { message: "rate limited" } }, 429, { "retry-after": "2" });
      }
      if (attempt === 2) {
        return jsonResponse({ error: { message: "bad gateway" } }, 502);
      }
      return jsonResponse({ data: { id: "run-2", status: "RUNNING", defaultDatasetId: "ds-2" } });
    });
    const client = makeClient(impl, {
      maxAttempts: 4,
      baseDelayMs: 50,
      maxDelayMs: 500,
      random: () => 1,
      sleep: sleepSpy,
    });
    const run = await client.startActorRun({
      token: TOKEN,
      actor: "xquik/x-tweet-scraper",
      input: { twitterHandles: ["nasa"] },
      maxTotalChargeUsd: 1,
    });
    expect(run.id).toBe("run-2");
    expect(calls).toHaveLength(3);
    expect(sleepSpy.mock.calls.map((c) => c[0])).toEqual([2000, 100]);
    expect(calls[0].url).toContain("/v2/actors/xquik~x-tweet-scraper/runs");
  });

  it("gives up after maxAttempts and includes HTTP status plus body snippet", async () => {
    const sleepSpy = vi.fn(async (_ms: number) => {});
    const { impl, calls } = fakeFetch(() => new Response("upstream unavailable", { status: 503 }));
    const client = makeClient(impl, {
      maxAttempts: 2,
      baseDelayMs: 10,
      sleep: sleepSpy,
      random: () => 1,
    });
    const error = await client
      .startActorRun({
        token: TOKEN,
        actor: "altimis/scweet",
        input: {},
        maxTotalChargeUsd: 1,
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApifyHttpError);
    expect(error).toMatchObject({
      status: 503,
      bodySnippet: "upstream unavailable",
    });
    expect((error as Error).message).toContain("HTTP 503");
    expect(calls).toHaveLength(2);
    expect(sleepSpy.mock.calls.map((c) => c[0])).toEqual([10]);
  });

  it("does not retry 4xx errors other than 408/429", async () => {
    const { impl, calls } = fakeFetch(() => new Response("bad input", { status: 400 }));
    const client = makeClient(impl, { maxAttempts: 5 });
    await expect(
      client.startActorRun({
        token: TOKEN,
        actor: "altimis/scweet",
        input: {},
        maxTotalChargeUsd: 1,
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(calls).toHaveLength(1);
  });

  it("retries timeouts and network failures, wrapping them in Apify errors", async () => {
    let call = 0;
    const { impl, calls } = fakeFetch(() => {
      call += 1;
      if (call === 1) {
        const timeout = new Error("The operation was aborted due to timeout");
        timeout.name = "TimeoutError";
        throw timeout;
      }
      if (call === 2) throw new TypeError("fetch failed");
      return jsonResponse({ data: { id: "run-3", status: "RUNNING", defaultDatasetId: "ds-3" } });
    });
    const sleepSpy = vi.fn(async (_ms: number) => {});
    const client = makeClient(impl, { maxAttempts: 3, baseDelayMs: 5, sleep: sleepSpy });
    const run = await client.startActorRun({
      token: TOKEN,
      actor: "altimis/scweet",
      input: {},
      maxTotalChargeUsd: 1,
    });
    expect(run.id).toBe("run-3");
    expect(calls).toHaveLength(3);
    expect(sleepSpy.mock.calls.map((c) => c[0])).toEqual([5, 10]);

    const alwaysTimeout = fakeFetch(() => {
      const timeout = new Error("timed out");
      timeout.name = "TimeoutError";
      throw timeout;
    });
    const c2 = makeClient(alwaysTimeout.impl, { maxAttempts: 2 });
    await expect(
      c2.startActorRun({ token: TOKEN, actor: "altimis/scweet", input: {}, maxTotalChargeUsd: 1 }),
    ).rejects.toBeInstanceOf(ApifyTimeoutError);
    expect(alwaysTimeout.calls).toHaveLength(2);

    const alwaysNetwork = fakeFetch(() => {
      throw new TypeError("fetch failed");
    });
    const c3 = makeClient(alwaysNetwork.impl, { maxAttempts: 1 });
    await expect(
      c3.startActorRun({ token: TOKEN, actor: "altimis/scweet", input: {}, maxTotalChargeUsd: 1 }),
    ).rejects.toBeInstanceOf(ApifyNetworkError);
  });

  it("polls run status, normalizes usage and retries transient getRun failures", async () => {
    let call = 0;
    const { impl, calls } = fakeFetch(() => {
      call += 1;
      if (call === 1) return new Response("gateway timeout", { status: 504 });
      return jsonResponse({
        data: {
          id: "run-9",
          status: "SUCCEEDED",
          defaultDatasetId: "ds-9",
          usageTotalUsd: { totalUsd: 0.42 },
          startedAt: "2026-12-24T00:00:00.000Z",
          finishedAt: "2026-12-24T00:01:00.000Z",
        },
      });
    });
    const client = makeClient(impl, { maxAttempts: 2, baseDelayMs: 1 });
    const run = await client.getRun("run-9", TOKEN);
    expect(run).toEqual({
      id: "run-9",
      status: "SUCCEEDED",
      datasetId: "ds-9",
      usageTotalUsd: 0.42,
      startedAt: "2026-12-24T00:00:00.000Z",
      finishedAt: "2026-12-24T00:01:00.000Z",
    });
    expect(calls).toHaveLength(2);
    expect(calls[1].url).toBe("https://apify.test/v2/actor-runs/run-9");
    expect(header(calls[1], "authorization")).toBe(`Bearer ${TOKEN}`);

    const { impl: impl2 } = fakeFetch(() =>
      jsonResponse({
        data: {
          id: "run-10",
          status: "FAILED",
          defaultDatasetId: "ds-10",
          usageTotalUsd: 0.07,
          statusMessage: "Actor failed: invalid input",
        },
      }),
    );
    const failed = await makeClient(impl2).getRun("run-10", TOKEN);
    expect(failed).toMatchObject({
      status: "FAILED",
      usageTotalUsd: 0.07,
      error: "Actor failed: invalid input",
    });
  });

  it("fetches dataset items and filters non-object rows", async () => {
    const { impl, calls } = fakeFetch(() =>
      jsonResponse({ data: [{ id: "1" }, { id: "2" }, "junk", null, ["nested"]] }),
    );
    const client = makeClient(impl);
    const items = await client.fetchDatasetItems("ds-1", TOKEN);
    expect(items).toEqual([{ id: "1" }, { id: "2" }]);
    expect(calls[0].url).toBe("https://apify.test/v2/datasets/ds-1/items");
    expect(calls[0].init.method).toBe("GET");
    expect(header(calls[0], "authorization")).toBe(`Bearer ${TOKEN}`);

    const rawArray = fakeFetch(() => jsonResponse([{ id: "raw-1" }]));
    await expect(makeClient(rawArray.impl).fetchDatasetItems("ds-2", TOKEN)).resolves.toEqual([
      { id: "raw-1" },
    ]);

    const notArray = fakeFetch(() => jsonResponse({ data: { unexpected: true } }));
    await expect(makeClient(notArray.impl).fetchDatasetItems("ds-3", TOKEN)).resolves.toEqual([]);
  });
});

describe("waitForRun polling helper", () => {
  function scriptedClient(statuses: ApifyRunStatus[]): ApifyClient & { calls: number } {
    const client = {
      mode: "demo" as const,
      calls: 0,
      async testConnection() {
        return { ok: true };
      },
      async startActorRun() {
        return statuses[0];
      },
      async getRun() {
        const status = statuses[Math.min(client.calls, statuses.length - 1)];
        client.calls += 1;
        return status;
      },
      async fetchDatasetItems() {
        return [];
      },
    };
    return client;
  }

  it("recognizes terminal run statuses", () => {
    for (const status of ["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT"] as const) {
      expect(isTerminalRunStatus(status)).toBe(true);
    }
    for (const status of ["READY", "RUNNING"] as const) {
      expect(isTerminalRunStatus(status)).toBe(false);
    }
  });

  it("polls with bounded backoff until terminal and sleeps between polls", async () => {
    const client = scriptedClient([
      { id: "r1", status: "RUNNING" },
      { id: "r1", status: "RUNNING" },
      { id: "r1", status: "SUCCEEDED", usageTotalUsd: 0.02, datasetId: "ds-1" },
    ]);
    const sleeps: number[] = [];
    let nowMs = 0;
    const result = await waitForRun(client, "r1", TOKEN, {
      timeoutMs: 10_000,
      initialDelayMs: 10,
      maxDelayMs: 15,
      sleep: async (ms) => {
        sleeps.push(ms);
        nowMs += ms;
      },
      now: () => nowMs,
    });
    expect(result).toMatchObject({ status: "SUCCEEDED", usageTotalUsd: 0.02 });
    expect(client.calls).toBe(3);
    expect(sleeps).toEqual([10, 15]);
  });

  it("throws ApifyTimeoutError when the deadline passes and caps polls", async () => {
    const client = scriptedClient([{ id: "r2", status: "RUNNING" }]);
    let nowMs = 0;
    const sleeps: number[] = [];
    await expect(
      waitForRun(client, "r2", TOKEN, {
        timeoutMs: 50,
        initialDelayMs: 20,
        maxDelayMs: 40,
        sleep: async (ms) => {
          sleeps.push(ms);
          nowMs += ms;
        },
        now: () => nowMs,
      }),
    ).rejects.toBeInstanceOf(ApifyTimeoutError);
    expect(sleeps).toEqual([20, 30]);

    const capped = scriptedClient([{ id: "r3", status: "RUNNING" }]);
    await expect(
      waitForRun(capped, "r3", TOKEN, {
        timeoutMs: 10_000,
        initialDelayMs: 0,
        maxPolls: 2,
        sleep: async () => {},
        now: () => 0,
      }),
    ).rejects.toThrow("Gave up waiting");
    expect(capped.calls).toBe(2);
  });
});

describe("MockApifyClient (demo fixtures, no network)", () => {
  it("runs demo actors, transitions status and serves built-in fixtures by platform", async () => {
    const mock = new MockApifyClient();
    const run = await mock.startActorRun({
      token: "apify_api_demo_local",
      actor: "altimis/scweet",
      input: { urls: ["https://x.com/openeden_demo"], max_items: 100 },
      maxTotalChargeUsd: 5,
    });
    expect(run.status).toBe("RUNNING");
    expect(run.datasetId).toBe("demo-ds-1");
    expect(run.usageTotalUsd).toBe(0);
    expect(run.startedAt).toBeTruthy();
    expect(mock.getStartParams(run.id)).toMatchObject({
      actor: "altimis/scweet",
      maxTotalChargeUsd: 5,
      input: { urls: ["https://x.com/openeden_demo"], max_items: 100 },
    });

    const running = await mock.getRun(run.id);
    expect(running.status).toBe("SUCCEEDED");
    expect(running.usageTotalUsd).toBe(0.02);
    expect(running.finishedAt).toBeTruthy();

    const items = await mock.fetchDatasetItems(run.datasetId ?? "");
    expect(items).toHaveLength(2);
    expect(items[0].id).toBe("9000000000000000001");
    expect(items[0].handle).toBe("openeden_demo");

    const linkedin = await mock.startActorRun({
      token: "apify_api_demo_local",
      actor: "harvestapi/linkedin-profile-posts",
      input: { targetUrls: ["https://www.linkedin.com/in/openeden-demo/"], maxPosts: 20 },
      maxTotalChargeUsd: 2,
    });
    await mock.getRun(linkedin.id);
    const linkedinItems = await mock.fetchDatasetItems(linkedin.datasetId ?? "");
    expect(linkedinItems[0].id).toBe("9000000000000000101");
    expect(linkedin.id).toBe("demo-run-2");
  });

  it("supports fixtures per actor/platform/default and custom usage, polling and clock", async () => {
    const fixedNow = new Date("2026-12-24T01:00:00.000Z");
    const mock = new MockApifyClient({
      fixtures: {
        "harvestapi/linkedin-profile-posts": [
          { id: "li-fixture-1", content: "hello", author: { publicIdentifier: "a" } },
        ],
        instagram: [{ id: "ig-fixture-1" }],
        default: [{ id: "fallback-fixture-1" }],
      },
      usageTotalUsd: 0.37,
      pollsBeforeComplete: 2,
      now: () => fixedNow,
    });
    const linkedin = await mock.startActorRun({
      token: "token",
      actor: "harvestapi/linkedin-profile-posts",
      input: { targetUrls: ["https://www.linkedin.com/in/a/"] },
      maxTotalChargeUsd: 5,
    });
    const firstPoll = await mock.getRun(linkedin.id);
    expect(firstPoll.status).toBe("RUNNING");
    expect(firstPoll.usageTotalUsd).toBe(0);
    const secondPoll = await mock.getRun(linkedin.id);
    expect(secondPoll.status).toBe("SUCCEEDED");
    expect(secondPoll.usageTotalUsd).toBe(0.37);
    expect(secondPoll.finishedAt).toBe("2026-12-24T01:00:00.000Z");
    expect(secondPoll.startedAt).toBe("2026-12-24T01:00:00.000Z");
    expect(await mock.fetchDatasetItems(linkedin.datasetId ?? "")).toEqual([
      { id: "li-fixture-1", content: "hello", author: { publicIdentifier: "a" } },
    ]);

    const instagram = await mock.startActorRun({
      token: "token",
      actor: "sones/instagram-posts-scraper-lowcost",
      input: { usernames: ["a"] },
      maxTotalChargeUsd: 5,
    });
    await mock.getRun(instagram.id);
    await mock.getRun(instagram.id);
    expect(await mock.fetchDatasetItems(instagram.datasetId ?? "")).toEqual([{ id: "ig-fixture-1" }]);

    const unknownActor = await mock.startActorRun({
      token: "token",
      actor: "someone/unmapped-actor",
      input: {},
      maxTotalChargeUsd: 5,
    });
    await mock.getRun(unknownActor.id);
    await mock.getRun(unknownActor.id);
    expect(await mock.fetchDatasetItems(unknownActor.datasetId ?? "")).toEqual([
      { id: "fallback-fixture-1" },
    ]);
  });

  it("uses items option, caps usage by maxTotalChargeUsd and supports failed runs", async () => {
    const mock = new MockApifyClient({
      items: [{ id: "custom-1" }],
      usageTotalUsd: 0.25,
      pollsBeforeComplete: 0,
      now: () => new Date("2026-12-24T02:00:00.000Z"),
    });
    const capped = await mock.startActorRun({
      token: "token",
      actor: "some/unknown",
      input: {},
      maxTotalChargeUsd: 0.1,
    });
    expect(capped.status).toBe("SUCCEEDED");
    expect(capped.usageTotalUsd).toBe(0.1);
    expect(capped.finishedAt).toBe("2026-12-24T02:00:00.000Z");
    expect(await mock.fetchDatasetItems(capped.datasetId ?? "")).toEqual([{ id: "custom-1" }]);

    await expect(
      mock.startActorRun({ token: "t", actor: "altimis/scweet", input: {}, maxTotalChargeUsd: -5 }),
    ).rejects.toThrow("maxTotalChargeUsd must be a non-negative number");

    const failedMock = new MockApifyClient({
      finalStatus: "FAILED",
      errorMessage: "actor crashed",
    });
    expect(failedMock.mode).toBe("demo");
    const startedFailed = await failedMock.startActorRun({
      token: "token",
      actor: "altimis/scweet",
      input: {},
      maxTotalChargeUsd: 1,
    });
    expect(startedFailed.status).toBe("RUNNING");
    const failedRun = await failedMock.getRun(startedFailed.id);
    expect(failedRun.status).toBe("FAILED");
    expect(failedRun.error).toBe("actor crashed");
    expect(failedRun.usageTotalUsd).toBe(0.02);
  });

  it("returns empty datasets for unknown ids, rejects unknown runs and validates tokens", async () => {
    const mock = new MockApifyClient();
    await expect(mock.testConnection("apify_api_demo_anything")).resolves.toMatchObject({
      ok: true,
      username: "openeden-demo",
      plan: expect.stringContaining("DEMO"),
    });
    await expect(mock.testConnection("short")).resolves.toMatchObject({ ok: false });
    await expect(mock.testConnection(TOKEN)).resolves.toMatchObject({
      ok: true,
      plan: expect.stringContaining("DEMO"),
    });
    await expect(mock.getRun("missing")).rejects.toThrow("Unknown demo run missing");
    expect(await mock.fetchDatasetItems("missing-ds")).toEqual([]);
    expect(mock.getStartParams("missing")).toBeUndefined();
  });
});

describe("getApifyClient factory", () => {
  it("returns demo clients for demo mode or demo tokens and real clients otherwise", async () => {
    const demo = getApifyClient({ demoMode: true, items: [{ id: "demo-item" }] });
    expect(demo.mode).toBe("demo");
    const run = await demo.startActorRun({
      token: "apify_api_demo_local",
      actor: "altimis/scweet",
      input: {},
      maxTotalChargeUsd: 1,
    });
    await demo.getRun(run.id, "apify_api_demo_local");
    expect(await demo.fetchDatasetItems(run.datasetId ?? "", "apify_api_demo_local")).toEqual([
      { id: "demo-item" },
    ]);

    const demoToken = getApifyClient({ token: "apify_api_demo_local" });
    expect(demoToken.mode).toBe("demo");

    const { impl } = fakeFetch(() => jsonResponse({ data: { username: "real", plan: "FREE" } }));
    const real = getApifyClient({ token: TOKEN, fetchImpl: impl });
    expect(real.mode).toBe("real");
    await expect(real.testConnection(TOKEN)).resolves.toEqual({
      ok: true,
      username: "real",
      plan: "FREE",
    });
  });
});
