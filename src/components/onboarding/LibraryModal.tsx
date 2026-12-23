"use client";

import { useEffect, useRef, useState } from "react";
import { PLATFORM_ORDER, PLATFORMS, type Platform } from "@/lib/adapters/registry";
import type { LibraryCreatorItem } from "@/lib/onboarding/types";
import { fmtInt, fmtNum, relativeTime } from "@/lib/onboarding/format";
import { PlatformIcon, ScrapingIcon } from "@/components/scraping/icons";

export interface LibraryModalProps {
  open: boolean;
  selectedIds: string[];
  onToggle: (item: LibraryCreatorItem, add: boolean) => void;
  onRegister: (items: LibraryCreatorItem[]) => void;
  onClose: () => void;
  onDone: () => void;
}

function platformShort(platform: string): string {
  const meta = PLATFORMS[platform as Platform];
  return meta?.short ?? platform;
}

export function LibraryModal({
  open,
  selectedIds,
  onToggle,
  onRegister,
  onClose,
  onDone,
}: LibraryModalProps) {
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [platform, setPlatform] = useState("all");
  const [items, setItems] = useState<LibraryCreatorItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const requestSeq = useRef(0);
  const registerRef = useRef(onRegister);
  registerRef.current = onRegister;

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 200);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    const url = `/api/onboarding/library?q=${encodeURIComponent(
      debouncedQuery.trim(),
    )}&platform=${encodeURIComponent(platform)}`;
    void (async () => {
      try {
        const res = await fetch(url, { cache: "no-store", signal: controller.signal });
        let data: { creators?: LibraryCreatorItem[]; error?: string } = {};
        try {
          data = (await res.json()) as { creators?: LibraryCreatorItem[]; error?: string };
        } catch {
          data = {};
        }
        if (seq !== requestSeq.current) return;
        if (!res.ok) {
          setItems([]);
          setError(data.error || `The OpenEden Library returned HTTP ${res.status}.`);
          setLoading(false);
          return;
        }
        const creators = Array.isArray(data.creators) ? data.creators : [];
        setItems(creators);
        registerRef.current(creators);
        setLoading(false);
      } catch {
        if (controller.signal.aborted || seq !== requestSeq.current) return;
        setItems([]);
        setError(
          "Could not reach the OpenEden Library. Check the server connection and try again.",
        );
        setLoading(false);
      }
    })();
    return () => {
      controller.abort();
    };
  }, [open, debouncedQuery, platform, reloadKey]);

  if (!open) return null;

  const selectedSet = new Set(selectedIds);
  const selectedCount = selectedIds.length;
  const tabs = [
    { key: "all", label: "All" },
    ...PLATFORM_ORDER.map((key) => ({ key, label: PLATFORMS[key].short })),
  ];

  return (
    <div
      className="overlay"
      id="modal-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="modal wide"
        id="library-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="library-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <h2 className="modal-title" id="library-modal-title">
              Pull from the OpenEden Library
            </h2>
            <div className="modal-sub">
              Demo entries only. In production this reads real creators and public posts
              contributed by opted-in instances; no Apify run is needed for history already in the
              Library.
            </div>
          </div>
          <button
            type="button"
            className="close-x"
            id="library-modal-close"
            aria-label="Close library"
            onClick={onClose}
          >
            <ScrapingIcon name="x" size={17} />
          </button>
        </div>
        <div className="modal-body">
          <div className="lib-toolbar">
            <div className="lib-search">
              <span>
                <ScrapingIcon name="search" size={14} />
              </span>
              <input
                id="lib-search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search Library creators, handles or platforms…"
                autoComplete="off"
                spellCheck={false}
                aria-label="Search Library creators"
              />
            </div>
            <div className="lib-tabs" id="lib-tabs" role="tablist" aria-label="Filter by platform">
              {tabs.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  className={`lib-tab ${platform === tab.key ? "active" : ""}`}
                  id={`lib-tab-${tab.key}`}
                  role="tab"
                  aria-selected={platform === tab.key}
                  onClick={() => setPlatform(tab.key)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="lib-list" id="lib-list" aria-busy={loading}>
            {loading ? (
              <div className="lib-empty" id="lib-loading">
                <ScrapingIcon name="spinner" size={18} className="rd-spin" />
                <div>Loading Library creators…</div>
                <span>Reading public creator rows from this instance.</span>
              </div>
            ) : error ? (
              <div className="lib-empty" id="lib-error" role="alert">
                <ScrapingIcon name="alert" size={18} />
                <div>Could not load the OpenEden Library.</div>
                <span>{error}</span>
                <button
                  type="button"
                  className="btn sm dark"
                  id="lib-retry"
                  style={{ marginTop: 6 }}
                  onClick={() => setReloadKey((key) => key + 1)}
                >
                  <ScrapingIcon name="refresh" size={13} /> Try again
                </button>
              </div>
            ) : items.length === 0 ? (
              <div className="lib-empty" id="lib-empty">
                <ScrapingIcon name="search" size={18} />
                <div>No demo Library creators match that filter.</div>
                <span>Clear the search or pick another platform to see the sample entries.</span>
              </div>
            ) : (
              items.map((item) => {
                const selected = selectedSet.has(item.id);
                return (
                  <div className="lib-row" key={item.id} id={`lib-row-${item.id}`}>
                    <span className={`lib-plat lib-plat-${item.platform}`}>
                      <PlatformIcon platform={item.platform} size={17} />
                    </span>
                    <div className="lib-who">
                      <div className="lib-name">{item.name}</div>
                      <div className="lib-handle">
                        @{item.handle} · {platformShort(item.platform)} ·{" "}
                        {item.actor ?? PLATFORMS[item.platform as Platform]?.actor ?? "Apify actor"}
                      </div>
                    </div>
                    <div className="lib-stat">
                      <b>{fmtNum(item.followers)}</b>
                      <span>followers</span>
                    </div>
                    <div className="lib-stat">
                      <b>{fmtInt(item.publicPostCount)}</b>
                      <span>public posts</span>
                    </div>
                    <div className="lib-stat lib-stat-contrib">
                      <b>{item.contributorCount} instances</b>
                      <span>contributed · {relativeTime(item.updatedAt)}</span>
                    </div>
                    <button
                      type="button"
                      className={`btn sm ${selected ? "" : "primary"}`}
                      id={`lib-add-${item.id}`}
                      onClick={() => onToggle(item, !selected)}
                    >
                      {selected ? (
                        <>
                          <ScrapingIcon name="check" size={13} /> Added
                        </>
                      ) : (
                        <>
                          <ScrapingIcon name="plus" size={13} /> Add
                        </>
                      )}
                    </button>
                  </div>
                );
              })
            )}
          </div>

          <div className="ob-note-box" style={{ marginTop: 12 }}>
            <ScrapingIcon name="shield" size={16} />
            <div>
              <b style={{ color: "rgba(255,255,255,.76)", fontWeight: 500 }}>
                Public data only.
              </b>{" "}
              Library rows include public posts, metrics and public profile info with provider
              provenance. Keys, lists, notes, emails and private workspace data never enter the
              Library.
            </div>
          </div>
        </div>
        <div className="modal-foot">
          <span className="modal-sub" style={{ margin: 0 }} id="lib-added-count">
            {selectedCount > 0
              ? `${selectedCount} creator${selectedCount === 1 ? "" : "s"} selected for scraping`
              : "Pick creators to add to your scraping queue"}
          </span>
          <div className="mf-right">
            <button type="button" className="btn sm ghost" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn sm primary"
              id="lib-add-done"
              disabled={selectedCount === 0}
              onClick={onDone}
            >
              <ScrapingIcon name="plus" size={13} /> Add {selectedCount} to scraping
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
