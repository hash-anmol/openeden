"use client";

import Link from "next/link";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import { Toast } from "@/components/ui";
import type {
  CreatorOption,
  ListCreatorView,
  ListDetailView,
  ListPostView,
} from "@/server/lists/types";
import { resolveMediaDisplayUrl } from "@/lib/media/urls";
import { SafeImage } from "@/components/discover/SafeImage";
import { UserNoteEditor } from "@/components/discover/UserNoteEditor";
import { LIcon } from "./icons";
import { ModalShell } from "./ModalShell";
import { AgentSendButton } from "@/components/agents/AgentSendButton";
import { listAgentContext } from "@/lib/agents/context";
import {
  ExploreHeader,
  ExploreSearchRow,
} from "@/components/explore/ExploreTabs";
import { useMasonryColumns } from "@/components/explore/useMasonryColumns";
import {
  fmtDate,
  fmtInt,
  fmtNum,
  fmtRatio,
  initialOf,
  mediaLabel,
  pctClass,
  pctLabel,
  ratioClass,
  relTime,
  topPctFromPercentile,
  truncateText,
  typeClass,
} from "./format";

type ListTab = "posts" | "creators";
type ListSort = "outlier" | "views" | "likes" | "newest";
type ListLayout = "grid" | "list";

const SORT_LABELS: Record<ListSort, string> = {
  outlier: "Outlier score",
  views: "Views",
  likes: "Likes",
  newest: "Newest",
};

async function apiRequest(
  url: string,
  init?: RequestInit,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(url, init);
    let data: unknown = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    if (!res.ok) {
      const message =
        typeof (data as { error?: unknown })?.error === "string"
          ? (data as { error: string }).error
          : "Something went wrong.";
      return { ok: false, error: message };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Network error. Please try again." };
  }
}

function sortPosts(posts: ListPostView[], sort: ListSort): ListPostView[] {
  const sorted = [...posts];
  if (sort === "views") {
    sorted.sort((a, b) => (b.views ?? 0) - (a.views ?? 0));
  } else if (sort === "likes") {
    sorted.sort((a, b) => (b.likes ?? 0) - (a.likes ?? 0));
  } else if (sort === "newest") {
    sorted.sort(
      (a, b) => new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime(),
    );
  } else {
    sorted.sort(
      (a, b) => (b.multiple ?? 0) - (a.multiple ?? 0) || (b.views ?? 0) - (a.views ?? 0),
    );
  }
  return sorted;
}

function splitColumns(posts: ListPostView[], columnCount = 4): ListPostView[][] {
  const count = Math.max(1, Math.floor(columnCount));
  const columns: ListPostView[][] = Array.from({ length: count }, () => []);
  const heights = Array.from({ length: count }, () => 0);
  for (const post of posts) {
    const lines = Math.min(post.media ? 4 : 7, Math.ceil((post.text || "").length / 38));
    const height =
      118 + lines * 21 + (post.media ? 250 : 0) + (post.kind === "reply" ? 22 : 0);
    let best = 0;
    for (let i = 1; i < columns.length; i += 1) {
      if (heights[i] < heights[best]) best = i;
    }
    columns[best].push(post);
    heights[best] += height;
  }
  return columns;
}

function Avatar({
  url,
  name,
  size = "md",
}: {
  url: string | null;
  name: string;
  size?: "sm" | "md" | "lg";
}) {
  const [failed, setFailed] = useState(false);
  const className =
    size === "sm" ? "avatar sm" : size === "lg" ? "avatar lg" : "avatar";
  const resolved = resolveMediaDisplayUrl(url);
  if (resolved && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        className={className}
        src={resolved}
        alt=""
        loading="lazy"
        onError={() => setFailed(true)}
      />
    );
  }
  return <span className={`${className} avatar-fallback`}>{initialOf(name)}</span>;
}

