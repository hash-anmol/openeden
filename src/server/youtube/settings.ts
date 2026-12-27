import { pool } from "@/lib/db";
import { env, isDemoMode } from "@/lib/env";
import { decryptSecret, encryptSecret, maskSecret } from "@/lib/crypto";
import {
  DEFAULT_YOUTUBE_TRANSCRIPT_ACTOR,
  DEFAULT_YOUTUBE_TRANSCRIPT_COST_CAP_USD,
  YOUTUBE_STRATEGY_NOTES,
  YOUTUBE_STRATEGY_OPTIONS,
  YOUTUBE_TRANSCRIPT_PRICING_NOTE,
  normalizeYouTubeStrategySetting,
  resolveActiveYouTubeStrategy,
  validateYouTubeApiKey,
  validateYouTubeStrategySetting,
  validateYouTubeTranscriptActor,
  validateYouTubeTranscriptCostCap,
  type ActiveYouTubeStrategy,
  type YouTubeStrategySetting,
} from "@/lib/youtube/config";
import { SettingsValidationError } from "@/server/settings/rules";
import type { PublicYouTubeSettings } from "@/server/settings/types";

export const YOUTUBE_PROVIDER = "youtube_data_api";

export interface YouTubeRuntimeConfig {
  strategy: YouTubeStrategySetting;
  activeStrategy: ActiveYouTubeStrategy;
  transcriptActor: string;
  transcriptCostCapUsd: number;
  demoMode: boolean;
  hasApiKey: boolean;
  apiKey: string | null;
  hasApifyKey: boolean;
}


interface YouTubeSettingsRow {
  strategy: YouTubeStrategySetting;
  transcriptActor: string;
  transcriptCostCapUsd: number;
  demoMode: boolean;
}

interface YouTubeConnectionRow {
  id: string;
  provider: string;
  secretCiphertext: string | null;
  keyVersion: number;
  last4: string | null;
  status: string;
  testedAt: string | null;
}

async function loadSettingsRow(workspaceId: string): Promise<YouTubeSettingsRow> {
  const res = await pool.query(
    `select youtube_strategy, youtube_transcript_actor, youtube_transcript_cost_cap_usd, demo_mode
       from workspace_settings
      where workspace_id = $1
      limit 1`,
    [workspaceId],
  );
  const row = res.rows[0];
  return {
    strategy: normalizeYouTubeStrategySetting(row?.youtube_strategy),
    transcriptActor:
      typeof row?.youtube_transcript_actor === "string" && row.youtube_transcript_actor.trim()
        ? row.youtube_transcript_actor.trim()
        : DEFAULT_YOUTUBE_TRANSCRIPT_ACTOR,
    transcriptCostCapUsd: (() => {
      const value = Number(row?.youtube_transcript_cost_cap_usd ?? DEFAULT_YOUTUBE_TRANSCRIPT_COST_CAP_USD);
      return Number.isFinite(value) && value > 0
        ? value
        : DEFAULT_YOUTUBE_TRANSCRIPT_COST_CAP_USD;
    })(),
    demoMode: Boolean(row?.demo_mode),
  };
}

async function loadConnectionRow(workspaceId: string): Promise<YouTubeConnectionRow | null> {
  const res = await pool.query(
    `select id, provider, secret_ciphertext, key_version, last4, status, tested_at
       from provider_connections
      where workspace_id = $1 and provider = $2
      limit 1`,
    [workspaceId, YOUTUBE_PROVIDER],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: String(row.id),
    provider: String(row.provider),
    secretCiphertext: row.secret_ciphertext ? String(row.secret_ciphertext) : null,
    keyVersion: Number(row.key_version ?? 1),
    last4: row.last4 ? String(row.last4) : null,
    status: String(row.status ?? "unset"),
    testedAt: row.tested_at ? new Date(String(row.tested_at)).toISOString() : null,
  };
}

async function loadApifyKeyAvailability(workspaceId: string, demoMode: boolean): Promise<boolean> {
  const res = await pool.query(
    `select secret_ciphertext, status
       from provider_connections
      where workspace_id = $1 and provider = 'apify' and enabled = true
      order by priority asc, created_at asc, id asc
      limit 1`,
    [workspaceId],
  );
  const row = res.rows[0];
  if (!row) return demoMode;
  return Boolean(row.secret_ciphertext) || row.status === "demo" || demoMode;
}

