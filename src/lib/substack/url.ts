export type SubstackTargetKind = "publication" | "profile" | "custom";

export interface SubstackTarget {
  kind: SubstackTargetKind;
  handle: string;
  profileUrl: string;
  feedUrl: string | null;
  inputUrl: string;
}

export type SubstackParseResult =
  | { ok: true; target: SubstackTarget }
  | { ok: false; error: string };

const HANDLE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const SUBDOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

const RESERVED_SUBSTACK_SUBDOMAINS = new Set([
  "www",
  "app",
  "open",
  "api",
  "cdn",
  "assets",
  "static",
  "support",
  "help",
  "status",
  "about",
  "blog",
  "docs",
  "developers",
  "auth",
  "login",
  "signin",
  "signup",
  "account",
  "accounts",
  "dashboard",
  "admin",
  "mail",
  "email",
  "link",
  "links",
  "media",
  "images",
  "img",
  "assets",
  "payments",
  "billing",
  "legal",
  "privacy",
  "terms",
]);

export function normalizeHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/\.$/, "");
}

function ipv4Octets(host: string): number[] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (part === "" ? NaN : Number(part)));
  if (octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return octets;
}

function isUnsafeIpv4(octets: number[]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 0 && c === 2) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function isUnsafeIpv6(host: string): boolean {
  let addr = host.trim().toLowerCase();
  if (addr.startsWith("[") && addr.endsWith("]")) addr = addr.slice(1, -1);
  const zone = addr.indexOf("%");
  if (zone >= 0) addr = addr.slice(0, zone);
  if (!addr) return true;
  if (addr === "::" || addr === "::1") return true;
  if (addr.startsWith("fc") || addr.startsWith("fd")) return true;
  if (
    addr.startsWith("fe8") ||
    addr.startsWith("fe9") ||
    addr.startsWith("fea") ||
    addr.startsWith("feb")
  ) {
    return true;
  }
  if (addr.startsWith("ff")) return true;
  if (addr.startsWith("2001:db8")) return true;
  if (addr.startsWith("::ffff:")) {
    const mapped = addr.slice("::ffff:".length);
    if (mapped.includes(".")) {
      const octets = ipv4Octets(mapped);
      return octets ? isUnsafeIpv4(octets) : true;
    }
    return true;
  }
  return false;
}

export function isUnsafeHostLiteral(hostname: string): boolean {
  const host = normalizeHostname(hostname);
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa")
  ) {
    return true;
  }
  if (host.includes(":")) return isUnsafeIpv6(host);
  const octets = ipv4Octets(host);
  if (octets) return isUnsafeIpv4(octets);
  if (/^\d+$/.test(host)) return true;
  return false;
}

export function isSubstackHostname(hostname: string): boolean {
  const host = normalizeHostname(hostname);
  return host === "substack.com" || host.endsWith(".substack.com");
}

export function substackProfileUrlForHandle(handle: string): string {
  const h = handle.trim().replace(/^@+/, "").toLowerCase();
  if (h.includes(".")) return `https://${h}`;
  return `https://${h}.substack.com`;
}

export function substackFeedUrlForHandle(handle: string): string {
  const h = handle.trim().replace(/^@+/, "").toLowerCase();
  if (h.includes(".")) return `https://${h}/feed`;
  return `https://${h}.substack.com/feed`;
}

function isCustomHostnameValid(host: string): boolean {
  if (!host || host.length > 253) return false;
  if (!host.includes(".")) return false;
  const labels = host.split(".");
  if (labels.length < 2) return false;
  return labels.every((label) => LABEL_PATTERN.test(label) && !label.startsWith("-") && !label.endsWith("-"));
}

function parseUrlCandidate(raw: string): URL | null {
  let candidate = raw.trim();
  if (!candidate) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  try {
    return new URL(candidate);
  } catch {
    return null;
  }
}

