import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import path from "node:path";
import { isPrivateOrReservedIp } from "@/lib/creators/youtube-metadata";
import {
  isProxiedMediaHost,
  normalizeMediaHostname,
} from "@/lib/media/urls";

export const MEDIA_PROXY_MAX_BYTES = 6 * 1024 * 1024;
export const MEDIA_PROXY_MAX_REDIRECTS = 4;
export const MEDIA_PROXY_TIMEOUT_MS = 8_000;
export const MEDIA_PROXY_CACHE_CONTROL =
  "public, max-age=86400, stale-while-revalidate=604800";

export const ALLOWED_PROXY_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

const MEMORY_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const MEMORY_CACHE_MAX_ENTRIES = 128;
const DISK_CACHE_MAX_BYTES = 96 * 1024 * 1024;
const DISK_CACHE_MAX_ENTRIES = 256;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type MediaProxyFailureCode =
  | "MISSING_URL"
  | "INVALID_URL"
  | "BLOCKED_HOST"
  | "BLOCKED_IP"
  | "DNS_ERROR"
  | "REDIRECT_BLOCKED"
  | "TOO_MANY_REDIRECTS"
  | "TIMEOUT"
  | "UPSTREAM_ERROR"
  | "UNSUPPORTED_MEDIA"
  | "TOO_LARGE";

export type MediaProxyValidationResult =
  | { ok: true; url: URL }
  | {
      ok: false;
      code: Extract<MediaProxyFailureCode, "MISSING_URL" | "INVALID_URL" | "BLOCKED_HOST">;
      error: string;
      status: number;
    };

export type MediaProxyResult =
  | {
      ok: true;
      body: Uint8Array;
      contentType: string;
      cached: boolean;
    }
  | {
      ok: false;
      code: MediaProxyFailureCode;
      error: string;
      status: number;
    };

export type MediaProxyFailure = Extract<MediaProxyResult, { ok: false }>;

export interface MediaProxyDeps {
  fetchImpl?: typeof fetch;
  lookup?: (hostname: string) => Promise<string[]>;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  cacheDir?: string | null;
  skipCache?: boolean;
}

interface MemoryCacheEntry {
  body: Uint8Array;
  contentType: string;
  bytes: number;
  storedAt: number;
}

const memoryCache = new Map<string, MemoryCacheEntry>();

export function clearMediaProxyMemoryCache(): void {
  memoryCache.clear();
}

export function mediaCacheKey(url: string): string {
  return createHash("sha256").update(url).digest("hex");
}

export function validateMediaProxyUrl(input: unknown): MediaProxyValidationResult {
  if (typeof input !== "string" || !input.trim()) {
    return {
      ok: false,
      code: "MISSING_URL",
      error: "Missing url parameter.",
      status: 400,
    };
  }
  const raw = input.trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return {
      ok: false,
      code: "INVALID_URL",
      error: "That is not a valid URL.",
      status: 400,
    };
  }
  if (url.protocol !== "https:") {
    return {
      ok: false,
      code: "INVALID_URL",
      error: "The media proxy only allows HTTPS URLs.",
      status: 400,
    };
  }
  if (url.username || url.password) {
    return {
      ok: false,
      code: "INVALID_URL",
      error: "URLs with credentials are not allowed.",
      status: 400,
    };
  }
  if (url.port && url.port !== "443") {
    return {
      ok: false,
      code: "INVALID_URL",
      error: "Custom ports are not allowed for proxied media.",
      status: 400,
    };
  }
  const rawHost = normalizeMediaHostname(url.hostname.replace(/^\[|\]$/g, ""));
  if (!rawHost || isIP(rawHost) !== 0 || url.hostname.startsWith("[")) {
    return {
      ok: false,
      code: "BLOCKED_HOST",
      error: "IP addresses are not allowed for proxied media.",
      status: 400,
    };
  }
  if (isPrivateOrReservedIp(rawHost)) {
    return {
      ok: false,
      code: "BLOCKED_HOST",
      error: "Private, loopback and link-local hosts are not allowed.",
      status: 400,
    };
  }
  if (!isProxiedMediaHost(rawHost)) {
    return {
      ok: false,
      code: "BLOCKED_HOST",
      error: `Blocked host ${rawHost}: only allowlisted social CDN hosts may be proxied.`,
      status: 400,
    };
  }
  return { ok: true, url };
}

async function defaultLookup(hostname: string): Promise<string[]> {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((entry) => entry.address);
}

