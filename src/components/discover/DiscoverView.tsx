"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  ALL_PLATFORMS,
  DEFAULT_DISCOVER_PARAMS,
  DISCOVER_PAGE_SIZE,
  type DiscoverCategory,
  type DiscoverData,
  type DiscoverParams,
  type DiscoverPlatform,
  type DiscoverPostView,
  type DiscoverSort,
} from "@/lib/discover/types";
import {
  buildDiscoverSearch,
  CATEGORY_LABELS,
  countActiveFilters,
  distributeMasonry,
  FORMAT_CHIP_LABELS,
  FORMAT_LABELS,
  PLATFORM_LABELS,
  SORT_LABELS,
} from "@/lib/discover/filters";
import { formatDateTimeUtc, formatInt } from "@/lib/discover/format";
import { addSavedPost, apiErrorMessage, removeSavedPost } from "@/lib/discover/client-api";
import type { OutlierRules } from "@/lib/scoring";
import { FilterPopover } from "@/components/discover/FilterPopover";
import { PostCard } from "@/components/discover/PostCard";
import { EmptyFeed, PostTable } from "@/components/discover/PostTable";
import { PostDetailModal } from "@/components/discover/PostDetailModal";
import { PackagingGallery } from "@/components/discover/PackagingGallery";
import { DiscoverFeedSkeleton } from "@/components/discover/FeedSkeleton";
import { DIcon } from "@/components/discover/icons";
import { TagFilterPills } from "@/components/tags/TagFilterPills";
import {
  ExploreHeader,
  ExploreSearchRow,
  ExploreToolbarEnd,
} from "@/components/explore/ExploreTabs";
import { useMasonryColumns } from "@/components/explore/useMasonryColumns";

type OpenMenu = "filters" | "posts" | "platforms" | "sort" | null;

const CATEGORY_CHIPS: {
  key: Exclude<DiscoverCategory, "all">;
  label: string;
  icon: string;
  activeClass: string;
}[] = [
  { key: "breakouts", label: "Breakouts", icon: "rocket", activeClass: "active-breakout" },
  { key: "hidden", label: "Hidden gems", icon: "gem", activeClass: "active-hidden" },
  { key: "viral", label: "Viral now", icon: "flame", activeClass: "active-viral" },
  { key: "greats", label: "All-time greats", icon: "crown", activeClass: "active-greats" },
  { key: "saved", label: "Saved", icon: "bookmark", activeClass: "active-saved" },
];

const SORT_OPTIONS: DiscoverSort[] = ["outlier", "views", "likes", "newest"];
const FORMAT_OPTIONS: { value: DiscoverParams["format"]; label: string }[] = [
  { value: "all", label: FORMAT_LABELS.all },
  { value: "media", label: FORMAT_LABELS.media },
  { value: "video", label: FORMAT_LABELS.video },
  { value: "reel", label: FORMAT_LABELS.reel },
  { value: "text", label: FORMAT_LABELS.text },
];

