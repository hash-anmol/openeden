"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ALL_PLATFORMS, type DiscoverCounts, type DiscoverParams, type DiscoverPlatform, type DiscoverSort } from "@/lib/discover/types";
import {
  FOLLOWERS_RANGES,
  FORMAT_LABELS,
  PLATFORM_LABELS,
} from "@/lib/discover/filters";
import { formatInt } from "@/lib/discover/format";

const FILTER_SORT_LABELS: Record<DiscoverSort, string> = {
  outlier: "Outlier score",
  views: "Most viewed",
  likes: "Most liked",
  newest: "Newest",
};

interface FilterPopoverProps {
  params: DiscoverParams;
  counts: DiscoverCounts;
  matchCount: number;
  onPatch: (patch: Partial<DiscoverParams>) => void;
  onReset: () => void;
  onDone: () => void;
}

function RadioOpt({
  label,
  active,
  onClick,
  id,
  note,
}: {
  label: ReactNode;
  active: boolean;
  onClick: () => void;
  id?: string;
  note?: string;
}) {
  return (
    <button
      type="button"
      id={id}
      className={`fp-opt ${active ? "active" : ""}`}
      onClick={onClick}
      aria-pressed={active}
    >
      <span className="fp-radio" />
      {label}
      {note ? <span className="fp-opt-note">{note}</span> : null}
    </button>
  );
}

function parseRangeInput(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) return undefined;
  return value === 0 ? null : Math.floor(value);
}

