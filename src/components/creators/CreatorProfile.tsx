"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Toast } from "@/components/ui";
import { PLATFORMS } from "@/lib/adapters/registry";
import { creatorProfileUrl } from "@/lib/creators/handle";
import { readMetadataState } from "@/lib/creators/metadata-state";
import { getCreatorTrackingStatus } from "@/lib/creators/status";
import {
  fmtDate,
  fmtDateTime,
  fmtInt,
  fmtNum,
  fmtRatio,
  mediaItem,
  percentileTone,
  ratioTone,
  relTime,
} from "@/lib/creators/format";
import {
  trackingDraftFrom,
  trackingPatchFromDraft,
  type TrackingDraft,
  type TrackingStateLike,
} from "@/lib/creators/tracking";
import type {
  CreatorProfileData,
  ProfileAccount,
  ProfileCreator,
  ProfilePost,
} from "@/lib/creators/types";
import { topPercentileLabel } from "@/lib/scoring";
import { CreatorTagEditor } from "@/components/tags/CreatorTagEditor";
import { TagChip } from "@/components/tags/TagPicker";
import { AgentSendButton } from "@/components/agents/AgentSendButton";
import { creatorAgentContext } from "@/lib/agents/context";
import { AddToListModal } from "./AddToListModal";
import { ConfigureDrawer } from "./ConfigureDrawer";
import { SafeImage } from "@/components/discover/SafeImage";
import { CreatorAvatar } from "./CreatorAvatar";
import { BrandIcon, CreatorIcon, VerifiedBadge } from "./icons";
import { TrackingFields } from "./TrackingFields";
import { YouTubeVideoCard } from "@/components/discover/YouTubeVideoCard";
import { useMasonryColumns } from "@/components/explore/useMasonryColumns";

type ActiveTab = "top" | "all" | "lists" | "settings";
type TopSort = "outlier" | "views" | "likes" | "newest";
type AllSortKey = "ratio" | "date" | "views" | "likes";

const TOP_SORT_LABELS: Record<TopSort, string> = {
  outlier: "Outlier score",
  views: "Views",
  likes: "Likes",
  newest: "Newest",
};

function pickTrackingState(value: unknown): Partial<TrackingStateLike> {
  if (!value || typeof value !== "object") return {};
  const v = value as Record<string, unknown>;
  const out: Partial<TrackingStateLike> = {};
  if (typeof v.enabled === "boolean") out.enabled = v.enabled;
  if (typeof v.frequency === "string") out.frequency = v.frequency;
  if (typeof v.maxPosts === "number") out.maxPosts = v.maxPosts;
  if (typeof v.includeReplies === "boolean") out.includeReplies = v.includeReplies;
  if (typeof v.includeReposts === "boolean") out.includeReposts = v.includeReposts;
  if (typeof v.excludeFromFeed === "boolean") out.excludeFromFeed = v.excludeFromFeed;
  if (typeof v.baseline === "string") out.baseline = v.baseline;
  if (typeof v.pinActive === "boolean") out.pinActive = v.pinActive;
  return out;
}

function distributeColumns(posts: ProfilePost[], columnCount = 4): ProfilePost[][] {
  const count = Math.max(1, Math.floor(columnCount));
  const cols: ProfilePost[][] = Array.from({ length: count }, () => []);
  const heights = Array.from({ length: count }, () => 0);
  for (const post of posts) {
    const isYouTubePost = Boolean(post.thumbnailUrl || post.title);
    const hasMedia = isYouTubePost || Boolean(mediaItem(post.media));
    const sourceText = isYouTubePost ? (post.title || post.text || "") : (post.text || "");
    const lines = Math.min(isYouTubePost ? 2 : hasMedia ? 5 : 8, Math.ceil(sourceText.length / 38));
    const mediaHeight = isYouTubePost ? 310 : hasMedia ? 250 : 0;
    const height = 118 + lines * 21 + mediaHeight;
    let best = 0;
    for (let i = 1; i < count; i++) {
      if (heights[i] < heights[best]) best = i;
    }
    cols[best].push(post);
    heights[best] += height;
  }
  return cols;
}

