import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isPrivateAddress } from "@/lib/creators/youtube-metadata";
import { containsUnsafeXmlDeclarations } from "@/lib/youtube/xml";
import {
  extractRssAlternateLink,
  isUnsafeHostLiteral,
  normalizeHostname,
  parseSubstackInput,
} from "./url";
import { parseSubstackRssFeed, type SubstackArticle } from "./rss";

export type SubstackFetchErrorCode =
  | "INVALID_URL"
  | "BLOCKED_HOST"
  | "BLOCKED_IP"
  | "DNS_ERROR"
  | "REDIRECT_BLOCKED"
  | "TOO_MANY_REDIRECTS"
  | "TIMEOUT"
  | "HTTP_ERROR"
  | "RESPONSE_TOO_LARGE"
  | "UNSAFE_XML"
  | "NETWORK_ERROR";

export interface SubstackFetchFailure {
  ok: false;
  code: SubstackFetchErrorCode;
  error: string;
  status?: number;
}

export interface SubstackFeedSuccess {
  ok: true;
  notModified: boolean;
  feedUrl: string;
  finalUrl: string;
  etag: string | null;
  lastModified: string | null;
  title: string;
  subtitle: string;
  coverImageUrl: string | null;
  siteUrl: string | null;
  entries: SubstackArticle[];
}

export type SubstackFeedFetchResult = SubstackFeedSuccess | SubstackFetchFailure;

export interface SubstackFetchOptions {
  fetchImpl?: typeof fetch;
  lookup?: (hostname: string) => Promise<string[]>;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

export interface FetchSubstackFeedInput extends SubstackFetchOptions {
  feedUrl: string;
  etag?: string | null;
  lastModified?: string | null;
}

const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_BYTES = 1_500_000;
const DEFAULT_MAX_REDIRECTS = 4;

function fail(
  code: SubstackFetchErrorCode,
  error: string,
  status?: number,
): SubstackFetchFailure {
  return { ok: false, code, error, ...(status !== undefined ? { status } : {}) };
}

async function defaultLookup(hostname: string): Promise<string[]> {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((entry) => entry.address);
}

export function validateSubstackFeedUrl(
  value: string | URL,
): { ok: true; url: URL } | { ok: false; code: "INVALID_URL" | "BLOCKED_HOST"; error: string } {
  let url: URL;
  try {
    url = value instanceof URL ? new URL(value.toString()) : new URL(value);
  } catch {
    return { ok: false, code: "INVALID_URL", error: "That doesn't look like a valid Substack feed URL." };
  }
  if (url.protocol !== "https:") {
    return { ok: false, code: "INVALID_URL", error: "Substack feed requests must use HTTPS." };
  }
  if (url.username || url.password) {
    return { ok: false, code: "INVALID_URL", error: "Substack feed URLs cannot include credentials." };
  }
  if (url.port && url.port !== "443") {
    return { ok: false, code: "INVALID_URL", error: "Substack feed URLs cannot use a custom port." };
  }
  const host = normalizeHostname(url.hostname);
  if (!host || isIP(host) !== 0 || isUnsafeHostLiteral(host)) {
    return {
      ok: false,
      code: "BLOCKED_HOST",
      error: `Blocked host ${host || "(empty)"}: Substack feeds must use a public hostname, not an IP or local address.`,
    };
  }
  url.hash = "";
  return { ok: true, url };
}

async function assertPublicHostname(
  hostname: string,
  lookup: (hostname: string) => Promise<string[]>,
): Promise<SubstackFetchFailure | null> {
  const host = normalizeHostname(hostname);
  if (!host || isIP(host) !== 0 || isUnsafeHostLiteral(host)) {
    return fail("BLOCKED_HOST", `Blocked host ${host || "(empty)"}: IP and local hosts are not allowed.`);
  }
  let addresses: string[];
  try {
    addresses = await lookup(host);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail("DNS_ERROR", `Could not resolve ${host}: ${message}`);
  }
  if (!addresses.length) {
    return fail("DNS_ERROR", `Could not resolve ${host}.`);
  }
  if (addresses.some((address) => isPrivateAddress(address))) {
    return fail(
      "BLOCKED_IP",
      `Blocked host ${host}: it resolves to a private, loopback or link-local address.`,
    );
  }
  return null;
}

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = (error as { name?: string }).name;
  return name === "AbortError" || name === "TimeoutError";
}

async function readResponseTextLimited(
  response: Response,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false }> {
  const header = response.headers?.get?.("content-length");
  if (header) {
    const declared = Number(header);
    if (Number.isFinite(declared) && declared > maxBytes) return { ok: false };
  }
  const body = response.body;
  if (body && typeof body.getReader === "function") {
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return { ok: false };
        }
        chunks.push(value);
      }
    } finally {
      try {
        reader.releaseLock?.();
      } catch {
        // ignore
      }
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { ok: true, text: new TextDecoder().decode(merged) };
  }
  const text = typeof response.text === "function" ? await response.text() : "";
  if (typeof Buffer !== "undefined" && Buffer.byteLength(text, "utf8") > maxBytes) {
    return { ok: false };
  }
  return { ok: true, text };
}

