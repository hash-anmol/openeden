import type { Platform } from "@/lib/adapters/registry";
import type { ScrapeTarget } from "./run-plan";
import {
  demoAvatarPlaceholder,
  demoThumbnailPlaceholder,
  safeDemoImageUrl,
} from "./demo-placeholders";

export interface DemoDatasetParams {
  platform: Platform;
  actor: string;
  runId: string;
  targets: ScrapeTarget[];
  now: Date;
}

const TEXT_TEMPLATES = [
  "Field note: the best outbound teams treat research as a product, not a checklist.",
  "Shipped a smaller workflow today. Fewer steps, faster replies, cleaner pipeline.",
  "Most GTM dashboards answer the wrong question. Start from the signal that actually moved.",
  "Three things I look for before replying to a cold email: context, proof, and a small ask.",
  "Automation is leverage only when the handoff is obvious to the person receiving it.",
  "A reminder that distribution is a habit: one useful post beats five polished drafts.",
  "We cut our list build from two days to twenty minutes by deduping on the source post ID.",
  "The underrated edge in 2026 is owning your data and keeping the workflow portable.",
];

function hashSeed(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function countPerTarget(targets: ScrapeTarget[]): number {
  if (!targets.length) return 0;
  if (targets.length >= 20) return 1;
  if (targets.some((t) => t.maxItems <= 1)) return 1;
  return 2;
}

function makeCounters(
  platform: Platform,
  base: number,
  multiplier: number,
  rng: () => number,
): {
  views: number;
  likes: number;
  replies: number;
  comments: number;
  reposts: number;
  quotes: number;
  bookmarks: number;
  shares: number;
  saves: number;
} {
  const value = Math.max(10, Math.round(base * multiplier));
  if (platform === "linkedin") {
    const likes = Math.max(1, Math.round(value * 0.45));
    const comments = Math.max(0, Math.round(likes * (0.08 + rng() * 0.22)));
    const reposts = Math.max(0, Math.round(likes * (0.04 + rng() * 0.12)));
    return {
      views: Math.round(value * 12),
      likes,
      replies: comments,
      comments,
      reposts,
      quotes: 0,
      bookmarks: 0,
      shares: reposts,
      saves: 0,
    };
  }
  if (platform === "instagram") {
    const likes = Math.max(1, Math.round(value * (0.25 + rng() * 0.2)));
    const comments = Math.max(0, Math.round(likes * (0.03 + rng() * 0.1)));
    const shares = Math.max(0, Math.round(likes * 0.04));
    const saves = Math.max(0, Math.round(likes * (0.1 + rng() * 0.25)));
    return {
      views: Math.round(likes * (12 + rng() * 18)),
      likes,
      replies: comments,
      comments,
      reposts: 0,
      quotes: 0,
      bookmarks: 0,
      shares,
      saves,
    };
  }
  const views = value;
  const likes = Math.max(1, Math.round(views * (0.01 + rng() * 0.03)));
  const replies = Math.max(0, Math.round(likes * (0.06 + rng() * 0.18)));
  const reposts = Math.max(0, Math.round(likes * (0.06 + rng() * 0.2)));
  const quotes = Math.max(0, Math.round(reposts * (0.15 + rng() * 0.35)));
  const bookmarks = Math.max(0, Math.round(likes * (0.2 + rng() * 0.5)));
  return {
    views,
    likes,
    replies,
    comments: replies,
    reposts,
    quotes,
    bookmarks,
    shares: reposts,
    saves: Math.round(bookmarks * 0.6),
  };
}

/**
 * Deterministic synthetic dataset for demo runs (no network, no Apify spend).
 * Raw items are shaped for each platform adapter so they still pass through the
 * same normalize -> upsert -> score pipeline as a real scrape.
 */
export function buildDemoDatasetItems(params: DemoDatasetParams): Record<string, unknown>[] {
  const { platform, runId, targets, now } = params;
  const perTarget = countPerTarget(targets);
  const items: Record<string, unknown>[] = [];

  targets.forEach((target, targetIndex) => {
    const handle = target.handle.replace(/^@+/, "") || `creator${targetIndex + 1}`;
    for (let i = 0; i < perTarget; i++) {
      const rng = mulberry32(hashSeed(`${runId}:${platform}:${handle}:${i}`));
      const suffix = `${runId}-${platform}-${handle}-${i}`.toLowerCase().replace(/[^a-z0-9-]/g, "-");
      const postId = `demo-${suffix}`;
      const postedAt = new Date(now.getTime() - Math.round((1 + rng() * 22) * 3600000) - i * 1800000);
      const text = TEXT_TEMPLATES[Math.floor(rng() * TEXT_TEMPLATES.length)];
      const multiplier = 0.7 + rng() * 2.7;
      const base =
        target.medianViews && target.medianViews > 0
          ? target.medianViews
          : Math.max(120, Math.round((target.followers || 1000) * 0.04));
      const counters = makeCounters(platform, base, multiplier, rng);
      const name = target.name || handle;
      const avatar = safeDemoImageUrl(target.avatarUrl, demoAvatarPlaceholder(platform, handle));
      const thumbnail = demoThumbnailPlaceholder(platform, handle, `${postId}:${i}`);

      if (platform === "x") {
        items.push({
          id: postId,
          url: `https://x.com/${handle}/status/${postId}`,
          handle,
          authorName: name,
          authorFollowers: target.followers,
          authorAvatar: avatar,
          createdAt: postedAt.toISOString(),
          text,
          views: counters.views,
          likes: counters.likes,
          replies: counters.replies,
          reposts: counters.reposts,
          quotes: counters.quotes,
          bookmarks: counters.bookmarks,
          type: "post",
        });
      } else if (platform === "linkedin") {
        items.push({
          id: postId,
          url: `https://www.linkedin.com/feed/update/${postId}/`,
          authorPublicIdentifier: handle,
          authorName: name,
          authorProfileUrl: `https://www.linkedin.com/in/${handle}/`,
          authorFollowers: target.followers,
          authorAvatar: avatar,
          createdAt: postedAt.toISOString(),
          text,
          likes: counters.likes,
          comments: counters.comments,
          reposts: counters.reposts,
          views: counters.views,
        });
      } else if (platform === "instagram") {
        const isReel = (targetIndex + i) % 2 === 0;
        items.push({
          id: postId,
          url: `https://www.instagram.com/${isReel ? "reel" : "p"}/${postId}/`,
          ownerUsername: handle,
          ownerFullName: name,
          ownerProfilePic: avatar,
          followers: target.followers,
          caption: text,
          timestamp: postedAt.toISOString(),
          likesCount: counters.likes,
          commentsCount: counters.comments,
          videoViewCount: isReel ? counters.views : undefined,
          shares: counters.shares,
          saves: counters.saves,
          type: isReel ? "Video" : "Image",
          displayUrl: avatar,
        });
      } else if (platform === "substack") {
        items.push({
          id: postId,
          guid: postId,
          handle,
          publicationName: name,
          title: `${TEXT_TEMPLATES[Math.floor(rng() * TEXT_TEMPLATES.length)].slice(0, 64)}`,
          subtitle: text,
          excerpt: text,
          readerText: text,
          author: name,
          url: `https://${handle}.substack.com/p/${postId}`,
          publishedAt: postedAt.toISOString(),
          imageUrl: thumbnail,
          readingTimeMinutes: 3,
          feedUrl: `https://${handle}.substack.com/feed`,
          profileUrl: `https://${handle}.substack.com`,
        });
      } else {
        items.push({
          id: postId,
          channelHandle: handle,
          channelName: name,
          channelUrl: `https://www.youtube.com/@${handle}`,
          channelSubscribers: target.followers,
          channelAvatar: avatar,
          channelDescription: target.bio ?? "",
          title: `${TEXT_TEMPLATES[Math.floor(rng() * TEXT_TEMPLATES.length)].slice(0, 64)}`,
          description: text,
          publishedAt: postedAt.toISOString(),
          viewCount: counters.views,
          likes: counters.likes,
          comments: counters.comments,
          thumbnailUrl: thumbnail,
          videoUrl: `https://www.youtube.com/watch?v=${postId}`,
        });
      }
    }
  });

  return items;
}
