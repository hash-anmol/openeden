import type { DiscoverPostView } from "@/lib/discover/types";
import { formatInt, formatNumber, formatRatio, percentileLabel, ratioTier } from "@/lib/discover/format";
import { formatVideoDuration, resolveYouTubeThumbnail } from "@/lib/youtube/video";

export interface PackagingCardItem {
  id: string;
  title: string;
  channelName: string;
  channelHandle: string;
  thumbnailSrc: string;
  thumbnailAlt: string;
  durationLabel: string | null;
  viewsLabel: string;
  views: number | null;
  multiple: number | null;
  multipleLabel: string;
  ratioTier: "" | "mid" | "top";
  percentileText: string | null;
  isShort: boolean;
  url: string | null;
}

export function buildPackagingItem(post: DiscoverPostView): PackagingCardItem {
  const title = (post.title ?? "").trim() || "Untitled video";
  const creator = post.creator;
  const thumbnail = resolveYouTubeThumbnail({
    videoId: post.platformPostId,
    thumbnailUrl: post.thumbnailUrl,
    url: post.url,
  });
  return {
    id: post.id,
    title,
    channelName: (creator?.name ?? "").trim() || "Unknown creator",
    channelHandle: (creator?.handle ?? "").trim() || "unknown",
    thumbnailSrc: thumbnail.src,
    thumbnailAlt: `${title} thumbnail`,
    durationLabel: formatVideoDuration(post.durationSeconds),
    viewsLabel: formatInt(post.views),
    views: post.views,
    multiple: post.multiple,
    multipleLabel: post.multiple === null ? "—" : formatRatio(post.multiple),
    ratioTier: ratioTier(post.multiple),
    percentileText: percentileLabel(post.percentile),
    isShort:
      post.kind === "reel" ||
      post.mediaKind === "short" ||
      /\/shorts\//i.test(post.url ?? ""),
    url: post.url,
  };
}

export function buildPackagingItems(posts: DiscoverPostView[]): PackagingCardItem[] {
  return (posts ?? [])
    .filter((post) => post && post.platform === "youtube")
    .map(buildPackagingItem);
}

export const packagingCardFromPost = buildPackagingItem;
export const buildPackagingCards = buildPackagingItems;

export function formatPackagingViews(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return formatNumber(value);
}
