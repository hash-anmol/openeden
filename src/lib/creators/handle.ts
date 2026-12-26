import { PLATFORMS, type Platform } from "@/lib/adapters/registry";
import {
  isSubstackHostname,
  parseSubstackInput,
  substackProfileUrlForHandle,
} from "@/lib/substack/url";

export const CREATOR_PLATFORMS: Platform[] = ["x", "linkedin", "instagram", "youtube", "substack"];

const PLATFORM_HOSTS: Record<string, Platform> = {
  "x.com": "x",
  "twitter.com": "x",
  "linkedin.com": "linkedin",
  "instagram.com": "instagram",
  "youtube.com": "youtube",
  "youtu.be": "youtube",
  "studio.youtube.com": "youtube",
  "substack.com": "substack",
};

const URL_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i;
const PROFILE_URL_PATTERN =
  /^(?:www\.)?(?:(?:mobile\.)?(?:x|twitter)\.com|linkedin\.com|instagram\.com|(?:m\.|studio\.)?youtube\.com|youtu\.be|substack\.com|[a-z0-9-]+\.substack\.com)(?::\d+)?(?:\/|$)/i;

const X_RESERVED = new Set([
  "home",
  "explore",
  "search",
  "notifications",
  "messages",
  "i",
  "settings",
  "intent",
  "share",
  "login",
  "signup",
  "logout",
  "jobs",
  "lists",
  "bookmarks",
  "communities",
  "premium",
  "tos",
  "privacy",
  "compose",
  "hashtag",
]);

const LINKEDIN_RESERVED = new Set([
  "feed",
  "posts",
  "jobs",
  "messaging",
  "notifications",
  "mynetwork",
  "in",
  "company",
  "school",
  "showcase",
  "pulse",
  "events",
  "groups",
  "learning",
  "search",
  "login",
  "signup",
  "about",
  "help",
]);

const INSTAGRAM_RESERVED = new Set([
  "p",
  "reel",
  "reels",
  "tv",
  "explore",
  "stories",
  "accounts",
  "direct",
  "about",
  "login",
  "signup",
  "developers",
  "legal",
  "privacy",
  "terms",
]);

const YOUTUBE_RESERVED = new Set([
  "watch",
  "shorts",
  "playlist",
  "feed",
  "results",
  "account",
  "premium",
  "music",
  "gaming",
  "live",
  "embed",
  "redirect",
  "signin",
  "signup",
  "about",
  "t",
  "hashtag",
]);

export function normalizePlatform(value: unknown): Platform | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  if ((CREATOR_PLATFORMS as string[]).includes(key)) return key as Platform;
  if (key === "twitter") return "x";
  return null;
}

export type LinkedInProfileSubtype = "in" | "company" | "school" | "showcase";

export function creatorProfileUrl(
  platform: Platform,
  handle: string,
  linkedinSubtype: LinkedInProfileSubtype = "in",
): string {
  const h = handle.replace(/^@+/, "");
  switch (platform) {
    case "x":
      return `https://x.com/${h}`;
    case "linkedin":
      return `https://www.linkedin.com/${linkedinSubtype}/${h}`;
    case "instagram":
      return `https://www.instagram.com/${h}`;
    case "youtube":
      return `https://www.youtube.com/@${h}`;
    case "substack":
      return substackProfileUrlForHandle(h);
  }
}

export function creatorIdentityKey(platform: Platform, handle: string): string {
  return `${platform}:${handle.trim().replace(/^@+/, "").toLowerCase()}`;
}

const HANDLE_PATTERNS: Record<Platform, { pattern: RegExp; error: string }> = {
  x: {
    pattern: /^[A-Za-z0-9_]{1,15}$/,
    error: "X handles can only use letters, numbers and underscores (1–15 characters).",
  },
  linkedin: {
    pattern: /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/,
    error: "LinkedIn handles can use letters, numbers, dots, hyphens and underscores.",
  },
  instagram: {
    pattern: /^[A-Za-z0-9._]{1,30}$/,
    error: "Instagram handles can use letters, numbers, periods and underscores (up to 30 characters).",
  },
  youtube: {
    pattern: /^[A-Za-z0-9._-]{1,100}$/,
    error: "YouTube handles can use letters, numbers, dots, hyphens and underscores.",
  },
  substack: {
    pattern: /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/,
    error: "Substack handles can use letters, numbers, dots, hyphens and underscores.",
  },
};

