"use client";

import { useMemo } from "react";
import {
  matchesTagToken,
  tagColorClass,
  type TagMatchMode,
  type TagSummary,
} from "@/lib/tags";

interface TagFilterPillsProps {
  tags: TagSummary[];
  selected: string[];
  mode: TagMatchMode;
  onChange: (selected: string[], mode: TagMatchMode) => void;
  idPrefix: string;
  label?: string;
  countKey?: "creatorCount" | "postCount";
  counts?: Record<string, number>;
}

export function TagFilterPills({
  tags,
  selected,
  mode,
  onChange,
  idPrefix,
  label = "Filter by tag",
  countKey,
  counts,
}: TagFilterPillsProps) {
  const visibleTags = useMemo(
    () =>
      tags.filter(
        (tag) =>
          tag.source === "user" ||
          selected.some((token) => matchesTagToken(tag, token)),
      ),
    [tags, selected],
  );

  if (visibleTags.length === 0) return null;

  function toggleTag(tag: TagSummary) {
    const isSelected = selected.some((token) => matchesTagToken(tag, token));
    if (isSelected) {
      const next = selected.filter((token) => !matchesTagToken(tag, token));
      onChange(next, mode);
    } else {
      onChange([...selected, tag.id], mode);
    }
  }

  return (
    <div
      className="tag-filter-bar"
      id={`${idPrefix}-tag-filters`}
      role="group"
      aria-label={label}
    >
      <span className="tag-filter-label">Tags</span>
      <div className="tag-filter-pills">
        {visibleTags.map((tag) => {
          const active = selected.some((token) => matchesTagToken(tag, token));
          const count = counts?.[tag.id] ?? (countKey ? (tag as unknown as Record<string, number>)[countKey] : undefined);
          return (
            <button
              key={tag.id}
              type="button"
              className={`tag-filter-pill ${active ? "active" : ""} ${tagColorClass(tag.color)}`.trim()}
              id={`${idPrefix}-tag-${tag.slug}`}
              aria-pressed={active}
              onClick={() => toggleTag(tag)}
            >
              <span className={`tag-dot tag-dot-${tag.color}`} />
              {tag.name}
              {typeof count === "number" && count > 0 ? (
                <span className="tag-filter-count">{count}</span>
              ) : null}
            </button>
          );
        })}
      </div>
      {selected.length > 0 ? (
        <>
          <div
            className="seg tiny tag-match-toggle"
            role="group"
            aria-label="Tag match mode"
            id={`${idPrefix}-tag-match`}
          >
            <button
              type="button"
              className={mode === "any" ? "active" : ""}
              aria-pressed={mode === "any"}
              title="Match posts or creators with any selected tag"
              onClick={() => onChange(selected, "any")}
            >
              Any
            </button>
            <button
              type="button"
              className={mode === "all" ? "active" : ""}
              aria-pressed={mode === "all"}
              title="Match only items with every selected tag"
              onClick={() => onChange(selected, "all")}
            >
              All
            </button>
          </div>
          <button
            type="button"
            className="tag-filter-clear"
            id={`${idPrefix}-tag-clear`}
            onClick={() => onChange([], "any")}
          >
            Clear
          </button>
        </>
      ) : null}
    </div>
  );
}
