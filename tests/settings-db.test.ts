import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { eq } from "drizzle-orm";
import { env } from "@/lib/env";
import { db, pool } from "@/lib/db";
import {
  libraryContributions,
  librarySyncState,
  providerConnections,
  workspaceSettings,
  workspaces,
} from "@/db/schema";
import { users } from "@/db/schema";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { PLATFORMS } from "@/lib/adapters/registry";
import {
  DEFAULT_CREATOR_TYPES,
  DEFAULT_OUTLIER_RULES,
  SettingsValidationError,
} from "@/server/settings/rules";
import {
  getLibrarySettings,
  getSettingsSnapshot,
  replaceApifyConnection,
  testApifyConnection,
  updateActorSettings,
  updateLibraryOptIn,
  updateWorkspaceSettings,
} from "@/server/settings/service";

let dbAvailable = false;
const probe = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 1500 });
try {
  await probe.connect();
  await probe.query("select 1");
  dbAvailable = true;
} catch {
  dbAvailable = false;
} finally {
  await probe.end().catch(() => {});
}

const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const WORKSPACE_ID = `ws-settings-${suffix}`;
const USER_ID = `usr-settings-${suffix}`;
const CONNECTION_ID = `conn-settings-${suffix}`;

async function cleanup() {
  await pool.query("delete from library_contributions where workspace_id = $1", [WORKSPACE_ID]);
  await pool.query("delete from library_sync_state where workspace_id = $1", [WORKSPACE_ID]);
  await pool.query("delete from provider_connections where workspace_id = $1", [WORKSPACE_ID]);
  await pool.query("delete from workspace_settings where workspace_id = $1", [WORKSPACE_ID]);
  await pool.query("delete from workspace_members where workspace_id = $1", [WORKSPACE_ID]);
  await pool.query("delete from workspaces where id = $1", [WORKSPACE_ID]);
  await pool.query("delete from users where id = $1", [USER_ID]);
}

