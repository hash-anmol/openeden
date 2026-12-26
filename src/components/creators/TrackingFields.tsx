"use client";

import {
  BASELINE_OPTIONS,
  MAX_POSTS_OPTIONS,
  TRACKING_FREQUENCIES,
  type TrackingDraft,
} from "@/lib/creators/tracking";

export function TrackingFields({
  draft,
  onChange,
  idPrefix = "tracking",
}: {
  draft: TrackingDraft;
  onChange: (patch: Partial<TrackingDraft>) => void;
  idPrefix?: string;
}) {
  const maxOptions = MAX_POSTS_OPTIONS.includes(draft.maxPosts as (typeof MAX_POSTS_OPTIONS)[number])
    ? [...MAX_POSTS_OPTIONS]
    : [...MAX_POSTS_OPTIONS, draft.maxPosts].sort((a, b) => a - b);

  const toggle = (
    key: "enabled" | "includeReplies" | "includeReposts" | "excludeFromFeed" | "pinActive",
  ) => (
    <button
      type="button"
      className={`toggle ${draft[key] ? "on" : ""}`}
      id={`${idPrefix}-${key}`}
      aria-pressed={draft[key]}
      aria-label={
        key === "enabled"
          ? "Track this creator"
          : key === "includeReplies"
            ? "Include replies"
            : key === "includeReposts"
              ? "Include reposts"
              : key === "pinActive"
                ? "Pin active (ignore inactivity backoff)"
                : "Hide from Discover"
      }
      onClick={() => onChange({ [key]: !draft[key] })}
    >
      <span className="knob" />
    </button>
  );

  return (
    <div className={`${idPrefix}-form`}>
      <div className="form-row">
        <div>
          <div className="form-label">Track this creator</div>
          <div className="form-help">When on, the next scheduled scrape refreshes their posts.</div>
        </div>
        <div className="form-control">{toggle("enabled")}</div>
      </div>

      <div className="form-row">
        <div>
          <div className="form-label">Scrape frequency</div>
          <div className="form-help">How often their posts are collected.</div>
        </div>
        <div className="form-control">
          <div className="seg tiny" role="group" aria-label="Scrape frequency">
            {TRACKING_FREQUENCIES.map((frequency) => (
              <button
                key={frequency}
                type="button"
                className={draft.frequency === frequency ? "active" : ""}
                aria-pressed={draft.frequency === frequency}
                onClick={() => onChange({ frequency })}
              >
                {frequency}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="form-row">
        <div>
          <div className="form-label">Pin active</div>
          <div className="form-help">
            Override inactivity backoff so this creator keeps the normal cadence even after empty
            runs.
          </div>
        </div>
        <div className="form-control">{toggle("pinActive")}</div>
      </div>

      <div className="form-row">
        <div>
          <div className="form-label">Max posts per run</div>
          <div className="form-help">Newest posts to check on each scrape.</div>
        </div>
        <div className="form-control">
          <div className="seg tiny" role="group" aria-label="Max posts per run">
            {maxOptions.map((maxPosts) => (
              <button
                key={maxPosts}
                type="button"
                className={draft.maxPosts === maxPosts ? "active" : ""}
                aria-pressed={draft.maxPosts === maxPosts}
                onClick={() => onChange({ maxPosts })}
              >
                {maxPosts}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="form-row">
        <div>
          <div className="form-label">Include replies</div>
          <div className="form-help">
            Authored replies stay in the library but are hidden from Discover by default.
          </div>
        </div>
        <div className="form-control">{toggle("includeReplies")}</div>
      </div>

      <div className="form-row">
        <div>
          <div className="form-label">Include reposts</div>
          <div className="form-help">Off by default — we want original posts, not reposts.</div>
        </div>
        <div className="form-control">{toggle("includeReposts")}</div>
      </div>

      <div className="form-row">
        <div>
          <div className="form-label">Outlier baseline</div>
          <div className="form-help">What a post&apos;s views are compared against.</div>
        </div>
        <div className="form-control">
          <div className="seg tiny" role="group" aria-label="Outlier baseline">
            {BASELINE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={draft.baseline === option.value ? "active" : ""}
                aria-pressed={draft.baseline === option.value}
                onClick={() => onChange({ baseline: option.value })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="form-row">
        <div>
          <div className="form-label">Hide from Discover</div>
          <div className="form-help">Keep collecting posts, but leave them out of the Discover feed.</div>
        </div>
        <div className="form-control">{toggle("excludeFromFeed")}</div>
      </div>
    </div>
  );
}