function PostCard({
  post,
  listId,
  listName,
  onRemove,
  busy,
}: {
  post: ListPostView;
  listId: string;
  listName: string;
  onRemove: (post: ListPostView) => void;
  busy: string | null;
}) {
  const topPct = topPctFromPercentile(post.percentile);
  const pct = pctLabel(topPct);
  const showRatio = post.multiple !== null && post.multiple >= 1.5;
  const removing = busy === `post-${post.id}`;
  const profileHref = post.handle ? `/creators/${encodeURIComponent(post.handle)}` : null;

  return (
    <div className="list-card-wrap" style={{ position: "relative" }} id={`list-post-${post.id}`}>
      <article className={`post-card ${post.media ? "media-card" : ""}`}>
        {post.kind === "reply" ? (
          <div className="post-reply-tag">
            <LIcon name="reply" size={12} /> Reply
          </div>
        ) : null}
        <div className="post-head">
          <Avatar url={post.avatarUrl} name={post.creatorName} />
          <div className="post-who">
            {profileHref ? (
              <Link
                className="post-name"
                href={profileHref}
                style={{ textDecoration: "none" }}
              >
                {post.creatorName}
              </Link>
            ) : (
              <span className="post-name">{post.creatorName}</span>
            )}
            <div className="post-sub">
              @{post.handle ?? "unknown"} · {relTime(post.postedAt)}
              {post.kind === "quote" ? " · quoted" : ""}
            </div>
          </div>
        </div>
        <Link
          className="post-text"
          href={`/discover?post=${encodeURIComponent(post.id)}`}
          style={{ color: "inherit", textDecoration: "none" }}
        >
          {post.text}
        </Link>
        {post.media ? (
          <div className="post-media">
            <SafeImage src={post.media.src} alt="" loading="lazy" />
            {post.media.type === "video" ? (
              <>
                <div className="media-pill">{mediaLabel(post.media.type)}</div>
                <div className="play-overlay">
                  <span className="play-circle">
                    <LIcon name="play" size={22} />
                  </span>
                </div>
              </>
            ) : null}
          </div>
        ) : null}
        <div className="post-foot">
          <span className="metric">
            <LIcon name="heart" size={15} /> {fmtNum(post.likes)}
            <span className="metric-label">likes</span>
          </span>
          <span className="metric">
            <LIcon name="reply" size={15} /> {fmtNum(post.replies)}
            <span className="metric-label">comments</span>
          </span>
          <span className="metric">
            <LIcon name="eye" size={15} /> {fmtNum(post.views)}
            <span className="metric-label">views</span>
          </span>
          <span className="badges">
            {showRatio ? (
              <span className={`badge ratio ${ratioClass(post.multiple)}`}>
                {fmtRatio(post.multiple)}
              </span>
            ) : null}
            {pct && topPct !== null ? (
              <span className={`badge pct ${pctClass(topPct)}`}>{pct}</span>
            ) : null}
          </span>
        </div>
        <UserNoteEditor
          postId={post.id}
          initialNote={post.userNote}
          variant="list"
          listId={listId}
          idPrefix={`list-note-${listId}-${post.id}`}
          compact
        />
      </article>
      <button
        className="btn xs remove-btn"
        type="button"
        id={`remove-post-${post.id}`}
        style={{ position: "absolute", top: 13, right: 12, zIndex: 2 }}
        disabled={removing}
        onClick={() => onRemove(post)}
        aria-label={`Remove post by ${post.creatorName} from ${listName} list ${listId}`}
      >
        {removing ? "Removing…" : "Remove"}
      </button>
    </div>
  );
}

