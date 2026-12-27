import type { ActorSpec, Platform, PlatformAdapter } from "./types";
import { getPlatformActorOption, PLATFORMS } from "./registry";
import { xAdapter } from "./x";
import { linkedinAdapter } from "./linkedin";
import { instagramAdapter } from "./instagram";
import { youtubeAdapter } from "./youtube";
import { substackAdapter } from "./substack";

export const ADAPTERS: Record<Platform, PlatformAdapter> = {
  x: xAdapter,
  linkedin: linkedinAdapter,
  instagram: instagramAdapter,
  youtube: youtubeAdapter,
  substack: substackAdapter,
};

export function getAdapter(platform: string): PlatformAdapter {
  const key = (platform ?? "").toLowerCase().trim() as Platform;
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
  const requested = (actorSlug ?? "").trim();
  const actor = requested || primary;
  return {
    adapter,
    actor,
    isFallback: actor === fallback && fallback !== primary,
    metadata: adapter.metadata,
  };
}

export function getActorSpec(platform: string, actorSlug?: string | null): ActorSpec {
  const { adapter, actor, isFallback } = resolveAdapter(platform, actorSlug);
  if (isFallback) return adapter.actors.fallback;
  if (actor === adapter.metadata.actor) return adapter.actors.primary;
  const option = getPlatformActorOption(adapter.platform, actor);
  if (option) {
    return {
      slug: option.slug,
      label: option.label,
      priceNote: option.note,
      price: option.price,
      unit: option.unit,
    };
  }
  return adapter.actors.primary;
}

export function listAdapters() {
  return Object.values(ADAPTERS).map((a) => ({
    platform: a.platform,
    ...a.metadata,
    actors: a.actors,
  }));
}

export { PLATFORMS };
export * from "./types";
export * from "./common";