function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
}

function platformForHostname(hostname: string): Platform | null {
  const host = normalizeHostname(hostname);
  if (isSubstackHostname(host)) return "substack";
  const direct = PLATFORM_HOSTS[host];
  if (direct) return direct;
  const withoutMobilePrefix = host.replace(/^(mobile\.|m\.)/, "");
  return PLATFORM_HOSTS[withoutMobilePrefix] ?? null;
}

export function looksLikeProfileUrl(raw: string): boolean {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (URL_SCHEME_PATTERN.test(trimmed)) return true;
  return PROFILE_URL_PATTERN.test(trimmed);
}

export function detectPlatformFromInput(raw: string): Platform | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || !looksLikeProfileUrl(trimmed)) return null;
  const candidateUrl = URL_SCHEME_PATTERN.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(candidateUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return platformForHostname(url.hostname);
}

function cleanSegments(pathname: string): string[] {
  return pathname
    .split("/")
    .filter((s) => s.length > 0)
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });
}

export interface NormalizedCreatorHandle {
  platform: Platform;
  handle: string;
  handleKey: string;
  profileUrl: string;
}

export type CreatorHandleResult =
  | ({ ok: true } & NormalizedCreatorHandle)
  | { ok: false; error: string };

export function normalizeCreatorHandle(
  platformInput: unknown,
  rawInput: unknown,
): CreatorHandleResult {
  const platform = normalizePlatform(platformInput ?? "x");
  if (!platform) {
    return { ok: false, error: "Choose a supported platform: X, LinkedIn, Instagram, YouTube or Substack." };
  }
  if (typeof rawInput !== "string") {
    return { ok: false, error: "Enter a handle or profile URL." };
  }
  const raw = rawInput.trim();
  if (!raw) {
    return { ok: false, error: "Enter a handle or profile URL." };
  }

  let candidate = "";
  let linkedinSubtype: LinkedInProfileSubtype = "in";
  let profileUrlOverride: string | null = null;

  if (looksLikeProfileUrl(raw)) {
    const candidateUrl = URL_SCHEME_PATTERN.test(raw) ? raw : `https://${raw}`;
    let url: URL;
    try {
      url = new URL(candidateUrl);
    } catch {
      return { ok: false, error: "That doesn't look like a valid profile URL." };
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return { ok: false, error: "That doesn't look like a valid profile URL." };
    }
    const host = normalizeHostname(url.hostname);
    const hostPlatform = platformForHostname(url.hostname);
    const customSubstackUrl = platform === "substack" && !hostPlatform;
    if (!hostPlatform && !customSubstackUrl) {
      return {
        ok: false,
        error: `Enter a ${PLATFORMS[platform].name} handle or profile URL.`,
      };
    }
    if (hostPlatform && hostPlatform !== platform) {
      return {
        ok: false,
        error: `That's a ${PLATFORMS[hostPlatform].name} link. Switch the platform to ${PLATFORMS[hostPlatform].name}, or paste a ${PLATFORMS[platform].name} profile URL.`,
      };
    }
    const segments = cleanSegments(url.pathname);
    const first = segments[0] ?? "";
    const firstLower = first.toLowerCase();

    if (platform === "x") {
      if (!first || X_RESERVED.has(firstLower)) {
        return { ok: false, error: "That X link doesn't point to a profile handle." };
      }
      candidate = first.replace(/^@+/, "");
    } else if (platform === "linkedin") {
      const dirs: LinkedInProfileSubtype[] = ["in", "company", "school", "showcase"];
      const dirIndex = segments.findIndex((seg) =>
        (dirs as string[]).includes(seg.toLowerCase()),
      );
      if (dirIndex >= 0 && segments[dirIndex + 1]) {
        linkedinSubtype = segments[dirIndex].toLowerCase() as LinkedInProfileSubtype;
        candidate = segments[dirIndex + 1];
      } else if (segments.length === 1 && !LINKEDIN_RESERVED.has(firstLower)) {
        candidate = first;
      } else {
        return {
          ok: false,
          error: "That LinkedIn link doesn't contain a profile handle (use linkedin.com/in/<handle>).",
        };
      }
    } else if (platform === "instagram") {
      if (!first || INSTAGRAM_RESERVED.has(firstLower)) {
        return { ok: false, error: "That Instagram link doesn't point to a profile handle." };
      }
      candidate = first.replace(/^@+/, "");
    } else if (platform === "youtube") {
      const isShortLinkHost = host === "youtu.be";
      if (isShortLinkHost) {
        if (firstLower === "channel" && segments[1]) {
          candidate = segments[1];
        } else if (first.startsWith("@") && first.length > 1) {
          candidate = first.slice(1);
        } else if (["c", "user"].includes(firstLower) && segments[1]) {
          candidate = segments[1];
        } else if (!first) {
          return { ok: false, error: "That YouTube link doesn't point to a channel handle." };
        } else {
          return {
            ok: false,
            error: "That's a YouTube video link. Paste the channel URL or @handle instead.",
          };
        }
      } else if (first.startsWith("@")) {
        candidate = first.slice(1);
      } else if (["channel", "c", "user"].includes(firstLower)) {
        candidate = segments[1] ?? "";
      } else if (["watch", "shorts", "live", "embed"].includes(firstLower)) {
        return {
          ok: false,
          error: "That's a YouTube video link. Paste the channel URL or @handle instead.",
        };
      } else if (!first || YOUTUBE_RESERVED.has(firstLower)) {
        return { ok: false, error: "That YouTube link doesn't point to a channel handle." };
      } else {
        candidate = first;
      }
      if (!candidate) {
        return { ok: false, error: "That YouTube link doesn't point to a channel handle." };
      }
    } else if (platform === "substack") {
      const parsedSubstack = parseSubstackInput(raw);
      if (!parsedSubstack.ok) {
        return { ok: false, error: parsedSubstack.error };
      }
      candidate = parsedSubstack.target.handle;
      profileUrlOverride = parsedSubstack.target.profileUrl;
    }
  } else {
    if (/[\s/?#]/.test(raw)) {
      return {
        ok: false,
        error: "Enter a valid handle or a full profile URL.",
      };
    }
    candidate = raw.replace(/^@+/, "");
    if (!candidate) return { ok: false, error: "Enter a handle or profile URL." };
    const lower = candidate.toLowerCase();
    if (platform === "x" && X_RESERVED.has(lower)) {
      return { ok: false, error: "That isn't an X handle." };
    }
    if (platform === "linkedin" && ["in", "company", "feed", "jobs"].includes(lower)) {
      return { ok: false, error: "Enter the LinkedIn profile handle (for example maya-chen-gtm)." };
    }
    if (platform === "instagram" && INSTAGRAM_RESERVED.has(lower)) {
      return { ok: false, error: "That isn't an Instagram handle." };
    }
    if (platform === "youtube" && (YOUTUBE_RESERVED.has(lower) || ["channel", "c", "user"].includes(lower))) {
      return { ok: false, error: "That isn't a YouTube channel handle." };
    }
  }

  candidate = candidate.trim();
  if (!candidate) {
    return { ok: false, error: "Enter a handle or profile URL." };
  }
  const rule = HANDLE_PATTERNS[platform];
  if (!rule.pattern.test(candidate)) {
    return { ok: false, error: rule.error };
  }

  const handle = candidate.toLowerCase();
  return {
    ok: true,
    platform,
    handle,
    handleKey: handle,
    profileUrl: profileUrlOverride ?? creatorProfileUrl(platform, handle, linkedinSubtype),
  };
}

export function extractCreatorHandle(platformInput: unknown, rawInput: unknown): string | null {
  const result = normalizeCreatorHandle(platformInput, rawInput);
  return result.ok ? result.handle : null;
}
