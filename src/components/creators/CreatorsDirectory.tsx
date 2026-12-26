"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Toast } from "@/components/ui";
import { PLATFORMS } from "@/lib/adapters/registry";
import {
  DIRECTORY_SORT_LABELS,
  defaultSortDir,
  sortDirectoryCreators,
  type DirectorySortKey,
} from "@/lib/creators/directory";
import { fmtDayTime, fmtInt, fmtNum, fmtRatio } from "@/lib/creators/format";
import { readMetadataState } from "@/lib/creators/metadata-state";
import { getCreatorTrackingStatus } from "@/lib/creators/status";
import type { TrackingStateLike } from "@/lib/creators/tracking";
import type { CreatorsDirectoryData, DirectoryCreator } from "@/lib/creators/types";
import {
  itemMatchesTagTokens,
  normalizeTagMatchMode,
  type TagMatchMode,
  type TagSummary,
  type TagView,
} from "@/lib/tags";
import { CreatorTagEditor } from "@/components/tags/CreatorTagEditor";
import { TagFilterPills } from "@/components/tags/TagFilterPills";
import {
  ExploreHeader,
  ExploreSearchRow,
  ExploreToolbarEnd,
} from "@/components/explore/ExploreTabs";
import { AddCreatorModal } from "./AddCreatorModal";
import { AddToListModal } from "./AddToListModal";
import { ConfigureDrawer } from "./ConfigureDrawer";
import { CreatorAvatar } from "./CreatorAvatar";
import { CreatorIcon, VerifiedBadge } from "./icons";

const SORT_MENU_KEYS: DirectorySortKey[] = [
  "outlier",
  "followers",
  "posts",
  "median",
  "name",
];