function MasonryFeed({
  posts,
  rules,
  asOfISO,
  savedIds,
  savingIds,
  onOpenPost,
  onToggleSaved,
  onToast,
}: {
  posts: DiscoverPostView[];
  rules: OutlierRules;
  asOfISO: string;
  savedIds: Set<string>;
  savingIds: Set<string>;
  onOpenPost: (postId: string) => void;
  onToggleSaved: (postId: string, nextSaved: boolean) => void;
  onToast?: (message: string) => void;
}) {
  const columnCount = useMasonryColumns();
  const columns = useMemo(
    () => distributeMasonry(posts, columnCount),
    [posts, columnCount],
  );
  return (
    <div
      className="masonry"
      data-columns={columnCount}
      style={{ gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` }}
    >
      {columns.map((column, index) => (
        <div className="m-col" key={index}>
          {column.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              rules={rules}
              asOfISO={asOfISO}
              saved={savedIds.has(post.id)}
              saving={savingIds.has(post.id)}
              onOpenPost={onOpenPost}
              onToggleSaved={onToggleSaved}
              onToast={onToast}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

export function DiscoverView({ data }: { data: DiscoverData }) {
  const router = useRouter();
  const pathname = usePathname();
  const serverParams = data.params;
  const meta = data.meta;
  const assignmentRules = meta.rules;

  const [activeParams, setActiveParams] = useState<DiscoverParams>(serverParams);
  const activeRef = useRef<DiscoverParams>(serverParams);
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const [queryInput, setQueryInput] = useState(serverParams.q);
  const [skeletonPending, setSkeletonPending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [isPending, startTransition] = useTransition();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [savedIds, setSavedIds] = useState<Set<string>>(() => new Set(data.savedPostIds));
  const [savingIds, setSavingIds] = useState<Set<string>>(new Set());

  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastSeq = useRef(0);

  const showToast = useCallback((message: string) => {
    toastSeq.current += 1;
    setToast({ id: toastSeq.current, message });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, []);

  useEffect(() => {
    activeRef.current = serverParams;
    setActiveParams(serverParams);
    setSkeletonPending(false);
  }, [serverParams]);

  useEffect(() => {
    if (!isPending) {
      setSkeletonPending(false);
      setRefreshing(false);
    }
  }, [isPending]);

  useEffect(() => {
    setSavedIds((prev) => {
      const next = new Set(data.savedPostIds);
      if (prev.size === next.size && [...next].every((id) => prev.has(id))) return prev;
      return next;
    });
  }, [data.savedPostIds]);

  useEffect(() => {
    setQueryInput(serverParams.q);
  }, [serverParams.q]);

  const applyPatch = useCallback(
    (
      patch: Partial<DiscoverParams>,
      opts?: { resetLimit?: boolean; skeleton?: boolean },
    ) => {
      const base = activeRef.current;
      const next: DiscoverParams = { ...base, ...patch };
      if (!("post" in patch)) next.post = null;
      if (opts?.resetLimit && !("limit" in patch)) next.limit = DISCOVER_PAGE_SIZE;
      const nextSearch = buildDiscoverSearch(next);
      if (nextSearch === buildDiscoverSearch(base)) {
        if (opts?.skeleton) setSkeletonPending(false);
        return;
      }
      activeRef.current = next;
      setActiveParams(next);
      if (opts?.skeleton !== false) setSkeletonPending(true);
      startTransition(() => {
        router.push(`${pathname}${nextSearch}`, { scroll: false });
      });
    },
    [pathname, router, startTransition],
  );

  const openPost = useCallback(
    (postId: string) => {
      applyPatch({ post: postId }, { skeleton: false });
    },
    [applyPatch],
  );

  const closePost = useCallback(() => {
    applyPatch({ post: null }, { skeleton: false });
  }, [applyPatch]);

  useEffect(() => {
    const trimmed = queryInput.trim();
    if (trimmed === activeRef.current.q) return;
    const handle = setTimeout(() => {
      applyPatch({ q: trimmed }, { resetLimit: true });
    }, 280);
    return () => clearTimeout(handle);
  }, [queryInput, applyPatch]);

  const resetAll = useCallback(() => {
    setQueryInput("");
    applyPatch(
      {
        q: "",
        category: DEFAULT_DISCOVER_PARAMS.category,
        format: DEFAULT_DISCOVER_PARAMS.format,
        includeReplies: DEFAULT_DISCOVER_PARAMS.includeReplies,
        platforms: [...ALL_PLATFORMS],
        followersMin: null,
        followersMax: null,
        minOutlier: null,
        pctTop: null,
        withinDays: null,
        tags: [],
        tagMode: "any",
        limit: DISCOVER_PAGE_SIZE,
      },
      { resetLimit: true },
    );
  }, [applyPatch]);

  const handleSavedIdsLoaded = useCallback((ids: string[]) => {
    setSavedIds(new Set(ids));
  }, []);

  const handleToggleSaved = useCallback(
    async (postId: string, nextSaved: boolean): Promise<boolean> => {
      setSavingIds((prev) => {
        const next = new Set(prev);
        next.add(postId);
        return next;
      });
      try {
        if (nextSaved) await addSavedPost(postId);
        else await removeSavedPost(postId);
        setSavedIds((prev) => {
          const next = new Set(prev);
          if (nextSaved) next.add(postId);
          else next.delete(postId);
          return next;
        });
        showToast(nextSaved ? "Saved to Saved posts" : "Removed from Saved posts");
        router.refresh();
        return true;
      } catch (error) {
        showToast(apiErrorMessage(error));
        return false;
      } finally {
        setSavingIds((prev) => {
          const next = new Set(prev);
          next.delete(postId);
          return next;
        });
      }
    },
    [router, showToast],
  );

  useEffect(() => {
    if (serverParams.post && !data.detail) {
      showToast("That post could not be found.");
      const next = { ...activeRef.current, post: null };
      activeRef.current = next;
      setActiveParams(next);
      startTransition(() => {
        router.replace(`${pathname}${buildDiscoverSearch(next)}`, { scroll: false });
      });
    }
  }, [serverParams.post, data.detail, pathname, router, showToast, startTransition]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (activeRef.current.post) {
        closePost();
        return;
      }
      setOpenMenu((prev) => (prev ? null : prev));
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [closePost]);

  useEffect(() => {
    if (!openMenu) return;
    function handlePointerDown(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (openMenu === "filters") {
        if (target.closest("#filters-pop") || target.closest("#filters-btn")) return;
      } else if (openMenu === "posts") {
        if (target.closest("#posts-menu") || target.closest("#posts-chip")) return;
      } else if (openMenu === "platforms") {
        if (target.closest("#platforms-menu") || target.closest("#platforms-chip")) return;
      } else if (openMenu === "sort") {
        if (target.closest("#sort-menu") || target.closest("#sort-chip")) return;
      }
      setOpenMenu(null);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [openMenu]);

  const advCount = countActiveFilters(activeParams);
  const showSkeleton = isPending && skeletonPending;
  const detail = data.detail;

  const filteredCount = data.total;
  const categoryWord = CATEGORY_LABELS[activeParams.category];
  const metaLeft =
    activeParams.category === "saved" ? (
      <>
        <b>{formatInt(filteredCount)}</b> saved post{filteredCount === 1 ? "" : "s"}
      </>
    ) : (
      <>
        <b>{formatInt(filteredCount)}</b> {categoryWord}
        {activeParams.q ? <> matching “{activeParams.q}”</> : null} ·{" "}
        {meta.trackedCreators} tracked creators
      </>
    );

  const remaining = Math.max(0, data.total - data.posts.length);
  const moreCount = Math.min(DISCOVER_PAGE_SIZE, remaining);

  function toggleCategory(key: Exclude<DiscoverCategory, "all">) {
    const next = activeParams.category === key ? "all" : key;
    applyPatch({ category: next }, { resetLimit: true });
  }

  function setFormat(format: DiscoverParams["format"], resetCategory = false) {
    applyPatch(
      resetCategory ? { format, category: "all" } : { format },
      { resetLimit: true },
    );
  }

  const filtersOpen = openMenu === "filters";
  const allPlatformsSelected = activeParams.platforms.length === ALL_PLATFORMS.length;

  function togglePlatform(platform: DiscoverPlatform) {
    const selected = new Set(activeParams.platforms);
    if (selected.has(platform)) selected.delete(platform);
    else selected.add(platform);
    applyPatch(
      { platforms: ALL_PLATFORMS.filter((item) => selected.has(item)) },
      { resetLimit: true },
    );
  }

  function handleRefresh() {
    setRefreshing(true);
    showToast("Refreshing feed…");
    startTransition(() => {
      router.refresh();
    });
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => setRefreshing(false), 800);
  }

  return (
    <main className="page" id="page-discover">
      <ExploreHeader id="discover-header">
        <ExploreSearchRow>
          <div className="search-wrap">
            <span className="search-ico">
              <DIcon name="search" size={21} />
            </span>
            <input
              className="search-input"
              id="discover-search"
              ref={searchInputRef}
              value={queryInput}
              onChange={(event) => setQueryInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  const trimmed = queryInput.trim();
                  if (trimmed !== activeRef.current.q) {
                    applyPatch({ q: trimmed }, { resetLimit: true });
                  }
                }
              }}
              placeholder="Search posts, creators, hooks…"
              autoComplete="off"
              spellCheck={false}
              aria-label="Search posts, creators, hooks"
            />
            {queryInput ? (
              <button
                type="button"
                className="search-clear"
                title="Clear search"
                aria-label="Clear search"
                onClick={() => {
                  setQueryInput("");
                  applyPatch({ q: "" }, { resetLimit: true });
                  searchInputRef.current?.focus();
                }}
              >
                <DIcon name="x" size={12} strokeWidth={2.4} />
              </button>
            ) : null}
            <button
              type="button"
              className="search-spark"
              title="Natural-language search (coming soon)"
              aria-label="Natural-language search (coming soon)"
              onClick={() => showToast("Natural-language search is coming soon.")}
            >
              <DIcon name="sparkle" size={19} />
            </button>
            <span className="search-divider" />
            <button
              type="button"
              className={`platform-btn filter-trigger ${filtersOpen ? "active" : ""}`.trim()}
              id="filters-btn"
              aria-label={advCount > 0 ? `Open feed filters (${advCount} active)` : "Open feed filters"}
              aria-haspopup="dialog"
              aria-expanded={filtersOpen}
              onClick={() => setOpenMenu(filtersOpen ? null : "filters")}
            >
              <DIcon name="sliders" size={15} />
              <span>Filters</span>
              {advCount > 0 ? (
                <span className="fp-cnt" aria-hidden="true">
                  {advCount}
                </span>
              ) : null}
              <DIcon name="chevronDown" size={13} />
            </button>
          </div>
          <ExploreToolbarEnd className="explore-header-actions">
            <div className="seg" id="discover-layout" role="group" aria-label="Feed layout">
              <button
                type="button"
                className={activeParams.layout === "masonry" ? "active" : ""}
                id="layout-masonry"
                title="Grid view"
                aria-label="Grid view"
                aria-pressed={activeParams.layout === "masonry"}
                onClick={() => applyPatch({ layout: "masonry" }, { resetLimit: false })}
              >
                <DIcon name="grid" size={15} />
              </button>
              <button
                type="button"
                className={activeParams.layout === "list" ? "active" : ""}
                id="layout-list"
                title="Table view"
                aria-label="Table view"
                aria-pressed={activeParams.layout === "list"}
                onClick={() => applyPatch({ layout: "list" }, { resetLimit: false })}
              >
                <DIcon name="list" size={15} />
              </button>
              {activeParams.platforms.includes("youtube") ? (
                <button
                  type="button"
                  className={activeParams.layout === "packaging" ? "active" : ""}
                  id="layout-packaging"
                  title="Packaging view"
                  aria-label="Packaging view"
                  aria-pressed={activeParams.layout === "packaging"}
                  onClick={() => applyPatch({ layout: "packaging" }, { resetLimit: false })}
                >
                  <DIcon name="image" size={15} />
                </button>
              ) : null}
            </div>
            <button
              type="button"
              className={`icon-action-btn ${refreshing ? "is-busy" : ""}`.trim()}
              id="discover-refresh"
              title="Refresh feed"
              aria-label="Refresh feed"
              onClick={handleRefresh}
            >
              <DIcon name="refresh" size={16} className={refreshing ? "discover-spin" : undefined} />
            </button>
          </ExploreToolbarEnd>
          {filtersOpen ? (
            <FilterPopover
              params={activeParams}
              counts={data.counts}
              matchCount={data.total}
              onPatch={(patch) => applyPatch(patch, { resetLimit: true })}
              onReset={() =>
                applyPatch(
                  {
                    format: "all",
                    includeReplies: false,
                    platforms: [...ALL_PLATFORMS],
                    followersMin: null,
                    followersMax: null,
                    minOutlier: null,
                    pctTop: null,
                    withinDays: null,
                  },
                  { resetLimit: true },
                )
              }
              onDone={() => setOpenMenu(null)}
            />
          ) : null}
        </ExploreSearchRow>

        <div className="explore-toolbar" id="chips-row">
          <div className="chips-scroller">
            <div className="menu-wrap">
              <button
                type="button"
                className="chip dropdown"
                id="posts-chip"
                aria-label={
                  activeParams.format === "all"
                    ? "All posts"
                    : FORMAT_CHIP_LABELS[activeParams.format]
                }
                aria-haspopup="menu"
                aria-expanded={openMenu === "posts"}
                onClick={() => setOpenMenu(openMenu === "posts" ? null : "posts")}
              >
                <DIcon name="list" size={15} />{" "}
                {FORMAT_CHIP_LABELS[activeParams.format]}
              </button>
              {openMenu === "posts" ? (
                <div className="menu" id="posts-menu" role="menu">
                  <div className="menu-label">Show in feed</div>
                  {FORMAT_OPTIONS.map((option) => {
                    const active =
                      option.value === "all"
                        ? activeParams.format === "all" && activeParams.category === "all"
                        : activeParams.format === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        id={option.value === "all" ? "chip-all" : `chip-all-${option.value}`}
                        className={`menu-item ${active ? "active" : ""}`}
                        role="menuitemradio"
                        aria-checked={active}
                        onClick={() => {
                          setOpenMenu(null);
                          setFormat(option.value, option.value === "all");
                        }}
                      >
                        {option.label}
                        {active ? (
                          <span className="mi-check">
                            <DIcon name="check" size={15} />
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                  <div className="menu-sep" />
                  <button
                    type="button"
                    className={`menu-item ${activeParams.includeReplies ? "active" : ""}`}
                    role="menuitemcheckbox"
                    aria-checked={activeParams.includeReplies}
                    onClick={() => {
                      setOpenMenu(null);
                      applyPatch(
                        { includeReplies: !activeParams.includeReplies },
                        { resetLimit: true },
                      );
                    }}
                  >
                    Include authored replies
                    {activeParams.includeReplies ? (
                      <span className="mi-check">
                        <DIcon name="check" size={15} />
                      </span>
                    ) : null}
                  </button>
                  <div className="menu-hint">
                    Replies are hidden from the feed by default, but count toward each
                    creator&apos;s median.
                  </div>
                </div>
              ) : null}
            </div>

            <div className="menu-wrap">
              <button
                type="button"
                className={`chip ${openMenu === "platforms" ? "active" : ""}`.trim()}
                id="platforms-chip"
                aria-label="Filter platforms"
                aria-haspopup="menu"
                aria-expanded={openMenu === "platforms"}
                onClick={() => setOpenMenu(openMenu === "platforms" ? null : "platforms")}
              >
                <DIcon name="filter" size={15} /> Platforms
                <span className="chip-count">
                  {allPlatformsSelected
                    ? "All"
                    : `${activeParams.platforms.length}/${ALL_PLATFORMS.length}`}
                </span>
              </button>
              {openMenu === "platforms" ? (
                <div className="menu" id="platforms-menu" role="menu" aria-label="Platforms">
                  <div className="menu-label">Platforms</div>
                  <button
                    type="button"
                    id="platform-chip-all"
                    className={`menu-item ${allPlatformsSelected ? "active" : ""}`.trim()}
                    role="menuitemcheckbox"
                    aria-checked={allPlatformsSelected}
                    onClick={() =>
                      applyPatch({ platforms: [...ALL_PLATFORMS] }, { resetLimit: true })
                    }
                  >
                    All platforms
                    {allPlatformsSelected ? (
                      <span className="mi-check">
                        <DIcon name="check" size={15} />
                      </span>
                    ) : null}
                  </button>
                  {ALL_PLATFORMS.map((platform) => {
                    const active = activeParams.platforms.includes(platform);
                    return (
                      <button
                        key={platform}
                        type="button"
                        id={`platform-chip-${platform}`}
                        className={`menu-item ${active ? "active" : ""}`.trim()}
                        role="menuitemcheckbox"
                        aria-checked={active}
                        onClick={() => togglePlatform(platform)}
                      >
                        {PLATFORM_LABELS[platform]}
                        {active ? (
                          <span className="mi-check">
                            <DIcon name="check" size={15} />
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>

            {activeParams.platforms.includes("youtube") ? (
              <div
                className="format-pills"
                id="youtube-format-pills"
                role="group"
                aria-label="YouTube format"
              >
                {(["video", "reel"] as const).map((fmt) => {
                  const active = activeParams.format === fmt;
                  return (
                    <button
                      key={fmt}
                      type="button"
                      id={`chip-format-${fmt}`}
                      className={`chip ${active ? "active" : ""}`.trim()}
                      aria-pressed={active}
                      onClick={() => setFormat(active ? "all" : fmt)}
                    >
                      <DIcon name={fmt === "video" ? "play" : "flame"} size={13} />{" "}
                      {fmt === "video" ? "Videos" : "Shorts"}
                    </button>
                  );
                })}
              </div>
            ) : null}

            {CATEGORY_CHIPS.map((chip) => {
              const active = activeParams.category === chip.key;
              const count = data.counts[chip.key];
              return (
                <button
                  key={chip.key}
                  type="button"
                  className={`chip ${active ? chip.activeClass : ""}`.trim()}
                  id={`chip-${chip.key}`}
                  aria-pressed={active}
                  onClick={() => toggleCategory(chip.key)}
                >
                  <span className={`chip-ico ico-${chip.key}`}>
                    <DIcon name={chip.icon} size={16} />
                  </span>
                  {chip.label}
                  <span className="chip-count">{formatInt(count)}</span>
                </button>
              );
            })}

            <TagFilterPills
              tags={data.tags ?? []}
              selected={activeParams.tags ?? []}
              mode={activeParams.tagMode ?? "any"}
              onChange={(tags, tagMode) => applyPatch({ tags, tagMode }, { resetLimit: true })}
              idPrefix="discover"
              countKey="postCount"
              label="Filter posts by tag"
            />
          </div>

          <div className="menu-wrap">
            <button
              type="button"
              className="sort-chip"
              id="sort-chip"
              aria-haspopup="menu"
              aria-expanded={openMenu === "sort"}
              onClick={() => setOpenMenu(openMenu === "sort" ? null : "sort")}
            >
              Sort: <b>{SORT_LABELS[activeParams.sort]}</b>{" "}
              <DIcon name="chevronDown" size={14} />
            </button>
            {openMenu === "sort" ? (
              <div className="menu right" id="sort-menu" role="menu">
                <div className="menu-label">Sort posts by</div>
                {SORT_OPTIONS.map((sort) => {
                  const active = activeParams.sort === sort;
                  return (
                    <button
                      key={sort}
                      type="button"
                      className={`menu-item ${active ? "active" : ""}`}
                      role="menuitemradio"
                      aria-checked={active}
                      onClick={() => {
                        setOpenMenu(null);
                        applyPatch({ sort }, { resetLimit: false });
                      }}
                    >
                      {SORT_LABELS[sort]}
                      {active ? (
                        <span className="mi-check">
                          <DIcon name="check" size={15} />
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </div>
      </ExploreHeader>

      <div className="feed-meta" id="feed-meta">
        <span>
          {metaLeft} · snapshot {meta.snapshotLabel}
        </span>
        <span className="fm-right">
          <span>Breakout ≥ {meta.breakoutX}× creator median</span>
          <span>·</span>
          <span>Last scrape {formatDateTimeUtc(meta.snapshotISO)}</span>
        </span>
      </div>

      <div id="feed-results">
        {showSkeleton ? (
          <DiscoverFeedSkeleton />
        ) : data.posts.length === 0 ? (
          <EmptyFeed
            savedCategory={activeParams.category === "saved"}
            onReset={resetAll}
          />
        ) : activeParams.layout === "packaging" &&
          activeParams.platforms.includes("youtube") ? (
          <PackagingGallery
            posts={data.posts}
            onOpenPost={openPost}
            onToast={showToast}
          />
        ) : activeParams.layout === "list" ? (
          <PostTable
            posts={data.posts}
            sort={activeParams.sort}
            rules={assignmentRules}
            asOfISO={meta.asOfISO}
            onOpenPost={openPost}
            onSort={(sort) => applyPatch({ sort }, { resetLimit: false })}
          />
        ) : (
          <MasonryFeed
            posts={data.posts}
            rules={assignmentRules}
            asOfISO={meta.asOfISO}
            savedIds={savedIds}
            savingIds={savingIds}
            onOpenPost={openPost}
            onToggleSaved={handleToggleSaved}
            onToast={showToast}
          />
        )}
      </div>

      {!showSkeleton && data.hasMore ? (
        <div className="show-more-row">
          <button
            type="button"
            className="btn"
            id="show-more"
            disabled={isPending}
            onClick={() =>
              applyPatch(
                { limit: activeRef.current.limit + DISCOVER_PAGE_SIZE },
                { resetLimit: false, skeleton: false },
              )
            }
          >
            {isPending && !showSkeleton
              ? "Loading…"
              : `Show ${moreCount} more post${moreCount === 1 ? "" : "s"}`}
          </button>
        </div>
      ) : null}

      {!showSkeleton && !data.hasMore && data.posts.length > 0 ? (
        <div
          className="show-more-row"
          style={{ color: "#6f747e", fontSize: 12.5 }}
        >
          Showing {formatInt(data.posts.length)} of {formatInt(data.total)} matching posts ·
          snapshot {meta.snapshotLabel}
        </div>
      ) : null}

      {detail && activeParams.post === detail.id ? (
        <PostDetailModal
          detail={detail}
          meta={meta}
          rules={assignmentRules}
          savedIds={savedIds}
          savingIds={savingIds}
          onClose={closePost}
          onToggleSaved={handleToggleSaved}
          onSavedIdsLoaded={handleSavedIdsLoaded}
          onToast={showToast}
          tagOptions={data.tags ?? []}
        />
      ) : null}

      <div id="toast-root">
        {toast ? (
          <div className="toast" key={toast.id} role="status">
            <span className="toast-check">
              <DIcon name="check" size={12} strokeWidth={2.6} />
            </span>
            {toast.message}
          </div>
        ) : null}
      </div>
    </main>
  );
}