async function assertPublicHostname(
  hostname: string,
  lookup: (hostname: string) => Promise<string[]>,
): Promise<MediaProxyFailure | null> {
  const host = normalizeMediaHostname(hostname.replace(/^\[|\]$/g, ""));
  if (!host || isIP(host) !== 0 || isPrivateOrReservedIp(host)) {
    return {
      ok: false,
      code: "BLOCKED_IP",
      error: "Blocked host: private, loopback or IP literal addresses are not allowed.",
      status: 403,
    };
  }
  let addresses: string[];
  try {
    addresses = await lookup(host);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      code: "DNS_ERROR",
      error: `Could not resolve ${host}: ${message}`,
      status: 502,
    };
  }
  if (!addresses.length) {
    return {
      ok: false,
      code: "DNS_ERROR",
      error: `Could not resolve ${host}.`,
      status: 502,
    };
  }
  if (
    addresses.some(
      (address) => isIP(address) === 0 || isPrivateOrReservedIp(address),
    )
  ) {
    return {
      ok: false,
      code: "BLOCKED_IP",
      error: `Blocked host ${host}: it resolves to a private, loopback or link-local address.`,
      status: 403,
    };
  }
  return null;
}

function normalizeContentType(value: string | null): string | null {
  const raw = (value ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (!raw) return null;
  return ALLOWED_PROXY_IMAGE_TYPES.has(raw) ? raw : null;
}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Ignore cancellation failures.
  }
}

async function readLimitedBody(
  response: Response,
  maxBytes: number,
): Promise<
  | { ok: true; body: Uint8Array }
  | { ok: false; code: "TOO_LARGE" | "UPSTREAM_ERROR"; error: string }
> {
  const lengthHeader = response.headers.get("content-length");
  if (lengthHeader) {
    const length = Number(lengthHeader);
    if (Number.isFinite(length) && length > maxBytes) {
      await cancelBody(response);
      return {
        ok: false,
        code: "TOO_LARGE",
        error: `Media response exceeds the ${maxBytes} byte limit.`,
      };
    }
  }
  if (!response.body) {
    const body = new Uint8Array(await response.arrayBuffer());
    if (body.byteLength > maxBytes) {
      return {
        ok: false,
        code: "TOO_LARGE",
        error: `Media response exceeds the ${maxBytes} byte limit.`,
      };
    }
    return { ok: true, body };
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return {
          ok: false,
          code: "TOO_LARGE",
          error: `Media response exceeds the ${maxBytes} byte limit.`,
        };
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return {
      ok: false,
      code: "UPSTREAM_ERROR",
      error: "Could not read the media response body.",
    };
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, body: merged };
}

function resolveCacheSettings(deps: MediaProxyDeps): { enabled: boolean; dir: string | null } {
  if (deps.skipCache) return { enabled: false, dir: null };
  if (deps.cacheDir !== undefined) {
    const configured = deps.cacheDir?.trim() ?? "";
    return configured
      ? { enabled: true, dir: path.resolve(configured) }
      : { enabled: false, dir: null };
  }
  const configured = process.env.OPENEDEN_MEDIA_CACHE_DIR?.trim() ?? "";
  if (configured) return { enabled: true, dir: path.resolve(configured) };
  if (process.env.NODE_ENV === "production") return { enabled: true, dir: null };
  return { enabled: false, dir: null };
}

function cachePaths(dir: string, key: string): { root: string; data: string; meta: string } {
  const root = path.resolve(dir);
  const data = path.resolve(root, key);
  const meta = path.resolve(root, `${key}.json`);
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (!data.startsWith(prefix) || !meta.startsWith(prefix)) {
    throw new Error("Refusing to access cache path outside the cache directory.");
  }
  return { root, data, meta };
}

function memoryCacheGet(key: string): MemoryCacheEntry | null {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  memoryCache.delete(key);
  memoryCache.set(key, entry);
  return entry;
}

function memoryCacheSet(key: string, body: Uint8Array, contentType: string): void {
  memoryCache.delete(key);
  memoryCache.set(key, {
    body,
    contentType,
    bytes: body.byteLength,
    storedAt: Date.now(),
  });
  let total = 0;
  for (const entry of memoryCache.values()) total += entry.bytes;
  while (memoryCache.size > MEMORY_CACHE_MAX_ENTRIES || total > MEMORY_CACHE_MAX_BYTES) {
    const oldest = memoryCache.keys().next().value as string | undefined;
    if (!oldest) break;
    const removed = memoryCache.get(oldest);
    memoryCache.delete(oldest);
    total -= removed?.bytes ?? 0;
  }
}

