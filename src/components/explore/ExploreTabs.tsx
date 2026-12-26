"use client";

import Link from "next/link";
import type { ReactNode } from "react";

export type ExploreTabKey = "discover" | "creators" | "lists";

export interface ExploreTabDefinition {
  key: ExploreTabKey;
  href: string;
  label: string;
  countKey: "posts" | "creators" | "lists";
}

export const EXPLORE_TABS: readonly ExploreTabDefinition[] = [
  { key: "discover", href: "/discover", label: "Discover", countKey: "posts" },
  { key: "creators", href: "/creators", label: "Creators", countKey: "creators" },
  { key: "lists", href: "/lists", label: "Lists", countKey: "lists" },
];

export function exploreTabForPath(pathname: string | null | undefined): ExploreTabKey | null {
  const path = pathname ?? "";
  if (path === "/discover" || path.startsWith("/discover/")) return "discover";
  if (path === "/creators" || path.startsWith("/creators/")) return "creators";
  if (path === "/lists" || path.startsWith("/lists/")) return "lists";
  return null;
}

export function ExploreTabs({
  pathname,
  counts,
  className = "",
}: {
  pathname: string | null | undefined;
  counts?: { posts: number; creators: number; lists: number };
  className?: string;
}) {
  const active = exploreTabForPath(pathname);
  return (
    <nav
      className={`explore-tabs ${className}`.trim()}
      role="tablist"
      aria-label="Explore"
      id="explore-tabs"
    >
      {EXPLORE_TABS.map((tab) => {
        const isActive = active === tab.key;
        const count = counts?.[tab.countKey];
        return (
          <Link
            key={tab.key}
            href={tab.href}
            id={`explore-tab-${tab.key}`}
            role="tab"
            aria-selected={isActive}
            aria-current={isActive ? "page" : undefined}
            className={`explore-tab ${isActive ? "active" : ""}`.trim()}
            data-active={isActive ? "true" : "false"}
          >
            <span>{tab.label}</span>
            {typeof count === "number" ? (
              <span className="explore-tab-count">{count.toLocaleString("en-US")}</span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

export function ExploreHeader({
  children,
  className = "",
  id,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <div className={`explore-header ${className}`.trim()} id={id}>
      {children}
    </div>
  );
}

export function ExploreSearchRow({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`search-row explore-search-row ${className}`.trim()}>{children}</div>;
}

export function ExploreToolbarEnd({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`explore-toolbar-end ${className}`.trim()}>{children}</div>;
}
