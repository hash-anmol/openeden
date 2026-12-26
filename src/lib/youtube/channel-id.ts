import { normalizeYouTubeChannelId } from "./rss";

export interface YouTubeChannelAccountLike {
  platformUserId?: string | null;
  profileUrl?: string | null;
  handle?: string | null;
  raw?: unknown;
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function channelIdFromUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/(?:youtube\.com|youtu\.be)\/channel\/(UC[A-Za-z0-9_-]{3,61})/i);
  if (!match) return null;
  return normalizeYouTubeChannelId(match[1]);
}

/**
 * Resolves the stored UC… channel id from LUK-58 metadata state, account
 * platform_user_id, or a canonical channel URL.
 */
export function resolveYouTubeChannelId(account: YouTubeChannelAccountLike): string | null {
  const direct = normalizeYouTubeChannelId(account.platformUserId);
  if (direct) return direct;

  const raw = recordOf(account.raw);
  if (raw) {
    const metadata = recordOf(raw.metadata);
    const fromMetadata = normalizeYouTubeChannelId(metadata?.channelId);
    if (fromMetadata) return fromMetadata;
    const fromRaw =
      normalizeYouTubeChannelId(raw.channelId) ??
      normalizeYouTubeChannelId(raw.channel_id) ??
      normalizeYouTubeChannelId(raw.platformUserId);
    if (fromRaw) return fromRaw;
    const fromRawUrl =
      channelIdFromUrl(raw.channelUrl) ??
      channelIdFromUrl(raw.channel_url) ??
      channelIdFromUrl(raw.profileUrl);
    if (fromRawUrl) return fromRawUrl;
  }

  const fromProfile = channelIdFromUrl(account.profileUrl);
  if (fromProfile) return fromProfile;
  return null;
}