function decryptYouTubeKey(row: YouTubeConnectionRow | null, workspaceId: string): string | null {
  if (!row?.secretCiphertext) return null;
  try {
    const value = decryptSecret(row.secretCiphertext, {
      workspaceId,
      connectionId: row.id,
      provider: row.provider,
      masterKey: env.OPENEDEN_MASTER_KEY,
    });
    return value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

export async function getYouTubeRuntimeConfig(workspaceId: string): Promise<YouTubeRuntimeConfig> {
  const settings = await loadSettingsRow(workspaceId);
  const [connection, apifyAvailable] = await Promise.all([
    loadConnectionRow(workspaceId),
    loadApifyKeyAvailability(workspaceId, isDemoMode() || settings.demoMode),
  ]);
  const apiKey = decryptYouTubeKey(connection, workspaceId);
  const hasApiKey = Boolean(apiKey);
  const activeStrategy = resolveActiveYouTubeStrategy({
    configured: settings.strategy,
    hasYouTubeApiKey: hasApiKey,
    hasApifyKey: apifyAvailable,
  });
  return {
    strategy: settings.strategy,
    activeStrategy,
    transcriptActor: settings.transcriptActor,
    transcriptCostCapUsd: settings.transcriptCostCapUsd,
    demoMode: settings.demoMode || isDemoMode(),
    hasApiKey,
    apiKey,
    hasApifyKey: apifyAvailable,
  };
}

export async function getYouTubeApiKey(workspaceId: string): Promise<string | null> {
  const connection = await loadConnectionRow(workspaceId);
  return decryptYouTubeKey(connection, workspaceId);
}

export async function getPublicYouTubeSettings(workspaceId: string): Promise<PublicYouTubeSettings> {
  const [runtime, connection] = await Promise.all([
    getYouTubeRuntimeConfig(workspaceId),
    loadConnectionRow(workspaceId),
  ]);
  const hasApiKey = Boolean(connection?.secretCiphertext);
  return {
    strategy: runtime.strategy,
    activeStrategy: runtime.activeStrategy,
    strategyNote: YOUTUBE_STRATEGY_NOTES[runtime.activeStrategy],
    hasApiKey,
    maskedKey: maskSecret(connection?.last4),
    last4: connection?.last4 ?? null,
    status: hasApiKey ? connection?.status ?? "connected" : "unset",
    testedAt: connection?.testedAt ?? null,
    transcriptActor: runtime.transcriptActor,
    transcriptCostCapUsd: runtime.transcriptCostCapUsd,
    pricingNote: YOUTUBE_TRANSCRIPT_PRICING_NOTE,
  };
}

export interface SaveYouTubeSettingsInput {
  workspaceId: string;
  apiKey?: string | null;
  strategy?: string;
  transcriptActor?: string | null;
  transcriptCostCapUsd?: number;
}

export async function saveYouTubeSettings(
  input: SaveYouTubeSettingsInput,
): Promise<PublicYouTubeSettings> {
  const hasKey = input.apiKey !== undefined;
  const hasStrategy = input.strategy !== undefined;
  const hasActor = input.transcriptActor !== undefined;
  const hasCap = input.transcriptCostCapUsd !== undefined;
  if (!hasKey && !hasStrategy && !hasActor && !hasCap) {
    throw new SettingsValidationError("Provide a YouTube API key, strategy, transcript actor or guardrail to update.");
  }

  const settingsUpdates: string[] = [];
  const settingsValues: unknown[] = [];
  const addSettings = (column: string, value: unknown) => {
    settingsValues.push(value);
    settingsUpdates.push(`${column} = $${settingsValues.length}`);
  };

  if (hasStrategy) {
    let strategy: YouTubeStrategySetting;
    try {
      strategy = validateYouTubeStrategySetting(input.strategy);
    } catch (error) {
      throw new SettingsValidationError(error instanceof Error ? error.message : "Invalid YouTube strategy.");
    }
    addSettings("youtube_strategy", strategy);
  }
  if (hasActor) {
    const raw = input.transcriptActor ?? "";
    const actor = raw.trim() ? raw.trim() : DEFAULT_YOUTUBE_TRANSCRIPT_ACTOR;
    if (raw.trim()) {
      const error = validateYouTubeTranscriptActor(actor);
      if (error) throw new SettingsValidationError(error);
    }
    addSettings("youtube_transcript_actor", actor);
  }
  if (hasCap) {
    const cap = Number(input.transcriptCostCapUsd);
    const error = validateYouTubeTranscriptCostCap(cap);
    if (error) throw new SettingsValidationError(error);
    addSettings("youtube_transcript_cost_cap_usd", cap.toFixed(4));
  }

  let keyAction: { type: "unchanged" } | { type: "clear" } | { type: "set"; key: string } = {
    type: "unchanged",
  };
  if (hasKey) {
    if (input.apiKey === null || typeof input.apiKey !== "string" || input.apiKey.trim() === "") {
      keyAction = { type: "clear" };
    } else {
      const trimmed = input.apiKey.trim();
      const error = validateYouTubeApiKey(trimmed);
      if (error) throw new SettingsValidationError(error);
      keyAction = { type: "set", key: trimmed };
    }
  }

  const client = await pool.connect();
  try {
    await client.query("begin");
    if (settingsUpdates.length > 0) {
      settingsValues.push(input.workspaceId);
      await client.query(
        `update workspace_settings
            set ${settingsUpdates.join(", ")}, updated_at = now()
          where workspace_id = $${settingsValues.length}`,
        settingsValues,
      );
    }

    if (keyAction.type !== "unchanged") {
      const existing = await client.query(
        "select id from provider_connections where workspace_id = $1 and provider = $2 limit 1",
        [input.workspaceId, YOUTUBE_PROVIDER],
      );
      const existingId = existing.rows[0] ? String(existing.rows[0].id) : null;
      const connectionId = existingId ?? `conn-${input.workspaceId}-youtube`;
      if (keyAction.type === "set") {
        const encrypted = encryptSecret(keyAction.key, {
          workspaceId: input.workspaceId,
          connectionId,
          provider: YOUTUBE_PROVIDER,
          masterKey: env.OPENEDEN_MASTER_KEY,
        });
        if (existingId) {
          await client.query(
            `update provider_connections
                set secret_ciphertext = $2,
                    key_version = $3,
                    last4 = $4,
                    status = 'connected',
                    tested_at = now(),
                    updated_at = now()
              where id = $1`,
            [existingId, encrypted.ciphertext, encrypted.keyVersion, encrypted.last4],
          );
        } else {
          await client.query(
            `insert into provider_connections
               (id, workspace_id, provider, label, secret_ciphertext, key_version, last4, status,
                tested_at, budget_cap_usd, actor_config, created_at, updated_at)
             values ($1, $2, $3, 'YouTube Data API', $4, $5, $6, 'connected', now(), '0', '{}'::jsonb, now(), now())`,
            [
              connectionId,
              input.workspaceId,
              YOUTUBE_PROVIDER,
              encrypted.ciphertext,
              encrypted.keyVersion,
              encrypted.last4,
            ],
          );
        }
      } else if (existingId) {
        await client.query(
          `update provider_connections
              set secret_ciphertext = null,
                  last4 = null,
                  status = 'unset',
                  tested_at = null,
                  updated_at = now()
            where id = $1`,
          [existingId],
        );
      } else {
        await client.query(
          `insert into provider_connections
             (id, workspace_id, provider, label, secret_ciphertext, key_version, last4, status,
              tested_at, budget_cap_usd, actor_config, created_at, updated_at)
           values ($1, $2, $3, 'YouTube Data API', null, 1, null, 'unset', null, '0', '{}'::jsonb, now(), now())`,
          [connectionId, input.workspaceId, YOUTUBE_PROVIDER],
        );
      }
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  return getPublicYouTubeSettings(input.workspaceId);
}

export { YOUTUBE_STRATEGY_OPTIONS };
