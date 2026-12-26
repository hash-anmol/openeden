"use client";

import Link from "next/link";
import type { DiscoverPostView, DiscoverSort } from "@/lib/discover/types";
import type { OutlierRules } from "@/lib/scoring";
import {
  formatDateShort,
  formatInt,
  formatRatio,
  percentileLabel,
  percentileTier,
  ratioTier,
} from "@/lib/discover/format";
import { categoryFlagsForPost } from "@/lib/discover/filters";
import { DIcon, VerifiedBadge } from "@/components/discover/icons";

function sortForColumn(column: string): DiscoverSort | null {
  if (column === "date") return "newest";
  if (column === "views") return "views";
  if (column === "likes") return "likes";
  if (column === "ratio") return "outlier";
  return null;
}

export function PostTable({
  posts,
  sort,
  rules,
  asOfISO,
  onOpenPost,
  onSort,
}: {
  posts: DiscoverPostView[];
  sort: DiscoverSort;
  rules: OutlierRules;
  asOfISO: string;
  onOpenPost: (postId: string) => void;
  onSort: (sort: DiscoverSort) => void;
}) {
  const asOf = new Date(asOfISO);
  const sortedKey = sort === "newest" ? "date" : sort === "outlier" ? "ratio" : sort;
  const thProps = (column: string) => ({
    className: sortedKey === column ? "sorted" : "",
    onClick: () => {
      const next = sortForColumn(column);
      if (next) onSort(next);
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLTableCellElement>) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        const next = sortForColumn(column);
        if (next) onSort(next);
      }
    },
    tabIndex: 0,
    "aria-sort": sortedKey === column ? ("descending" as const) : undefined,
  });

  return (
    <div className="table-card">
      <div className="table-scroll">
        <table className="tbl" id="posts-table">
          <thead>
            <tr>
              <th scope="col">Post</th>
              <th scope="col">Creator</th>
              <th scope="col" {...thProps("date")}>
                Date{sortedKey === "date" ? <span className="sort-arrow">▼</span> : null}
              </th>
              <th scope="col" {...thProps("views")}>
                Views{sortedKey === "views" ? <span className="sort-arrow">▼</span> : null}
              </th>
              <th scope="col" {...thProps("likes")}>
                Likes{sortedKey === "likes" ? <span className="sort-arrow">▼</span> : null}
              </th>
              <th scope="col" {...thProps("ratio")}>
                Outlier{sortedKey === "ratio" ? <span className="sort-arrow">▼</span> : null}
              </th>
              <th scope="col">Top %</th>
            </tr>
          </thead>
          <tbody>
            {posts.map((post) => {
              const creator = post.creator;
              const flags = categoryFlagsForPost(
                {
                  multiple: post.multiple,
                  percentile: post.percentile,
                  followers: creator.followers,
                  postedAt: post.postedAt,
                },
                rules,
                asOf,
              );
              const pct = percentileLabel(post.percentile);
              const creatorHref = `/creators/${encodeURIComponent(creator.handle)}`;
              const initial = (creator.name || creator.handle || "?")
                .slice(0, 1)
                .toUpperCase();
              const isNewsletter = post.platform === "substack";
              const rowKind = isNewsletter
                ? "Newsletter"
                : flags.breakout
                  ? "Breakout"
                  : post.kind === "reply"
                    ? "Reply"
                    : post.kind === "quote"
                      ? "Quote"
                      : "Post";
              const cellText = isNewsletter
                ? post.title?.trim() || post.text.replace(/\s+/g, " ").trim() || "—"
                : (post.platform === "youtube" ? post.title || post.text : post.text)
                    .replace(/\s+/g, " ")
                    .slice(0, 170) || "—";
              const metaSuffix = isNewsletter
                ? ` · RSS${post.readingTimeMinutes ? ` · ${post.readingTimeMinutes} min read` : ""}`
                : post.media
                  ? post.media.type === "video"
                    ? " · Video"
                    : " · Media"
                  : "";
              return (
                <tr
                  key={post.id}
                  id={`post-row-${post.id}`}
                  onClick={() => onOpenPost(post.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onOpenPost(post.id);
                    }
                  }}
                  tabIndex={0}
                >
                  <td>
                    <div className="tbl-post">
                      <span className="tbl-text">{cellText}</span>
                      <span className="tbl-meta">
                        {rowKind}
                        {metaSuffix}
                      </span>
                    </div>
                  </td>
                  <td>
                    <Link
                      href={creatorHref}
                      className="tbl-creator"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {creator.avatarUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img className="avatar sm" src={creator.avatarUrl} alt="" />
                      ) : (
                        <span className="avatar sm avatar-fallback">{initial}</span>
                      )}
                      <span>
                        <span className="tc-name">
                          {creator.name}
                          {creator.verified ? (
                            <span className="tbl-verified">
                              <VerifiedBadge size={12} />
                            </span>
                          ) : null}
                        </span>
                        <span className="tc-sub">@{creator.handle}</span>
                      </span>
                    </Link>
                  </td>
                  <td className="num-cell">{formatDateShort(post.postedAt)}</td>
                  <td className="num-cell">{formatInt(post.views)}</td>
                  <td className="num-cell">
                    {post.likes === null ? "—" : formatInt(post.likes)}
                  </td>
                  <td className="num-cell">
                    {post.multiple === null ? (
                      "—"
                    ) : (
                      <span className={`badge ratio ${ratioTier(post.multiple)}`.trim()}>
                        {formatRatio(post.multiple)}
                      </span>
                    )}
                  </td>
                  <td className="num-cell">
                    {pct ? (
                      <span className={`badge pct ${percentileTier(post.percentile)}`}>
                        {pct}
                      </span>
                    ) : (
                      "—"
                    )}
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

export function EmptyFeed({
  savedCategory,
  onReset,
}: {
  savedCategory: boolean;
  onReset?: () => void;
}) {
  return (
    <div className="empty-state">
      <DIcon name={savedCategory ? "bookmark" : "search"} size={30} />
      <h3>{savedCategory ? "No saved posts yet" : "No posts match these filters"}</h3>
      <p>
        {savedCategory
          ? "Save posts from the feed and they'll show up here."
          : "Try clearing the search, switching to All posts, or changing the Breakouts threshold in Settings."}
      </p>
      {onReset && !savedCategory ? (
        <button type="button" className="btn sm" onClick={onReset} style={{ marginTop: 8 }}>
          Reset filters
        </button>
      ) : null}
    </div>
  );
}
