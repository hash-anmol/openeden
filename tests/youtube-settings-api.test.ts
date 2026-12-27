import { beforeEach, describe, expect, it, vi } from "vitest";

type FakeCtx = {
  user: { id: string; name: string; email: string; role: string };
  workspace: { id: string; name: string; slug: string; onboardingComplete: boolean; settings: Record<string, unknown> };
  instance: Record<string, unknown>;
};

const state = vi.hoisted(() => ({
  ctx: null as FakeCtx | null,
  getPublic: vi.fn(),
  save: vi.fn(),
}));

vi.mock("@/server/auth/helpers", () => ({
  getActiveContext: async () => state.ctx,
  requireActiveContext: async () => state.ctx,
}));

vi.mock("@/server/youtube/settings", () => ({
  getPublicYouTubeSettings: (...args: unknown[]) => state.getPublic(...args),
  saveYouTubeSettings: (...args: unknown[]) => state.save(...args),
}));

import { GET, PATCH } from "@/app/api/settings/youtube/route";

function ctx(): FakeCtx {
  return {
    user: { id: "usr-admin", name: "Admin", email: "admin@openeden.local", role: "admin" },
    workspace: { id: "ws-settings", name: "Settings", slug: "settings", onboardingComplete: true, settings: {} },
    instance: {},
  };
}

const youtube = {
  strategy: "auto",
  activeStrategy: "RSS + Apify stats",
  strategyNote: "RSS first",
  hasApiKey: false,
  maskedKey: "••••••••",
  last4: null,
  status: "unset",
  testedAt: null,
  transcriptActor: "streamers/youtube-scraper",
  transcriptCostCapUsd: 0.05,
  pricingNote: "Estimate",
};

beforeEach(() => {
  state.ctx = null;
  state.getPublic.mockReset();
  state.save.mockReset();
});

describe("/api/settings/youtube", () => {
  it("returns 401 for unauthenticated GET and PATCH", async () => {
    const get = await GET();
    expect(get.status).toBe(401);
    const patch = await PATCH(
      new Request("http://localhost/api/settings/youtube", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: "AIza-test-key-123" }),
      }),
    );
    expect(patch.status).toBe(401);
    expect(state.getPublic).not.toHaveBeenCalled();
    expect(state.save).not.toHaveBeenCalled();
  });

  it("returns the public YouTube settings and passes validated patches to the service", async () => {
    state.ctx = ctx();
    state.getPublic.mockResolvedValue(youtube);
    const get = await GET();
    expect(get.status).toBe(200);
    await expect(get.json()).resolves.toEqual({ ok: true, youtube });
    expect(state.getPublic).toHaveBeenCalledWith("ws-settings");

    state.save.mockResolvedValue({ ...youtube, hasApiKey: true, activeStrategy: "RSS + YouTube API" });
    const patch = await PATCH(
      new Request("http://localhost/api/settings/youtube", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiKey: "AIza-test-key-123",
          strategy: "rss_api",
          transcriptActor: "streamers/youtube-scraper",
          transcriptCostCapUsd: 0.1,
        }),
      }),
    );
    expect(patch.status).toBe(200);
    await expect(patch.json()).resolves.toMatchObject({ ok: true, youtube: { hasApiKey: true } });
    expect(state.save).toHaveBeenCalledWith({
      workspaceId: "ws-settings",
      apiKey: "AIza-test-key-123",
      strategy: "rss_api",
      transcriptActor: "streamers/youtube-scraper",
      transcriptCostCapUsd: 0.1,
    });

    const clear = await PATCH(
      new Request("http://localhost/api/settings/youtube", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: null }),
      }),
    );
    expect(clear.status).toBe(200);
    expect(state.save).toHaveBeenLastCalledWith({
      workspaceId: "ws-settings",
      apiKey: null,
      strategy: undefined,
      transcriptActor: undefined,
      transcriptCostCapUsd: undefined,
    });
  });

  it("rejects empty, malformed and unknown fields with 400", async () => {
    state.ctx = ctx();
    const empty = await PATCH(
      new Request("http://localhost/api/settings/youtube", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
    );
    expect(empty.status).toBe(400);

    const unknown = await PATCH(
      new Request("http://localhost/api/settings/youtube", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bogus: true }),
      }),
    );
    expect(unknown.status).toBe(400);

    const badStrategy = await PATCH(
      new Request("http://localhost/api/settings/youtube", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ strategy: "nope" }),
      }),
    );
    expect(badStrategy.status).toBe(400);
    expect(state.save).not.toHaveBeenCalled();
  });
});