function ProfilePostCard({
  post,
  creator,
  account,
  asOf,
  platform,
}: {
  post: ProfilePost;
  creator: ProfileCreator;
  account: ProfileAccount;
  asOf: string | null;
  platform: string;
}) {
  if ((post.platform ?? platform) === "youtube") {
    return (
      <YouTubeVideoCard
        post={post}
        creator={{
          name: creator.name,
          handle: creator.handle,
          avatarUrl: creator.avatarUrl,
          verified: account.verified,
          type: creator.type,
        }}
        asOfISO={asOf ?? new Date().toISOString()}
        postHref={`/discover?post=${encodeURIComponent(post.id)}`}
        showSave={false}
        showCreatorLinks={false}
        showPlatform={false}
      />
    );
  }
  const media = mediaItem(post.media);
  const pct = topPercentileLabel(post.percentile);
  const showRatio = post.multiple !== null && post.multiple >= 1.5;
  return (
    <Link
      href={`/discover?post=${encodeURIComponent(post.id)}`}
      className="post-card-link"
      style={{ display: "block", color: "inherit", textDecoration: "none" }}
    >
      <article className={`post-card ${media ? "media-card" : ""}`} id={`post-${post.id}`}>
        <div className="post-head">
          <CreatorAvatar src={creator.avatarUrl} name={creator.name} handle={creator.handle} size="sm" />
          <div className="post-who">
            <span className="post-name">
              {creator.name}
              {account.verified ? <VerifiedBadge size={13} /> : null}
            </span>
            <div className="post-sub">
              @{creator.handle} · {relTime(post.postedAt, asOf)}
              {post.kind === "quote" ? " · quoted" : ""}
            </div>
          </div>
        </div>
        <div className="post-text">{post.text}</div>
        {(post.tags ?? []).length > 0 ? (
          <div className="post-tag-row">
            {(post.tags ?? []).map((tag) => (
              <TagChip key={tag.id} tag={tag} readOnly />
            ))}
          </div>
        ) : null}
        {media ? (
          <div className="post-media">
            <SafeImage src={media.src} alt="" loading="lazy" />
            {media.type === "video" ? (
              <>
                <div className="media-pill">Video</div>
                <div className="play-overlay">
                  <span className="play-circle">
                    <CreatorIcon name="play" size={22} />
                  </span>
                </div>
              </>
            ) : null}
          </div>
        ) : null}
        <div className="post-foot">
          <span className="metric">
            <CreatorIcon name="heart" size={15} /> {fmtNum(post.likes)}
            <span className="metric-label">likes</span>
          </span>
          <span className="metric">
            <CreatorIcon name="reply" size={15} /> {fmtNum(post.replies)}
            <span className="metric-label">comments</span>
          </span>
          <span className="metric">
            <CreatorIcon name="eye" size={15} /> {fmtNum(post.views)}
            <span className="metric-label">views</span>
          </span>
          <span className="badges">
            {showRatio ? (
              <span className={`badge ratio ${ratioTone(post.multiple)}`}>
                {fmtRatio(post.multiple)}
              </span>
            ) : null}
            {pct ? <span className={`badge pct ${percentileTone(pct)}`}>{pct}</span> : null}
          </span>
        </div>
      </article>
    </Link>
  );
}