async function fetchGuardedText(input: {
  url: string;
  accept: string;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  lookup?: (hostname: string) => Promise<string[]>;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}): Promise<
  | { ok: true; status: number; text: string; headers: Headers; finalUrl: string }
  | SubstackFetchFailure
> {
  const initialValidation = validateSubstackFeedUrl(input.url);
  if (!initialValidation.ok) return fail(initialValidation.code, initialValidation.error);

  const fetchImpl = input.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    return fail("NETWORK_ERROR", "No fetch implementation available.");
  }
  const lookup = input.lookup ?? defaultLookup;
  const timeoutMs = Math.min(30_000, Math.max(10, input.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const maxBytes = Math.max(256, input.maxBytes ?? DEFAULT_MAX_BYTES);
  const maxRedirects = Math.max(0, input.maxRedirects ?? DEFAULT_MAX_REDIRECTS);
  const startedAt = Date.now();
  let currentUrl = initialValidation.url;

  for (let redirectCount = 0; ; redirectCount += 1) {
    const hostFailure = await assertPublicHostname(currentUrl.hostname, lookup);
    if (hostFailure) return hostFailure;
    const remaining = timeoutMs - (Date.now() - startedAt);
    if (remaining <= 0) return fail("TIMEOUT", "Timed out fetching the Substack feed.");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remaining);
    let response: Response | null = null;
    let error: unknown = null;
    try {
      response = await fetchImpl(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          Accept: input.accept,
          "User-Agent": "OpenEden/0.1 (+https://github.com/hash-anmol/openeden)",
          ...(input.headers ?? {}),
        },
        cache: "no-store",
      });
    } catch (caught) {
      error = caught;
    } finally {
      clearTimeout(timer);
    }

    if (error) {
      if (isAbortError(error)) {
        return fail("TIMEOUT", `Substack request timed out after ${timeoutMs}ms.`);
      }
      const message = error instanceof Error ? error.message : "unknown network error";
      return fail("NETWORK_ERROR", `Substack request failed: ${message}`);
    }
    if (!response) return fail("NETWORK_ERROR", "Substack request failed.");

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers?.get?.("location");
      await response.body?.cancel?.().catch(() => undefined);
      if (!location) return fail("REDIRECT_BLOCKED", "Substack returned a redirect without a location.");
      if (redirectCount >= maxRedirects) {
        return fail("TOO_MANY_REDIRECTS", "Substack redirected too many times.");
      }
      let next: URL;
      try {
        next = new URL(location, currentUrl);
      } catch {
        return fail("REDIRECT_BLOCKED", "Substack returned an invalid redirect URL.");
      }
      const validated = validateSubstackFeedUrl(next);
      if (!validated.ok) {
        return fail("REDIRECT_BLOCKED", `Substack redirected to a blocked host: ${next.hostname}`);
      }
      currentUrl = validated.url;
      continue;
    }

    let text = "";
    if (response.status !== 304 && response.ok) {
      try {
        const limited = await readResponseTextLimited(response, maxBytes);
        if (!limited.ok) {
          return fail("RESPONSE_TOO_LARGE", `Substack response exceeded the ${maxBytes} byte cap.`);
        }
        text = limited.text;
      } catch (caught) {
        const message = caught instanceof Error ? caught.message : String(caught);
        return fail("NETWORK_ERROR", `Could not read Substack response: ${message}`);
      }
    } else {
      await response.body?.cancel?.().catch(() => undefined);
    }
    return {
      ok: true,
      status: response.status,
      text,
      headers: response.headers,
      finalUrl: currentUrl.toString(),
    };
  }
}

export async function fetchSubstackFeed(
  input: FetchSubstackFeedInput,
): Promise<SubstackFeedFetchResult> {
  const headers: Record<string, string> = {};
  const etag = (input.etag ?? "").trim();
  const lastModified = (input.lastModified ?? "").trim();
  if (etag) headers["If-None-Match"] = etag;
  if (lastModified) headers["If-Modified-Since"] = lastModified;

  const fetched = await fetchGuardedText({
    url: input.feedUrl,
    accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.1",
    headers,
    fetchImpl: input.fetchImpl,
    lookup: input.lookup,
    timeoutMs: input.timeoutMs,
    maxBytes: input.maxBytes,
    maxRedirects: input.maxRedirects,
  });
  if (!fetched.ok) return fetched;

  const responseEtag = fetched.headers?.get?.("etag") ?? null;
  const responseLastModified = fetched.headers?.get?.("last-modified") ?? null;

  if (fetched.status === 304) {
    return {
      ok: true,
      notModified: true,
      feedUrl: input.feedUrl,
      finalUrl: fetched.finalUrl,
      etag: responseEtag ?? (etag || null),
      lastModified: responseLastModified ?? (lastModified || null),
      title: "",
      subtitle: "",
      coverImageUrl: null,
      siteUrl: null,
      entries: [],
    };
  }

  if (fetched.status < 200 || fetched.status >= 300) {
    return fail(
      "HTTP_ERROR",
      `Substack feed returned HTTP ${fetched.status}.`,
      fetched.status,
    );
  }

  if (containsUnsafeXmlDeclarations(fetched.text)) {
    return fail("UNSAFE_XML", "Substack feed contained a forbidden DOCTYPE or ENTITY declaration.");
  }
  const parsed = parseSubstackRssFeed(fetched.text, { feedUrl: fetched.finalUrl });
  return {
    ok: true,
    notModified: false,
    feedUrl: input.feedUrl,
    finalUrl: fetched.finalUrl,
    etag: responseEtag,
    lastModified: responseLastModified,
    title: parsed.title,
    subtitle: parsed.subtitle,
    coverImageUrl: parsed.coverImageUrl,
    siteUrl: parsed.siteUrl,
    entries: parsed.articles,
  };
}