function pickTracking(value: unknown): Partial<TrackingStateLike> {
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


interface CreatorSyncPayload {
  error?: string;
  creator?: Record<string, unknown>;
  account?: Record<string, unknown>;
}

function applyCreatorSyncPayload(
  creator: DirectoryCreator,
  payload: CreatorSyncPayload,
  fallbackError?: string,
): DirectoryCreator {
  const nextCreator = payload.creator ?? {};
  const nextAccount = payload.account ?? {};
  const hasAccount = Boolean(payload.account);
  const metadata = readMetadataState(
    nextAccount.raw,
    typeof nextAccount.platform === "string" ? nextAccount.platform : creator.platform,
  );
  const rawError =
    metadata.error ??
    (typeof payload.error === "string" && payload.error.trim() ? payload.error.trim() : null) ??
    fallbackError ??
    null;
  const nextHandle =
    typeof nextCreator.handle === "string" && nextCreator.handle.trim()
      ? nextCreator.handle.trim()
      : creator.handle;
  const nextName =
    typeof nextCreator.name === "string" && nextCreator.name.trim()
      ? nextCreator.name.trim()
      : creator.name;
  const nextBio = typeof nextCreator.bio === "string" ? nextCreator.bio : creator.bio;
  const nextAvatar =
    typeof nextCreator.avatarUrl === "string" && nextCreator.avatarUrl.trim()
      ? nextCreator.avatarUrl.trim()
      : creator.avatarUrl;
  const errorOnly = Boolean(rawError) && !(metadata.status === "synced" && hasAccount);
  return {
    ...creator,
    name: nextName,
    handle: nextHandle,
    accountHandle: nextHandle,
    bio: nextBio,
    avatarUrl: nextAvatar,
    followers:
      typeof nextAccount.followers === "number" ? nextAccount.followers : creator.followers,
    verified:
      typeof nextAccount.verified === "boolean" ? nextAccount.verified : creator.verified,
    profileUrl:
      typeof nextAccount.profileUrl === "string" ? nextAccount.profileUrl : creator.profileUrl,
    lastScrapedAt:
      typeof nextAccount.lastScrapedAt === "string"
        ? nextAccount.lastScrapedAt
        : creator.lastScrapedAt,
    metadataStatus: errorOnly ? "pending" : metadata.status,
    metadataPending: errorOnly ? true : metadata.pending,
    metadataError: errorOnly ? rawError : metadata.error,
    metadataCheckedAt: metadata.checkedAt,
  };
}

function statusToneClass(kind: string): string {
  if (kind === "error" || kind === "dead_letter") return "error";
  if (kind === "paused") return "paused";
  if (kind === "pending") return "pending";
  if (kind === "syncing") return "syncing";
  return "";
}

export function CreatorsDirectory({
  creators: initialCreators,
  stats,
  creatorTypes,
  lists: initialLists,
  memberships: initialMemberships,
  breakoutX,
  defaults,
  demoMode = false,
  tags: initialTags,
  initialTagFilters,
}: CreatorsDirectoryData & {
  initialTagFilters?: { tags: string[]; tagMode: TagMatchMode };
}) {
  const router = useRouter();
  const [creators, setCreators] = useState(initialCreators);
  const [tagOptions, setTagOptions] = useState<TagView[]>(initialTags ?? []);
  const [listState, setListState] = useState(initialLists);
  const [memberships, setMemberships] = useState(initialMemberships);
  useEffect(() => setCreators(initialCreators), [initialCreators]);
  useEffect(() => setTagOptions(initialTags ?? []), [initialTags]);
  useEffect(() => setListState(initialLists), [initialLists]);
  useEffect(() => setMemberships(initialMemberships), [initialMemberships]);

  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [selectedTags, setSelectedTags] = useState<string[]>(
    () => initialTagFilters?.tags ?? [],
  );
  const [tagMode, setTagMode] = useState<TagMatchMode>(
    () => normalizeTagMatchMode(initialTagFilters?.tagMode),
  );
  const initialTagKey = (initialTagFilters?.tags ?? []).join(",");
  const initialTagMode = normalizeTagMatchMode(initialTagFilters?.tagMode);
  useEffect(() => {
    setSelectedTags(initialTagKey ? initialTagKey.split(",") : []);
    setTagMode(initialTagMode);
  }, [initialTagKey, initialTagMode]);
  const [sortKey, setSortKey] = useState<DirectorySortKey>("outlier");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [layout, setLayout] = useState<"list" | "grid">("list");
  const [openMenu, setOpenMenu] = useState<"type" | "sort" | null>(null);
  const [rowMenu, setRowMenu] = useState<{ creatorId: string; top: number; right: number } | null>(
    null,
  );
  const [addOpen, setAddOpen] = useState(false);
  const [configureId, setConfigureId] = useState<string | null>(null);
  const [addToListFor, setAddToListFor] = useState<DirectoryCreator | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyListId, setBusyListId] = useState<string | null>(null);
  const [busyUnscraped, setBusyUnscraped] = useState(false);
  const [syncingIds, setSyncingIds] = useState<Set<string>>(() => new Set());
  const [retryingIds, setRetryingIds] = useState<Set<string>>(() => new Set());
  const [toast, setToast] = useState<string | null>(null);
  const rowMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3400);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target && target.closest("[data-creator-menu]")) return;
      setOpenMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenu]);

  useEffect(() => {
    if (!rowMenu) return;
    const close = () => setRowMenu(null);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (rowMenuRef.current && rowMenuRef.current.contains(target)) return;
      setRowMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setRowMenu(null);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [rowMenu]);

  const typeOptions = useMemo(() => {
    const list: string[] = [];
    const seen = new Set<string>();
    for (const type of [...creatorTypes, ...creators.map((c) => c.type)]) {
      if (!type || seen.has(type)) continue;
      seen.add(type);
      list.push(type);
    }
    return list;
  }, [creatorTypes, creators]);

  const filtered = useMemo(() => {
    let rows = creators;
    if (typeFilter !== "all") rows = rows.filter((c) => c.type === typeFilter);
    if (selectedTags.length > 0) {
      rows = rows.filter((c) => itemMatchesTagTokens(c.tags, selectedTags, tagMode));
    }
    const q = query.trim().toLowerCase();
    if (q) {
      rows = rows.filter((c) => {
        const tagText = (c.tags ?? []).map((tag) => tag.name).join(" ");
        return [c.name, c.handle, c.accountHandle, c.bio, c.type, tagText]
          .join(" ")
          .toLowerCase()
          .includes(q);
      });
    }
    return sortDirectoryCreators(rows, sortKey, sortDir);
  }, [creators, query, typeFilter, selectedTags, tagMode, sortKey, sortDir]);

  function updateTagFilters(nextTags: string[], nextMode: TagMatchMode) {
    setSelectedTags(nextTags);
    setTagMode(nextMode);
    const params = new URLSearchParams();
    if (nextTags.length > 0) params.set("tags", nextTags.join(","));
    if (nextTags.length > 0 && nextMode === "all") params.set("tagMode", "all");
    const search = params.toString();
    router.replace(search ? `/creators?${search}` : "/creators", { scroll: false });
  }

  function mergeAvailableTags(next: TagSummary[]) {
    setTagOptions((current) => {
      const seen = new Set(current.map((tag) => tag.id));
      const merged = [...current];
      for (const tag of next) {
        if (seen.has(tag.id)) continue;
        seen.add(tag.id);
        merged.push({ ...tag, createdAt: new Date().toISOString(), creatorCount: 0, postCount: 0 });
      }
      return merged;
    });
  }

  const liveTracked = creators.filter((c) => c.enabled).length;
  const livePending = creators.filter((c) => c.pending).length;
  const unscraped = creators.filter((c) => c.enabled && c.unscraped && c.configId);
  const unscrapedCount = unscraped.length;
  const configureCreator = configureId
    ? creators.find((c) => c.id === configureId) ?? null
    : null;
  const rowMenuCreator = rowMenu ? creators.find((c) => c.id === rowMenu.creatorId) ?? null : null;

  const addToListLists = useMemo(() => {
    if (!addToListFor) return [];
    const current = memberships[addToListFor.id] ?? [];
    return listState
      .filter((l) => l.kind !== "posts")
      .map((l) => ({
        id: l.id,
        name: l.name,
        creatorCount: l.creatorCount,
        postCount: l.postCount,
        included: current.includes(l.id),
      }));
  }, [addToListFor, listState, memberships]);

  function toggleSort(key: DirectorySortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(defaultSortDir(key));
    }
  }

  async function triggerUnscrapedScrape() {
    if (busyUnscraped || unscrapedCount === 0) return;
    const configIds = unscraped
      .map((c) => c.configId)
      .filter((id): id is string => Boolean(id));
    const platforms = Array.from(new Set(unscraped.map((c) => c.platform)));
    if (!configIds.length) return;
    setBusyUnscraped(true);
    try {
      const res = await fetch("/api/scraping/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetConfigIds: configIds,
          scrapeKind: "backfill",
          platforms,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        run?: { id?: string };
      };
      if (!res.ok) throw new Error(data.error ?? "Could not queue the unscraped creators.");
      setToast(
        `Queued ${configIds.length} unscraped creator${configIds.length === 1 ? "" : "s"}${
          demoMode ? " · Demo Mode (mocked, no external spend)" : ""
        }`,
      );
      router.refresh();
    } catch (error) {
      setToast(
        error instanceof Error && error.message
          ? error.message
          : "Could not queue the unscraped creators.",
      );
    } finally {
      setBusyUnscraped(false);
    }
  }

  function chooseSort(key: DirectorySortKey) {
    setSortKey(key);
    setSortDir(defaultSortDir(key));
    setOpenMenu(null);
  }

  function openRowMenu(event: React.MouseEvent<HTMLButtonElement>, creator: DirectoryCreator) {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const menuHeight = 132;
    const top =
      rect.bottom + 6 + menuHeight > window.innerHeight
        ? Math.max(8, rect.top - menuHeight - 6)
        : rect.bottom + 6;
    const right = Math.max(8, window.innerWidth - rect.right);
    setOpenMenu(null);
    setRowMenu({ creatorId: creator.id, top, right });
  }

  async function toggleTracking(creator: DirectoryCreator) {
    if (busyId === creator.id) return;
    const next = !creator.enabled;
    setBusyId(creator.id);
    setCreators((prev) =>
      prev.map((c) => (c.id === creator.id ? { ...c, enabled: next } : c)),
    );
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
      const tracking = pickTracking(data.account);
      setCreators((prev) =>
        prev.map((c) => (c.id === creator.id ? { ...c, enabled: next, ...tracking } : c)),
      );
      setToast(next ? `Tracking enabled for @${creator.handle}` : `Tracking paused for @${creator.handle}`);
      router.refresh();
    } catch (error) {
      setCreators((prev) =>
        prev.map((c) => (c.id === creator.id ? { ...c, enabled: creator.enabled } : c)),
      );
      setToast(error instanceof Error && error.message ? error.message : "Could not update tracking.");
    } finally {
      setBusyId(null);
    }
  }

  async function syncCreator(creator: DirectoryCreator) {
    if (syncingIds.has(creator.id)) return;
    setSyncingIds((prev) => new Set(prev).add(creator.id));
    let applied = false;
    try {
      const res = await fetch(`/api/creators/${encodeURIComponent(creator.handle)}/sync`, {
        method: "POST",
      });
      const data = (await res.json().catch(() => ({}))) as CreatorSyncPayload;
      if (!res.ok) {
        const message =
          typeof data.error === "string" && data.error.trim()
            ? data.error.trim()
            : `Profile sync failed (${res.status}).`;
        setCreators((prev) =>
          prev.map((c) => (c.id === creator.id ? applyCreatorSyncPayload(c, data, message) : c)),
        );
        applied = true;
        throw new Error(message);
      }
      setCreators((prev) =>
        prev.map((c) => (c.id === creator.id ? applyCreatorSyncPayload(c, data) : c)),
      );
      applied = true;
      setToast(`Profile synced for @${creator.handle}`);
      router.refresh();
    } catch (error) {
      const message =
        error instanceof Error && error.message ? error.message : "Could not sync profile.";
      if (!applied) {
        setCreators((prev) =>
          prev.map((c) =>
            c.id === creator.id
              ? { ...c, metadataStatus: "pending", metadataPending: true, metadataError: message }
              : c,
          ),
        );
      }
      setToast(message);
    } finally {
      setSyncingIds((prev) => {
        const next = new Set(prev);
        next.delete(creator.id);
        return next;
      });
    }
  }

  async function retryDeadLetter(creator: DirectoryCreator) {
    if (retryingIds.has(creator.id)) return;
    setRetryingIds((prev) => new Set(prev).add(creator.id));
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
      setCreators((prev) =>
        prev.map((c) =>
          c.id === creator.id
            ? {
                ...c,
                lastError: null,
                lastErrorKind: null,
                deadLetterAt: null,
                retryCount: 0,
                nextRunAt: data.nextRunAt ?? c.nextRunAt ?? null,
              }
            : c,
        ),
      );
      setToast(`Retry scheduled for @${creator.handle}`);
      router.refresh();
    } catch (error) {
      setToast(error instanceof Error && error.message ? error.message : "Could not retry.");
    } finally {
      setRetryingIds((prev) => {
        const next = new Set(prev);
        next.delete(creator.id);
        return next;
      });
    }
  }

  async function toggleListMembership(listId: string, next: boolean) {
    const creator = addToListFor;
    if (!creator) return;
    setBusyListId(listId);
    const previous = memberships[creator.id] ?? [];
    setMemberships((prev) => {
      const current = prev[creator.id] ?? [];
      const updated = next
        ? Array.from(new Set([...current, listId]))
        : current.filter((id) => id !== listId);
      return { ...prev, [creator.id]: updated };
    });
    setListState((prev) =>
      prev.map((l) =>
        l.id === listId
          ? { ...l, creatorCount: Math.max(0, l.creatorCount + (next ? 1 : -1)) }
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
      const listName = listState.find((l) => l.id === listId)?.name ?? "list";
      setToast(
        next
          ? `Added @${creator.handle} to ${listName}`
          : `Removed @${creator.handle} from ${listName}`,
      );
      router.refresh();
    } catch (error) {
      setMemberships((prev) => ({ ...prev, [creator.id]: previous }));
      setListState((prev) =>
        prev.map((l) =>
          l.id === listId
            ? { ...l, creatorCount: Math.max(0, l.creatorCount + (next ? -1 : 1)) }
            : l,
        ),
      );
      setToast(error instanceof Error && error.message ? error.message : "Could not update list.");
    } finally {
      setBusyListId(null);
    }
  }

  function openCreator(creator: DirectoryCreator) {
    router.push(`/creators/${encodeURIComponent(creator.handle)}`);
  }

  const th = (label: string, key: DirectorySortKey) => (
    <th
      className={sortKey === key ? "sorted" : ""}
      onClick={() => toggleSort(key)}
      aria-sort={sortKey === key ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
    >
      {label}
      <span className="sort-arrow">{sortKey === key ? (sortDir === "asc" ? "▲" : "▼") : ""}</span>
    </th>
  );

  const table = (
    <div className="table-card" id="creators-table-card">
      <div className="table-scroll">
        <table className="tbl" id="creators-table">
          <thead>
            <tr>
              {th("Creator", "name")}
              <th>Tags</th>
              {th("Followers", "followers")}
              {th("Posts", "posts")}
              {th("Median views", "median")}
              {th("Breakouts", "breakouts")}
              {th("Best outlier", "outlier")}
              <th>Status</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {filtered.map((c) => (
              <tr
                key={c.id}
                id={`creator-row-${c.handle}`}
                onClick={(e) => {
                  const target = e.target as Element | null;
                  if (target?.closest("button, a, input, label")) return;
                  openCreator(c);
                }}
              >
                <td>
                  <span className="tbl-creator">
                    <CreatorAvatar src={c.avatarUrl} name={c.name} handle={c.handle} size="sm" />
                    <span>
                      <Link
                        href={`/creators/${encodeURIComponent(c.handle)}`}
                        className="tc-name"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {c.name}
                      </Link>
                      {c.verified ? (
                        <span style={{ display: "inline-flex", verticalAlign: -2, marginLeft: 4 }}>
                          <VerifiedBadge size={13} />
                        </span>
                      ) : null}
                      <span className="tc-sub">
                        @{c.handle}
                        {c.platform !== "x" ? ` · ${PLATFORMS[c.platform].short}` : ""}
                      </span>
                    </span>
                  </span>
                </td>
                <td>
                  <CreatorTagEditor
                    creatorHandle={c.handle}
                    creatorTags={c.tags ?? []}
                    options={tagOptions}
                    onTagsChange={(nextTags) => {
                      setCreators((prev) =>
                        prev.map((item) =>
                          item.id === c.id ? { ...item, tags: nextTags } : item,
                        ),
                      );
                      mergeAvailableTags(nextTags);
                    }}
                    onError={(message) => setToast(message)}
                  />
                </td>
                <td className="num-cell">{c.pending ? "—" : fmtNum(c.followers)}</td>
                <td className="num-cell">{c.postsTracked}</td>
                <td className="num-cell">{c.pending ? "—" : fmtInt(c.medianViews)}</td>
                <td className="num-cell">{c.pending ? "—" : c.breakouts}</td>
                <td className="num-cell">{c.pending ? "—" : fmtRatio(c.bestMultiple)}</td>
                <td>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <button
                      type="button"
                      className={`toggle sm ${c.enabled ? "on" : ""}`}
                      id={`toggle-${c.handle}`}
                      aria-pressed={c.enabled}
                      aria-label={c.enabled ? `Pause tracking for @${c.handle}` : `Enable tracking for @${c.handle}`}
                      disabled={busyId === c.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        void toggleTracking(c);
                      }}
                    >
                      <span className="knob" />
                    </button>
                    {(() => {
                      const status = getCreatorTrackingStatus({
                        ...c,
                        syncing: syncingIds.has(c.id),
                      });
                      return (
                        <span
                          className={`track-state ${statusToneClass(status.kind)}`}
                          id={`creator-status-${c.handle}`}
                          data-status-kind={status.kind}
                          title={status.detail ?? status.label}
                        >
                          <span className="ts-dot" />
                          <span className="ts-label">{status.label}</span>
                        </span>
                      );
                    })()}
                  </div>
                </td>
                <td>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {c.deadLetterAt ? (
                      <button
                        type="button"
                        className="btn xs"
                        id={`retry-${c.handle}`}
                        title="Clear dead-letter state and schedule an immediate retry"
                        disabled={retryingIds.has(c.id)}
                        onClick={(e) => {
                          e.stopPropagation();
                          void retryDeadLetter(c);
                        }}
                      >
                        <CreatorIcon name="refresh" size={13} />
                        {retryingIds.has(c.id) ? "Retrying…" : "Retry now"}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn xs"
                      id={`sync-${c.handle}`}
                      title="Refresh public profile details (free metadata sync, no scrape spend)"
                      disabled={syncingIds.has(c.id)}
                      aria-label={`Sync profile details for @${c.handle}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void syncCreator(c);
                      }}
                    >
                      <CreatorIcon name="refresh" size={13} />
                      {syncingIds.has(c.id) ? "Syncing…" : "Sync now"}
                    </button>
                    <button
                      type="button"
                      className="btn xs"
                      id={`configure-${c.handle}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfigureId(c.id);
                      }}
                    >
                      Configure
                    </button>
                    <button
                      type="button"
                      className="btn xs"
                      data-row-menu-trigger={c.id}
                      id={`creator-menu-${c.handle}`}
                      aria-label={`More actions for @${c.handle}`}
                      title="More actions"
                      onClick={(e) => openRowMenu(e, c)}
                    >
                      <CreatorIcon name="more" size={15} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  const grid = (
    <div className="creator-grid" id="creator-grid">
      {filtered.map((c) => (
        <article
          key={c.id}
          className="creator-card"
          id={`creator-card-${c.handle}`}
          onClick={(e) => {
            const target = e.target as Element | null;
            if (target?.closest("button, a, input, label")) return;
            openCreator(c);
          }}
        >
          <div className="creator-top">
            <CreatorAvatar src={c.avatarUrl} name={c.name} handle={c.handle} size="lg" />
            <div className="creator-top-main">
              <Link
                href={`/creators/${encodeURIComponent(c.handle)}`}
                className="creator-name"
                style={{ textDecoration: "none" }}
              >
                {c.name}
                {c.verified ? <VerifiedBadge size={13} /> : null}
              </Link>
              <div className="creator-handle">
                @{c.handle}
                {!c.pending ? ` · ${fmtNum(c.followers)} followers` : ""}
              </div>
              <div className="creator-tags">
                <CreatorTagEditor
                  creatorHandle={c.handle}
                  creatorTags={c.tags ?? []}
                  options={tagOptions}
                  onTagsChange={(nextTags) => {
                    setCreators((prev) =>
                      prev.map((item) =>
                        item.id === c.id ? { ...item, tags: nextTags } : item,
                      ),
                    );
                    mergeAvailableTags(nextTags);
                  }}
                  onError={(message) => setToast(message)}
                />
                {c.pending ? <span className="pill amber">Pending first scrape</span> : null}
              </div>
            </div>
          </div>
          <div className="creator-bio">
            {c.bio ||
              (c.pending
                ? "No bio captured yet — the first scrape will fill in profile details."
                : "No bio captured in the snapshot.")}
          </div>
          <div className="creator-stats">
            <div>
              <div className="cs-val">{c.pending ? "—" : fmtNum(c.followers)}</div>
              <div className="cs-label">Followers</div>
            </div>
            <div>
              <div className="cs-val">{c.postsTracked}</div>
              <div className="cs-label">Posts</div>
            </div>
            <div>
              <div className="cs-val">{c.pending ? "—" : fmtInt(c.medianViews)}</div>
              <div className="cs-label">Median views</div>
            </div>
            <div>
              <div className="cs-val">{c.pending ? "—" : fmtRatio(c.bestMultiple)}</div>
              <div className="cs-label">Best outlier</div>
            </div>
          </div>
          <div className="creator-foot">
            <button
              type="button"
              className={`toggle sm ${c.enabled ? "on" : ""}`}
              aria-pressed={c.enabled}
              aria-label={c.enabled ? `Pause tracking for @${c.handle}` : `Enable tracking for @${c.handle}`}
              disabled={busyId === c.id}
              onClick={(e) => {
                e.stopPropagation();
                void toggleTracking(c);
              }}
            >
              <span className="knob" />
            </button>
            {(() => {
              const status = getCreatorTrackingStatus({
                ...c,
                syncing: syncingIds.has(c.id),
              });
              return (
                <span
                  className={`track-state ${statusToneClass(status.kind)}`}
                  id={`creator-grid-status-${c.handle}`}
                  data-status-kind={status.kind}
                  title={status.detail ?? status.label}
                >
                  <span className="ts-dot" />
                  <span className="ts-label">{status.label}</span>
                </span>
              );
            })()}
            <div className="creator-actions">
              {c.deadLetterAt ? (
                <button
                  type="button"
                  className="btn xs"
                  id={`retry-grid-${c.handle}`}
                  disabled={retryingIds.has(c.id)}
                  onClick={(e) => {
                    e.stopPropagation();
                    void retryDeadLetter(c);
                  }}
                >
                  <CreatorIcon name="refresh" size={13} />
                  {retryingIds.has(c.id) ? "Retrying…" : "Retry now"}
                </button>
              ) : null}
              <button
                type="button"
                className="btn xs"
                id={`sync-grid-${c.handle}`}
                title="Refresh public profile details (free metadata sync, no scrape spend)"
                disabled={syncingIds.has(c.id)}
                onClick={(e) => {
                  e.stopPropagation();
                  void syncCreator(c);
                }}
              >
                <CreatorIcon name="refresh" size={13} />
                {syncingIds.has(c.id) ? "Syncing…" : "Sync now"}
              </button>
              <button
                type="button"
                className="btn xs"
                onClick={(e) => {
                  e.stopPropagation();
                  setConfigureId(c.id);
                }}
              >
                Configure
              </button>
              <button
                type="button"
                className="btn xs"
                onClick={(e) => {
                  e.stopPropagation();
                  openCreator(c);
                }}
              >
                Posts <CreatorIcon name="arrowRight" size={13} />
              </button>
            </div>
          </div>
        </article>
      ))}
    </div>
  );

  return (
    <main className="page" id="page-creators">
      <div className="page-head">
        <div>
          <h1 className="page-title">Creators</h1>
          <p className="page-sub">
            {stats.allX && creators.every((c) => c.platform === "x")
              ? "Everyone we've scraped on X. Click a creator to see their posts or configure tracking."
              : "Everyone you're tracking. Click a creator to see their posts or configure tracking."}
          </p>
        </div>
        <div className="page-head-actions">
          {unscrapedCount > 0 ? (
            <button
              type="button"
              className="btn"
              id="scrape-unscraped-btn"
              disabled={busyUnscraped}
              onClick={() => void triggerUnscrapedScrape()}
              title={
                demoMode
                  ? "Demo Mode runs use mocked data — no external network calls or spend."
                  : "Start a targeted backfill scrape for creators that have not run yet."
              }
            >
              <CreatorIcon name="play" size={15} />
              {busyUnscraped
                ? "Queueing…"
                : `Scrape ${unscrapedCount} unscraped creator${unscrapedCount === 1 ? "" : "s"}`}
            </button>
          ) : null}
          <Link href="/settings" className="btn" id="creators-settings-btn">
            <CreatorIcon name="sliders" size={16} /> Scrape settings
          </Link>
          <button
            type="button"
            className="btn primary"
            id="add-creator-btn"
            onClick={() => setAddOpen(true)}
          >
            <CreatorIcon name="plus" size={17} /> Add creator
          </button>
        </div>
      </div>

      <div className="stat-strip" id="creator-stats">
        <div className="stat-card">
          <div className="stat-label">Creators tracked</div>
          <div className="stat-value">{liveTracked}</div>
          <div className="stat-sub">
            {livePending
              ? `${livePending} pending first scrape`
              : stats.allX
                ? "All on X (Twitter)"
                : "Across connected platforms"}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Posts stored</div>
          <div className="stat-value">{fmtInt(stats.postsTotal)}</div>
          <div className="stat-sub">
            {fmtInt(stats.topLevel)} posts · {fmtInt(stats.replies)} replies
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Breakouts (≥ {breakoutX}× median)</div>
          <div className="stat-value">{fmtInt(stats.breakouts)}</div>
          <div className="stat-sub">{stats.breakoutPct}% of top-level posts</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Last scrape</div>
          <div className="stat-value" style={{ fontSize: 22 }}>
            {fmtDayTime(stats.lastScrapeAt)}
          </div>
          <div className="stat-sub">
            {stats.scrapedCreators} creators · last snapshot
          </div>
        </div>
      </div>

      <ExploreHeader id="creators-header">
        <ExploreSearchRow>
          <div className="search-wrap">
            <span className="search-ico">
              <CreatorIcon name="search" size={21} />
            </span>
            <input
              className="search-input"
              id="creators-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search creators, handles, bios…"
              autoComplete="off"
              aria-label="Search creators"
            />
            {query ? (
              <button
                type="button"
                className="search-clear"
                id="creators-search-clear"
                title="Clear search"
                aria-label="Clear creator search"
                onClick={() => setQuery("")}
              >
                <CreatorIcon name="x" size={12} />
              </button>
            ) : null}
            <span className="search-divider" />
            <div className="menu-wrap" data-creator-menu>
              <button
                type="button"
                className={`platform-btn filter-trigger ${openMenu === "type" ? "active" : ""}`.trim()}
                id="creator-type-btn"
                aria-haspopup="menu"
                aria-expanded={openMenu === "type"}
                onClick={() => setOpenMenu((m) => (m === "type" ? null : "type"))}
              >
                <CreatorIcon name="sliders" size={14} /> Type:{" "}
                <b>{typeFilter === "all" ? "All types" : typeFilter}</b>{" "}
                <CreatorIcon name="chevronDown" size={13} />
              </button>
              {openMenu === "type" ? (
                <div className="menu right" id="creator-type-menu" role="menu">
                  <div className="menu-label">Creator type</div>
                  <button
                    type="button"
                    className={`menu-item ${typeFilter === "all" ? "active" : ""}`}
                    role="menuitem"
                    onClick={() => {
                      setTypeFilter("all");
                      setOpenMenu(null);
                    }}
                  >
                    All types
                    {typeFilter === "all" ? (
                      <span className="mi-check">
                        <CreatorIcon name="check" size={15} />
                      </span>
                    ) : null}
                  </button>
                  {typeOptions.map((type) => (
                    <button
                      key={type}
                      type="button"
                      className={`menu-item ${typeFilter === type ? "active" : ""}`}
                      role="menuitem"
                      onClick={() => {
                        setTypeFilter(type);
                        setOpenMenu(null);
                      }}
                    >
                      {type}
                      {typeFilter === type ? (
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
          <ExploreToolbarEnd className="explore-header-actions">
            <div className="seg" id="creator-layout" role="group" aria-label="Layout">
              <button
                type="button"
                className={layout === "grid" ? "active" : ""}
                id="creator-layout-grid"
                title="Grid view"
                aria-label="Grid view"
                aria-pressed={layout === "grid"}
                onClick={() => setLayout("grid")}
              >
                <CreatorIcon name="grid" size={15} />
              </button>
              <button
                type="button"
                className={layout === "list" ? "active" : ""}
                id="creator-layout-list"
                title="Table view"
                aria-label="Table view"
                aria-pressed={layout === "list"}
                onClick={() => setLayout("list")}
              >
                <CreatorIcon name="list" size={15} />
              </button>
            </div>
          </ExploreToolbarEnd>
        </ExploreSearchRow>

        <div className="explore-toolbar" id="creators-toolbar">
          <div className="chips-scroller">
            <TagFilterPills
              tags={tagOptions}
              selected={selectedTags}
              mode={tagMode}
              onChange={updateTagFilters}
              idPrefix="creators"
              countKey="creatorCount"
              label="Filter creators by tag"
            />
          </div>
          <ExploreToolbarEnd>
            <span className="explore-result-count" id="creators-result-count">
              {filtered.length} {filtered.length === 1 ? "creator" : "creators"}
            </span>
            <div className="menu-wrap" data-creator-menu>
              <button
                type="button"
                className="sort-chip"
                id="creator-sort-btn"
                aria-haspopup="menu"
                aria-expanded={openMenu === "sort"}
                onClick={() => setOpenMenu((m) => (m === "sort" ? null : "sort"))}
              >
                Sort: <b>{DIRECTORY_SORT_LABELS[sortKey]}</b>{" "}
                <CreatorIcon name="chevronDown" size={14} />
              </button>
              {openMenu === "sort" ? (
                <div className="menu right" id="creator-sort-menu" role="menu">
                  <div className="menu-label">Sort creators by</div>
                  {SORT_MENU_KEYS.map((key) => (
                    <button
                      key={key}
                      type="button"
                      className={`menu-item ${sortKey === key ? "active" : ""}`}
                      role="menuitem"
                      onClick={() => chooseSort(key)}
                    >
                      {DIRECTORY_SORT_LABELS[key]}
                      {sortKey === key ? (
                        <span className="mi-check">
                          <CreatorIcon name="check" size={15} />
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </ExploreToolbarEnd>
        </div>
      </ExploreHeader>

      <div id="creators-results">
        {filtered.length === 0 ? (
          <div className="empty-state" id="creators-empty">
            <CreatorIcon name="users" size={30} />
            <h3>No creators found</h3>
            <p>Try another search or tag filter.</p>
            {query || typeFilter !== "all" || selectedTags.length > 0 ? (
              <button
                type="button"
                className="btn sm"
                style={{ marginTop: 10 }}
                onClick={() => {
                  setQuery("");
                  setTypeFilter("all");
                  updateTagFilters([], "any");
                }}
              >
                Clear filters
              </button>
            ) : null}
          </div>
        ) : layout === "list" ? (
          table
        ) : (
          grid
        )}
      </div>

      {rowMenu && rowMenuCreator ? (
        <div
          ref={rowMenuRef}
          className="menu right"
          id="creator-row-menu"
          role="menu"
          style={{ position: "fixed", top: rowMenu.top, right: rowMenu.right, zIndex: 95, minWidth: 200 }}
        >
          <button
            type="button"
            className="menu-item"
            role="menuitem"
            onClick={() => {
              setRowMenu(null);
              setConfigureId(rowMenuCreator.id);
            }}
          >
            <CreatorIcon name="sliders" size={14} /> Configure tracking
          </button>
          <button
            type="button"
            className="menu-item"
            role="menuitem"
            onClick={() => {
              setRowMenu(null);
              openCreator(rowMenuCreator);
            }}
          >
            <CreatorIcon name="user" size={14} /> View profile
          </button>
          <button
            type="button"
            className="menu-item"
            role="menuitem"
            onClick={() => {
              setRowMenu(null);
              setAddToListFor(rowMenuCreator);
            }}
          >
            <CreatorIcon name="folderPlus" size={14} /> Add to list
          </button>
        </div>
      ) : null}

      {addOpen ? (
        <AddCreatorModal
          creatorTypes={creatorTypes}
          tagOptions={tagOptions}
          defaults={defaults}
          demoMode={demoMode}
          onClose={() => setAddOpen(false)}
          onCreated={(handle) => {
            setAddOpen(false);
            router.push(`/creators/${encodeURIComponent(handle)}?added=1`);
          }}
        />
      ) : null}

      {configureCreator ? (
        <ConfigureDrawer
          creator={{
            name: configureCreator.name,
            handle: configureCreator.handle,
            avatarUrl: configureCreator.avatarUrl,
          }}
          account={configureCreator}
          onClose={() => setConfigureId(null)}
          onSaved={(updated) => {
            const tracking = pickTracking(updated);
            setCreators((prev) =>
              prev.map((c) => (c.id === configureCreator.id ? { ...c, ...tracking } : c)),
            );
            setConfigureId(null);
            setToast(`Tracking updated for @${configureCreator.handle}`);
            router.refresh();
          }}
        />
      ) : null}

      {addToListFor ? (
        <AddToListModal
          handle={addToListFor.handle}
          lists={addToListLists}
          busyListId={busyListId}
          onToggle={(listId, next) => {
            void toggleListMembership(listId, next);
          }}
          onClose={() => {
            setAddToListFor(null);
            setBusyListId(null);
          }}
        />
      ) : null}

      <Toast message={toast} />
    </main>
  );
}
