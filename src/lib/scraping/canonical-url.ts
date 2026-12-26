const TRACKING_PARAMS = new Set([
  "s",
  "t",
  "si",
  "feature",
  "ref",
  "ref_src",
  "ref_url",
  "igshid",
  "igsh",
  "fbclid",
  "gclid",
  "mc_cid",
  "mc_eid",
  "share",
  "shared",
]);

function isTrackingParam(key: string): boolean {
  const lower = key.trim().toLowerCase();
  return lower.startsWith("utm_") || TRACKING_PARAMS.has(lower);
}

function normalizePath(pathname: string): string {
  if (!pathname || pathname === "/") return "";
  return pathname.replace(/\/+$/g, "");
}

/**
 * Canonical post URL used as a dedupe fallback for RSS / permalink variants.
 * Removes tracking params (utm_*, s, t, igsh, …), hashes and trailing slashes,
 * while preserving meaningful identifiers such as YouTube's `v` param.
 */
export function canonicalizePostUrl(raw: string | null | undefined): string | null {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    const fallback = value.replace(/[?#].*$/, "").replace(/\/+$/g, "");
    return fallback || null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return value;
  }

  const rawHost = url.hostname.toLowerCase().replace(/\.$/, "");
  const host = rawHost.replace(/^(www\.|m\.)/, "");

  if (host === "youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0];
    if (id) return `https://www.youtube.com/watch?v=${id}`;
  }

  const hostname =
    host === "youtube.com" ? "www.youtube.com" : rawHost;
  const pathname = normalizePath(url.pathname);

  if (host === "youtube.com" && pathname === "/watch") {
    const videoId = url.searchParams.get("v");
    if (videoId) return `https://www.youtube.com/watch?v=${videoId}`;
  }

  const params = new URLSearchParams();
  const entries = Array.from(url.searchParams.entries())
    .filter(([key]) => !isTrackingParam(key))
    .sort(([a], [b]) => a.localeCompare(b));
  for (const [key, val] of entries) params.append(key, val);
  const query = params.toString();

  return `https://${hostname}${pathname}${query ? `?${query}` : ""}`;
}