export function FilterPopover({
  params,
  counts,
  matchCount,
  onPatch,
  onReset,
  onDone,
}: FilterPopoverProps) {
  const [minText, setMinText] = useState(
    params.followersMin === null ? "" : String(params.followersMin),
  );
  const [maxText, setMaxText] = useState(
    params.followersMax === null ? "" : String(params.followersMax),
  );

  useEffect(() => {
    setMinText(params.followersMin === null ? "" : String(params.followersMin));
    setMaxText(params.followersMax === null ? "" : String(params.followersMax));
  }, [params.followersMin, params.followersMax]);

  function commitRange() {
    const min = parseRangeInput(minText);
    const max = parseRangeInput(maxText);
    if (min === undefined) {
      setMinText(params.followersMin === null ? "" : String(params.followersMin));
    }
    if (max === undefined) {
      setMaxText(params.followersMax === null ? "" : String(params.followersMax));
    }
    const nextMin = min === undefined ? params.followersMin : min;
    const nextMax = max === undefined ? params.followersMax : max;
    if (nextMin !== params.followersMin || nextMax !== params.followersMax) {
      onPatch({ followersMin: nextMin, followersMax: nextMax });
    }
  }

  function handleReset() {
    setMinText("");
    setMaxText("");
    onReset();
  }

  function togglePlatform(platform: DiscoverPlatform) {
    const selected = new Set(params.platforms);
    if (selected.has(platform)) selected.delete(platform);
    else selected.add(platform);
    onPatch({
      platforms: ALL_PLATFORMS.filter((item) => selected.has(item)),
    });
  }

  return (
    <div className="filters-pop" id="filters-pop" role="dialog" aria-label="Feed filters">
      <div className="fp-col">
        <div className="fp-title">Platforms</div>
        <div className="fp-group">
          {ALL_PLATFORMS.map((platform) => {
            const active = params.platforms.includes(platform);
            return (
              <button
                key={platform}
                type="button"
                className={`fp-opt ${active ? "active" : ""}`}
                role="checkbox"
                aria-checked={active}
                aria-label={`${PLATFORM_LABELS[platform]} (${formatInt(counts.platforms[platform])} posts)`}
                onClick={() => togglePlatform(platform)}
                id={`fp-platform-${platform}`}
              >
                <span className={`fp-platform-dot ${active ? "" : "off"}`} />
                {PLATFORM_LABELS[platform]}
                <span className="fp-opt-note">{platform === "substack" ? "via free RSS" : "via Apify"}</span>
              </button>
            );
          })}
        </div>

        <div className="fp-group">
          <div className="fp-title">Format</div>
          {(["all", "media", "video", "reel", "text"] as const).map((format) => (
            <RadioOpt
              key={format}
              label={FORMAT_LABELS[format]}
              active={params.format === format}
              onClick={() => onPatch({ format })}
              id={`fp-format-${format}`}
            />
          ))}
        </div>

        <div className="fp-group">
          <div className="fp-title">Replies</div>
          <RadioOpt
            label="Include authored replies"
            active={params.includeReplies}
            onClick={() => onPatch({ includeReplies: !params.includeReplies })}
            id="fp-replies"
          />
          <div className="fp-hint">
            Replies stay in the library and count toward each creator&apos;s median; they
            are hidden from Discover by default.
          </div>
        </div>
      </div>

      <div className="fp-col">
        <div className="fp-group" id="fp-followers-group">
          <div className="fp-title">Audience size (followers / subscribers)</div>
          <RadioOpt
            label="Any size"
            active={params.followersMin === null && params.followersMax === null}
            onClick={() => onPatch({ followersMin: null, followersMax: null })}
            id="fp-followers-any"
          />
          {FOLLOWERS_RANGES.map((range) => {
            const active =
              params.followersMin === range.min && params.followersMax === range.max;
            return (
              <RadioOpt
                key={range.id}
                label={range.label}
                active={active}
                onClick={() =>
                  onPatch(
                    active
                      ? { followersMin: null, followersMax: null }
                      : { followersMin: range.min, followersMax: range.max },
                  )
                }
                id={`fp-followers-${range.id}`}
              />
            );
          })}
          <div className="fp-hint">
            Bounds match creator followers or YouTube subscribers. Click a selected range
            again (or Clear) for any size.
          </div>
          <div className="fp-range">
            <input
              id="followers-min"
              className="fp-range-input"
              inputMode="numeric"
              placeholder="Min"
              aria-label="Minimum followers"
              value={minText}
              onChange={(event) => setMinText(event.target.value)}
              onBlur={commitRange}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitRange();
                }
              }}
            />
            <span aria-hidden="true">–</span>
            <input
              id="followers-max"
              className="fp-range-input"
              inputMode="numeric"
              placeholder="Max"
              aria-label="Maximum followers"
              value={maxText}
              onChange={(event) => setMaxText(event.target.value)}
              onBlur={commitRange}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitRange();
                }
              }}
            />
            <button
              type="button"
              className="btn xs"
              id="fp-followers-clear"
              disabled={params.followersMin === null && params.followersMax === null}
              onClick={() => {
                setMinText("");
                setMaxText("");
                onPatch({ followersMin: null, followersMax: null });
              }}
            >
              Clear
            </button>
          </div>
        </div>

        <div className="fp-group">
          <div className="fp-title">Min outlier score</div>
          {[
            { value: null, label: "Any" },
            { value: 3, label: "3× or more" },
            { value: 5, label: "5× or more" },
            { value: 10, label: "10× or more" },
            { value: 20, label: "20× or more" },
          ].map((option) => (
            <RadioOpt
              key={option.label}
              label={option.label}
              active={params.minOutlier === option.value}
              onClick={() => onPatch({ minOutlier: option.value })}
              id={`fp-min-outlier-${option.value ?? "any"}`}
            />
          ))}
        </div>

        <div className="fp-group">
          <div className="fp-title">Creator percentile</div>
          {[
            { value: null, label: "Any" },
            { value: 10, label: "Top 10%" },
            { value: 5, label: "Top 5%" },
            { value: 1, label: "Top 1%" },
          ].map((option) => (
            <RadioOpt
              key={option.label}
              label={option.label}
              active={params.pctTop === option.value}
              onClick={() => onPatch({ pctTop: option.value })}
              id={`fp-pct-${option.value ?? "any"}`}
            />
          ))}
        </div>
      </div>

      <div className="fp-col">
        <div className="fp-group">
          <div className="fp-title">Posted within</div>
          {[
            { value: null, label: "All time" },
            { value: 7, label: "Week" },
            { value: 30, label: "Month" },
            { value: 90, label: "3 months" },
            { value: 180, label: "6 months" },
          ].map((option) => (
            <RadioOpt
              key={option.label}
              label={option.label}
              active={params.withinDays === option.value}
              onClick={() => onPatch({ withinDays: option.value })}
              id={`fp-days-${option.value ?? "any"}`}
            />
          ))}
        </div>

        <div className="fp-group">
          <div className="fp-title">Sort by</div>
          {(Object.keys(FILTER_SORT_LABELS) as DiscoverSort[]).map((sort) => (
            <RadioOpt
              key={sort}
              label={FILTER_SORT_LABELS[sort]}
              active={params.sort === sort}
              onClick={() => onPatch({ sort })}
              id={`fp-sort-${sort}`}
            />
          ))}
        </div>
      </div>

      <div className="fp-foot">
        <span className="fp-count">
          <b style={{ color: "#ECEEEC", fontWeight: 500 }}>{formatInt(matchCount)}</b>{" "}
          posts match these filters
        </span>
        <div className="fp-actions">
          <button
            type="button"
            className="btn sm ghost"
            id="filters-reset"
            onClick={handleReset}
          >
            Reset to defaults
          </button>
          <button
            type="button"
            className="btn sm primary"
            id="filters-done"
            onClick={() => {
              commitRange();
              onDone();
            }}
          >
            Show {formatInt(matchCount)} posts
          </button>
        </div>
      </div>
    </div>
  );
}