function PostsTable({
  posts,
  listId,
  listName,
  onRemove,
  busy,
}: {
  posts: ListPostView[];
  listId: string;
  listName: string;
  onRemove: (post: ListPostView) => void;
  busy: string | null;
}) {
  return (
    <div className="table-card">
      <div className="table-scroll">
        <table className="tbl" id="list-posts-table">
          <thead>
            <tr>
              <th>Post</th>
              <th>Creator</th>
              <th>Date</th>
              <th>Views</th>
              <th>Outlier</th>
              <th>Top %</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {posts.map((post) => {
              const topPct = topPctFromPercentile(post.percentile);
              const pct = pctLabel(topPct);
              const removing = busy === `post-${post.id}`;
              const profileHref = post.handle
                ? `/creators/${encodeURIComponent(post.handle)}`
                : null;
              return (
                <tr key={post.id} id={`list-post-row-${post.id}`}>
                  <td>
                    <div className="tbl-post">
                      <Link
                        className="tbl-text"
                        href={`/discover?post=${encodeURIComponent(post.id)}`}
                        style={{ color: "inherit", textDecoration: "none" }}
                      >
                        {truncateText(post.text, 160)}
                      </Link>
                      <UserNoteEditor
                        postId={post.id}
                        initialNote={post.userNote}
                        variant="list"
                        listId={listId}
                        idPrefix={`list-note-row-${listId}-${post.id}`}
                        compact
                      />
                    </div>
                  </td>
                  <td>
                    {profileHref ? (
                      <Link
                        className="tbl-creator"
                        href={profileHref}
                        style={{ color: "inherit", textDecoration: "none" }}
                      >
                        <Avatar url={post.avatarUrl} name={post.creatorName} size="sm" />
                        <span>
                          <span className="tc-name">{post.creatorName}</span>
                          <span className="tc-sub">@{post.handle ?? "unknown"}</span>
                        </span>
                      </Link>
                    ) : (
                      <span className="tbl-creator">
                        <Avatar url={post.avatarUrl} name={post.creatorName} size="sm" />
                        <span>
                          <span className="tc-name">{post.creatorName}</span>
                          <span className="tc-sub">@unknown</span>
                        </span>
                      </span>
                    )}
                  </td>
                  <td className="num-cell">{fmtDate(post.postedAt)}</td>
                  <td className="num-cell">{fmtInt(post.views)}</td>
                  <td className="num-cell">
                    {post.multiple !== null ? (
                      <span className={`badge ratio ${ratioClass(post.multiple)}`}>
                        {fmtRatio(post.multiple)}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="num-cell">
                    {pct && topPct !== null ? (
                      <span className={`badge pct ${pctClass(topPct)}`}>{pct}</span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    <button
                      className="btn xs"
                      type="button"
                      id={`remove-post-${post.id}`}
                      disabled={removing}
                      onClick={() => onRemove(post)}
                      aria-label={`Remove post by ${post.creatorName} from ${listName} list ${listId}`}
                    >
                      {removing ? "Removing…" : "Remove"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CreatorCard({
  creator,
  listName,
  onRemove,
  busy,
}: {
  creator: ListCreatorView;
  listName: string;
  onRemove: (creator: ListCreatorView) => void;
  busy: string | null;
}) {
  const removing = busy === `creator-${creator.id}`;
  return (
    <article
      className="creator-card"
      id={`list-creator-${creator.handle}`}
      style={{ position: "relative" }}
    >
      <div className="creator-top">
        <Avatar url={creator.avatarUrl} name={creator.name} size="lg" />
        <div className="creator-top-main">
          <Link
            className="creator-name"
            href={`/creators/${encodeURIComponent(creator.handle)}`}
            style={{ textDecoration: "none" }}
          >
            {creator.name}
            {creator.verified ? (
              <span style={{ display: "inline-flex", color: "#6fb4f5" }}>
                <LIcon name="check" size={13} strokeWidth={2.4} />
              </span>
            ) : null}
          </Link>
          <div className="creator-handle">
            @{creator.handle}
            {creator.followers !== null ? ` · ${fmtNum(creator.followers)} followers` : ""}
          </div>
          <div className="creator-tags">
            <span className={`type-tag ${typeClass(creator.type)}`}>{creator.type}</span>
          </div>
        </div>
      </div>
      <div className="creator-bio">{creator.bio || "No bio captured in the snapshot."}</div>
      <div className="creator-stats">
        <div>
          <div className="cs-val">{fmtNum(creator.followers)}</div>
          <div className="cs-label">Followers</div>
        </div>
        <div>
          <div className="cs-val">{creator.postCount}</div>
          <div className="cs-label">Posts</div>
        </div>
        <div>
          <div className="cs-val">{fmtInt(creator.medianViews)}</div>
          <div className="cs-label">Median views</div>
        </div>
        <div>
          <div className="cs-val">{fmtRatio(creator.bestMultiple)}</div>
          <div className="cs-label">Best outlier</div>
        </div>
      </div>
      <div className="creator-foot">
        <Link
          className="btn xs"
          href={`/creators/${encodeURIComponent(creator.handle)}`}
          style={{ textDecoration: "none" }}
        >
          View profile <LIcon name="arrowRight" size={13} />
        </Link>
        <div className="creator-actions">
          <button
            className="btn xs"
            type="button"
            id={`remove-creator-${creator.handle}`}
            disabled={removing}
            onClick={() => onRemove(creator)}
            aria-label={`Remove @${creator.handle} from ${listName}`}
          >
            {removing ? "Removing…" : "Remove"}
          </button>
        </div>
      </div>
    </article>
  );
}

export function ListDetailScreen({
  list,
  allCreators,
}: {
  list: ListDetailView;
  allCreators: CreatorOption[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<ListTab>(() =>
    list.kind === "creators" && list.posts.length === 0 ? "creators" : "posts",
  );
  const [sort, setSort] = useState<ListSort>("outlier");
  const [layout, setLayout] = useState<ListLayout>("grid");
  const [sortOpen, setSortOpen] = useState(false);
  const [itemQuery, setItemQuery] = useState("");
  const columnCount = useMasonryColumns();
  const sortWrapRef = useRef<HTMLDivElement | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [creatorQuery, setCreatorQuery] = useState("");
  const [modalError, setModalError] = useState("");
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameName, setRenameName] = useState(list.name);
  const [renameDesc, setRenameDesc] = useState(list.description);
  const [renameError, setRenameError] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!sortOpen) return;
    function onMouseDown(event: MouseEvent) {
      if (
        sortWrapRef.current &&
        !sortWrapRef.current.contains(event.target as Node)
      ) {
        setSortOpen(false);
      }
    }
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [sortOpen]);

  function showToast(message: string) {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }

  const isSaved = list.id === "saved";
  const itemQueryNormalized = itemQuery.trim().toLowerCase();
  const sortedPosts = sortPosts(list.posts, sort);
  const visiblePosts = useMemo(() => {
    if (!itemQueryNormalized) return sortedPosts;
    return sortedPosts.filter((post) =>
      [post.text, post.creatorName, post.handle ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(itemQueryNormalized),
    );
  }, [sortedPosts, itemQueryNormalized]);
  const columns = useMemo(
    () => splitColumns(visiblePosts, columnCount),
    [visiblePosts, columnCount],
  );
  const visibleCreators = useMemo(() => {
    if (!itemQueryNormalized) return list.creators;
    return list.creators.filter((creator) =>
      [creator.name, creator.handle, creator.type, creator.bio]
        .join(" ")
        .toLowerCase()
        .includes(itemQueryNormalized),
    );
  }, [list.creators, itemQueryNormalized]);
  const inListIds = new Set(list.creators.map((creator) => creator.id));
  const query = creatorQuery.trim().toLowerCase();
  const filteredCreators = allCreators.filter((creator) => {
    if (!query) return true;
    const haystack = `${creator.name} ${creator.handle} ${creator.type} ${creator.bio}`.toLowerCase();
    return haystack.includes(query);
  });

  async function removePost(post: ListPostView) {
    if (busy) return;
    setBusy(`post-${post.id}`);
    const res = await apiRequest(
      `/api/lists/${encodeURIComponent(list.id)}/items?postId=${encodeURIComponent(post.id)}`,
      { method: "DELETE" },
    );
    setBusy(null);
    if (!res.ok) {
      showToast(res.error ?? "Could not remove post.");
      return;
    }
    showToast(isSaved ? "Removed from Saved posts" : `Removed from ${list.name}`);
    router.refresh();
  }

  async function removeCreator(creator: { id: string; handle: string }) {
    if (busy) return;
    setBusy(`creator-${creator.id}`);
    const res = await apiRequest(
      `/api/lists/${encodeURIComponent(list.id)}/items?creatorId=${encodeURIComponent(creator.id)}`,
      { method: "DELETE" },
    );
    setBusy(null);
    if (!res.ok) {
      const message = res.error ?? "Could not remove creator.";
      setModalError(message);
      showToast(message);
      return;
    }
    setModalError("");
    showToast(`Removed @${creator.handle} from ${list.name}`);
    router.refresh();
  }

  async function addCreator(creator: CreatorOption) {
    if (busy) return;
    setBusy(`add-${creator.id}`);
    const res = await apiRequest(
      `/api/lists/${encodeURIComponent(list.id)}/items`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ creatorId: creator.id }),
      },
    );
    setBusy(null);
    if (!res.ok) {
      setModalError(res.error ?? "Could not add creator.");
      return;
    }
    setModalError("");
    showToast(`Added @${creator.handle} to ${list.name}`);
    router.refresh();
  }

  function openRename() {
    setRenameName(list.name);
    setRenameDesc(list.description);
    setRenameError("");
    setRenameOpen(true);
  }

  async function submitRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = renameName.trim();
    if (!name) {
      setRenameError("Give the list a name.");
      return;
    }
    setBusy("rename");
    setRenameError("");
    const res = await apiRequest(`/api/lists/${encodeURIComponent(list.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, description: renameDesc.trim() }),
    });
    setBusy(null);
    if (!res.ok) {
      setRenameError(res.error ?? "Could not update list.");
      return;
    }
    setRenameOpen(false);
    showToast("List updated");
    router.refresh();
  }

  async function confirmDelete() {
    if (busy) return;
    setBusy("delete");
    const res = await apiRequest(`/api/lists/${encodeURIComponent(list.id)}`, {
      method: "DELETE",
    });
    setBusy(null);
    if (!res.ok) {
      setDeleteOpen(false);
      showToast(res.error ?? "Could not delete list.");
      return;
    }
    setDeleteOpen(false);
    showToast(`List “${list.name}” deleted`);
    router.push("/lists");
    router.refresh();
  }

  function openAddCreators() {
    setCreatorQuery("");
    setModalError("");
    setAddOpen(true);
  }

  return (
    <>
      <Link
        href="/lists"
        className="back-link"
        id="back-lists"
        style={{ textDecoration: "none" }}
      >
        <LIcon name="arrowLeft" size={15} /> All lists
      </Link>

      <div className="page-head">
        <div>
          <h1
            className="page-title"
            style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}
          >
            <span
              className={`list-icon ${isSaved ? "saved" : ""}`}
              style={{ width: 38, height: 38 }}
            >
              <LIcon name={isSaved ? "bookmark" : "folder"} size={19} />
            </span>
            {list.name}
            {list.builtin ? <span className="pill amber">Built in</span> : null}
          </h1>
          <p className="page-sub">
            {list.description || "No description yet."} · {list.posts.length} posts ·{" "}
            {list.creators.length} creators
          </p>
        </div>
        <div className="page-head-actions" style={{ flexWrap: "wrap", justifyContent: "flex-end" }}>
          <AgentSendButton
            id="list-send-agent"
            className="btn"
            context={listAgentContext({
              listId: list.id,
              listName: list.name,
            })}
          />
          {list.kind === "creators" ? (
            <button
              className="btn"
              type="button"
              id="list-add-creators"
              onClick={openAddCreators}
            >
              <LIcon name="plus" size={16} /> Add creators
            </button>
          ) : null}
          {list.kind === "posts" ? (
            <Link href="/discover" className="btn" id="list-add-posts" style={{ textDecoration: "none" }}>
              <LIcon name="plus" size={16} /> Add posts
            </Link>
          ) : null}
          {!list.builtin ? (
            <>
              <button className="btn" type="button" id="list-rename-btn" onClick={openRename}>
                <LIcon name="edit" size={15} /> Rename
              </button>
              <button
                className="btn"
                type="button"
                id="list-delete-btn"
                onClick={() => setDeleteOpen(true)}
              >
                <LIcon name="trash" size={15} /> Delete
              </button>
            </>
          ) : null}
        </div>
      </div>

      <div className="tabs-line" id="list-tabs">
        <button
          className={`tab-btn ${tab === "posts" ? "active" : ""}`}
          type="button"
          id="list-tab-posts"
          onClick={() => {
            setTab("posts");
            setSortOpen(false);
          }}
        >
          <LIcon name="list" size={15} /> Posts <span className="tab-n">{list.posts.length}</span>
        </button>
        <button
          className={`tab-btn ${tab === "creators" ? "active" : ""}`}
          type="button"
          id="list-tab-creators"
          onClick={() => {
            setTab("creators");
            setSortOpen(false);
          }}
        >
          <LIcon name="users" size={15} /> Creators{" "}
          <span className="tab-n">{list.creators.length}</span>
        </button>
      </div>

      <ExploreHeader id="list-detail-header">
        <ExploreSearchRow>
          <div className="search-wrap">
            <span className="search-ico">
              <LIcon name="search" size={21} />
            </span>
            <input
              className="search-input"
              id="list-search"
              value={itemQuery}
              onChange={(event) => setItemQuery(event.target.value)}
              placeholder={
                tab === "posts"
                  ? "Search posts in this list…"
                  : "Search creators in this list…"
              }
              autoComplete="off"
              spellCheck={false}
              aria-label={
                tab === "posts" ? "Search posts in this list" : "Search creators in this list"
              }
            />
            {itemQuery ? (
              <button
                type="button"
                className="search-clear"
                id="list-search-clear"
                title="Clear search"
                aria-label="Clear list search"
                onClick={() => setItemQuery("")}
              >
                <LIcon name="x" size={12} />
              </button>
            ) : null}
            {tab === "posts" ? (
              <>
                <span className="search-divider" />
                <div className="menu-wrap" ref={sortWrapRef}>
                  <button
                    className={`platform-btn filter-trigger ${sortOpen ? "active" : ""}`.trim()}
                    type="button"
                    id="list-sort-chip"
                    aria-haspopup="menu"
                    aria-expanded={sortOpen}
                    onClick={() => setSortOpen((open) => !open)}
                  >
                    Sort: <b>{SORT_LABELS[sort]}</b> <LIcon name="chevronDown" size={13} />
                  </button>
                  {sortOpen ? (
                    <div className="menu right" role="menu">
                      <div className="menu-label">Sort posts by</div>
                      {(Object.keys(SORT_LABELS) as ListSort[]).map((key) => (
                        <button
                          key={key}
                          className={`menu-item ${sort === key ? "active" : ""}`}
                          type="button"
                          id={`list-sort-${key}`}
                          role="menuitemradio"
                          aria-checked={sort === key}
                          onClick={() => {
                            setSort(key);
                            setSortOpen(false);
                          }}
                        >
                          {SORT_LABELS[key]}
                          {sort === key ? (
                            <span className="mi-check">
                              <LIcon name="check" size={15} />
                            </span>
                          ) : null}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
                <div className="seg" id="list-layout" role="group" aria-label="Layout">
                  <button
                    className={layout === "grid" ? "active" : ""}
                    type="button"
                    id="list-layout-grid"
                    title="Grid view"
                    aria-label="Grid view"
                    aria-pressed={layout === "grid"}
                    onClick={() => setLayout("grid")}
                  >
                    <LIcon name="grid" size={15} />
                  </button>
                  <button
                    className={layout === "list" ? "active" : ""}
                    type="button"
                    id="list-layout-list"
                    title="Table view"
                    aria-label="Table view"
                    aria-pressed={layout === "list"}
                    onClick={() => setLayout("list")}
                  >
                    <LIcon name="list" size={15} />
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </ExploreSearchRow>
      </ExploreHeader>

      {tab === "posts" ? (
        list.posts.length === 0 ? (
          <div className="empty-state">
            <LIcon name="bookmark" size={30} />
            <h3>No posts in this list yet</h3>
            <p>Save posts from Discover to see them here.</p>
            <div style={{ marginTop: 14 }}>
              <Link href="/discover" className="btn" style={{ textDecoration: "none" }}>
                Browse Discover
              </Link>
            </div>
          </div>
        ) : visiblePosts.length === 0 ? (
          <div className="empty-state" id="list-posts-empty-filtered">
            <LIcon name="search" size={30} />
            <h3>No posts match</h3>
            <p>Try a different search term.</p>
            <button
              className="btn sm"
              type="button"
              style={{ marginTop: 12 }}
              onClick={() => setItemQuery("")}
            >
              Clear search
            </button>
          </div>
        ) : layout === "list" ? (
          <PostsTable
            posts={visiblePosts}
            listId={list.id}
            listName={list.name}
            onRemove={removePost}
            busy={busy}
          />
        ) : (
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
                    listId={list.id}
                    listName={list.name}
                    onRemove={removePost}
                    busy={busy}
                  />
                ))}
              </div>
            ))}
          </div>
        )
      ) : list.creators.length === 0 ? (
        <div className="empty-state">
          <LIcon name="users" size={30} />
          <h3>No creators in this list yet</h3>
          <p>Open a creator from Creators and save them to this list.</p>
          <div style={{ marginTop: 14, display: "flex", gap: 8 }}>
            <Link href="/creators" className="btn" style={{ textDecoration: "none" }}>
              Browse creators
            </Link>
            {list.kind === "creators" ? (
              <button className="btn" type="button" onClick={openAddCreators}>
                <LIcon name="plus" size={16} /> Add creators
              </button>
            ) : null}
          </div>
        </div>
      ) : visibleCreators.length === 0 ? (
        <div className="empty-state" id="list-creators-empty-filtered">
          <LIcon name="search" size={30} />
          <h3>No creators match</h3>
          <p>Try a different search term.</p>
          <button
            className="btn sm"
            type="button"
            style={{ marginTop: 12 }}
            onClick={() => setItemQuery("")}
          >
            Clear search
          </button>
        </div>
      ) : (
        <div className="creator-grid">
          {visibleCreators.map((creator) => (
            <CreatorCard
              key={creator.id}
              creator={creator}
              listName={list.name}
              onRemove={removeCreator}
              busy={busy}
            />
          ))}
        </div>
      )}

      {addOpen ? (
        <ModalShell
          title="Add creators"
          subtitle={`Choose creators to add to ${list.name}.`}
          onClose={() => {
            if (!busy?.startsWith("add-") && !busy?.startsWith("creator-")) setAddOpen(false);
          }}
          id="add-creators-modal"
          width={620}
          footer={
            <button className="btn primary" type="button" onClick={() => setAddOpen(false)}>
              Done
            </button>
          }
        >
          <div className="field-block">
            <div className="input-wrap" style={{ width: "100%" }}>
              <LIcon name="search" size={16} />
              <input
                id="add-creators-search"
                value={creatorQuery}
                onChange={(event) => setCreatorQuery(event.target.value)}
                placeholder="Search creators, handles, bios…"
                autoComplete="off"
                spellCheck={false}
                style={{ width: "100%" }}
                autoFocus
              />
            </div>
          </div>
          <div style={{ maxHeight: 360, overflowY: "auto" }}>
            {filteredCreators.length === 0 ? (
              <div className="empty-state" style={{ border: "none", padding: "26px 12px" }}>
                <p style={{ margin: 0 }}>No creators match your search.</p>
              </div>
            ) : (
              filteredCreators.map((creator) => {
                const inList = inListIds.has(creator.id);
                const rowBusy =
                  busy === `add-${creator.id}` || busy === `creator-${creator.id}`;
                return (
                  <div
                    key={creator.id}
                    id={`creator-option-${creator.handle}`}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      padding: "10px 2px",
                      borderBottom: "1px solid #22252b",
                    }}
                  >
                    <Avatar url={creator.avatarUrl} name={creator.name} size="sm" />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontSize: 14,
                          fontWeight: 650,
                          color: "#eef0f2",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {creator.name}
                      </div>
                      <div
                        style={{
                          fontSize: 12.5,
                          color: "#858a94",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        @{creator.handle} · {creator.type}
                        {creator.followers !== null ? ` · ${fmtNum(creator.followers)} followers` : ""}
                      </div>
                    </div>
                    {inList ? (
                      <button
                        className="btn xs"
                        type="button"
                        id={`remove-creator-modal-${creator.handle}`}
                        disabled={rowBusy}
                        onClick={() => removeCreator(creator)}
                      >
                        {rowBusy ? "Removing…" : "Remove"}
                      </button>
                    ) : (
                      <button
                        className="btn xs primary"
                        type="button"
                        id={`add-creator-${creator.handle}`}
                        disabled={rowBusy}
                        onClick={() => addCreator(creator)}
                      >
                        {rowBusy ? "Adding…" : "Add"}
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
          {modalError ? (
            <div className="validation" role="alert">
              <LIcon name="alert" size={14} /> {modalError}
            </div>
          ) : null}
        </ModalShell>
      ) : null}

      {renameOpen ? (
        <ModalShell
          title="Rename list"
          subtitle="Update this list's name and description."
          onClose={() => {
            if (busy !== "rename") setRenameOpen(false);
          }}
          id="rename-list-modal"
          width={520}
          footer={
            <>
              <button
                className="btn"
                type="button"
                onClick={() => setRenameOpen(false)}
                disabled={busy === "rename"}
              >
                Cancel
              </button>
              <button
                className="btn primary"
                type="submit"
                form="rename-list-form"
                id="rename-list-submit"
                disabled={busy === "rename"}
              >
                {busy === "rename" ? "Saving…" : "Save changes"}
              </button>
            </>
          }
        >
          <form id="rename-list-form" onSubmit={submitRename}>
            <div className="field-block">
              <label htmlFor="rename-list-name">List name</label>
              <input
                className="text-input"
                id="rename-list-name"
                value={renameName}
                onChange={(event) => setRenameName(event.target.value)}
                maxLength={80}
                autoComplete="off"
                autoFocus
              />
            </div>
            <div className="field-block" style={{ marginBottom: 0 }}>
              <label htmlFor="rename-list-desc">Description (optional)</label>
              <input
                className="text-input"
                id="rename-list-desc"
                value={renameDesc}
                onChange={(event) => setRenameDesc(event.target.value)}
                placeholder="What belongs in this list?"
                maxLength={280}
                autoComplete="off"
              />
            </div>
            {renameError ? (
              <div className="validation" role="alert">
                <LIcon name="alert" size={14} /> {renameError}
              </div>
            ) : null}
          </form>
        </ModalShell>
      ) : null}

      {deleteOpen ? (
        <ModalShell
          title="Delete list"
          subtitle={`Delete “${list.name}”?`}
          onClose={() => {
            if (busy !== "delete") setDeleteOpen(false);
          }}
          id="delete-list-modal"
          width={460}
          footer={
            <>
              <button
                className="btn"
                type="button"
                onClick={() => setDeleteOpen(false)}
                disabled={busy === "delete"}
              >
                Cancel
              </button>
              <button
                className="btn"
                type="button"
                id="delete-list-confirm"
                disabled={busy === "delete"}
                onClick={confirmDelete}
                style={{ color: "#ffb0a0", borderColor: "rgba(255, 176, 160, .3)" }}
              >
                {busy === "delete" ? "Deleting…" : "Delete list"}
              </button>
            </>
          }
        >
          <p style={{ margin: 0, fontSize: 14, color: "#b8bdc6", lineHeight: 1.5 }}>
            This removes the list and its saved items. The posts and creators themselves stay
            in your workspace.
          </p>
        </ModalShell>
      ) : null}

      <Toast message={toast} />
    </>
  );
}
