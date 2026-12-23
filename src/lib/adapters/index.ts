import type { Platform, PlatformAdapter } from "./types";
import { PLATFORMS } from "./registry";
import { xAdapter } from "./x";
import { linkedinAdapter } from "./linkedin";
import { instagramAdapter } from "./instagram";
import { youtubeAdapter } from "./youtube";

export const ADAPTERS: Record<Platform, PlatformAdapter> = {
  x: xAdapter,
  linkedin: linkedinAdapter,
  instagram: instagramAdapter,
  youtube: youtubeAdapter,
};

export function getAdapter(platform: string): PlatformAdapter {
  const key = platform.toLowerCase() as Platform;
  return ADAPTERS[key] ?? xAdapter;
}

export interface ResolvedAdapter {
  adapter: PlatformAdapter;
  actor: string;
  isFallback: boolean;
  metadata: PlatformAdapter["metadata"];
}

export function resolveAdapter(platform: string, actorSlug?: string | null): ResolvedAdapter {
  const adapter = getAdapter(platform);
  const primary = adapter.metadata.actor;
  const fallback = adapter.metadata.fallback;
  const actor = actorSlug || primary;
  return {
    adapter,
    actor,
    isFallback: actor === fallback && fallback !== primary,
    metadata: adapter.metadata,
  };
}

export function listAdapters() {
  return Object.values(ADAPTERS).map((a) => ({
    platform: a.platform,
    ...a.metadata,
  }));
}

export { PLATFORMS };
export * from "./types";