async function diskCacheGet(
  dir: string,
  key: string,
): Promise<{ body: Uint8Array; contentType: string } | null> {
  try {
    const paths = cachePaths(dir, key);
    const metaRaw = await readFile(paths.meta, "utf8");
    const meta = JSON.parse(metaRaw) as { contentType?: unknown; size?: unknown };
    const contentType = normalizeContentType(
      typeof meta.contentType === "string" ? meta.contentType : null,
    );
    if (!contentType) return null;
    const body = new Uint8Array(await readFile(paths.data));
    if (body.byteLength === 0 || body.byteLength > MEDIA_PROXY_MAX_BYTES) return null;
    if (
      typeof meta.size === "number" &&
      Number.isFinite(meta.size) &&
      meta.size !== body.byteLength
    ) {
      return null;
    }
    return { body, contentType };
  } catch {
    return null;
  }
}

async function pruneDiskCache(root: string): Promise<void> {
  try {
    const entries = await readdir(root, { withFileTypes: true });
    const files: { path: string; size: number; mtimeMs: number }[] = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (entry.name.endsWith(".json") || entry.name.includes(".tmp-")) continue;
      const fullPath = path.join(root, entry.name);
      try {
        const info = await stat(fullPath);
        files.push({ path: fullPath, size: info.size, mtimeMs: info.mtimeMs });
      } catch {
        // Skip files removed concurrently.
      }
    }
    files.sort((a, b) => a.mtimeMs - b.mtimeMs);
    let total = files.reduce((sum, file) => sum + file.size, 0);
    let count = files.length;
    let index = 0;
    while (index < files.length && (total > DISK_CACHE_MAX_BYTES || count > DISK_CACHE_MAX_ENTRIES)) {
      const file = files[index];
      index += 1;
      await unlink(file.path).catch(() => undefined);
      await unlink(`${file.path}.json`).catch(() => undefined);
      total -= file.size;
      count -= 1;
    }
  } catch {
    // Cache pruning is best-effort.
  }
}

async function diskCacheSet(
  dir: string,
  key: string,
  body: Uint8Array,
  contentType: string,
): Promise<void> {
  try {
    const paths = cachePaths(dir, key);
    await mkdir(paths.root, { recursive: true, mode: 0o700 });
    const token = randomUUID();
    const bodyTemp = path.join(paths.root, `.${key}.${token}.tmp`);
    const metaTemp = path.join(paths.root, `.${key}.${token}.json.tmp`);
    await writeFile(bodyTemp, body, { mode: 0o600 });
    await rename(bodyTemp, paths.data);
    await writeFile(
      metaTemp,
      JSON.stringify({
        contentType,
        size: body.byteLength,
        key,
      }),
      { mode: 0o600 },
    );
    await rename(metaTemp, paths.meta);
    await pruneDiskCache(paths.root);
  } catch {
    // Disk caching is optional; memory cache still works.
  }
}

async function readCache(
  url: string,
  deps: MediaProxyDeps,
): Promise<{ body: Uint8Array; contentType: string } | null> {
  const settings = resolveCacheSettings(deps);
  if (!settings.enabled) return null;
  const key = mediaCacheKey(url);
  const memory = memoryCacheGet(key);
  if (memory) return { body: memory.body, contentType: memory.contentType };
  if (!settings.dir) return null;
  const disk = await diskCacheGet(settings.dir, key);
  if (disk) {
    memoryCacheSet(key, disk.body, disk.contentType);
    return disk;
  }
  return null;
}

async function writeCache(
  url: string,
  body: Uint8Array,
  contentType: string,
  deps: MediaProxyDeps,
): Promise<void> {
  const settings = resolveCacheSettings(deps);
  if (!settings.enabled) return;
  const key = mediaCacheKey(url);
  memoryCacheSet(key, body, contentType);
  if (settings.dir) await diskCacheSet(settings.dir, key, body, contentType);
}

async function fetchAllowlistedMedia(
  startUrl: URL,
  options: {
    fetchImpl: typeof fetch;
    lookup: (hostname: string) => Promise<string[]>;
    maxRedirects: number;
    timeoutMs: number;
  },
): Promise<
  | { ok: true; response: Response; finalUrl: URL }
  | MediaProxyFailure