export function CreatorProfile({
  profile,
  breakoutX,
  initialToast,
}: {
  profile: CreatorProfileData;
  breakoutX: number;
  initialToast?: string | null;
}) {
  const router = useRouter();
  const { stats, posts, asOf } = profile;
  const [creator, setCreator] = useState<ProfileCreator>(profile.creator);
  const [account, setAccount] = useState(profile.account);
  const [lists, setLists] = useState(profile.lists);
  useEffect(() => setCreator(profile.creator), [profile.creator]);
  useEffect(() => setAccount(profile.account), [profile.account]);
  useEffect(() => setLists(profile.lists), [profile.lists]);

  const [activeTab, setActiveTab] = useState<ActiveTab>("top");
  const [topSort, setTopSort] = useState<TopSort>("outlier");
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [allSortKey, setAllSortKey] = useState<AllSortKey>("ratio");
  const [allSortDir, setAllSortDir] = useState<"asc" | "desc">("desc");
  const [draft, setDraft] = useState<TrackingDraft>(() => trackingDraftFrom(profile.account));
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [configureOpen, setConfigureOpen] = useState(false);
  const [addToListOpen, setAddToListOpen] = useState(false);
  const [busyListId, setBusyListId] = useState<string | null>(null);
  const [busyToggle, setBusyToggle] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!initialToast) return;
    setToast(initialToast);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [initialToast]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3400);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!sortMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target && target.closest("[data-profile-sort-menu]")) return;
      setSortMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSortMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [sortMenuOpen]);

  const pending = account.pending;
  const platform = account.platform;
  const platformMeta = PLATFORMS[platform];
  const externalUrl = account.profileUrl ?? creatorProfileUrl(platform, account.handle);

  const topLevelPosts = useMemo(() => posts.filter((p) => p.kind !== "reply"), [posts]);

  const sortedTopPosts = useMemo(() => {
    const arr = [...topLevelPosts];
    arr.sort((a, b) => {
      if (topSort === "views") return (b.views ?? -1) - (a.views ?? -1);
      if (topSort === "likes") return (b.likes ?? -1) - (a.likes ?? -1);
      if (topSort === "newest") {
        return new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime();
      }
      return (
        (b.multiple ?? -Infinity) - (a.multiple ?? -Infinity) ||
        (b.views ?? -1) - (a.views ?? -1)
      );
    });
    return arr;
  }, [topLevelPosts, topSort]);

  const visibleTopPosts = useMemo(() => sortedTopPosts.slice(0, 18), [sortedTopPosts]);
  const masonryColumnCount = useMasonryColumns();
  const masonryColumns = useMemo(
    () => distributeColumns(visibleTopPosts, masonryColumnCount),
    [visibleTopPosts, masonryColumnCount],
  );

  const sortedAllPosts = useMemo(() => {
    const sign = allSortDir === "asc" ? 1 : -1;
    const arr = [...posts];
    arr.sort((a, b) => {
      let cmp = 0;
      if (allSortKey === "date") {
        cmp = new Date(a.postedAt).getTime() - new Date(b.postedAt).getTime();
      } else if (allSortKey === "views") {
        cmp = (a.views ?? -1) - (b.views ?? -1);
      } else if (allSortKey === "likes") {
        cmp = (a.likes ?? -1) - (b.likes ?? -1);
      } else {
        cmp = (a.multiple ?? -Infinity) - (b.multiple ?? -Infinity);
      }
      if (cmp !== 0) return cmp * sign;
      return new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime();
    });
    return arr;
  }, [posts, allSortKey, allSortDir]);

  const includedLists = useMemo(() => lists.filter((l) => l.includesCreator), [lists]);
  const includedListsCount = includedLists.length;
  const listOptions = useMemo(
    () =>
      lists.map((l) => ({
        id: l.id,
        name: l.name,
        creatorCount: l.creatorCount,
        postCount: l.postCount,
        included: l.includesCreator,
      })),
    [lists],
  );

  function handleAllSort(key: AllSortKey) {
    if (allSortKey === key) {
      setAllSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setAllSortKey(key);
      setAllSortDir("desc");
    }
  }

  async function toggleTracking() {
    if (busyToggle) return;
    const current = account;
    const next = !current.enabled;
    setBusyToggle(true);
    setAccount((prev) => ({ ...prev, enabled: next }));
    setDraft((prev) => ({ ...prev, enabled: next }));
    try {
      const res = await fetch(`/api/creators/${encodeURIComponent(creator.handle)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        account?: unknown;
      };
      if (!res.ok) throw new Error(data.error ?? "Could not update tracking.");
      const merged: ProfileAccount = {
        ...current,
        enabled: next,
        ...pickTrackingState(data.account),
      };
      setAccount(merged);
      setDraft(trackingDraftFrom(merged));
      setToast(
        next
          ? `Tracking enabled for @${creator.handle}`
          : `Tracking paused for @${creator.handle}`,
      );
      router.refresh();
    } catch (error) {
      setAccount(current);
      setDraft(trackingDraftFrom(current));
      setToast(
        error instanceof Error && error.message ? error.message : "Could not update tracking.",
      );
    } finally {
      setBusyToggle(false);
    }
  }

  async function syncNow() {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await fetch(`/api/creators/${encodeURIComponent(creator.handle)}/sync`, {
        method: "POST",
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        creator?: Record<string, unknown>;
        account?: Record<string, unknown>;
        metadata?: { checkedAt?: string };
      };
      if (!res.ok) {
        const message =
          typeof data.error === "string" && data.error.trim()
            ? data.error.trim()
            : `Profile sync failed (${res.status}).`;
        if (data.account) {
          const rawAccount = data.account;
          const metadata = readMetadataState(rawAccount.raw, "youtube");
          setAccount((prev) => ({
            ...prev,
            verified:
              typeof rawAccount.verified === "boolean" ? rawAccount.verified : prev.verified,
            followers:
              typeof rawAccount.followers === "number" ? rawAccount.followers : prev.followers,
            metadataStatus: "pending",
            metadataPending: true,
            metadataError: metadata.error ?? message,
            metadataCheckedAt: metadata.checkedAt,
          }));
        } else {
          setAccount((prev) => ({
            ...prev,
            metadataStatus: "pending",
            metadataPending: true,
            metadataError: message,
          }));
        }
        setToast(message);
        router.refresh();
        return;
      }
      if (data.creator) {
        const nextCreator = data.creator;
        setCreator((prev) => ({
          ...prev,
          name:
            typeof nextCreator.name === "string" && nextCreator.name.trim()
              ? nextCreator.name.trim()
              : prev.name,
          handle:
            typeof nextCreator.handle === "string" && nextCreator.handle.trim()
              ? nextCreator.handle.trim()
              : prev.handle,
          bio: typeof nextCreator.bio === "string" ? nextCreator.bio : prev.bio,
          avatarUrl:
            typeof nextCreator.avatarUrl === "string" && nextCreator.avatarUrl.trim()
              ? nextCreator.avatarUrl.trim()
              : prev.avatarUrl,
        }));
      }
      if (data.account) {
        const rawAccount = data.account;
        const metadata = readMetadataState(rawAccount.raw, "youtube");
        setAccount((prev) => ({
          ...prev,
          handle:
            typeof rawAccount.handle === "string" && rawAccount.handle.trim()
              ? rawAccount.handle.trim()
              : prev.handle,
          profileUrl:
            typeof rawAccount.profileUrl === "string" ? rawAccount.profileUrl : prev.profileUrl,
          followers:
            typeof rawAccount.followers === "number" ? rawAccount.followers : prev.followers,
          verified:
            typeof rawAccount.verified === "boolean" ? rawAccount.verified : prev.verified,
          lastScrapedAt:
            typeof rawAccount.lastScrapedAt === "string"
              ? rawAccount.lastScrapedAt
              : rawAccount.lastScrapedAt === null
                ? null
                : prev.lastScrapedAt,
          metadataStatus: metadata.status,
          metadataPending: metadata.pending,
          metadataError: metadata.error,
          metadataCheckedAt:
            metadata.checkedAt ??
            (typeof data.metadata?.checkedAt === "string" ? data.metadata.checkedAt : null),
        }));
      }
      setToast(`Profile synced for @${creator.handle}`);
      router.refresh();
    } catch (error) {
      const message =
        error instanceof Error && error.message ? error.message : "Could not sync profile.";
      setAccount((prev) => ({
        ...prev,
        metadataStatus: "pending",
        metadataPending: true,
        metadataError: message,
      }));
      setToast(message);
    } finally {
      setSyncing(false);
    }
  }

  async function retryDeadLetter() {
    if (retrying) return;
    setRetrying(true);
    try {
      const res = await fetch(`/api/creators/${encodeURIComponent(creator.handle)}/retry`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "retry" }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        nextRunAt?: string | null;
      };
      if (!res.ok) throw new Error(data.error ?? "Could not retry dead-lettered creator.");
      setAccount((prev) => ({
        ...prev,
        lastError: null,
        lastErrorKind: null,
        deadLetterAt: null,
        retryCount: 0,
        nextRunAt: data.nextRunAt ?? prev.nextRunAt ?? null,
      }));
      setToast(`Retry scheduled for @${creator.handle}`);
      router.refresh();
    } catch (error) {
      setToast(error instanceof Error && error.message ? error.message : "Could not retry.");
    } finally {
      setRetrying(false);
    }
  }

  async function saveSettings() {
    if (settingsSaving) return;
    setSettingsSaving(true);
    setSettingsError(null);
    try {
      const res = await fetch(`/api/creators/${encodeURIComponent(creator.handle)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(trackingPatchFromDraft(draft)),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        account?: unknown;
        trackingConfig?: { pinActive?: boolean };
      };
      if (!res.ok) throw new Error(data.error ?? "Could not save tracking settings.");
      const accountPatch = pickTrackingState(data.account);
      if (typeof data.trackingConfig?.pinActive === "boolean") {
        accountPatch.pinActive = data.trackingConfig.pinActive;
      }
      const merged: ProfileAccount = { ...account, ...accountPatch };
      setAccount(merged);
      setDraft(trackingDraftFrom(merged));
      setToast(`Tracking settings saved for @${creator.handle}`);
      router.refresh();
    } catch (error) {
      setSettingsError(
        error instanceof Error && error.message
          ? error.message
          : "Could not save tracking settings.",
      );
    } finally {
      setSettingsSaving(false);
    }
  }

  async function toggleListMembership(listId: string, next: boolean) {
    if (busyListId) return;
    setBusyListId(listId);
    const previous = lists;
    setLists((prev) =>
      prev.map((l) =>
        l.id === listId
          ? {
              ...l,
              includesCreator: next,
              creatorCount: Math.max(0, l.creatorCount + (next ? 1 : -1)),
            }
          : l,
      ),
    );
    try {
      const res = await fetch(`/api/creators/${encodeURIComponent(creator.handle)}/lists`, {
        method: next ? "POST" : "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listId }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Could not update list.");
      const listName = previous.find((l) => l.id === listId)?.name ?? "list";
      setToast(
        next
          ? `Added @${creator.handle} to ${listName}`
          : `Removed @${creator.handle} from ${listName}`,
      );
      router.refresh();
    } catch (error) {
      setLists(previous);
      setToast(
        error instanceof Error && error.message ? error.message : "Could not update list.",
      );
    } finally {
      setBusyListId(null);
    }
  }

  const pendingState = (
    <div className="empty-state" id="creator-pending-empty">
      <CreatorIcon name="clock" size={30} />
      <h3>No posts yet — first scrape pending</h3>
      <p>
        @{creator.handle} is queued for the next daily scrape. Posts will appear here once
        collected.
      </p>
    </div>
  );

  let tabContent: React.ReactNode;
  if (activeTab === "top") {
    if (pending) {
      tabContent = pendingState;
    } else if (topLevelPosts.length === 0) {
      tabContent = (
        <div className="empty-state">
          <CreatorIcon name="search" size={30} />
          <h3>No top-level posts yet</h3>
          <p>
            {posts.length > 0
              ? "All collected posts are replies — see All posts."
              : `Nothing has been collected for @${creator.handle} yet.`}
          </p>
        </div>
      );
    } else {
      tabContent = (
        <>
          <div className="feed-meta">
            <span>
              <b>{stats.topLevel}</b> top-level posts · sorted by{" "}
              {TOP_SORT_LABELS[topSort].toLowerCase()} · showing top {visibleTopPosts.length}
            </span>
            <span className="fm-right">
              <span>Median {fmtInt(account.medianViews)} views</span>
            </span>
          </div>
          <div
            className="masonry"
            id="profile-posts-masonry"
            data-columns={masonryColumnCount}
            style={{ gridTemplateColumns: `repeat(${masonryColumnCount}, minmax(0, 1fr))` }}
          >
            {masonryColumns.map((column, index) => (
              <div className="m-col" key={index}>
                {column.map((post) => (
                  <ProfilePostCard
                    key={post.id}
                    post={post}
                    creator={creator}
                    account={account}
                    asOf={asOf}
                    platform={platform}
                  />
                ))}
              </div>
            ))}
          </div>
        </>
      );
    }
  } else if (activeTab === "all") {
    if (pending) {
      tabContent = pendingState;
    } else if (posts.length === 0) {
      tabContent = (
        <div className="empty-state">
          <CreatorIcon name="search" size={30} />
          <h3>No posts scraped yet</h3>
          <p>Nothing has been collected for @{creator.handle} yet.</p>
        </div>
      );
    } else {
      const allTh = (label: string, key: AllSortKey) => (
        <th
          className={allSortKey === key ? "sorted" : ""}
          onClick={() => handleAllSort(key)}
          aria-sort={
            allSortKey === key ? (allSortDir === "asc" ? "ascending" : "descending") : "none"
          }
        >
          {label}
          <span className="sort-arrow">
            {allSortKey === key ? (allSortDir === "asc" ? "▲" : "▼") : ""}
          </span>
        </th>
      );
      tabContent = (
        <div className="table-card" id="creator-posts-card">
          <div className="table-scroll">
            <table className="tbl" id="creator-posts-table">
              <thead>
                <tr>
                  <th>Post</th>
                  {allTh("Date", "date")}
                  {allTh("Views", "views")}
                  {allTh("Likes", "likes")}
                  {allTh("Outlier", "ratio")}
                  <th>Top %</th>
                  <th>Type</th>
                </tr>
              </thead>
              <tbody>
                {sortedAllPosts.map((post) => {
                  const pct = topPercentileLabel(post.percentile);
                  const kindLabel =
                    post.kind === "reply"
                      ? "Reply"
                      : post.kind === "quote"
                        ? "Quote"
                        : post.kind === "reel"
                          ? "Short"
                          : "Post";
                  const isBreakout = post.multiple !== null && post.multiple >= breakoutX;
                  return (
                    <tr
                      key={post.id}
                      id={`crow-${post.id}`}
                      onClick={() =>
                        router.push(`/discover?post=${encodeURIComponent(post.id)}`)
                      }
                    >
                      <td>
                        <div className="tbl-post">
                          <Link
                            href={`/discover?post=${encodeURIComponent(post.id)}`}
                            className="tbl-text"
                            style={{ color: "inherit", textDecoration: "none" }}
                            onClick={(e) => e.stopPropagation()}
                          >
                            {(post.title || post.text).replace(/\s+/g, " ").slice(0, 170)}
                          </Link>
                          <span className="tbl-meta">
                            {kindLabel}
                            {isBreakout ? " · Breakout" : ""}
                          </span>
                        </div>
                      </td>
                      <td className="num-cell">{fmtDate(post.postedAt)}</td>
                      <td className="num-cell">{fmtInt(post.views)}</td>
                      <td className="num-cell">
                        {post.likes === null ? "—" : fmtInt(post.likes)}
                      </td>
                      <td className="num-cell">
                        {post.multiple !== null ? (
                          <span className={`badge ratio ${ratioTone(post.multiple)}`}>
                            {fmtRatio(post.multiple)}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="num-cell">
                        {pct ? (
                          <span className={`badge pct ${percentileTone(pct)}`}>{pct}</span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>{kindLabel}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      );
    }
  } else if (activeTab === "lists") {
    tabContent = (
      <div id="profile-lists-tab">
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            marginBottom: 12,
          }}
        >
          <div>
            <h2 className="panel-title" style={{ margin: 0 }}>
              Lists
            </h2>
            <p className="panel-sub" style={{ margin: "2px 0 0" }}>
              Lists that include @{creator.handle}.
            </p>
          </div>
          <button
            type="button"
            className="btn sm"
            id="profile-add-list-tab"
            onClick={() => setAddToListOpen(true)}
          >
            <CreatorIcon name="folderPlus" size={15} /> Add to list
          </button>
        </div>
        {includedLists.length ? (
          <div className="list-grid" id="profile-lists-grid">
            {includedLists.map((list) => (
              <Link
                key={list.id}
                href={`/lists/${encodeURIComponent(list.id)}`}
                className="list-card"
                style={{ textDecoration: "none", color: "inherit" }}
              >
                <div className="list-card-top">
                  <div className="list-icon">
                    <CreatorIcon name="folder" size={18} />
                  </div>
                </div>
                <h3 className="list-name">{list.name}</h3>
                <p className="list-desc">{list.description || "Creator list"}</p>
                <div className="list-foot">
                  <span>
                    {list.creatorCount} creators · {list.postCount} posts
                  </span>
                  <span className="open-link">
                    Open list <CreatorIcon name="arrowRight" size={13} />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <div className="empty-state" id="profile-lists-empty">
            <CreatorIcon name="folder" size={30} />
            <h3>Not in any lists yet</h3>
            <p>Add @{creator.handle} to a list to group them with other creators.</p>
            <button
              type="button"
              className="btn sm"
              style={{ marginTop: 10 }}
              onClick={() => setAddToListOpen(true)}
            >
              <CreatorIcon name="folderPlus" size={15} /> Add to list
            </button>
          </div>
        )}
      </div>
    );
  } else {
    tabContent = (
      <div className="panel" id="creator-settings-panel">
        <h3 className="panel-title">
          <CreatorIcon name="sliders" size={18} /> Tracking settings
        </h3>
        <p className="panel-sub">
          Shown for @{creator.handle}. Saved per creator and applied to the next scheduled scrape.
        </p>
        <TrackingFields
          draft={draft}
          idPrefix="creator-settings"
          onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
        />
        {settingsError ? (
          <div className="validation" role="alert">
            <CreatorIcon name="alert" size={14} /> {settingsError}
          </div>
        ) : null}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
          <button
            type="button"
            className="btn sm"
            onClick={() => {
              setDraft(trackingDraftFrom(account));
              setSettingsError(null);
            }}
            disabled={settingsSaving}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn sm primary"
            id="creator-settings-save"
            onClick={() => void saveSettings()}
            disabled={settingsSaving}
          >
            {settingsSaving ? "Saving…" : "Save settings"}
          </button>
        </div>
      </div>
    );
  }

  const trackingStatus = getCreatorTrackingStatus({
    ...account,
    pending,
    lastError: account.lastError ?? null,
    metadataError: account.metadataError ?? null,
    metadataStatus: account.metadataStatus ?? null,
    syncing,
  });
  const statusPillClass =
    trackingStatus.kind === "error" || trackingStatus.kind === "dead_letter"
      ? "red"
      : trackingStatus.kind === "paused"
        ? "gray"
        : trackingStatus.kind === "pending"
          ? "amber"
          : trackingStatus.kind === "syncing"
            ? "blue"
            : "green";
  const statusPill = (
    <span
      className={`pill ${statusPillClass}`}
      id="profile-tracking-status"
      data-status-kind={trackingStatus.kind}
      title={trackingStatus.detail ?? trackingStatus.label}
    >
      {trackingStatus.label}
    </span>
  );

  return (
    <main className="page" id="page-creator">
      <Link href="/creators" className="back-link" id="back-creators">
        <CreatorIcon name="arrowLeft" size={15} /> All creators
      </Link>

      <div className="profile-head">
        <CreatorAvatar
          src={creator.avatarUrl}
          name={creator.name}
          handle={creator.handle}
          size="xl"
        />
        <div className="profile-main">
          <div className="profile-name-row">
            <h1 className="profile-name">{creator.name}</h1>
            {account.verified ? <VerifiedBadge size={15} /> : null}
            <CreatorTagEditor
              creatorHandle={creator.handle}
              creatorTags={creator.tags ?? []}
              variant="profile"
              onTagsChange={(tags) => setCreator((prev) => ({ ...prev, tags }))}
              onError={(message) => setToast(message)}
            />
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, marginLeft: 4 }}>
              <button
                type="button"
                className={`toggle sm ${account.enabled ? "on" : ""}`}
                id="profile-tracking-toggle"
                aria-pressed={account.enabled}
                aria-label={account.enabled ? "Pause tracking" : "Enable tracking"}
                disabled={busyToggle}
                onClick={() => void toggleTracking()}
              >
                <span className="knob" />
              </button>
              {statusPill}
            </span>
          </div>
          <div className="profile-handle">@{creator.handle}</div>
          <div className="profile-bio">
            {creator.bio ||
              (pending
                ? "No bio captured yet — the first scrape will fill in profile details."
                : "No bio captured in the snapshot.")}
          </div>
          <div className="profile-meta">
            <span>
              <b>{pending ? "—" : fmtNum(account.followers)}</b> followers
            </span>
            <span>
              <b>{stats.postsTracked}</b> posts {pending ? "tracked" : "scraped"}
            </span>
            <span>
              <b>{fmtInt(account.medianViews)}</b> median views
            </span>
            {account.location ? <span>{account.location}</span> : null}
            {account.joined ? (
              <span>
                Joined <b>{account.joined}</b>
              </span>
            ) : null}
            <span>
              Last scrape{" "}
              {account.lastScrapedAt ? `${fmtDateTime(account.lastScrapedAt)} UTC` : "pending"}
            </span>
            {account.metadataCheckedAt ? (
              <span>
                Profile sync <b>{fmtDateTime(account.metadataCheckedAt)} UTC</b>
              </span>
            ) : null}
          </div>
        </div>
        <div className="profile-actions">
          <div className="profile-actions-row">
            <a
              className="btn sm"
              href={externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              id="profile-open-original"
            >
              <BrandIcon platform={platform} size={13} /> Open on {platformMeta.short}
            </a>
            <button
              type="button"
              className="btn sm"
              id="profile-add-list"
              onClick={() => setAddToListOpen(true)}
            >
              <CreatorIcon name="folderPlus" size={15} /> Add to list
            </button>
            <button
              type="button"
              className="btn sm"
              id="profile-sync-now"
              title="Refresh public profile details (free metadata sync, no scrape spend)"
              disabled={syncing}
              onClick={() => void syncNow()}
            >
              <CreatorIcon name="refresh" size={15} />
              {syncing ? "Syncing…" : "Sync now"}
            </button>
            <button
              type="button"
              className="btn sm"
              id="profile-configure"
              onClick={() => setConfigureOpen(true)}
            >
              <CreatorIcon name="sliders" size={15} /> Configure
            </button>
            {account.deadLetterAt ? (
              <button
                type="button"
                className="btn sm"
                id="profile-retry-dead-letter"
                disabled={retrying}
                onClick={() => void retryDeadLetter()}
              >
                <CreatorIcon name="refresh" size={15} /> {retrying ? "Retrying…" : "Retry now"}
              </button>
            ) : null}
            <AgentSendButton
              id="profile-send-agent"
              className="btn sm"
              context={creatorAgentContext({
                creatorHandle: creator.handle,
                creatorName: creator.name,
                profileUrl: externalUrl,
                platform,
              })}
            />
          </div>
          <span style={{ fontSize: 12, color: "var(--dim)" }}>
            {platformMeta.name} · tracked profile
          </span>
        </div>
      </div>

      <div className="stat-strip" id="profile-stats">
        <div className="stat-card">
          <div className="stat-label">Posts scraped</div>
          <div className="stat-value">{stats.postsTracked}</div>
          <div className="stat-sub">
            {pending ? "queued for next run" : `${stats.replies} are replies`}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Median views</div>
          <div className="stat-value">{pending ? "—" : fmtInt(account.medianViews)}</div>
          <div className="stat-sub">baseline for outlier multiples</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Breakouts (≥ {breakoutX}×)</div>
          <div className="stat-value">{pending ? "—" : stats.breakouts}</div>
          <div className="stat-sub">
            {pending ? "—" : `${stats.breakoutPct}% of top-level posts`}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Best outlier</div>
          <div className="stat-value">{pending ? "—" : fmtRatio(stats.bestMultiple)}</div>
          <div className="stat-sub">
            {pending
              ? "—"
              : stats.maxViews !== null
                ? `${fmtNum(stats.maxViews)} peak views`
                : "no views yet"}
          </div>
        </div>
      </div>

      <div className="tabs-line" id="profile-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "top"}
          className={`tab-btn ${activeTab === "top" ? "active" : ""}`}
          id="tab-top"
          onClick={() => setActiveTab("top")}
        >
          <CreatorIcon name="grid" size={15} /> Top posts{" "}
          <span className="tab-n">{stats.topLevel}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "all"}
          className={`tab-btn ${activeTab === "all" ? "active" : ""}`}
          id="tab-all"
          onClick={() => setActiveTab("all")}
        >
          <CreatorIcon name="list" size={15} /> All posts · sortable list{" "}
          <span className="tab-n">{stats.postsTracked}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "lists"}
          className={`tab-btn ${activeTab === "lists" ? "active" : ""}`}
          id="tab-lists"
          onClick={() => setActiveTab("lists")}
        >
          <CreatorIcon name="folder" size={15} /> Lists{" "}
          <span className="tab-n">{includedListsCount}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "settings"}
          className={`tab-btn ${activeTab === "settings" ? "active" : ""}`}
          id="tab-settings"
          onClick={() => setActiveTab("settings")}
        >
          <CreatorIcon name="sliders" size={15} /> Tracking settings
        </button>
        {activeTab === "top" ? (
          <div className="tabs-right">
            <div className="menu-wrap" data-profile-sort-menu>
              <button
                type="button"
                className="sort-chip"
                id="profile-sort-chip"
                style={{ height: 34 }}
                aria-haspopup="menu"
                aria-expanded={sortMenuOpen}
                onClick={() => setSortMenuOpen((v) => !v)}
              >
                Sort: <b>{TOP_SORT_LABELS[topSort]}</b>
                <CreatorIcon name="chevronDown" size={14} />
              </button>
              {sortMenuOpen ? (
                <div className="menu right" role="menu">
                  <div className="menu-label">Sort top posts</div>
                  {(Object.keys(TOP_SORT_LABELS) as TopSort[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      role="menuitem"
                      className={`menu-item ${topSort === key ? "active" : ""}`}
                      onClick={() => {
                        setTopSort(key);
                        setSortMenuOpen(false);
                      }}
                    >
                      {TOP_SORT_LABELS[key]}
                      {topSort === key ? (
                        <span className="mi-check">
                          <CreatorIcon name="check" size={15} />
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {tabContent}

      {configureOpen ? (
        <ConfigureDrawer
          creator={{
            name: creator.name,
            handle: creator.handle,
            avatarUrl: creator.avatarUrl,
          }}
          account={account}
          onClose={() => setConfigureOpen(false)}
          onSaved={(updated) => {
            const merged: ProfileAccount = { ...account, ...pickTrackingState(updated) };
            setAccount(merged);
            setDraft(trackingDraftFrom(merged));
            setConfigureOpen(false);
            setToast(`Tracking updated for @${creator.handle}`);
            router.refresh();
          }}
        />
      ) : null}

      {addToListOpen ? (
        <AddToListModal
          handle={creator.handle}
          lists={listOptions}
          busyListId={busyListId}
          onToggle={(listId, next) => {
            void toggleListMembership(listId, next);
          }}
          onClose={() => {
            setAddToListOpen(false);
            setBusyListId(null);
          }}
        />
      ) : null}

      <Toast message={toast} />
    </main>
  );
}