describe.skipIf(!dbAvailable)("settings persistence and Apify secrets", () => {
  beforeAll(async () => {
    await cleanup();
    await db.insert(users).values({
      id: USER_ID,
      name: "Settings Tester",
      email: `settings-${suffix}@openeden.test`,
      role: "admin",
    });
    await db.insert(workspaces).values({
      id: WORKSPACE_ID,
      name: "Settings Test Workspace",
      slug: `settings-${suffix}`,
      ownerId: USER_ID,
      onboardingComplete: true,
    });
    await db.insert(workspaceSettings).values({
      workspaceId: WORKSPACE_ID,
      outlierRules: DEFAULT_OUTLIER_RULES,
      creatorTypes: DEFAULT_CREATOR_TYPES,
      actorChoices: {},
    });
    await db.insert(providerConnections).values({
      id: CONNECTION_ID,
      workspaceId: WORKSPACE_ID,
      provider: "apify",
      label: "Apify",
      status: "demo",
      budgetCapUsd: "5",
      actorConfig: {},
      keyVersion: 1,
    });
  });

  afterAll(async () => {
    await cleanup();
  });

  it("persists schedule, creator types and workspace name with validation", async () => {
    const updated = await updateWorkspaceSettings({
      workspaceId: WORKSPACE_ID,
      patch: {
        workspaceName: "  Settings Test Lab  ",
        dailyTime: "07:00",
        timezone: "UTC",
        maxPostsPerRun: 500,
        runFrequency: "daily",
        includeReplies: false,
        includeReposts: true,
        creatorTypes: ["GTM Engineer", "Founder", "RevOps"],
      },
    });
    expect(updated.ok).toBe(true);
    expect(updated.workspaceName).toBe("Settings Test Lab");
    expect(updated.settings.dailyTime).toBe("07:00");
    expect(updated.settings.timezone).toBe("UTC");
    expect(updated.settings.maxPostsPerRun).toBe(500);
    expect(updated.settings.includeReplies).toBe(false);
    expect(updated.settings.includeReposts).toBe(true);
    expect(updated.settings.creatorTypes).toEqual(["GTM Engineer", "Founder", "RevOps"]);
    expect(updated.recompute).toBeNull();
    expect(updated.posts).toBeUndefined();

    const [row] = await db
      .select()
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, WORKSPACE_ID));
    expect(row.dailyTime).toBe("07:00");
    expect(row.timezone).toBe("UTC");
    expect(row.maxPostsPerRun).toBe(500);
    expect(row.defaultIncludeReplies).toBe(false);
    expect(row.defaultIncludeReposts).toBe(true);
    expect(row.creatorTypes).toEqual(["GTM Engineer", "Founder", "RevOps"]);

    const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, WORKSPACE_ID));
    expect(ws.name).toBe("Settings Test Lab");

    await expect(
      updateWorkspaceSettings({ workspaceId: WORKSPACE_ID, patch: { dailyTime: "04:00" } }),
    ).rejects.toBeInstanceOf(SettingsValidationError);
    await expect(
      updateWorkspaceSettings({ workspaceId: WORKSPACE_ID, patch: { maxPostsPerRun: 150 } }),
    ).rejects.toBeInstanceOf(SettingsValidationError);
    await expect(
      updateWorkspaceSettings({ workspaceId: WORKSPACE_ID, patch: { timezone: "Mars/Olympus" } }),
    ).rejects.toBeInstanceOf(SettingsValidationError);
    await expect(
      updateWorkspaceSettings({ workspaceId: WORKSPACE_ID, patch: { creatorTypes: [] } }),
    ).rejects.toBeInstanceOf(SettingsValidationError);
    await expect(
      updateWorkspaceSettings({ workspaceId: WORKSPACE_ID, patch: { workspaceName: "   " } }),
    ).rejects.toBeInstanceOf(SettingsValidationError);

    const [afterInvalid] = await db
      .select()
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, WORKSPACE_ID));
    expect(afterInvalid.dailyTime).toBe("07:00");
    expect(afterInvalid.maxPostsPerRun).toBe(500);
    expect(afterInvalid.creatorTypes).toEqual(["GTM Engineer", "Founder", "RevOps"]);
  });

  it("merges outlier rules JSONB, validates ranges and recomputes scores on change", async () => {
    await expect(
      updateWorkspaceSettings({
        workspaceId: WORKSPACE_ID,
        patch: { outlierRules: { breakoutX: 0 } },
      }),
    ).rejects.toBeInstanceOf(SettingsValidationError);
    await expect(
      updateWorkspaceSettings({
        workspaceId: WORKSPACE_ID,
        patch: { outlierRules: { viralDays: 3.5 } },
      }),
    ).rejects.toBeInstanceOf(SettingsValidationError);
    await expect(
      updateWorkspaceSettings({
        workspaceId: WORKSPACE_ID,
        patch: { outlierRules: { allTimePercentile: 99 } },
      }),
    ).rejects.toBeInstanceOf(SettingsValidationError);

    const updated = await updateWorkspaceSettings({
      workspaceId: WORKSPACE_ID,
      patch: {
        outlierRules: {
          breakoutX: 7,
          hiddenGemX: 4,
          hiddenFollowers: 25000,
          viralDays: 21,
          viralX: 4,
          allTimePercentile: 0.97,
          includeReplies: true,
        },
      },
    });
    expect(updated.ok).toBe(true);
    expect(updated.settings.outlierRules).toEqual({
      breakoutX: 7,
      hiddenGemX: 4,
      hiddenFollowers: 25000,
      viralDays: 21,
      viralX: 4,
      allTimePercentile: 0.97,
      minBaselinePosts: DEFAULT_OUTLIER_RULES.minBaselinePosts,
      minSamples: DEFAULT_OUTLIER_RULES.minSamples,
    });
    expect(updated.settings.includeReplies).toBe(true);
    expect(updated.recompute).not.toBeNull();
    expect(updated.recompute!.posts).toBeGreaterThan(0);
    expect(updated.recompute!.baselines).toBeGreaterThan(0);
    expect(updated.posts).toBe(updated.recompute!.posts);
    expect(updated.baselines).toBe(updated.recompute!.baselines);

    const [row] = await db
      .select()
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, WORKSPACE_ID));
    expect(row.outlierRules).toMatchObject({
      breakoutX: 7,
      hiddenGemX: 4,
      hiddenFollowers: 25000,
      viralDays: 21,
      viralX: 4,
      allTimePercentile: 0.97,
    });
    expect(row.defaultIncludeReplies).toBe(true);
  });

  it("persists per-platform actor choices and enabled toggles to both canonical fields", async () => {
    const swapped = await updateActorSettings(WORKSPACE_ID, {
      platform: "x",
      actor: PLATFORMS.x.fallback,
      enabled: false,
    });
    expect(swapped.actorConfig.x).toEqual({
      actor: PLATFORMS.x.fallback,
      enabled: false,
    });

    const [connRow] = await db
      .select()
      .from(providerConnections)
      .where(eq(providerConnections.id, CONNECTION_ID));
    const [settingsRow] = await db
      .select()
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, WORKSPACE_ID));
    expect(connRow.actorConfig.x).toEqual({ actor: PLATFORMS.x.fallback, enabled: false });
    expect((settingsRow.actorChoices as Record<string, unknown>).x).toEqual({
      actor: PLATFORMS.x.fallback,
      enabled: false,
    });

    await expect(
      updateActorSettings(WORKSPACE_ID, { platform: "myspace", enabled: true }),
    ).rejects.toBeInstanceOf(SettingsValidationError);
    await expect(
      updateActorSettings(WORKSPACE_ID, { platform: "x", actor: "someone/else" }),
    ).rejects.toBeInstanceOf(SettingsValidationError);

    const snapshot = await getSettingsSnapshot({
      workspaceId: WORKSPACE_ID,
      workspaceName: "Settings Test Lab",
      workspaceSlug: `settings-${suffix}`,
      onboardingComplete: true,
      user: { name: "Settings Tester", email: `settings-${suffix}@openeden.test`, role: "admin" },
    });
    const xPlatform = snapshot.platforms.find((platform) => platform.key === "x");
    expect(xPlatform?.actor).toBe(PLATFORMS.x.fallback);
    expect(xPlatform?.enabled).toBe(false);
    expect(snapshot.stats.enabledPlatforms).not.toContain("x");

    const restored = await updateActorSettings(WORKSPACE_ID, {
      actorConfig: {
        x: { actor: PLATFORMS.x.actor, enabled: true },
        youtube: { actor: PLATFORMS.youtube.fallback, enabled: true },
      },
    });
    expect(restored.actorConfig.x).toEqual({ actor: PLATFORMS.x.actor, enabled: true });
    expect(restored.actorConfig.youtube).toEqual({
      actor: PLATFORMS.youtube.fallback,
      enabled: true,
    });
  });

  it("tests demo tokens offline, encrypts replaced keys with AAD, and syncs budget caps", async () => {
    const token = `apify_api_demo_settings_${suffix.slice(-8)}`;
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("network should not be called"));
    try {
      const saved = await replaceApifyConnection({ workspaceId: WORKSPACE_ID, token });
      expect(saved.connection.hasKey).toBe(true);
      expect(saved.connection.status).toBe("demo");
      expect(saved.connection.last4).toBe(token.slice(-4));
      expect(saved.connection.maskedKey).toBe(`••••••••${token.slice(-4)}`);
      expect("secretCiphertext" in saved.connection).toBe(false);
      expect(JSON.stringify(saved.connection)).not.toContain(token);
      expect(JSON.stringify(saved.connection)).not.toContain("ciphertext");

      const [row] = await db
        .select()
        .from(providerConnections)
        .where(eq(providerConnections.id, CONNECTION_ID));
      expect(row.secretCiphertext).toBeTruthy();
      expect(row.secretCiphertext).not.toBe(token);
      expect(row.last4).toBe(token.slice(-4));
      expect(row.status).toBe("demo");
      expect(row.testedAt).not.toBeNull();
      const decrypted = decryptSecret(row.secretCiphertext as string, {
        workspaceId: WORKSPACE_ID,
        connectionId: CONNECTION_ID,
        provider: "apify",
        masterKey: env.OPENEDEN_MASTER_KEY,
      });
      expect(decrypted).toBe(token);

      const storedTest = await testApifyConnection({ workspaceId: WORKSPACE_ID });
      expect(storedTest.ok).toBe(true);
      expect(storedTest.demo).toBe(true);
      expect(storedTest.last4).toBe(token.slice(-4));
      expect(storedTest.connection?.hasKey).toBe(true);
      expect(JSON.stringify(storedTest)).not.toContain(token);
      expect(JSON.stringify(storedTest)).not.toContain("ciphertext");

      const otherToken = "apify_api_demo_other_9999";
      const inputTest = await testApifyConnection({ workspaceId: WORKSPACE_ID, token: otherToken });
      expect(inputTest.ok).toBe(true);
      expect(inputTest.demo).toBe(true);
      expect(inputTest.last4).toBe("9999");
      expect(JSON.stringify(inputTest)).not.toContain(otherToken);

      const beforeCipher = row.secretCiphertext;
      await expect(
        replaceApifyConnection({ workspaceId: WORKSPACE_ID, token: "not-an-apify-token" }),
      ).rejects.toBeInstanceOf(SettingsValidationError);
      const [afterBad] = await db
        .select()
        .from(providerConnections)
        .where(eq(providerConnections.id, CONNECTION_ID));
      expect(afterBad.secretCiphertext).toBe(beforeCipher);

      const capped = await replaceApifyConnection({ workspaceId: WORKSPACE_ID, budgetCapUsd: 12.5 });
      expect(capped.connection.budgetCapUsd).toBe(12.5);
      expect(capped.connection.last4).toBe(token.slice(-4));
      expect(capped.connection.hasKey).toBe(true);
      const [connRow] = await db
        .select()
        .from(providerConnections)
        .where(eq(providerConnections.id, CONNECTION_ID));
      const [settingsRow] = await db
        .select()
        .from(workspaceSettings)
        .where(eq(workspaceSettings.workspaceId, WORKSPACE_ID));
      expect(Number(connRow.budgetCapUsd)).toBe(12.5);
      expect(Number(settingsRow.budgetCapUsd)).toBe(12.5);

      await expect(
        replaceApifyConnection({ workspaceId: WORKSPACE_ID, budgetCapUsd: 0.5 }),
      ).rejects.toBeInstanceOf(SettingsValidationError);
      await expect(
        replaceApifyConnection({ workspaceId: WORKSPACE_ID }),
      ).rejects.toBeInstanceOf(SettingsValidationError);

      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("toggles Shared Library opt-in and reports contribution/sync stats", async () => {
    const now = new Date();
    await db.insert(librarySyncState).values({
      workspaceId: WORKSPACE_ID,
      cursor: 42,
      updatedAt: now,
    });
    await db.insert(libraryContributions).values([
      {
        id: randomUUID(),
        workspaceId: WORKSPACE_ID,
        platform: "x",
        platformPostId: `settings-test-${suffix}-1`,
        payloadHash: `hash-${suffix}-1`,
        payload: { text: "pending" },
        status: "pending",
      },
      {
        id: randomUUID(),
        workspaceId: WORKSPACE_ID,
        platform: "x",
        platformPostId: `settings-test-${suffix}-2`,
        payloadHash: `hash-${suffix}-2`,
        payload: { text: "sent" },
        status: "sent",
        sentAt: now,
      },
      {
        id: randomUUID(),
        workspaceId: WORKSPACE_ID,
        platform: "x",
        platformPostId: `settings-test-${suffix}-3`,
        payloadHash: `hash-${suffix}-3`,
        payload: { text: "failed" },
        status: "failed",
      },
    ]);

    const enabled = await updateLibraryOptIn(WORKSPACE_ID, true);
    expect(enabled.contributorOptIn).toBe(true);
    expect(enabled.library).toMatchObject({
      contributorOptIn: true,
      pending: 1,
      sent: 1,
      failed: 1,
      cursor: 42,
    });
    expect(enabled.library.lastSyncAt).toBeTruthy();

    const stored = await getLibrarySettings(WORKSPACE_ID);
    expect(stored.contributorOptIn).toBe(true);
    expect(stored.pending).toBe(1);
    expect(stored.sent).toBe(1);
    expect(stored.failed).toBe(1);
    expect(stored.cursor).toBe(42);

    const [row] = await db
      .select()
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, WORKSPACE_ID));
    expect(row.contributorOptIn).toBe(true);

    const disabled = await updateLibraryOptIn(WORKSPACE_ID, false);
    expect(disabled.contributorOptIn).toBe(false);
    expect(disabled.library.contributorOptIn).toBe(false);

    await expect(
      updateLibraryOptIn(WORKSPACE_ID, "yes" as unknown as boolean),
    ).rejects.toBeInstanceOf(SettingsValidationError);
  });

  it("builds a complete public settings snapshot without leaking secrets", async () => {
    const snapshot = await getSettingsSnapshot({
      workspaceId: WORKSPACE_ID,
      workspaceName: "Settings Test Lab",
      workspaceSlug: `settings-${suffix}`,
      onboardingComplete: true,
      user: { name: "Settings Tester", email: `settings-${suffix}@openeden.test`, role: "admin" },
    });
    expect(snapshot.platforms).toHaveLength(5);
    expect(snapshot.platforms.map((platform) => platform.key)).toEqual([
      "x",
      "linkedin",
      "instagram",
      "youtube",
      "substack",
    ]);
    expect(snapshot.settings.dailyTime).toBe("07:00");
    expect(snapshot.settings.timezone).toBe("UTC");
    expect(snapshot.settings.maxPostsPerRun).toBe(500);
    expect(snapshot.settings.outlierRules.breakoutX).toBe(7);
    expect(snapshot.settings.creatorTypes).toEqual(["GTM Engineer", "Founder", "RevOps"]);
    expect(snapshot.settings.budgetCapUsd).toBe(12.5);
    expect(snapshot.connection.maskedKey).toMatch(/^••••••••/);
    expect(snapshot.connection.hasKey).toBe(true);
    expect(snapshot.library.cursor).toBe(42);
    expect(snapshot.user.email).toBe(`settings-${suffix}@openeden.test`);
    expect(snapshot.workspace.name).toBe("Settings Test Lab");
    expect(snapshot.version).toBe("0.1.0");

    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain("secretCiphertext");
    expect(serialized).not.toContain("secret_ciphertext");
    expect(serialized).not.toContain("apify_api_demo");

    const [connRow] = await db
      .select()
      .from(providerConnections)
      .where(eq(providerConnections.id, CONNECTION_ID));
    const ciphertext = connRow.secretCiphertext as string;
    expect(serialized).not.toContain(ciphertext);
    const reEncrypted = encryptSecret("apify_api_demo_check_1234", {
      workspaceId: WORKSPACE_ID,
      connectionId: CONNECTION_ID,
      provider: "apify",
      masterKey: env.OPENEDEN_MASTER_KEY,
    });
    expect(reEncrypted.ciphertext).not.toContain("apify_api_demo_check_1234");
  });
});
