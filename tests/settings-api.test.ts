import { afterEach, describe, expect, it, vi } from "vitest";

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

const auth = vi.hoisted(() => ({ ctx: null as FakeCtx | null }));

vi.mock("@/server/auth/helpers", () => ({
  getActiveContext: async () => auth.ctx,
  requireActiveContext: async () => auth.ctx,
}));

import { GET as getSettings, PATCH as patchSettings } from "@/app/api/settings/route";
import { PATCH as patchActors } from "@/app/api/settings/actors/route";
import { POST as testApify } from "@/app/api/settings/apify/test/route";
import { POST as saveApify } from "@/app/api/settings/apify/connection/route";
import { GET as getLibrary, PATCH as patchLibrary } from "@/app/api/settings/library/route";

function demoCtx(): FakeCtx {
  return {
    user: {
      id: "usr-seed-admin",
      name: "Anmol",
      email: "admin@openeden.local",
      role: "admin",
    },
    workspace: {
      id: "ws-demo",
      name: "Anmol's GTM Lab",
      slug: "anmol-gtm-lab",
      onboardingComplete: true,
      settings: {},
    },
    instance: {},
  };
}

function jsonRequest(url: string, method: string, body: unknown): Request {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

afterEach(() => {
  auth.ctx = null;
});

describe("settings API routes", () => {
  it("returns 401 JSON for all unauthenticated requests", async () => {
    auth.ctx = null;
    const responses = await Promise.all([
      getSettings(),
      patchSettings(jsonRequest("http://localhost/api/settings", "PATCH", { dailyTime: "07:00" })),
      patchActors(
        jsonRequest("http://localhost/api/settings/actors", "PATCH", {
          platform: "x",
          enabled: false,
        }),
      ),
      testApify(jsonRequest("http://localhost/api/settings/apify/test", "POST", {})),
      saveApify(
        jsonRequest("http://localhost/api/settings/apify/connection", "POST", {
          budgetCapUsd: 10,
        }),
      ),
      getLibrary(),
      patchLibrary(
        jsonRequest("http://localhost/api/settings/library", "PATCH", { contributorOptIn: true }),
      ),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toEqual({ error: "Unauthorized" });
    }
  });

  it("rejects malformed and out-of-shape bodies with 400 JSON", async () => {
    auth.ctx = demoCtx();

    const badJson = await patchSettings(
      new Request("http://localhost/api/settings", { method: "PATCH", body: "{" }),
    );
    expect(badJson.status).toBe(400);
    await expect(badJson.json()).resolves.toMatchObject({ code: "INVALID_JSON" });

    const emptyPatch = await patchSettings(
      jsonRequest("http://localhost/api/settings", "PATCH", {}),
    );
    expect(emptyPatch.status).toBe(400);

    const wrongTimeType = await patchSettings(
      jsonRequest("http://localhost/api/settings", "PATCH", { dailyTime: 6 }),
    );
    expect(wrongTimeType.status).toBe(400);

    const unknownField = await patchSettings(
      jsonRequest("http://localhost/api/settings", "PATCH", { bogus: true }),
    );
    expect(unknownField.status).toBe(400);

    const unknownRule = await patchSettings(
      jsonRequest("http://localhost/api/settings", "PATCH", { outlierRules: { bogus: 1 } }),
    );
    expect(unknownRule.status).toBe(400);

    const unknownPlatform = await patchActors(
      jsonRequest("http://localhost/api/settings/actors", "PATCH", {
        platform: "myspace",
        enabled: true,
      }),
    );
    expect(unknownPlatform.status).toBe(400);

    const emptyActors = await patchActors(
      jsonRequest("http://localhost/api/settings/actors", "PATCH", {}),
    );
    expect(emptyActors.status).toBe(400);

    const badTokenType = await testApify(
      jsonRequest("http://localhost/api/settings/apify/test", "POST", { token: 123 }),
    );
    expect(badTokenType.status).toBe(400);

    const emptyConnection = await saveApify(
      jsonRequest("http://localhost/api/settings/apify/connection", "POST", {}),
    );
    expect(emptyConnection.status).toBe(400);

    const badCapType = await saveApify(
      jsonRequest("http://localhost/api/settings/apify/connection", "POST", { budgetCapUsd: "5" }),
    );
    expect(badCapType.status).toBe(400);

    const badLibrary = await patchLibrary(
      jsonRequest("http://localhost/api/settings/library", "PATCH", { contributorOptIn: "yes" }),
    );
    expect(badLibrary.status).toBe(400);
  });

  it("tests demo tokens without network access and never echoes the token or ciphertext", async () => {
    auth.ctx = demoCtx();
    const token = "apify_api_demo_route_123456";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("network should not be called"));
    try {
      const response = await testApify(
        jsonRequest("http://localhost/api/settings/apify/test", "POST", { token }),
      );
      expect(response.status).toBe(200);
      const data = (await response.json()) as Record<string, unknown>;
      expect(data.ok).toBe(true);
      expect(data.demo).toBe(true);
      expect(fetchSpy).not.toHaveBeenCalled();
      const serialized = JSON.stringify(data);
      expect(serialized).not.toContain(token);
      expect(serialized).not.toContain("secretCiphertext");
      expect(serialized).not.toContain("secret_ciphertext");
      expect(serialized).not.toContain("ciphertext");
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
