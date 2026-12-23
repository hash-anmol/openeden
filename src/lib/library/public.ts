import { createHash } from "node:crypto";

export const LIBRARY_PLATFORMS = ["x", "linkedin", "instagram", "youtube"] as const;
export type LibraryPlatform = (typeof LIBRARY_PLATFORMS)[number];

export const MAX_CONTRIBUTION_ITEMS = 500;
export const MAX_CHANGES_LIMIT = 500;
export const DEFAULT_CREATOR_LIMIT = 50;
export const MAX_CREATOR_LIMIT = 100;
export const DEFAULT_RATE_LIMIT = 500;
export const RATE_LIMIT_WINDOW_SECONDS = 60;

const PRIVATE_KEY_SEGMENTS = new Set([
  "email",
  "emails",
  "mail",
  "workspace",
  "workspaceid",
  "user",
  "userid",
  "uid",
  "token",
  "tokens",
  "ingesttoken",
  "apikey",
  "secret",
  "secrets",
  "password",
  "passwd",
  "pwd",
  "private",
  "note",
  "notes",
  "list",
  "lists",
  "listid",
  "savedposts",
  "mediabytes",
  "bytes",
  "base64",
  "cookie",
  "cookies",
  "session",
  "sessions",
  "credential",
  "credentials",
  "key",
  "keys",
  "ciphertext",
  "last4",
]);

function splitKey(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function isPrivateKey(key: string): boolean {
  const parts = splitKey(key);
  if (parts.some((part) => PRIVATE_KEY_SEGMENTS.has(part))) return true;
  const compact = parts.join("");
  return compact === "email" || compact === "workspaceid" || compact === "userid";
}

function snakeToCamel(key: string): string {
  if (!key.includes("_")) return key;
  return key.replace(/_+([a-zA-Z0-9])/g, (_, ch: string) => ch.toUpperCase());
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    !(value instanceof Date)
  );
}

/**
 * Convert snake_case keys to camelCase recursively so the API accepts both
 * wire styles while strict zod schemas still reject unknown/private fields.
 */
export function camelizeKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(camelizeKeys);
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [rawKey, rawValue] of Object.entries(value)) {
    const key = snakeToCamel(rawKey);
    out[key] = camelizeKeys(rawValue);
  }
  return out;
}

function isDataUrl(value: string): boolean {
  return /^\s*data:/i.test(value);
}

function looksLikeBase64Blob(value: string): boolean {
  return value.length > 8192 && /^[A-Za-z0-9+/=\s]+$/.test(value);
}

/**
 * Recursively remove private fields and media bytes from arbitrary JSON.
 * Used for raw payloads and as defence-in-depth when reading change_log.
 */
export function stripPrivateFields(value: unknown, depth = 0): unknown {
  if (depth > 12) return null;
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === "string") {
    if (isDataUrl(value) || looksLikeBase64Blob(value)) return null;
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return value
      .map((item) => stripPrivateFields(item, depth + 1))
      .filter((item) => item !== undefined);
  }
  if (!isPlainObject(value)) return null;
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (isPrivateKey(key)) continue;
    if (typeof raw === "string" && (isDataUrl(raw) || looksLikeBase64Blob(raw))) continue;
    const cleaned = stripPrivateFields(raw, depth + 1);
    if (cleaned !== undefined) out[key] = cleaned;
  }
  return out;
}

export function sanitizeRawRecord(
  raw: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!raw) return null;
  const cleaned = stripPrivateFields(raw);
  return isPlainObject(cleaned) ? cleaned : null;
}

export function isPublicUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

const MEDIA_STRING_KEYS = [
  "type",
  "src",
  "url",
  "thumbnailUrl",
  "thumbnail",
  "alt",
  "width",
  "height",
  "durationMs",
] as const;

export function sanitizeMedia(media: unknown): unknown | null {
  if (media === null || media === undefined) return null;
  const wasArray = Array.isArray(media);
  const list = wasArray ? media : [media];
  const out: Record<string, unknown>[] = [];
  for (const item of list.slice(0, 20)) {
    if (typeof item === "string") {
      if (!isPublicUrl(item)) continue;
      out.push({ type: "image", src: item.trim() });
      continue;
    }
    if (!isPlainObject(item)) continue;
    const cleaned: Record<string, unknown> = {};
    for (const key of MEDIA_STRING_KEYS) {
      const value = item[key];
      if (value === undefined || value === null) continue;
      if (key === "type" || key === "alt") {
        if (typeof value === "string") cleaned[key] = value.slice(0, 500);
      } else if (key === "width" || key === "height" || key === "durationMs") {
        if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
          cleaned[key] = Math.round(value);
        }
      } else if (typeof value === "string" && isPublicUrl(value)) {
        cleaned[key] = value.trim();
      }
    }
    const hasUrl =
      typeof cleaned.src === "string" ||
      typeof cleaned.url === "string" ||
      typeof cleaned.thumbnailUrl === "string" ||
      typeof cleaned.thumbnail === "string";
    if (hasUrl) out.push(cleaned);
  }
  if (!out.length) return null;
  return wasArray ? out : out[0];
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .filter((key) => obj[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`)
    .join(",")}}`;
}

export function hashPayload(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

export function normalizeHandle(handle: string): string {
  return handle.trim().replace(/^@+/, "").trim();
}

export function isValidDate(value: unknown): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

export function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function creatorPublicPayload(input: {
  id: string;
  platform: string;
  handle: string;
  name: string;
  avatarUrl?: string | null;
  bio?: string | null;
  followers?: number;
  publicPostCount?: number;
  contributorCount?: number;
  actor?: string | null;
  updatedAt: Date | string;
}) {
  const updatedAt =
    input.updatedAt instanceof Date ? input.updatedAt.toISOString() : input.updatedAt;
  return {
    id: input.id,
    platform: input.platform,
    handle: input.handle,
    name: input.name,
    avatarUrl: input.avatarUrl ?? null,
    bio: input.bio ?? "",
    followers: input.followers ?? 0,
    publicPostCount: input.publicPostCount ?? 0,
    contributorCount: input.contributorCount ?? 0,
    actor: input.actor ?? null,
    updatedAt,
  };
}

export function libraryUrl(baseUrl: string, path: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  const withBase = /\/api\/v1$/i.test(trimmed)
    ? trimmed
    : `${trimmed}/api/v1`;
  const suffix = path.startsWith("/") ? path : `/${path}`;
  return `${withBase}${suffix}`;
}

export function parseBoolEnv(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return value === "1" || value.toLowerCase() === "true";
}
