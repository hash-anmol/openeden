import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { Client } from "pg";
import { env } from "@/lib/env";
import { pool } from "@/lib/db";
import { decryptSecret } from "@/lib/crypto";
import {
  DEFAULT_YOUTUBE_TRANSCRIPT_ACTOR,
  DEFAULT_YOUTUBE_TRANSCRIPT_COST_CAP_USD,
  resolveActiveYouTubeStrategy,
} from "@/lib/youtube/config";
import { SettingsValidationError } from "@/server/settings/rules";
import {
  YOUTUBE_PROVIDER,
  getPublicYouTubeSettings,
  getYouTubeRuntimeConfig,
  saveYouTubeSettings,
} from "@/server/youtube/settings";

let dbAvailable = false;
const probe = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 1500 });
try {
  await probe.connect();
  await probe.query("select youtube_strategy from workspace_settings limit 0");
  await probe.query("select 1 from provider_connections limit 0");
  dbAvailable = true;
} catch {
  dbAvailable = false;
} finally {
  await probe.end().catch(() => {});
}

const suffix = randomUUID().slice(0, 8);
const workspaceId = `ws-yt-settings-${suffix}`;
const userId = `usr-yt-settings-${suffix}`;

async function cleanup() {
  await pool.query("delete from provider_connections where workspace_id = $1", [workspaceId]);
  await pool.query("delete from workspace_settings where workspace_id = $1", [workspaceId]);
  await pool.query("delete from workspace_members where workspace_id = $1", [workspaceId]);
  await pool.query("delete from workspaces where id = $1", [workspaceId]);
  await pool.query("delete from users where id = $1", [userId]);
}

describe("YouTube Tier 1 strategy resolution", () => {
  it("resolves RSS + YouTube API, RSS + Apify stats and Apify only", () => {
    expect(
      resolveActiveYouTubeStrategy({
        configured: "auto",
        hasYouTubeApiKey: true,
        hasApifyKey: false,
      }),
    ).toBe("RSS + YouTube API");
    expect(
      resolveActiveYouTubeStrategy({
        configured: "auto",
        hasYouTubeApiKey: false,
        hasApifyKey: true,
      }),
    ).toBe("RSS + Apify stats");
    expect(
      resolveActiveYouTubeStrategy({
        configured: "apify_only",
        hasYouTubeApiKey: true,
        hasApifyKey: true,
      }),
    ).toBe("Apify only");
    expect(
      resolveActiveYouTubeStrategy({
        configured: "auto",
        hasYouTubeApiKey: false,
        hasApifyKey: false,
      }),
    ).toBe("Apify only");
    expect(
      resolveActiveYouTubeStrategy({
        configured: "rss_apify",
        hasYouTubeApiKey: true,
        hasApifyKey: true,
      }),
    ).toBe("RSS + Apify stats");
    expect(
      resolveActiveYouTubeStrategy({
        configured: "rss_api",
        hasYouTubeApiKey: false,
        hasApifyKey: true,
      }),
    ).toBe("RSS + Apify stats");
  });
});

