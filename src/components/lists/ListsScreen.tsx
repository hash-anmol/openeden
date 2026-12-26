"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Toast } from "@/components/ui";
import type { ListKind, ListSummaryView } from "@/server/lists/types";
import { LIcon } from "./icons";
import { ModalShell } from "./ModalShell";
import { resolveMediaDisplayUrl } from "@/lib/media/urls";
import { fmtDate, initialOf } from "./format";
import {
  ExploreHeader,
  ExploreSearchRow,
  ExploreToolbarEnd,
} from "@/components/explore/ExploreTabs";

type ListKindFilter = "all" | ListKind;
type ListSortKey = "updated" | "name" | "items";

const LIST_SORT_LABELS: Record<ListSortKey, string> = {
  updated: "Recently updated",
  name: "Name",
  items: "Most items",
};

export function ListsScreen({ initialLists }: { initialLists: ListSummaryView[] }) {
  const router = useRouter();
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [kind, setKind] = useState<ListKind>("posts");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [listQuery, setListQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<ListKindFilter>("all");
  const [sortKey, setSortKey] = useState<ListSortKey>("updated");
  const [openMenu, setOpenMenu] = useState<"filter" | "sort" | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!openMenu) return;
    function onPointerDown(event: PointerEvent) {
      if (headerRef.current && !headerRef.current.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpenMenu(null);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenu]);

  const visibleLists = useMemo(() => {
    const q = listQuery.trim().toLowerCase();
    let rows = initialLists;
    if (kindFilter !== "all") rows = rows.filter((list) => list.kind === kindFilter);
    if (q) {
      rows = rows.filter((list) =>
        [list.name, list.description].join(" ").toLowerCase().includes(q),
      );
    }
    const sorted = [...rows];
    if (sortKey === "name") {
      sorted.sort((a, b) => a.name.localeCompare(b.name));
    } else if (sortKey === "items") {
      sorted.sort(
        (a, b) => b.postCount + b.creatorCount - (a.postCount + a.creatorCount),
      );
    } else {
      sorted.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    }
    return sorted;
  }, [initialLists, kindFilter, listQuery, sortKey]);

  function openCreate() {
    setName("");
    setDescription("");
    setKind("posts");
    setError("");
    setSaving(false);
    setModalOpen(true);
  }

  function closeCreate() {
    if (saving) return;
    setModalOpen(false);
    setError("");
  }

  async function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Give the list a name.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/lists", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed, description: description.trim(), kind }),
      });
      let data: { list?: { id: string }; error?: string } | null = null;
      try {
        data = (await res.json()) as { list?: { id: string }; error?: string };
      } catch {
        data = null;
      }
      if (!res.ok || !data?.list) {
        setError(data?.error || "Could not create the list. Try again.");
        setSaving(false);
        return;
      }
      setSaving(false);
      setModalOpen(false);
      if (toastTimer.current) clearTimeout(toastTimer.current);
      setToast(`List “${trimmed}” created`);
      toastTimer.current = setTimeout(() => setToast(null), 3000);
      router.push(`/lists/${data.list.id}`);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
      setSaving(false);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Lists</h1>
          <p className="page-sub">
            Curated creators and posts for content planning. Saving a post adds it to Saved
            posts; put it in more lists from the post view.
          </p>
        </div>
        <div className="page-head-actions">
          <button className="btn primary" id="new-list-btn" type="button" onClick={openCreate}>
            <LIcon name="plus" size={17} /> New list
          </button>
        </div>
      </div>

      <div ref={headerRef}>
        <ExploreHeader id="lists-header">
          <ExploreSearchRow>
            <div className="search-wrap">
              <span className="search-ico">
                <LIcon name="search" size={21} />
              </span>
              <input
                className="search-input"
                id="lists-search"
                value={listQuery}
                onChange={(event) => setListQuery(event.target.value)}
                placeholder="Search lists by name or description…"
                autoComplete="off"
                aria-label="Search lists"
              />
              {listQuery ? (
                <button
                  type="button"
                  className="search-clear"
                  id="lists-search-clear"
                  title="Clear search"
                  aria-label="Clear list search"
                  onClick={() => setListQuery("")}
                >
                  <LIcon name="x" size={12} />
                </button>
              ) : null}
              <span className="search-divider" />
              <button
                type="button"
                className={`platform-btn filter-trigger ${openMenu === "filter" ? "active" : ""}`.trim()}
                id="lists-filter-btn"
                aria-label="Filter lists by type"
                aria-haspopup="menu"
                aria-expanded={openMenu === "filter"}
                onClick={() => setOpenMenu((current) => (current === "filter" ? null : "filter"))}
              >
                <LIcon name="filter" size={14} />
                <span>
                  {kindFilter === "all"
                    ? "All lists"
                    : kindFilter === "posts"
                      ? "Posts lists"
                      : "Creator lists"}
                </span>
                <LIcon name="chevronDown" size={13} />
              </button>
              {openMenu === "filter" ? (
                <div className="menu right" id="lists-filter-menu" role="menu">
                  <div className="menu-label">List type</div>
                  {(
                    [
                      { key: "all", label: "All lists" },
                      { key: "posts", label: "Posts lists" },
                      { key: "creators", label: "Creator lists" },
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      id={`lists-filter-${option.key}`}
                      className={`menu-item ${kindFilter === option.key ? "active" : ""}`.trim()}
                      role="menuitemradio"
                      aria-checked={kindFilter === option.key}
                      onClick={() => {
                        setKindFilter(option.key);
                        setOpenMenu(null);
                      }}
                    >
                      {option.label}
                      {kindFilter === option.key ? (
                        <span className="mi-check">
                          <LIcon name="check" size={15} />
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <ExploreToolbarEnd className="explore-header-actions">
              <span className="explore-result-count" id="lists-result-count">
                {visibleLists.length} {visibleLists.length === 1 ? "list" : "lists"}
              </span>
              <div className="menu-wrap">
                <button
                  type="button"
                  className="sort-chip"
                  id="lists-sort-btn"
                  aria-haspopup="menu"
                  aria-expanded={openMenu === "sort"}
                  onClick={() => setOpenMenu((current) => (current === "sort" ? null : "sort"))}
                >
                  Sort: <b>{LIST_SORT_LABELS[sortKey]}</b>{" "}
                  <LIcon name="chevronDown" size={14} />
                </button>
                {openMenu === "sort" ? (
                  <div className="menu right" id="lists-sort-menu" role="menu">
                    <div className="menu-label">Sort lists by</div>
                    {(Object.keys(LIST_SORT_LABELS) as ListSortKey[]).map((key) => (
                      <button
                        key={key}
                        type="button"
                        id={`lists-sort-${key}`}
                        className={`menu-item ${sortKey === key ? "active" : ""}`.trim()}
                        role="menuitemradio"
                        aria-checked={sortKey === key}
                        onClick={() => {
                          setSortKey(key);
                          setOpenMenu(null);
                        }}
                      >
                        {LIST_SORT_LABELS[key]}
                        {sortKey === key ? (
                          <span className="mi-check">
                            <LIcon name="check" size={15} />
                          </span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </ExploreToolbarEnd>
          </ExploreSearchRow>
        </ExploreHeader>
      </div>

      {initialLists.length === 0 ? (
        <div className="empty-state">
          <LIcon name="folder" size={30} />
          <h3>No lists yet</h3>
          <p>Create a list to group creators and posts around a theme.</p>
          <div style={{ marginTop: 14 }}>
            <button className="btn" type="button" onClick={openCreate}>
              <LIcon name="plus" size={16} /> New list
            </button>
          </div>
        </div>
      ) : visibleLists.length === 0 ? (
        <div className="empty-state" id="lists-empty-filtered">
          <LIcon name="search" size={30} />
          <h3>No lists match</h3>
          <p>Try a different search or list type.</p>
          <div style={{ marginTop: 14 }}>
            <button
              className="btn sm"
              type="button"
              onClick={() => {
                setListQuery("");
                setKindFilter("all");
              }}
            >
              Clear filters
            </button>
          </div>
        </div>
      ) : (
        <div className="list-grid" id="lists-grid">
          {visibleLists.map((list) => (
            <Link
              key={list.id}
              href={`/lists/${list.id}`}
              className="list-card"
              id={`list-card-${list.id}`}
              style={{ color: "inherit", textDecoration: "none" }}
            >
              <div className="list-card-top">
                <span className={`list-icon ${list.id === "saved" ? "saved" : ""}`}>
                  <LIcon name={list.id === "saved" ? "bookmark" : "folder"} size={19} />
                </span>
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "flex-end",
                    gap: 6,
                    flexWrap: "wrap",
                  }}
                >
                  {list.builtin ? <span className="pill amber">Built in</span> : null}
                  <span className={`pill ${list.builtin ? "amber" : "gray"}`}>
                    {list.postCount} posts · {list.creatorCount} creators
                  </span>
                </span>
              </div>
              <div>
                <h3 className="list-name">{list.name}</h3>
                <p className="list-desc">{list.description || "No description yet."}</p>
              </div>
              <div className="list-avatars">
                {list.creatorAvatars.map((creator) =>
                  resolveMediaDisplayUrl(creator.avatarUrl) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={creator.id}
                      src={resolveMediaDisplayUrl(creator.avatarUrl) ?? undefined}
                      alt=""
                      onError={(event) => {
                        event.currentTarget.style.display = "none";
                      }}
                    />
                  ) : (
                    <span
                      key={creator.id}
                      className="avatar-fallback"
                      style={{
                        width: 28,
                        height: 28,
                        fontSize: 11,
                        borderRadius: "50%",
                        border: "2px solid #15171b",
                        marginLeft: -8,
                      }}
                    >
                      {initialOf(creator.name)}
                    </span>
                  ),
                )}
                {list.creatorCount > 5 ? (
                  <span className="more">+{list.creatorCount - 5}</span>
                ) : null}
                {list.creatorCount === 0 && list.postCount > 0 ? (
                  <span style={{ marginLeft: 0, fontSize: 12.5, color: "#8c919b" }}>
                    Posts only
                  </span>
                ) : null}
                {list.creatorCount === 0 && list.postCount === 0 ? (
                  <span style={{ marginLeft: 0, fontSize: 12.5, color: "#8c919b" }}>
                    Empty list
                  </span>
                ) : null}
              </div>
              <div className="list-foot">
                <span>Updated {fmtDate(list.updatedAt)}</span>
                <span className="open-link">
                  Open list <LIcon name="arrowRight" size={13} />
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}

      {modalOpen ? (
        <ModalShell
          title="New list"
          subtitle="Group creators and posts around a theme."
          onClose={closeCreate}
          id="new-list-modal"
          footer={
            <>
              <button className="btn" type="button" onClick={closeCreate} disabled={saving}>
                Cancel
              </button>
              <button
                className="btn primary"
                type="submit"
                form="new-list-form"
                id="create-list-submit"
                disabled={saving}
              >
                {saving ? "Creating…" : "Create list"}
              </button>
            </>
          }
        >
          <form id="new-list-form" onSubmit={submitCreate}>
            <div className="field-block">
              <label htmlFor="new-list-name">List name</label>
              <input
                className="text-input"
                id="new-list-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. AI GTM experiments"
                autoComplete="off"
                maxLength={80}
                autoFocus
              />
              <div className="help-line">Make it clear enough to find in the Lists tab later.</div>
            </div>
            <div className="field-block">
              <label htmlFor="new-list-desc">Description (optional)</label>
              <input
                className="text-input"
                id="new-list-desc"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="What belongs in this list?"
                autoComplete="off"
                maxLength={280}
              />
            </div>
            <div className="field-block" style={{ marginBottom: 0 }}>
              <label id="new-list-kind-label">List type</label>
              <div className="seg tiny" role="group" aria-labelledby="new-list-kind-label">
                <button
                  className={kind === "posts" ? "active" : ""}
                  type="button"
                  id="new-list-kind-posts"
                  onClick={() => setKind("posts")}
                >
                  Posts
                </button>
                <button
                  className={kind === "creators" ? "active" : ""}
                  type="button"
                  id="new-list-kind-creators"
                  onClick={() => setKind("creators")}
                >
                  Creators
                </button>
              </div>
              <div className="help-line">
                {kind === "posts"
                  ? "Posts lists collect saved posts from Discover."
                  : "Creator lists collect creators from the directory."}
              </div>
            </div>
            {error ? (
              <div className="validation" role="alert">
                <LIcon name="alert" size={14} /> {error}
              </div>
            ) : null}
          </form>
        </ModalShell>
      ) : null}

      <Toast message={toast} />
    </>
  );
}
