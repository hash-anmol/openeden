import type { PublicRun, RunLog, RunStatus, RunStep } from "@/lib/scraping/types";

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  const str = String(value);
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? str : d.toISOString();
}

function num(value: unknown, fallback = 0): number {
  if (value === null || value === undefined) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function stringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item ?? "").trim()).filter(Boolean);
  }
  if (typeof value === "string") {
    try {
      return stringArray(JSON.parse(value));
    } catch {
      return [];
    }
  }
  return [];
}

export function mapRunRow(row: Record<string, unknown>): PublicRun {
  const postsByPlatform =
    row.posts_by_platform && typeof row.posts_by_platform === "object" && !Array.isArray(row.posts_by_platform)
      ? (row.posts_by_platform as Record<string, number>)
      : {};
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    status: String(row.status) as RunStatus,
    trigger: String(row.trigger ?? "manual"),
    startedAt: iso(row.started_at),
    finishedAt: iso(row.finished_at),
    durationMs: row.duration_ms === null || row.duration_ms === undefined ? null : num(row.duration_ms),
    creators: num(row.creators),
    postsScanned: num(row.posts_scanned),
    postsNew: num(row.posts_new),
    skippedDuplicates: num(row.skipped_duplicates),
    postsByPlatform,
    costUsd: num(row.cost_usd),
    reservedUsd: num(row.reserved_usd),
    contributedCount: num(row.contributed_count),
    error: row.error ? String(row.error) : null,
    note: row.note ? String(row.note) : null,
    logs: Array.isArray(row.logs) ? (row.logs as RunLog[]) : [],
    steps: Array.isArray(row.steps) ? (row.steps as RunStep[]) : [],
    actor: row.actor ? String(row.actor) : null,
    connectionId: row.connection_id ? String(row.connection_id) : null,
    accountLabel: row.account_label ? String(row.account_label) : null,
    accountLast4: row.account_last4 ? String(row.account_last4) : null,
    apifyRunId: row.apify_run_id ? String(row.apify_run_id) : null,
    datasetId: row.dataset_id ? String(row.dataset_id) : null,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    targetConfigIds: stringArray(row.target_config_ids),
    dueOnly: Boolean(row.due_only),
    platforms: stringArray(row.platforms),
    scrapeKind:
      row.scrape_kind === "backfill" || row.scrape_kind === "ongoing"
        ? row.scrape_kind
        : null,
  };
}

export interface ConnectionRow {
  id: string;
  workspaceId: string;
  provider: string;
  label: string;
  secretCiphertext: string | null;
  keyVersion: number;
  last4: string | null;
  status: string;
  testedAt: string | null;
  budgetCapUsd: number;
  actorConfig: Record<string, { actor?: string; enabled?: boolean }>;
  updatedAt: string | null;
}

export function mapConnectionRow(row: Record<string, unknown>): ConnectionRow {
  const actorConfig =
    row.actor_config && typeof row.actor_config === "object" && !Array.isArray(row.actor_config)
      ? (row.actor_config as Record<string, { actor?: string; enabled?: boolean }>)
      : {};
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    provider: String(row.provider ?? "apify"),
    label: String(row.label ?? "Apify"),
    secretCiphertext: row.secret_ciphertext ? String(row.secret_ciphertext) : null,
    keyVersion: num(row.key_version, 1),
    last4: row.last4 ? String(row.last4) : null,
    status: String(row.status ?? "connected"),
    testedAt: iso(row.tested_at),
    budgetCapUsd: num(row.budget_cap_usd, 5),
    actorConfig,
    updatedAt: iso(row.updated_at),
  };
}

export function maskKey(last4: string | null | undefined): string {
  const base = "••••••••";
  return last4 ? `${base}${last4}` : base;
}
