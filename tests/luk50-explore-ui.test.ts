import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ALL_PLATFORMS, type DiscoverData, type DiscoverPostView } from "@/lib/discover/types";
import { DEFAULT_RULES } from "@/lib/scoring";

const navState = vi.hoisted(() => ({ pathname: "/discover" }));

vi.mock("next/navigation", () => ({
  usePathname: () => navState.pathname,
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("next/link", async () => {
  const React = await import("react");
  return {
    default: function MockLink({
      href,
      children,
      ...rest
    }: {
      href: string | { pathname?: string };
      children?: ReactNode;
      [key: string]: unknown;
    }) {
      const resolved = typeof href === "string" ? href : href?.pathname ?? "#";
      return React.createElement("a", { href: resolved, ...rest }, children);
    },
  };
});

import { AppShell, type AppShellProps } from "@/components/AppShell";
import { DiscoverView } from "@/components/discover/DiscoverView";
import { FilterPopover } from "@/components/discover/FilterPopover";
import { ExploreTabs, exploreTabForPath } from "@/components/explore/ExploreTabs";
import { masonryColumnsForWidth } from "@/components/explore/useMasonryColumns";

function youtubePost(): DiscoverPostView {
  return {
    id: "yt-1",
    platformPostId: "abc12345678",
    url: "https://www.youtube.com/watch?v=abc12345678",
    platform: "youtube",
    kind: "post",
    title: "Build a repeatable YouTube system",
    thumbnailUrl: null,
    durationSeconds: 65,
    mediaKind: "video",
    text: "Video description",
    postedAt: "2026-12-20T00:00:00.000Z",
    media: { type: "video", src: "https://www.youtube.com/watch?v=abc12345678" },
    views: 12000,
    likes: 340,
    replies: 12,
    reposts: 0,
    quotes: 0,
    bookmarks: 0,
    shares: null,
    saves: null,
    multiple: 3.2,
    percentile: 0.9995,
    eligible: true,
    saved: false,
    tags: [],
    creator: {
      id: "creator-1",
      name: "Creator Studio",
      handle: "creatorstudio",
      avatarUrl: null,
      type: "Founder",
      followers: 2500,
      verified: true,
      medianViews: 1000,
      tags: [],
    },
  };
}

function xPost(): DiscoverPostView {
  return {
    id: "x-1",
    platformPostId: "1",
    url: "https://x.com/creatorstudio/status/1",
    platform: "x",
    kind: "post",
    title: null,
    thumbnailUrl: null,
    durationSeconds: null,
    mediaKind: null,
    text: "How to build an outbound system that books calls",
    postedAt: "2026-12-18T00:00:00.000Z",
    media: null,
    views: 30000,
    likes: 900,
    replies: 40,
    reposts: 25,
    quotes: 8,
    bookmarks: 120,
    shares: null,
    saves: null,
    multiple: 6,
    percentile: 0.995,
    eligible: true,
    saved: true,
    userNote: "Great hook",
    tags: [],
    creator: {
      id: "creator-1",
      name: "Creator Studio",
      handle: "creatorstudio",
      avatarUrl: null,
      type: "Founder",
      followers: 2500,
      verified: true,
      medianViews: 1000,
      tags: [],
    },
  };
}

function makeDiscoverData(): DiscoverData {
  return {
    params: {
      q: "",
      category: "all",
      format: "all",
      includeReplies: false,
      platforms: [...ALL_PLATFORMS],
      followersMin: null,
      followersMax: null,
      minOutlier: null,
      pctTop: null,
      withinDays: null,
      sort: "outlier",
      layout: "masonry",
      limit: 36,
      post: null,
      tags: ["tag-1"],
      tagMode: "any",
    },
    posts: [youtubePost(), xPost()],
    total: 2,
    hasMore: false,
    counts: {
      all: 2,
      breakouts: 1,
      hidden: 0,
      viral: 0,
      greats: 1,
      saved: 1,
      platforms: { x: 1, linkedin: 0, instagram: 0, youtube: 1, substack: 0 },
    },
    savedPostIds: ["x-1"],
    detail: null,
    meta: {
      asOfISO: "2026-12-24T00:00:00.000Z",
      snapshotISO: "2026-12-23T00:00:00.000Z",
      snapshotLabel: "23 Dec 2026",
      trackedCreators: 1,
      totalPosts: 2,
      breakoutX: 5,
      rules: DEFAULT_RULES,
    },
    tags: [
      {
        id: "tag-1",
        name: "GTM",
        slug: "gtm",
        color: "green",
        source: "user",
        createdAt: "2026-12-20T00:00:00.000Z",
        creatorCount: 1,
        postCount: 1,
      },
    ],
  };
}

describe("LUK-50 unified Explore tabs", () => {
  it("resolves the active tab for every Explore route including details", () => {
    expect(exploreTabForPath("/discover")).toBe("discover");
    expect(exploreTabForPath("/creators")).toBe("creators");
    expect(exploreTabForPath("/creators/creatorstudio")).toBe("creators");
    expect(exploreTabForPath("/lists")).toBe("lists");
    expect(exploreTabForPath("/lists/saved")).toBe("lists");
    expect(exploreTabForPath("/scraping")).toBeNull();
    expect(exploreTabForPath("/settings")).toBeNull();
  });

  it("renders route-backed Discover / Creators / Lists tabs with active semantics", () => {
    const cases: Array<{ pathname: string; active: string }> = [
      { pathname: "/discover", active: "discover" },
      { pathname: "/creators/creatorstudio", active: "creators" },
      { pathname: "/lists/saved", active: "lists" },
    ];
    for (const { pathname, active } of cases) {
      const html = renderToStaticMarkup(
        createElement(ExploreTabs, {
          pathname,
          counts: { posts: 1234, creators: 12, lists: 3 },
        }),
      );
      expect(html).toContain('role="tablist"');
      expect(html).toContain('aria-label="Explore"');
      expect(html).toContain('href="/discover"');
      expect(html).toContain('href="/creators"');
      expect(html).toContain('href="/lists"');
      expect(html.match(/aria-current="page"/g)).toHaveLength(1);
      const activeTag = html.match(new RegExp(`<a[^>]*id="explore-tab-${active}"[^>]*>`))?.[0] ?? "";
      expect(activeTag).toContain('aria-current="page"');
      expect(activeTag).toContain('aria-selected="true"');
      expect(activeTag).toContain('role="tab"');
    }
  });

  it("shows responsive masonry column counts across breakpoints", () => {
    expect(masonryColumnsForWidth(1440)).toBe(4);
    expect(masonryColumnsForWidth(1600)).toBe(4);
    expect(masonryColumnsForWidth(1200)).toBe(3);
    expect(masonryColumnsForWidth(1199)).toBe(2);
    expect(masonryColumnsForWidth(768)).toBe(2);
    expect(masonryColumnsForWidth(390)).toBe(1);
  });
});

function renderShell(
  props: Omit<AppShellProps, "children">,
  children: ReactNode,
): string {
  return renderToStaticMarkup(createElement(AppShell, props as AppShellProps, children));
}

describe("LUK-50 AppShell simplification", () => {
  beforeEach(() => {
    navState.pathname = "/discover";
  });

  it("keeps one Explore sidebar entry, Scraping, Settings, brand, account and sign-out", () => {
    navState.pathname = "/creators/creatorstudio";
    const html = renderShell(
      {
        userName: "Ava Chen",
        userEmail: "ava@example.com",
        workspaceName: "Acme GTM",
        demoMode: true,
        counts: { posts: 42, creators: 7, lists: 2 },
      },
      createElement("div", { id: "shell-child" }, "content"),
    );
    const nav = html.match(/<nav[^>]*class="sb-nav"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? "";
    expect(nav).toContain('href="/discover"');
    expect(nav).toContain("Explore");
    expect(nav).toContain('href="/scraping"');
    expect(nav).toContain("Scraping");
    expect(nav).toContain('href="/settings"');
    expect(nav).toContain("Settings");
    expect(nav.match(/<a /g)).toHaveLength(3);
    expect(nav).not.toContain(">Discover<");
    expect(nav).not.toContain(">Creators<");
    expect(nav).not.toContain(">Lists<");
    expect(html).toContain("sb-brand-mark");
    expect(html).toContain("M50 10C31 10 13 19 13 37");
    expect(html).toContain("Acme GTM");
    expect(html).toContain("Ava Chen");
    expect(html).toContain("ava@example.com");
    expect(html).toContain('aria-label="Sign out"');
    expect(html).toContain('role="tablist"');
    expect(html.match(/aria-current="page"/g)).toHaveLength(2);
    const creatorsTab = html.match(/<a[^>]*id="explore-tab-creators"[^>]*>/)?.[0] ?? "";
    expect(creatorsTab).toContain('aria-current="page"');
    const exploreNav = nav.match(/<a[^>]*href="\/discover"[^>]*>/)?.[0] ?? "";
    expect(exploreNav).toContain('aria-current="page"');
  });

  it("keeps the Scraping and Settings sidebar entries active on their own routes", () => {
    navState.pathname = "/scraping";
    const scrapingHtml = renderShell(
      {
        userName: "Ava Chen",
        userEmail: "ava@example.com",
        workspaceName: "Acme GTM",
        demoMode: false,
        counts: { posts: 42, creators: 7, lists: 2 },
      },
      createElement("div", null, "content"),
    );
    const scrapingNav = scrapingHtml.match(/<a[^>]*href="\/scraping"[^>]*>/)?.[0] ?? "";
    expect(scrapingNav).toContain('aria-current="page"');
    expect(scrapingHtml).not.toContain('role="tablist"');

    navState.pathname = "/settings";
    const settingsHtml = renderShell(
      {
        userName: "Ava Chen",
        userEmail: "ava@example.com",
        workspaceName: "Acme GTM",
        demoMode: false,
        counts: { posts: 42, creators: 7, lists: 2 },
      },
      createElement("div", null, "content"),
    );
    const settingsNav = settingsHtml.match(/<a[^>]*href="\/settings"[^>]*>/)?.[0] ?? "";
    expect(settingsNav).toContain('aria-current="page"');
  });
});

describe("LUK-50 Discover header and card regression", () => {
  it("renders the unified search header with all v2 controls still mounted", () => {
    const html = renderToStaticMarkup(
      createElement(DiscoverView, { data: makeDiscoverData() }),
    );
    expect(html).toContain('id="discover-header"');
    expect(html).toContain('id="discover-search"');
    expect(html).toContain('id="filters-btn"');
    expect(html).toContain("Filters");
    expect(html).toContain('id="platforms-chip"');
    expect(html).toContain('id="posts-chip"');
    expect(html).toContain('id="chip-format-video"');
    expect(html).toContain("Videos");
    expect(html).toContain('id="chip-format-reel"');
    expect(html).toContain("Shorts");
    expect(html).toContain('id="discover-tag-filters"');
    expect(html).toContain('id="discover-tag-match"');
    expect(html).toContain("Any");
    expect(html).toContain("All");
    expect(html).toContain('id="sort-chip"');
    expect(html).toContain('id="discover-layout"');
    expect(html).toContain('id="layout-masonry"');
    expect(html).toContain('id="layout-list"');
    expect(html).toContain('id="layout-packaging"');
    expect(html).toContain('aria-label="Packaging view"');
    expect(html).toContain('id="discover-refresh"');
    expect(html).toContain('data-columns="4"');

    expect(html).toContain('id="ai-yt-1"');
    expect(html).toContain('id="ai-x-1"');
    expect(html).toContain('id="study-frame-yt-1"');
    expect(html).toContain("Study title frame");
    expect(html).toContain('id="post-note-x-1-wrap"');
    expect(html).toContain('id="post-note-x-1-input"');
    expect(html).toContain("Why I saved this");
    expect(html).toContain("metric-label");
    expect(html).toContain("likes");
    expect(html).toContain("comments");
    expect(html).toContain("views");
  });

  it("keeps LUK-65 audience-size chips and custom min/max in FilterPopover", () => {
    const data = makeDiscoverData();
    const html = renderToStaticMarkup(
      createElement(FilterPopover, {
        params: data.params,
        counts: data.counts,
        matchCount: data.total,
        onPatch: () => undefined,
        onReset: () => undefined,
        onDone: () => undefined,
      }),
    );
    expect(html).toContain('id="fp-followers-under-10k"');
    expect(html).toContain("&lt;10K");
    expect(html).toContain('id="fp-followers-10k-50k"');
    expect(html).toContain("10K\u201350K");
    expect(html).toContain('id="fp-followers-50k-250k"');
    expect(html).toContain("50K\u2013250K");
    expect(html).toContain('id="fp-followers-250k-plus"');
    expect(html).toContain("250K+");
    expect(html).toContain('id="followers-min"');
    expect(html).toContain('id="followers-max"');
  });
});