> {
  const signal = AbortSignal.timeout(options.timeoutMs);
  let currentUrl = startUrl;
  for (let redirects = 0; ; redirects += 1) {
    const hostFailure = await assertPublicHostname(currentUrl.hostname, options.lookup);
    if (hostFailure) return hostFailure;
    let response: Response;
    try {
      response = await options.fetchImpl(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        headers: {
          Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.1",
          "User-Agent": "OpenEden/0.1 (+https://github.com/hash-anmol/openeden)",
        },
        signal,
        cache: "no-store",
      });
    } catch (error) {
      const name = (error as { name?: string } | null)?.name ?? "";
      if (name === "TimeoutError" || name === "AbortError" || signal.aborted) {
        return {
          ok: false,
          code: "TIMEOUT",
          error: "Timed out fetching proxied media.",
          status: 504,
        };
      }
      return {
        ok: false,
        code: "UPSTREAM_ERROR",
        error: "Could not reach the media host.",
        status: 502,
      };
    }
    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get("location");
      await cancelBody(response);
      if (!location) {
        return {
          ok: false,
          code: "REDIRECT_BLOCKED",
          error: "Media host returned a redirect without a location.",
          status: 502,
        };
      }
      if (redirects >= options.maxRedirects) {
        return {
          ok: false,
          code: "TOO_MANY_REDIRECTS",
          error: "Media host redirected too many times.",
          status: 502,
        };
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(location, currentUrl);
      } catch {
        return {
          ok: false,
          code: "REDIRECT_BLOCKED",
          error: "Media host redirected to an invalid URL.",
          status: 403,
        };
      }
      const validation = validateMediaProxyUrl(nextUrl.toString());
      if (!validation.ok) {
        return {
          ok: false,
          code: "REDIRECT_BLOCKED",
          error: `Media redirect target was blocked: ${validation.error}`,
          status: 403,
        };
      }
      currentUrl = validation.url;
      continue;
    }
    if (!response.ok) {
      await cancelBody(response);
      return {
        ok: false,
        code: "UPSTREAM_ERROR",
        error: `Media host responded with status ${response.status}.`,
        status: 502,
      };
    }
    return { ok: true, response, finalUrl: currentUrl };
  }
}

export async function proxyMedia(
  input: string | null | undefined,
  deps: MediaProxyDeps = {},
): Promise<MediaProxyResult> {
  const validation = validateMediaProxyUrl(input);
  if (!validation.ok) return validation;
  const url = validation.url;
  const urlKey = url.toString();

  const cached = await readCache(urlKey, deps);
  if (cached) {
    return {
      ok: true,
      body: cached.body,
      contentType: cached.contentType,
      cached: true,
    };
  }

  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    return {
      ok: false,
      code: "UPSTREAM_ERROR",
      error: "No fetch implementation is available.",
      status: 502,
    };
  }
  const maxBytes = deps.maxBytes ?? MEDIA_PROXY_MAX_BYTES;
  const timeoutMs = deps.timeoutMs ?? MEDIA_PROXY_TIMEOUT_MS;
  const maxRedirects = deps.maxRedirects ?? MEDIA_PROXY_MAX_REDIRECTS;
  const lookup = deps.lookup ?? defaultLookup;

  const fetched = await fetchAllowlistedMedia(url, {
    fetchImpl,
    lookup,
    maxRedirects,
    timeoutMs,
  });
  if (!fetched.ok) return fetched;

  const contentType = normalizeContentType(fetched.response.headers.get("content-type"));
  if (!contentType) {
    await cancelBody(fetched.response);
    return {
      ok: false,
      code: "UNSUPPORTED_MEDIA",
      error: "Only allowed raster image content types may be proxied.",
      status: 415,
    };
  }

  const bodyResult = await readLimitedBody(fetched.response, maxBytes);
  if (!bodyResult.ok) {
    return {
      ok: false,
      code: bodyResult.code,
      error: bodyResult.error,
      status: bodyResult.code === "TOO_LARGE" ? 413 : 502,
    };
  }

  await writeCache(urlKey, bodyResult.body, contentType, deps);
  return {
    ok: true,
    body: bodyResult.body,
    contentType,
    cached: false,
  };
}

export { resolveMediaDisplayUrl } from "@/lib/media/urls";

export function mediaProxyErrorResponse(result: Extract<MediaProxyResult, { ok: false }>): Response {
  return new Response(JSON.stringify({ error: result.error, code: result.code }), {
    status: result.status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function handleMediaProxyGet(
  request: Request | string | null,
  deps: MediaProxyDeps = {},
): Promise<Response> {
  let rawUrl: string | null = null;
  if (typeof request === "string" || request === null) {
    rawUrl = request;
  } else {
    try {
      rawUrl = new URL(request.url).searchParams.get("url");
    } catch {
      rawUrl = null;
    }
  }
  const result = await proxyMedia(rawUrl, deps);
  if (!result.ok) return mediaProxyErrorResponse(result);
  return new Response(result.body as unknown as BodyInit, {
    status: 200,
    headers: {
      "Content-Type": result.contentType,
      "Content-Length": String(result.body.byteLength),
      "Cache-Control": MEDIA_PROXY_CACHE_CONTROL,
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline",
      "Referrer-Policy": "no-referrer",
      "X-Media-Cache": result.cached ? "HIT" : "MISS",
    },
  });
}