export interface ResolveSubstackFeedSuccess {
  ok: true;
  handle: string;
  profileUrl: string;
  feedUrl: string;
  publicationName: string | null;
  siteUrl: string;
}

export type ResolveSubstackFeedResult = ResolveSubstackFeedSuccess | SubstackFetchFailure;

function extractPublicationName(html: string): string | null {
  const og = html.match(/<meta\b[^>]*(?:property|name)=["']og:site_name["'][^>]*>/i)?.[0] ?? "";
  const content = og.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  const value = content?.[1] ?? content?.[2] ?? "";
  if (value.trim()) return value.trim().slice(0, 120);
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
  const cleaned = title.replace(/\s+/g, " ").trim();
  return cleaned ? cleaned.slice(0, 120) : null;
}

export async function resolveSubstackFeed(
  rawInput: unknown,
  options: SubstackFetchOptions = {},
): Promise<ResolveSubstackFeedResult> {
  const parsedInput = parseSubstackInput(rawInput);
  if (!parsedInput.ok) {
    return fail("INVALID_URL", parsedInput.error);
  }
  const target = parsedInput.target;
  if (target.kind === "publication" && target.feedUrl) {
    const validation = validateSubstackFeedUrl(target.feedUrl);
    if (!validation.ok) return fail(validation.code, validation.error);
    return {
      ok: true,
      handle: target.handle,
      profileUrl: target.profileUrl,
      feedUrl: validation.url.toString(),
      publicationName: null,
      siteUrl: target.profileUrl,
    };
  }

  const lookup = options.lookup ?? defaultLookup;
  const pageValidation = validateSubstackFeedUrl(target.profileUrl);
  if (!pageValidation.ok) return fail(pageValidation.code, pageValidation.error);

  const fetched = await fetchGuardedText({
    url: target.profileUrl,
    accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
    fetchImpl: options.fetchImpl,
    lookup,
    timeoutMs: options.timeoutMs,
    maxBytes: options.maxBytes,
    maxRedirects: options.maxRedirects,
  });

  if (!fetched.ok) {
    const fallback = target.kind === "profile" ? `https://${target.handle}.substack.com/feed` : `${target.profileUrl}/feed`;
    const canFallback =
      fetched.code === "HTTP_ERROR" ||
      fetched.code === "NETWORK_ERROR" ||
      fetched.code === "DNS_ERROR";
    if (!canFallback) return fetched;
    const validatedFallback = validateSubstackFeedUrl(fallback);
    if (!validatedFallback.ok) return fail(validatedFallback.code, validatedFallback.error);
    return {
      ok: true,
      handle: target.handle,
      profileUrl: target.profileUrl,
      feedUrl: validatedFallback.url.toString(),
      publicationName: null,
      siteUrl: target.profileUrl,
    };
  }

  if (fetched.status < 200 || fetched.status >= 300) {
    const fallback = target.kind === "profile" ? `https://${target.handle}.substack.com/feed` : `${target.profileUrl}/feed`;
    const validatedFallback = validateSubstackFeedUrl(fallback);
    if (!validatedFallback.ok) {
      return fail("HTTP_ERROR", `Substack publication returned HTTP ${fetched.status}.`, fetched.status);
    }
    return {
      ok: true,
      handle: target.handle,
      profileUrl: target.profileUrl,
      feedUrl: validatedFallback.url.toString(),
      publicationName: null,
      siteUrl: target.profileUrl,
    };
  }

  const alternate = extractRssAlternateLink(fetched.text, fetched.finalUrl);
  const feedUrl = alternate ?? `${target.profileUrl}/feed`;
  const feedValidation = validateSubstackFeedUrl(feedUrl);
  if (!feedValidation.ok) return fail(feedValidation.code, feedValidation.error);
  const hostFailure = await assertPublicHostname(feedValidation.url.hostname, lookup);
  if (hostFailure) return hostFailure;

  return {
    ok: true,
    handle: target.handle,
    profileUrl: target.profileUrl,
    feedUrl: feedValidation.url.toString(),
    publicationName: extractPublicationName(fetched.text),
    siteUrl: target.profileUrl,
  };
}
