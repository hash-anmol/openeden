import { randomBytes, randomUUID } from "node:crypto";
import { pool } from "@/lib/db";
import { sha256Hex } from "@/lib/crypto";
import {
  API_TOKEN_SCOPES,
  isApiTokenScope,
  normalizeApiTokenScopes,
  type ApiTokenScope,
} from "@/lib/mcp/scopes";

export const API_TOKEN_PREFIX = "oe_pat_";
const TOKEN_PATTERN = /^oe_pat_[A-Za-z0-9_-]{16,}$/;
const MAX_TOKEN_NAME_LENGTH = 80;

export class TokenError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "TokenError";
    this.status = status;
    this.code = code;
  }
}

export type ApiTokenStatus = "active" | "revoked" | "expired";

export interface PublicApiToken {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiTokenScope[];
  lastUsedAt: string | null;
  revokedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  status: ApiTokenStatus;
}

export interface CreatedApiToken {
  token: PublicApiToken;
  plaintext: string;
}

export interface ApiTokenAuth {
  tokenId: string;
  workspaceId: string;
  userId: string;
  name: string;
  prefix: string;
  scopes: ApiTokenScope[];
  expiresAt: string | null;
}

interface ApiTokenRow {
  id: string;
  workspace_id: string;
  user_id: string;
  name: string;
  prefix: string;
  scopes: unknown;
  last_used_at: Date | string | null;
  revoked_at: Date | string | null;
  expires_at: Date | string | null;
  created_at: Date | string;
}

function toIso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function hashApiToken(token: string): string {
  return sha256Hex(token);
}

export function generateApiToken(): { token: string; hash: string; prefix: string } {
  const token = `${API_TOKEN_PREFIX}${randomBytes(24).toString("base64url")}`;
  return {
    token,
    hash: hashApiToken(token),
    prefix: token.slice(0, API_TOKEN_PREFIX.length + 4),
  };
}

function tokenStatus(row: Pick<ApiTokenRow, "revoked_at" | "expires_at">, now = new Date()): ApiTokenStatus {
  if (row.revoked_at) return "revoked";
  if (row.expires_at) {
    const expires = new Date(row.expires_at);
    if (Number.isFinite(expires.getTime()) && expires.getTime() <= now.getTime()) return "expired";
  }
  return "active";
}

function toPublicToken(row: ApiTokenRow): PublicApiToken {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: normalizeApiTokenScopes(row.scopes),
    lastUsedAt: toIso(row.last_used_at),
    revokedAt: toIso(row.revoked_at),
    expiresAt: toIso(row.expires_at),
    createdAt: toIso(row.created_at) ?? new Date(0).toISOString(),
    status: tokenStatus(row),
  };
}

function parseExpiration(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new TokenError(400, "INVALID_EXPIRY", "Expiration must be a valid ISO date.");
  }
  return date;
}

function validateScopes(input: unknown): ApiTokenScope[] {
  if (!Array.isArray(input)) {
    throw new TokenError(400, "INVALID_SCOPES", "Provide at least one API token scope.");
  }
  const invalid = input.filter((value) => typeof value !== "string" || !isApiTokenScope(value));
  if (invalid.length > 0) {
    throw new TokenError(
      400,
      "INVALID_SCOPES",
      `Unknown scope. Choose from: ${API_TOKEN_SCOPES.join(", ")}.`,
    );
  }
  const scopes = normalizeApiTokenScopes(input);
  if (scopes.length === 0) {
    throw new TokenError(400, "INVALID_SCOPES", "Select at least one API token scope.");
  }
  return scopes;
}

