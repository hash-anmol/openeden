import { env, isDemoMode } from "@/lib/env";
import { pool } from "@/lib/db";
import { decryptSecret, encryptSecret, maskSecret } from "@/lib/crypto";
import { getApifyClient, type ApifyTestResult } from "@/lib/apify/client";
import { parseRetryAfter } from "@/lib/apify/retry";
import { budgetWindow, roundUsd, withinBudget } from "@/lib/scraping/budget-math";
import { sanitizeScrapeErrorMessage } from "@/lib/scraping/error-classify";
import { DEFAULT_BUDGET_CAP_USD, MAX_BUDGET_CAP_USD, MIN_BUDGET_CAP_USD } from "@/lib/scraping/constants";
import { SettingsValidationError, shouldUseDemoApify } from "@/server/settings/rules";
import { AccountBudgetCapError } from "./errors";

export type ApifyAccountStatus =
  | "active"
  | "cooldown"
  | "exhausted"
  | "invalid"
  | "disabled"
  | "demo"
  | "connected";

export interface ApifyAccountRow {
  id: string;
  workspaceId: string;
  provider: string;
  label: string;
  secretCiphertext: string | null;
  keyVersion: number;
  last4: string | null;
  status: ApifyAccountStatus | string;
  testedAt: string | null;
  budgetCapUsd: number | null;
  actorConfig: Record<string, { actor?: string; enabled?: boolean }>;
  priority: number;
  enabled: boolean;
  cooldownUntil: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface PublicApifyAccount {
  id: string;
  provider: string;
  label: string;
  status: "active" | "cooldown" | "exhausted" | "invalid" | "disabled";
  enabled: boolean;
  priority: number;
  last4: string | null;
  maskedKey: string;
  hasKey: boolean;
  isDemo: boolean;
  isPrimary: boolean;
  budgetCapUsd: number | null;
  capUsd: number | null;
  usedUsd: number;
  usageUsd: number;
  remainingUsd: number | null;
  cooldownUntil: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  testedAt: string | null;
  updatedAt: string | null;
}

export type DbQuery = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

export class ApifyAccountNotFoundError extends Error {
  readonly code = "NOT_FOUND";
  constructor(message = "Apify account not found.") {
    super(message);
    this.name = "ApifyAccountNotFoundError";
  }
}

export const DEFAULT_ACCOUNT_COOLDOWN_MS = 15 * 60 * 1000;
export const MIN_ACCOUNT_BUDGET_CAP_USD = 0.01;
export const MAX_ACCOUNT_BUDGET_CAP_USD = 1000;

function toIso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function parseCap(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function mapApifyAccountRow(row: Record<string, unknown>): ApifyAccountRow {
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
    keyVersion: Number(row.key_version ?? 1),
    last4: row.last4 ? String(row.last4) : null,
    status: String(row.status ?? "active"),
    testedAt: toIso(row.tested_at),
    budgetCapUsd: parseCap(row.budget_cap_usd),
    actorConfig,
    priority: Number.isFinite(Number(row.priority)) ? Math.max(1, Math.floor(Number(row.priority))) : 1,
    enabled: row.enabled === null || row.enabled === undefined ? true : Boolean(row.enabled),
    cooldownUntil: toIso(row.cooldown_until),
    lastError: row.last_error ? String(row.last_error) : null,
    lastErrorAt: toIso(row.last_error_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export function redactApifySecrets(value: string, maxLength = 500): string {
  const cleaned = value
    .replace(/apify_api_[A-Za-z0-9._-]+/g, "apify_api_••••")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || "Unknown Apify error").slice(0, maxLength);
}

export function sanitizeApifyError(error: unknown, maxLength = 500): string {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : error && typeof error === "object" && "message" in error
          ? String((error as { message?: unknown }).message ?? "")
          : String(error ?? "");
  return redactApifySecrets(sanitizeScrapeErrorMessage(message || "Unknown Apify error"), maxLength);
}

export function normalizePublicAccountStatus(
  row: Pick<ApifyAccountRow, "enabled" | "status" | "cooldownUntil">,
  now: Date = new Date(),
): PublicApifyAccount["status"] {
  if (!row.enabled || row.status === "disabled") return "disabled";
  if (row.status === "cooldown") {
    if (row.cooldownUntil && new Date(row.cooldownUntil).getTime() <= now.getTime()) {
      return "active";
    }
    return "cooldown";
  }
  if (row.status === "exhausted") return "exhausted";
  if (row.status === "invalid") return "invalid";
  return "active";
}

function isHealthyStatus(
  row: Pick<ApifyAccountRow, "enabled" | "status" | "cooldownUntil">,
  now: Date,
): boolean {
  if (!row.enabled) return false;
  if (row.status === "cooldown") {
    return Boolean(row.cooldownUntil && new Date(row.cooldownUntil).getTime() <= now.getTime());
  }
  return row.status === "active" || row.status === "connected" || row.status === "demo";
}

export async function listApifyAccountRows(
  workspaceId: string,
  client?: DbQuery,
): Promise<ApifyAccountRow[]> {
  const query: DbQuery = client ?? pool;
  const res = await query.query(
    `select * from provider_connections
      where workspace_id = $1 and provider = 'apify'
      order by priority asc, created_at asc, id asc`,
    [workspaceId],
  );
  return res.rows.map(mapApifyAccountRow);
}

export async function getApifyAccountRow(
  workspaceId: string,
  accountId: string,
  client?: DbQuery,
): Promise<ApifyAccountRow | null> {
  const query: DbQuery = client ?? pool;
  const res = await query.query(
    `select * from provider_connections
      where workspace_id = $1 and provider = 'apify' and id = $2
      limit 1`,
    [workspaceId, accountId],
  );
  return res.rows[0] ? mapApifyAccountRow(res.rows[0]) : null;
}

export async function getPrimaryApifyAccountRow(
  workspaceId: string,
  client?: DbQuery,
): Promise<ApifyAccountRow | null> {
  const query: DbQuery = client ?? pool;
  const res = await query.query(
    `select * from provider_connections
      where workspace_id = $1 and provider = 'apify'
      order by priority asc, created_at asc, id asc
      limit 1`,
    [workspaceId],
  );
  return res.rows[0] ? mapApifyAccountRow(res.rows[0]) : null;
}

export function monthlyAccountUsageWindow(now: Date = new Date()): { start: Date; end: Date } {
  return budgetWindow(now);
}

export async function getAccountUsageUsd(
  client: DbQuery,
  workspaceId: string,
  connectionId: string | null,
  now: Date = new Date(),
): Promise<number> {
  const { start, end } = monthlyAccountUsageWindow(now);
  const res = await client.query(
    `select coalesce(sum(amount_usd), 0)::text as total
       from usage_events
      where workspace_id = $1
        and connection_id is not distinct from $2
        and created_at >= $3
        and created_at < $4`,
    [workspaceId, connectionId, start.toISOString(), end.toISOString()],
  );
  return roundUsd(Number(res.rows[0]?.total ?? 0), 6);
}

export async function getAccountUsageMap(
  client: DbQuery,
  workspaceId: string,
  connectionIds: string[],
  now: Date = new Date(),
): Promise<Map<string, number>> {
  const { start, end } = monthlyAccountUsageWindow(now);
  const res = await client.query(
    `select connection_id, coalesce(sum(amount_usd), 0)::text as total
       from usage_events
      where workspace_id = $1
        and connection_id = any($2::text[])
        and created_at >= $3
        and created_at < $4
      group by connection_id`,
    [workspaceId, connectionIds, start.toISOString(), end.toISOString()],
  );
  const map = new Map<string, number>();
  for (const id of connectionIds) map.set(id, 0);
  for (const row of res.rows) {
    map.set(String(row.connection_id), roundUsd(Number(row.total ?? 0), 6));
  }
  return map;
}

export function toPublicApifyAccount(
  row: ApifyAccountRow,
  usedUsd: number,
  opts: { now?: Date; isPrimary?: boolean } = {},
): PublicApifyAccount {
  const now = opts.now ?? new Date();
  const status = normalizePublicAccountStatus(row, now);
  const cap = row.budgetCapUsd;
  const used = roundUsd(Math.max(0, usedUsd), 6);
  return {
    id: row.id,
    provider: row.provider,
    label: row.label,
    status,
    enabled: row.enabled && row.status !== "disabled",
    priority: row.priority,
    last4: row.last4,
    maskedKey: maskSecret(row.last4),
    hasKey: Boolean(row.secretCiphertext),
    isDemo: row.status === "demo" || Boolean(row.last4 === "demo"),
    isPrimary: Boolean(opts.isPrimary),
    budgetCapUsd: cap,
    capUsd: cap,
    usedUsd: used,
    usageUsd: used,
    remainingUsd: cap === null ? null : roundUsd(Math.max(0, cap - used), 6),
    cooldownUntil: row.cooldownUntil,
    lastError: row.lastError,
    lastErrorAt: row.lastErrorAt,
    testedAt: row.testedAt,
    updatedAt: row.updatedAt,
  };
}

export async function listPublicApifyAccounts(
  workspaceId: string,
  opts: { now?: Date; client?: DbQuery } = {},
): Promise<PublicApifyAccount[]> {
  const now = opts.now ?? new Date();
  const query: DbQuery = opts.client ?? pool;
  const rows = await listApifyAccountRows(workspaceId, query);
  if (!rows.length) return [];
  const usage = await getAccountUsageMap(
    query,
    workspaceId,
    rows.map((row) => row.id),
    now,
  );
  return rows.map((row, index) =>
    toPublicApifyAccount(row, usage.get(row.id) ?? 0, { now, isPrimary: index === 0 }),
  );
}

export function allAccountsUnavailableMessage(
  accounts: ApifyAccountRow[],
  now: Date = new Date(),
): string {
  const futureCooldowns = accounts
    .filter((account) => account.enabled && account.cooldownUntil)
    .map((account) => new Date(account.cooldownUntil as string).getTime())
    .filter((time) => Number.isFinite(time) && time > now.getTime())
    .sort((a, b) => a - b);
  const until =
    futureCooldowns.length > 0
      ? new Date(futureCooldowns[0]).toISOString()
      : "an account is reset in Settings → Scraping";
  return `All Apify accounts are exhausted, invalid, or rate-limited until ${until}. Add, re-enable or replace an Apify key in Settings → Scraping.`;
}

export interface SelectApifyAccountInput {
  workspaceId: string;
  requiredUsd?: number;
  excludeIds?: Iterable<string>;
  now?: Date;
  client?: DbQuery;
  markOverBudgetExhausted?: boolean;
}

export interface SelectApifyAccountResult {
  account: ApifyAccountRow | null;
  accounts: ApifyAccountRow[];
  message: string | null;
  cooldownUntil: string | null;
}

export async function selectApifyAccountForRun(
  input: SelectApifyAccountInput,
): Promise<SelectApifyAccountResult> {
  const now = input.now ?? new Date();
  const query: DbQuery = input.client ?? pool;
  const accounts = await listApifyAccountRows(input.workspaceId, query);
  if (!accounts.length) {
    return {
      account: null,
      accounts,
      message: allAccountsUnavailableMessage(accounts, now),
      cooldownUntil: null,
    };
  }
  const excluded = new Set(input.excludeIds ?? []);
  const usage = await getAccountUsageMap(
    query,
    input.workspaceId,
    accounts.map((account) => account.id),
    now,
  );
  const required = Math.max(0, input.requiredUsd ?? 0);
  const allowOverBudgetFallback = accounts.length === 1;

  for (const account of accounts) {
    if (excluded.has(account.id)) continue;
    if (!isHealthyStatus(account, now)) continue;
    const used = usage.get(account.id) ?? 0;
    const cap = account.budgetCapUsd;
    if (cap !== null) {
      const fits =
        required > 0 ? withinBudget(used, required, cap) : used < cap - 1e-9;
      if (!fits) {
        if (!allowOverBudgetFallback && input.markOverBudgetExhausted !== false) {
          await markApifyAccountFailure(
            input.workspaceId,
            account.id,
            new AccountBudgetCapError(used, cap, required, account.label, account.id),
            { now, client: query },
          );
        }
        if (!allowOverBudgetFallback) continue;
      }
    }
    if (account.status === "cooldown") {
      await query
        .query(
          `update provider_connections
              set status = 'active', cooldown_until = null, updated_at = $3
            where workspace_id = $1 and id = $2 and status = 'cooldown'`,
          [input.workspaceId, account.id, now.toISOString()],
        )
        .catch(() => undefined);
      account.status = "active";
      account.cooldownUntil = null;
    }
    const cooldownUntil =
      futureCooldownUntil(accounts, now) ?? null;
    return { account, accounts, message: null, cooldownUntil };
  }

  const futureCooldowns = accounts
    .filter((account) => account.enabled && account.cooldownUntil)
    .map((account) => new Date(account.cooldownUntil as string).getTime())
    .filter((time) => Number.isFinite(time) && time > now.getTime())
    .sort((a, b) => a - b);
  return {
    account: null,
    accounts,
    message: allAccountsUnavailableMessage(accounts, now),
    cooldownUntil: futureCooldowns.length ? new Date(futureCooldowns[0]).toISOString() : null,
  };
}

function futureCooldownUntil(accounts: ApifyAccountRow[], now: Date): string | null {
  const times = accounts
    .filter((account) => account.enabled && account.cooldownUntil)
    .map((account) => new Date(account.cooldownUntil as string).getTime())
    .filter((time) => Number.isFinite(time) && time > now.getTime())
    .sort((a, b) => a - b);
  return times.length ? new Date(times[0]).toISOString() : null;
}

export interface AccountFailureClassification {
  status: "cooldown" | "exhausted" | "invalid" | null;
  retryAfterMs: number | null;
  message: string;
}

function errorStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const record = error as {
    status?: unknown;
    statusCode?: unknown;
    response?: { status?: unknown; statusCode?: unknown };
  };
  for (const value of [
    record.status,
    record.statusCode,
    record.response?.status,
    record.response?.statusCode,
  ]) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

export function extractRetryAfterMs(error: unknown, nowMs: number = Date.now()): number | null {
  if (!error || typeof error !== "object") return null;
  const record = error as {
    retryAfterMs?: unknown;
    retryAfter?: unknown;
    headers?: Headers | Record<string, unknown>;
    response?: { headers?: Headers | Record<string, unknown> };
  };
  if (typeof record.retryAfterMs === "number" && Number.isFinite(record.retryAfterMs)) {
    return Math.max(0, Math.round(record.retryAfterMs));
  }
  const headersList = [record.headers, record.response?.headers];
  for (const headers of headersList) {
    if (!headers) continue;
    let raw: string | null | undefined;
    if (typeof (headers as Headers).get === "function") {
      raw = (headers as Headers).get("retry-after");
    } else {
      const plain = headers as Record<string, unknown>;
      const key = Object.keys(plain).find((k) => k.toLowerCase() === "retry-after");
      raw = key ? String(plain[key]) : undefined;
    }
    const parsed = parseRetryAfter(raw ?? null, nowMs);
    if (parsed !== null) return parsed;
  }
  if (typeof record.retryAfter === "number" && Number.isFinite(record.retryAfter)) {
    return Math.max(0, Math.round(record.retryAfter * 1000));
  }
  if (typeof record.retryAfter === "string") {
    const parsed = parseRetryAfter(record.retryAfter, nowMs);
    if (parsed !== null) return parsed;
  }
  const message = error instanceof Error ? error.message : "";
  const headerMatch = message.match(/retry-after\s*[:=]\s*([^\s,;]+)/i);
  if (headerMatch) {
    const parsed = parseRetryAfter(headerMatch[1], nowMs);
    if (parsed !== null) return parsed;
  }
  return null;
}

export function classifyApifyAccountFailure(error: unknown): AccountFailureClassification {
  const message = sanitizeApifyError(error);
  const statusCode = errorStatus(error);
  const retryAfterMs = extractRetryAfterMs(error);

  if (
    error instanceof AccountBudgetCapError ||
    (error instanceof Error && (error as { code?: string }).code === "ACCOUNT_BUDGET_CAP") ||
    statusCode === 402 ||
    /\(http\s*402\)|\b402\b|quota|out of credits|credit(s)? (limit|exhausted|remaining)|payment required|insufficient (funds|credit|balance)|billing/i.test(
      message,
    )
  ) {
    return { status: "exhausted", retryAfterMs: null, message };
  }
  if (
    statusCode === 401 ||
    statusCode === 403 ||
    /\(http\s*40[13]\)|\b40[13]\b|unauthor(i[sz]ed|ized)|invalid token|token.{0,20}invalid|invalid.{0,20}token|authentication|forbidden/i.test(
      message,
    )
  ) {
    return { status: "invalid", retryAfterMs: null, message };
  }
  if (
    statusCode === 429 ||
    /\(http\s*429\)|\b429\b|rate[ _-]?limit|too many requests/i.test(message)
  ) {
    return {
      status: "cooldown",
      retryAfterMs: retryAfterMs !== null && retryAfterMs > 0 ? retryAfterMs : DEFAULT_ACCOUNT_COOLDOWN_MS,
      message,
    };
  }
  return { status: null, retryAfterMs, message };
}

export async function markApifyAccountFailure(
  workspaceId: string,
  accountId: string,
  error: unknown,
  opts: { now?: Date; client?: DbQuery; forcedStatus?: "cooldown" | "exhausted" | "invalid" } = {},
): Promise<AccountFailureClassification & { cooldownUntil: string | null } | null> {
  const now = opts.now ?? new Date();
  const classified = classifyApifyAccountFailure(error);
  const status = opts.forcedStatus ?? classified.status;
  if (!status) {
    return {
      ...classified,
      retryAfterMs: classified.retryAfterMs,
      cooldownUntil: null,
    };
  }
  const retryAfterMs =
    status === "cooldown"
      ? classified.retryAfterMs && classified.retryAfterMs > 0
        ? classified.retryAfterMs
        : extractRetryAfterMs(error) && (extractRetryAfterMs(error) as number) > 0
          ? (extractRetryAfterMs(error) as number)
          : DEFAULT_ACCOUNT_COOLDOWN_MS
      : null;
  const cooldownUntil =
    status === "cooldown" ? new Date(now.getTime() + (retryAfterMs ?? DEFAULT_ACCOUNT_COOLDOWN_MS)) : null;
  const query: DbQuery = opts.client ?? pool;
  await query.query(
    `update provider_connections
        set status = $3,
            cooldown_until = $4,
            last_error = $5,
            last_error_at = $6,
            updated_at = $6
      where workspace_id = $1 and id = $2 and provider = 'apify'`,
    [
      workspaceId,
      accountId,
      status,
      cooldownUntil ? cooldownUntil.toISOString() : null,
      classified.message.slice(0, 500),
      now.toISOString(),
    ],
  );
  return {
    ...classified,
    status,
    retryAfterMs,
    cooldownUntil: cooldownUntil ? cooldownUntil.toISOString() : null,
  };
}

export async function markApifyAccountSuccess(
  workspaceId: string,
  accountId: string,
  opts: { now?: Date; client?: DbQuery } = {},
): Promise<void> {
  const now = opts.now ?? new Date();
  const query: DbQuery = opts.client ?? pool;
  await query.query(
    `update provider_connections
        set status = case when status = 'cooldown' then 'active' else status end,
            cooldown_until = null,
            last_error = case when status = 'cooldown' then null else last_error end,
            updated_at = $3
      where workspace_id = $1 and id = $2 and provider = 'apify'`,
    [workspaceId, accountId, now.toISOString()],
  );
}

export function decryptAccountToken(
  account: ApifyAccountRow,
  workspaceId: string,
): string {
  if (!account.secretCiphertext) throw new Error("Account has no stored key");
  return decryptSecret(account.secretCiphertext, {
    workspaceId,
    connectionId: account.id,
    provider: account.provider,
    masterKey: env.OPENEDEN_MASTER_KEY,
  });
}

export function encryptAccountToken(
  account: Pick<ApifyAccountRow, "id" | "provider">,
  workspaceId: string,
  token: string,
) {
  return encryptSecret(token, {
    workspaceId,
    connectionId: account.id,
    provider: account.provider,
    masterKey: env.OPENEDEN_MASTER_KEY,
  });
}

export function validateAccountTokenFormat(token: string): string | null {
  const value = (token || "").trim();
  if (!value) return "Apify token is required.";
  if (value.length < 15) return "Apify token looks too short (expected apify_api_…).";
  if (!value.startsWith("apify_api_")) return "Apify token must start with apify_api_.";
  return null;
}

export function validateAccountBudgetCap(value: unknown, allowNull = true): number | null {
  if (value === null || value === undefined || value === "") {
    if (allowNull) return null;
    throw new SettingsValidationError("Budget cap must be a number.");
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new SettingsValidationError("Budget cap must be a number.");
  }
  if (value < MIN_ACCOUNT_BUDGET_CAP_USD || value > MAX_ACCOUNT_BUDGET_CAP_USD) {
    throw new SettingsValidationError(
      `Account budget cap must be between $${MIN_ACCOUNT_BUDGET_CAP_USD} and $${MAX_ACCOUNT_BUDGET_CAP_USD}.`,
    );
  }
  return Math.round(value * 100) / 100;
}

export function validateAccountLabel(value: unknown): string {
  if (typeof value !== "string") throw new SettingsValidationError("Account label is required.");
  const trimmed = value.trim();
  if (!trimmed) throw new SettingsValidationError("Account label is required.");
  if (trimmed.length > 80) throw new SettingsValidationError("Account label must be 80 characters or fewer.");
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new SettingsValidationError("Account label cannot contain control characters.");
  }
  return trimmed;
}

export async function testAccountToken(
  token: string,
  opts: {
    workspaceId?: string;
    workspaceDemoMode?: boolean | null;
    connectionStatus?: string | null;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<{ result: ApifyTestResult; demo: boolean }> {
  const demo = shouldUseDemoApify({
    token,
    workspaceDemoMode: opts.workspaceDemoMode,
    instanceDemoMode: isDemoMode(),
    connectionStatus: opts.connectionStatus,
  });
  const client = getApifyClient({
    demoMode: demo,
    token,
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
  });
  const result = await client.testConnection(token);
  return { result, demo };
}

export interface CreateAccountInput {
  workspaceId: string;
  token: string;
  label?: string;
  budgetCapUsd?: number | null;
  priority?: number;
  enabled?: boolean;
  now?: Date;
  workspaceDemoMode?: boolean | null;
  client?: DbQuery;
  fetchImpl?: typeof fetch;
  skipTest?: boolean;
}

export async function createApifyAccount(
  input: CreateAccountInput,
): Promise<{ account: PublicApifyAccount; accounts: PublicApifyAccount[] }> {
  const token = input.token.trim();
  const formatError = validateAccountTokenFormat(token);
  if (formatError) throw new SettingsValidationError(formatError);
  const query: DbQuery = input.client ?? pool;
  const now = input.now ?? new Date();
  const existing = await listApifyAccountRows(input.workspaceId, query);
  const label = input.label !== undefined
    ? validateAccountLabel(input.label)
    : `Apify account ${existing.length + 1}`;
  const cap = input.budgetCapUsd === undefined ? null : validateAccountBudgetCap(input.budgetCapUsd);
  const demo = shouldUseDemoApify({
    token,
    workspaceDemoMode: input.workspaceDemoMode,
    instanceDemoMode: isDemoMode(),
  });
  if (!demo && !input.skipTest) {
    const { result } = await testAccountToken(token, {
      workspaceId: input.workspaceId,
      workspaceDemoMode: input.workspaceDemoMode,
      fetchImpl: input.fetchImpl,
    });
    if (!result.ok) {
      throw new SettingsValidationError(result.error ?? "Apify rejected the token.");
    }
  }
  const id = `conn-${randomId()}`;
  const encrypted = encryptAccountToken({ id, provider: "apify" }, input.workspaceId, token);
  const maxPriority = existing.reduce((max, account) => Math.max(max, account.priority), 0);
  const priority =
    typeof input.priority === "number" && Number.isFinite(input.priority)
      ? Math.max(1, Math.floor(input.priority))
      : maxPriority + 1;
  const status = demo ? "demo" : "active";
  await query.query(
    `insert into provider_connections
       (id, workspace_id, provider, label, secret_ciphertext, key_version, last4, status,
        tested_at, budget_cap_usd, actor_config, priority, enabled, created_at, updated_at)
     values ($1, $2, 'apify', $3, $4, $5, $6, $7, $8, $9, '{}'::jsonb, $10, $11, $8, $8)`,
    [
      id,
      input.workspaceId,
      label,
      encrypted.ciphertext,
      encrypted.keyVersion,
      encrypted.last4,
      status,
      now.toISOString(),
      cap === null ? null : cap.toFixed(4),
      priority,
      input.enabled ?? true,
    ],
  );
  if (input.priority !== undefined) await normalizeAccountPriorities(input.workspaceId, query);
  const accounts = await listPublicApifyAccounts(input.workspaceId, { now, client: query });
  return {
    account: accounts.find((account) => account.id === id) ?? accounts[accounts.length - 1],
    accounts,
  };
}

function randomId(): string {
  return globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function normalizeAccountPriorities(
  workspaceId: string,
  client?: DbQuery,
): Promise<void> {
  const query: DbQuery = client ?? pool;
  const rows = await listApifyAccountRows(workspaceId, query);
  for (let index = 0; index < rows.length; index += 1) {
    const nextPriority = index + 1;
    if (rows[index].priority === nextPriority) continue;
    await query.query(
      `update provider_connections set priority = $3, updated_at = now()
        where workspace_id = $1 and id = $2`,
      [workspaceId, rows[index].id, nextPriority],
    );
  }
}

export interface UpdateApifyAccountInput {
  workspaceId: string;
  accountId: string;
  label?: string;
  budgetCapUsd?: number | null;
  enabled?: boolean;
  token?: string;
  priority?: number;
  now?: Date;
  workspaceDemoMode?: boolean | null;
  fetchImpl?: typeof fetch;
  skipTest?: boolean;
}

export async function updateApifyAccount(
  input: UpdateApifyAccountInput,
): Promise<{ account: PublicApifyAccount; accounts: PublicApifyAccount[] }> {
  const query: DbQuery = pool;
  const now = input.now ?? new Date();
  const existing = await getApifyAccountRow(input.workspaceId, input.accountId, query);
  if (!existing) throw new ApifyAccountNotFoundError();
  const sets: string[] = [];
  const values: unknown[] = [];
  const add = (col: string, value: unknown) => {
    values.push(value);
    sets.push(`${col} = $${values.length}`);
  };

  let token: string | null = null;
  if (input.label !== undefined) add("label", validateAccountLabel(input.label));
  if (input.budgetCapUsd !== undefined) {
    const cap = validateAccountBudgetCap(input.budgetCapUsd);
    add("budget_cap_usd", cap === null ? null : cap.toFixed(4));
    if (existing.status === "exhausted" && input.enabled !== false) {
      add("status", "active");
      add("cooldown_until", null);
      add("last_error", null);
      add("last_error_at", null);
    }
  }
  if (input.enabled !== undefined) {
    if (typeof input.enabled !== "boolean") {
      throw new SettingsValidationError("enabled must be a boolean.");
    }
    add("enabled", input.enabled);
    if (input.enabled) {
      if (existing.status === "disabled") {
        add("status", "active");
      }
    } else {
      add("status", "disabled");
      add("cooldown_until", null);
    }
  }
  if (input.priority !== undefined) {
    if (!Number.isFinite(input.priority)) throw new SettingsValidationError("Priority must be a number.");
    add("priority", Math.max(1, Math.floor(input.priority)));
  }
  if (input.token !== undefined) {
    token = input.token.trim();
    const formatError = validateAccountTokenFormat(token);
    if (formatError) throw new SettingsValidationError(formatError);
    const demo = shouldUseDemoApify({
      token,
      workspaceDemoMode: input.workspaceDemoMode,
      instanceDemoMode: isDemoMode(),
    });
    if (!demo && !input.skipTest) {
      const { result } = await testAccountToken(token, {
        workspaceId: input.workspaceId,
        workspaceDemoMode: input.workspaceDemoMode,
        fetchImpl: input.fetchImpl,
      });
      if (!result.ok) {
        throw new SettingsValidationError(result.error ?? "Apify rejected the token.");
      }
    }
    const encrypted = encryptAccountToken(existing, input.workspaceId, token);
    add("secret_ciphertext", encrypted.ciphertext);
    add("key_version", encrypted.keyVersion);
    add("last4", encrypted.last4);
    add("status", demo ? "demo" : "active");
    add("enabled", true);
    add("cooldown_until", null);
    add("last_error", null);
    add("last_error_at", null);
    add("tested_at", now.toISOString());
  }
  if (!sets.length) {
    throw new SettingsValidationError("Provide at least one account field to update.");
  }
  add("updated_at", now.toISOString());
  values.push(input.workspaceId, input.accountId);
  await query.query(
    `update provider_connections
        set ${sets.join(", ")}
      where workspace_id = $${values.length - 1} and id = $${values.length} and provider = 'apify'`,
    values,
  );
  if (input.priority !== undefined) await normalizeAccountPriorities(input.workspaceId, query);
  const accounts = await listPublicApifyAccounts(input.workspaceId, { now, client: query });
  const account = accounts.find((entry) => entry.id === input.accountId);
  if (!account) throw new ApifyAccountNotFoundError();
  return { account, accounts };
}

export async function reorderApifyAccounts(input: {
  workspaceId: string;
  accountIds: string[];
  now?: Date;
}): Promise<PublicApifyAccount[]> {
  const query: DbQuery = pool;
  const existing = await listApifyAccountRows(input.workspaceId, query);
  const existingIds = new Set(existing.map((account) => account.id));
  const requested = input.accountIds.map((id) => String(id));
  if (requested.length !== new Set(requested).size) {
    throw new SettingsValidationError("Account order contains duplicates.");
  }
  if (requested.some((id) => !existingIds.has(id))) {
    throw new SettingsValidationError("Account order contains an unknown account.");
  }
  if (requested.length !== existing.length) {
    throw new SettingsValidationError("Account order must include every Apify account exactly once.");
  }
  const now = input.now ?? new Date();
  for (let index = 0; index < requested.length; index += 1) {
    await query.query(
      `update provider_connections
          set priority = $3, updated_at = $4
        where workspace_id = $1 and id = $2 and provider = 'apify'`,
      [input.workspaceId, requested[index], index + 1, now.toISOString()],
    );
  }
  return listPublicApifyAccounts(input.workspaceId, { now, client: query });
}

export async function deleteApifyAccount(input: {
  workspaceId: string;
  accountId: string;
  now?: Date;
}): Promise<{ deleted: boolean; accounts: PublicApifyAccount[] }> {
  const query: DbQuery = pool;
  const existing = await getApifyAccountRow(input.workspaceId, input.accountId, query);
  if (!existing) throw new ApifyAccountNotFoundError();
  await query.query(
    "delete from provider_connections where workspace_id = $1 and id = $2 and provider = 'apify'",
    [input.workspaceId, input.accountId],
  );
  await normalizeAccountPriorities(input.workspaceId, query);
  const accounts = await listPublicApifyAccounts(input.workspaceId, {
    now: input.now ?? new Date(),
    client: query,
  });
  return { deleted: true, accounts };
}

export async function testStoredApifyAccount(input: {
  workspaceId: string;
  accountId?: string;
  token?: string;
  now?: Date;
  workspaceDemoMode?: boolean | null;
  fetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  username?: string;
  plan?: string;
  error?: string;
  demo: boolean;
  last4: string | null;
  testedAt?: string;
  account?: PublicApifyAccount;
  accounts: PublicApifyAccount[];
}> {
  const query: DbQuery = pool;
  const now = input.now ?? new Date();
  const account = input.accountId
    ? await getApifyAccountRow(input.workspaceId, input.accountId, query)
    : await getPrimaryApifyAccountRow(input.workspaceId, query);
  if (!account) {
    if (input.accountId) throw new ApifyAccountNotFoundError();
    return {
      ok: false,
      error: "No Apify account found.",
      demo: false,
      last4: null,
      accounts: await listPublicApifyAccounts(input.workspaceId, { now, client: query }),
    };
  }
  let token = input.token?.trim() ?? "";
  const usedStored = !token;
  if (usedStored) {
    const demoWorkspace =
      input.workspaceDemoMode ||
      isDemoMode() ||
      account.status === "demo" ||
      Boolean(account.last4 === "demo");
    if (account.secretCiphertext) {
      try {
        token = decryptAccountToken(account, input.workspaceId);
      } catch {
        await markApifyAccountFailure(
          input.workspaceId,
          account.id,
          new Error("Stored Apify key could not be decrypted. Replace the key."),
          { now, client: query, forcedStatus: "invalid" },
        );
        const accounts = await listPublicApifyAccounts(input.workspaceId, { now, client: query });
        return {
          ok: false,
          error: "Stored Apify key could not be decrypted. Replace the key.",
          demo: false,
          last4: account.last4,
          account: accounts.find((entry) => entry.id === account.id),
          accounts,
        };
      }
    } else if (demoWorkspace) {
      token = "apify_api_demo_local";
    } else {
      const accounts = await listPublicApifyAccounts(input.workspaceId, { now, client: query });
      return {
        ok: false,
        error: "No Apify key connected yet. Replace key to connect.",
        demo: false,
        last4: account.last4,
        account: accounts.find((entry) => entry.id === account.id),
        accounts,
      };
    }
  }
  const demo = shouldUseDemoApify({
    token,
    workspaceDemoMode: input.workspaceDemoMode,
    instanceDemoMode: isDemoMode(),
    connectionStatus: account.status,
  });
  const result = await getApifyClient({
    demoMode: demo,
    token,
    ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
  }).testConnection(token);
  const last4 = token.length >= 4 ? token.slice(-4) : account.last4;
  if (usedStored) {
    if (result.ok) {
      await query.query(
        `update provider_connections
            set status = $3,
                tested_at = $4,
                cooldown_until = null,
                last_error = null,
                last_error_at = null,
                enabled = true,
                updated_at = $4
          where workspace_id = $1 and id = $2 and provider = 'apify'`,
        [
          input.workspaceId,
          account.id,
          demo || account.status === "demo" ? "demo" : "active",
          now.toISOString(),
        ],
      );
    } else {
      const failed = classifyApifyAccountFailure(result.error ?? "Apify rejected the token");
      const nextStatus = failed.status === "cooldown" ? "cooldown" : "invalid";
      await markApifyAccountFailure(
        input.workspaceId,
        account.id,
        result.error ?? "Apify rejected the token",
        { now, client: query, forcedStatus: nextStatus },
      );
    }
  }
  const accounts = await listPublicApifyAccounts(input.workspaceId, { now, client: query });
  return {
    ok: result.ok,
    username: result.username,
    plan: result.plan,
    error: result.error,
    demo,
    last4: input.token ? last4 : (account.last4 ?? last4),
    testedAt: usedStored && result.ok ? now.toISOString() : undefined,
    account: accounts.find((entry) => entry.id === account.id),
    accounts,
  };
}

export { DEFAULT_BUDGET_CAP_USD, MIN_BUDGET_CAP_USD, MAX_BUDGET_CAP_USD };
