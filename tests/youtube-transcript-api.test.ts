import { beforeEach, describe, expect, it, vi } from "vitest";

type FakeCtx = {
  user: { id: string; name: string; email: string; role: string };
  workspace: {
    id: string;
    name: string;
    slug: string;
    onboardingComplete: boolean;
    settings: Record<string, unknown>;
  };
  instance: Record<string, unknown>;
};

const state = vi.hoisted(() => ({
  ctx: null as FakeCtx | null,
  fetchPostTranscript: vi.fn(),
  readCachedPostTranscript: vi.fn(),
}));

vi.mock("@/server/auth/helpers", () => ({
  getActiveContext: async () => state.ctx,
  requireActiveContext: async () => state.ctx,
}));

vi.mock("@/server/youtube/transcripts", () => {
  class TranscriptServiceError extends Error {
    readonly code: string;
    readonly status: number;
    constructor(code: string, message: string, status = 400) {
      super(message);
      this.name = "TranscriptServiceError";
      this.code = code;
      this.status = status;
    }
  }
  return {
    TranscriptServiceError,
    fetchPostTranscript: (...args: unknown[]) => state.fetchPostTranscript(...args),
    readCachedPostTranscript: (...args: unknown[]) => state.readCachedPostTranscript(...args),
  };
});

import { POST as postTranscript, GET as getTranscript } from "@/app/api/posts/[id]/transcript/route";
import { TranscriptServiceError } from "@/server/youtube/transcripts";
import { BudgetCapError } from "@/server/scraping/errors";

function ctx(workspaceId: string): FakeCtx {
  return {
    user: { id: "usr-admin", name: "Admin", email: "admin@openeden.local", role: "admin" },
    workspace: {
      id: workspaceId,
      name: "Workspace",
      slug: workspaceId,
      onboardingComplete: true,
      settings: {},
    },
    instance: {},
  };
}

function params(id: string) {
  return { params: Promise.resolve({ id }) };
}

const sampleTranscript = {
  postId: "post-1",
  source: "youtube_captions",
  language: "en",
  fullText: "Hello world",
  segments: [{ startMs: 0, durationMs: 1200, text: "Hello world" }],
  fetchedAt: "2026-12-24T00:00:00.000Z",
  costUsd: 0,
  error: null,
};

beforeEach(() => {
  state.ctx = null;
  state.fetchPostTranscript.mockReset();
  state.readCachedPostTranscript.mockReset();
});

describe("POST/GET /api/posts/[id]/transcript auth and workspace scoping", () => {
  it("returns 401 JSON for unauthenticated requests and never calls the service", async () => {
    state.ctx = null;
    const post = await postTranscript(
      new Request("http://localhost/api/posts/post-1/transcript", { method: "POST" }),
      params("post-1"),
    );
    expect(post.status).toBe(401);
    await expect(post.json()).resolves.toEqual({ error: "Unauthorized" });

    const get = await getTranscript(
      new Request("http://localhost/api/posts/post-1/transcript"),
      params("post-1"),
    );
    expect(get.status).toBe(401);
    await expect(get.json()).resolves.toEqual({ error: "Unauthorized" });
    expect(state.fetchPostTranscript).not.toHaveBeenCalled();
    expect(state.readCachedPostTranscript).not.toHaveBeenCalled();
  });

  it("scopes POST and GET to the authenticated workspace context, ignoring request bodies", async () => {
    state.ctx = ctx("ws-alpha");
    state.fetchPostTranscript.mockResolvedValue({
      transcript: sampleTranscript,
      cached: false,
      demo: true,
    });
    const post = await postTranscript(
      new Request("http://localhost/api/posts/post-1/transcript", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: "ws-evil", postId: "other" }),
      }),
      params("post-1"),
    );
    expect(post.status).toBe(200);
    await expect(post.json()).resolves.toEqual({
      transcript: sampleTranscript,
      cached: false,
      demo: true,
    });
    expect(state.fetchPostTranscript).toHaveBeenCalledTimes(1);
    expect(state.fetchPostTranscript).toHaveBeenCalledWith({
      workspaceId: "ws-alpha",
      postId: "post-1",
    });

    state.ctx = ctx("ws-beta");
    state.readCachedPostTranscript.mockResolvedValue(sampleTranscript);
    const get = await getTranscript(
      new Request("http://localhost/api/posts/post-1/transcript"),
      params("post-1"),
    );
    expect(get.status).toBe(200);
    await expect(get.json()).resolves.toEqual({
      transcript: sampleTranscript,
      cached: true,
      demo: false,
    });
    expect(state.readCachedPostTranscript).toHaveBeenCalledTimes(1);
    expect(state.readCachedPostTranscript).toHaveBeenCalledWith({
      workspaceId: "ws-beta",
      postId: "post-1",
    });
  });

  it("returns 404 for missing cached transcript without triggering a fetch", async () => {
    state.ctx = ctx("ws-alpha");
    state.readCachedPostTranscript.mockResolvedValue(null);
    const get = await getTranscript(
      new Request("http://localhost/api/posts/post-1/transcript"),
      params("post-1"),
    );
    expect(get.status).toBe(404);
    await expect(get.json()).resolves.toMatchObject({ code: "TRANSCRIPT_NOT_FOUND" });
    expect(state.fetchPostTranscript).not.toHaveBeenCalled();
  });

  it("maps budget, validation, not-found and upstream errors to clean JSON responses", async () => {
    state.ctx = ctx("ws-alpha");
    state.fetchPostTranscript.mockRejectedValueOnce(new BudgetCapError(0.02, 0.02, 0.05));
    const budget = await postTranscript(
      new Request("http://localhost/api/posts/post-1/transcript", { method: "POST" }),
      params("post-1"),
    );
    expect(budget.status).toBe(402);
    await expect(budget.json()).resolves.toMatchObject({
      code: "BUDGET_CAP",
      usedUsd: 0.02,
      capUsd: 0.02,
      requestedUsd: 0.05,
    });

    state.fetchPostTranscript.mockRejectedValueOnce(
      new TranscriptServiceError("APIFY_NOT_CONFIGURED", "No Apify key connected.", 400),
    );
    const notConfigured = await postTranscript(
      new Request("http://localhost/api/posts/post-1/transcript", { method: "POST" }),
      params("post-1"),
    );
    expect(notConfigured.status).toBe(400);
    await expect(notConfigured.json()).resolves.toEqual({
      error: "No Apify key connected.",
      code: "APIFY_NOT_CONFIGURED",
    });

    state.fetchPostTranscript.mockRejectedValueOnce(
      new TranscriptServiceError("POST_NOT_FOUND", "Post not found.", 404),
    );
    const missing = await postTranscript(
      new Request("http://localhost/api/posts/nope/transcript", { method: "POST" }),
      params("nope"),
    );
    expect(missing.status).toBe(404);
    await expect(missing.json()).resolves.toEqual({ error: "Post not found.", code: "POST_NOT_FOUND" });
  });

  it("rejects a blank post id before calling the service", async () => {
    state.ctx = ctx("ws-alpha");
    const response = await postTranscript(
      new Request("http://localhost/api/posts/%20/transcript", { method: "POST" }),
      params("   "),
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ code: "VALIDATION" });
    expect(state.fetchPostTranscript).not.toHaveBeenCalled();
  });
});