export async function createApiToken(input: {
  workspaceId: string;
  userId: string;
  name: string;
  scopes: unknown;
  expiresAt?: Date | string | null;
}): Promise<CreatedApiToken> {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) throw new TokenError(400, "INVALID_NAME", "Token name is required.");
  if (name.length > MAX_TOKEN_NAME_LENGTH) {
    throw new TokenError(
      400,
      "INVALID_NAME",
      `Token name must be ${MAX_TOKEN_NAME_LENGTH} characters or fewer.`,
    );
  }
  if (/[\u0000-\u001f\u007f]/.test(name)) {
    throw new TokenError(400, "INVALID_NAME", "Token name cannot contain control characters.");
  }
  const scopes = validateScopes(input.scopes);
  const expiresAt = parseExpiration(input.expiresAt);
  const generated = generateApiToken();
  const id = `tok-${randomUUID()}`;

  const result = await pool.query<ApiTokenRow>(
    `insert into api_tokens
       (id, workspace_id, user_id, name, token_hash, prefix, scopes, expires_at, created_at)
     values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, now())
     returning id, workspace_id, user_id, name, prefix, scopes,
               last_used_at, revoked_at, expires_at, created_at`,
    [
      id,
      input.workspaceId,
      input.userId,
      name,
      generated.hash,
      generated.prefix,
      JSON.stringify(scopes),
      expiresAt ? expiresAt.toISOString() : null,
    ],
  );
  const row = result.rows[0];
  if (!row) throw new TokenError(500, "TOKEN_CREATE_FAILED", "Could not create API token.");
  return { token: toPublicToken(row), plaintext: generated.token };
}

export async function listApiTokens(workspaceId: string): Promise<PublicApiToken[]> {
  const result = await pool.query<ApiTokenRow>(
    `select id, workspace_id, user_id, name, prefix, scopes,
            last_used_at, revoked_at, expires_at, created_at
       from api_tokens
      where workspace_id = $1
      order by created_at desc, id desc`,
    [workspaceId],
  );
  return result.rows.map(toPublicToken);
}

export async function revokeApiToken(
  workspaceId: string,
  tokenId: string,
): Promise<PublicApiToken> {
  const id = tokenId.trim();
  if (!id) throw new TokenError(400, "INVALID_TOKEN", "Token id is required.");
  const result = await pool.query<ApiTokenRow>(
    `update api_tokens
        set revoked_at = coalesce(revoked_at, now())
      where workspace_id = $1 and id = $2
      returning id, workspace_id, user_id, name, prefix, scopes,
                last_used_at, revoked_at, expires_at, created_at`,
    [workspaceId, id],
  );
  const row = result.rows[0];
  if (!row) throw new TokenError(404, "NOT_FOUND", "API token not found in this workspace.");
  return toPublicToken(row);
}

export function extractApiToken(request: Request): string | null {
  const authorization = request.headers.get("authorization")?.trim();
  if (authorization) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    const candidate = match?.[1]?.trim();
    if (candidate && TOKEN_PATTERN.test(candidate)) return candidate;
  }
  const apiKey = request.headers.get("x-api-key")?.trim();
  if (apiKey && TOKEN_PATTERN.test(apiKey)) return apiKey;
  return null;
}

export async function authenticateApiToken(token: string): Promise<ApiTokenAuth | null> {
  const trimmed = token.trim();
  if (!trimmed || !TOKEN_PATTERN.test(trimmed)) return null;
  const hash = hashApiToken(trimmed);
  const result = await pool.query<ApiTokenRow>(
    `select id, workspace_id, user_id, name, prefix, scopes,
            last_used_at, revoked_at, expires_at, created_at
       from api_tokens
      where token_hash = $1
      limit 1`,
    [hash],
  );
  const row = result.rows[0];
  if (!row) return null;
  if (tokenStatus(row) !== "active") return null;

  await pool
    .query(
      `update api_tokens
          set last_used_at = now()
        where id = $1
          and (last_used_at is null or last_used_at < now() - interval '1 minute')`,
      [row.id],
    )
    .catch(() => undefined);

  return {
    tokenId: row.id,
    workspaceId: row.workspace_id,
    userId: row.user_id,
    name: row.name,
    prefix: row.prefix,
    scopes: normalizeApiTokenScopes(row.scopes),
    expiresAt: toIso(row.expires_at),
  };
}

export async function authenticateApiRequest(request: Request): Promise<ApiTokenAuth | null> {
  const token = extractApiToken(request);
  if (!token) return null;
  return authenticateApiToken(token);
}