describe.skipIf(!dbAvailable)("YouTube settings persistence and encrypted API key", () => {
  afterEach(async () => {
    await cleanup();
  });

  it("saves, masks, encrypts and clears the optional YouTube Data API v3 key", async () => {
    await pool.query(
      `insert into users (id, name, email, email_verified, role, created_at, updated_at)
       values ($1, 'YT Settings', $2, true, 'admin', now(), now())`,
      [userId, `yt-settings-${suffix}@openeden.test`],
    );
    await pool.query(
      `insert into workspaces (id, name, slug, owner_id, onboarding_complete, created_at, updated_at)
       values ($1, 'YT Settings', $2, $3, true, now(), now())`,
      [workspaceId, `ws-yt-settings-${suffix}`, userId],
    );
    await pool.query(
      `insert into workspace_settings (workspace_id, created_at, updated_at)
       values ($1, now(), now())`,
      [workspaceId],
    );

    const initial = await getPublicYouTubeSettings(workspaceId);
    expect(initial).toMatchObject({
      hasApiKey: false,
      last4: null,
      status: "unset",
      transcriptActor: DEFAULT_YOUTUBE_TRANSCRIPT_ACTOR,
      transcriptCostCapUsd: DEFAULT_YOUTUBE_TRANSCRIPT_COST_CAP_USD,
    });
    expect(initial.activeStrategy).not.toBe("RSS + YouTube API");
    expect(initial.pricingNote).toMatch(/estimate/i);

    const apiKey = `AIza-test-youtube-key-${suffix}-1234567890`;
    const saved = await saveYouTubeSettings({
      workspaceId,
      apiKey,
      strategy: "auto",
    });
    expect(saved.hasApiKey).toBe(true);
    expect(saved.last4).toBe(apiKey.slice(-4));
    expect(saved.maskedKey).toContain(apiKey.slice(-4));
    expect(saved.activeStrategy).toBe("RSS + YouTube API");
    expect(JSON.stringify(saved)).not.toContain(apiKey);

    const conn = await pool.query(
      `select id, provider, secret_ciphertext, last4, status
         from provider_connections
        where workspace_id = $1 and provider = $2`,
      [workspaceId, YOUTUBE_PROVIDER],
    );
    expect(conn.rows).toHaveLength(1);
    expect(conn.rows[0].provider).toBe(YOUTUBE_PROVIDER);
    expect(conn.rows[0].secret_ciphertext).toBeTruthy();
    expect(conn.rows[0].secret_ciphertext).not.toContain(apiKey);
    expect(
      decryptSecret(String(conn.rows[0].secret_ciphertext), {
        workspaceId,
        connectionId: String(conn.rows[0].id),
        provider: YOUTUBE_PROVIDER,
        masterKey: env.OPENEDEN_MASTER_KEY,
      }),
    ).toBe(apiKey);
    const runtime = await getYouTubeRuntimeConfig(workspaceId);
    expect(runtime.apiKey).toBe(apiKey);
    expect(runtime.hasApiKey).toBe(true);

    const configured = await saveYouTubeSettings({
      workspaceId,
      strategy: "rss_api",
      transcriptActor: "apidojo/youtube-scraper",
      transcriptCostCapUsd: 0.12,
    });
    expect(configured.strategy).toBe("rss_api");
    expect(configured.transcriptActor).toBe("apidojo/youtube-scraper");
    expect(configured.transcriptCostCapUsd).toBeCloseTo(0.12, 4);

    const cleared = await saveYouTubeSettings({ workspaceId, apiKey: null });
    expect(cleared.hasApiKey).toBe(false);
    expect(cleared.last4).toBeNull();
    expect(cleared.status).toBe("unset");
    expect(cleared.activeStrategy).not.toBe("RSS + YouTube API");
    const afterClear = await pool.query(
      "select secret_ciphertext, last4 from provider_connections where workspace_id = $1 and provider = $2",
      [workspaceId, YOUTUBE_PROVIDER],
    );
    expect(afterClear.rows[0].secret_ciphertext).toBeNull();
    expect(afterClear.rows[0].last4).toBeNull();
    expect((await getYouTubeRuntimeConfig(workspaceId)).apiKey).toBeNull();

    await expect(
      saveYouTubeSettings({ workspaceId, apiKey: "short" }),
    ).rejects.toBeInstanceOf(SettingsValidationError);
    await expect(
      saveYouTubeSettings({ workspaceId, transcriptActor: "not a slug" }),
    ).rejects.toBeInstanceOf(SettingsValidationError);
    await expect(
      saveYouTubeSettings({ workspaceId, transcriptCostCapUsd: 99 }),
    ).rejects.toBeInstanceOf(SettingsValidationError);
    await expect(
      saveYouTubeSettings({ workspaceId, strategy: "unknown" }),
    ).rejects.toBeInstanceOf(SettingsValidationError);
  });

  afterAll(async () => {
    await cleanup();
    await pool.end().catch(() => {});
  });
});