export function parseSubstackInput(rawInput: unknown): SubstackParseResult {
  if (typeof rawInput !== "string" || !rawInput.trim()) {
    return { ok: false, error: "Enter a Substack publication, handle or URL." };
  }
  const raw = rawInput.trim();

  if (!/[/?#]/.test(raw) && !/^https?:/i.test(raw) && !raw.includes(".")) {
    const handle = raw.replace(/^@+/, "").toLowerCase();
    if (!HANDLE_PATTERN.test(handle)) {
      return {
        ok: false,
        error: "Substack handles can use letters, numbers, dots, hyphens and underscores.",
      };
    }
    return {
      ok: true,
      target: {
        kind: "publication",
        handle,
        profileUrl: `https://${handle}.substack.com`,
        feedUrl: `https://${handle}.substack.com/feed`,
        inputUrl: raw,
      },
    };
  }

  const url = parseUrlCandidate(raw);
  if (!url) {
    return { ok: false, error: "That doesn't look like a valid Substack URL." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, error: "Substack URLs must use HTTPS." };
  }
  const host = normalizeHostname(url.hostname);
  if (!host) {
    return { ok: false, error: "Enter a valid Substack publication or URL." };
  }
  if (isUnsafeHostLiteral(host)) {
    return {
      ok: false,
      error: `Blocked host ${host}: Substack feeds must use a public hostname, not a local, private or metadata address.`,
    };
  }
  if (url.username || url.password) {
    return { ok: false, error: "Substack URLs cannot include credentials." };
  }
  if (url.port && url.port !== "443" && url.port !== "80") {
    return { ok: false, error: "Substack URLs cannot use a custom port." };
  }

  if (isSubstackHostname(host)) {
    const isRoot = host === "substack.com" || host === "www.substack.com";
    if (isRoot) {
      const segments = url.pathname.split("/").filter(Boolean);
      const first = segments[0] ?? "";
      const match = first.match(/^@([A-Za-z0-9][A-Za-z0-9._-]{0,99})$/);
      if (!match) {
        return {
          ok: false,
          error:
            "That Substack link doesn't point to a publication. Paste a publication URL like acme.substack.com or substack.com/@handle.",
        };
      }
      const handle = match[1].toLowerCase();
      return {
        ok: true,
        target: {
          kind: "profile",
          handle,
          profileUrl: `https://substack.com/@${handle}`,
          feedUrl: null,
          inputUrl: raw,
        },
      };
    }

    const subdomain = host.slice(0, -".substack.com".length).toLowerCase();
    if (
      !subdomain ||
      subdomain.includes(".") ||
      !SUBDOMAIN_PATTERN.test(subdomain) ||
      RESERVED_SUBSTACK_SUBDOMAINS.has(subdomain)
    ) {
      return {
        ok: false,
        error: `Blocked host ${host}: that substack.com subdomain is not a publication.`,
      };
    }
    return {
      ok: true,
      target: {
        kind: "publication",
        handle: subdomain,
        profileUrl: `https://${subdomain}.substack.com`,
        feedUrl: `https://${subdomain}.substack.com/feed`,
        inputUrl: raw,
      },
    };
  }

  if (!isCustomHostnameValid(host)) {
    return {
      ok: false,
      error: `Blocked host ${host}: enter a public Substack publication domain.`,
    };
  }
  const handle = host.replace(/^www\./, "");
  if (!HANDLE_PATTERN.test(handle)) {
    return {
      ok: false,
      error: "That custom domain can't be used as a Substack publication handle.",
    };
  }
  return {
    ok: true,
    target: {
      kind: "custom",
      handle,
      profileUrl: url.protocol === "https:" ? `https://${host}` : `https://${host}`,
      feedUrl: null,
      inputUrl: raw,
    },
  };
}

function decodeBasicHtmlEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, rawCode: string) => {
    const code = rawCode.toLowerCase();
    if (code === "amp") return "&";
    if (code === "quot") return '"';
    if (code === "apos") return "'";
    if (code === "lt") return "<";
    if (code === "gt") return ">";
    if (code === "nbsp") return " ";
    if (code.startsWith("#x")) {
      const parsed = Number.parseInt(code.slice(2), 16);
      return Number.isFinite(parsed) && parsed > 0 && parsed <= 0x10ffff
        ? String.fromCodePoint(parsed)
        : match;
    }
    if (code.startsWith("#")) {
      const parsed = Number.parseInt(code.slice(1), 10);
      return Number.isFinite(parsed) && parsed > 0 && parsed <= 0x10ffff
        ? String.fromCodePoint(parsed)
        : match;
    }
    return match;
  });
}

function parseHtmlAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(tag))) {
    attrs[match[1].toLowerCase()] = decodeBasicHtmlEntities(match[2] ?? match[3] ?? match[4] ?? "").trim();
  }
  return attrs;
}

export function extractRssAlternateLink(html: string, baseUrl: string): string | null {
  if (typeof html !== "string" || !html.trim()) return null;
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    return null;
  }
  const linkTags = html.match(/<link\b[^>]*>/gi) ?? [];
  let rssCandidate: string | null = null;
  let atomCandidate: string | null = null;
  for (const tag of linkTags) {
    const attrs = parseHtmlAttributes(tag);
    const rel = (attrs.rel ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    if (!rel.includes("alternate")) continue;
    const type = (attrs.type ?? "").toLowerCase();
    const isRss = type.includes("application/rss+xml") || type.includes("application/x-rss+xml");
    const isAtom = type.includes("application/atom+xml");
    if (!isRss && !isAtom) continue;
    const href = attrs.href;
    if (!href) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, base);
    } catch {
      continue;
    }
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") continue;
    if (resolved.username || resolved.password) continue;
    if (isUnsafeHostLiteral(resolved.hostname)) continue;
    resolved.protocol = "https:";
    resolved.hash = "";
    const candidate = resolved.toString();
    if (isRss && !rssCandidate) rssCandidate = candidate;
    if (isAtom && !atomCandidate) atomCandidate = candidate;
  }
  return rssCandidate ?? atomCandidate;
}
