"use client";

import type { SettingsDraft } from "@/server/settings/types";
import {
  DAILY_TIME_OPTIONS,
  MAX_POSTS_OPTIONS,
  TIMEZONE_OPTIONS,
} from "@/server/settings/rules";
import { CardHead } from "./CardHead";
import { Seg, UiToggle } from "./Controls";

export function ScheduleCard({
  draft,
  onChange,
}: {
  draft: SettingsDraft;
  onChange: (patch: Partial<SettingsDraft>) => void;
}) {
  const timeOptions: string[] = [...DAILY_TIME_OPTIONS];
  if (!timeOptions.includes(draft.dailyTime)) timeOptions.push(draft.dailyTime);
  const timezoneOptions = TIMEZONE_OPTIONS.some((option) => option.value === draft.timezone)
    ? TIMEZONE_OPTIONS
    : [...TIMEZONE_OPTIONS, { value: draft.timezone, label: draft.timezone }];

  return (
    <section className="settings-card" id="set-schedule">
      <CardHead icon="calendar" title="Schedule & collection" />
      <p className="sc-sub">When and how much OpenEden collects from each tracked creator.</p>
      <div className="field-grid" style={{ marginBottom: 6 }}>
        <div className="field">
          <label>Daily scrape time</label>
          <Seg
            ariaLabel="Daily scrape time"
            options={timeOptions.map((value) => ({ value, label: value }))}
            value={draft.dailyTime}
            onChange={(dailyTime) => onChange({ dailyTime })}
          />
        </div>
        <div className="field">
          <label htmlFor="settings-timezone">Timezone</label>
          <select
            id="settings-timezone"
            value={draft.timezone}
            onChange={(event) => onChange({ timezone: event.target.value })}
          >
            {timezoneOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Max posts per creator / run</label>
          <Seg
            ariaLabel="Max posts per creator per run"
            options={MAX_POSTS_OPTIONS.map((value) => ({ value, label: String(value) }))}
            value={draft.maxPostsPerRun}
            onChange={(maxPostsPerRun) => onChange({ maxPostsPerRun })}
          />
        </div>
        <div className="field">
          <label>Run frequency</label>
          <Seg
            ariaLabel="Run frequency"
            options={[{ value: "daily", label: "Daily" }]}
            value={draft.runFrequency}
            onChange={(runFrequency) => onChange({ runFrequency })}
          />
          <span className="settings-field-note">Runs once a day at the scheduled time.</span>
        </div>
      </div>

      <div className="form-row">
        <div>
          <div className="form-label">Include replies</div>
          <div className="form-help">
            Keep authored replies in the library and in the creator baseline; Discover hides them by
            default.
          </div>
        </div>
        <div className="form-control">
          <UiToggle
            id="settings-include-replies"
            checked={draft.includeReplies}
            label="Include replies"
            onChange={(includeReplies) => onChange({ includeReplies })}
          />
        </div>
      </div>
      <div className="form-row">
        <div>
          <div className="form-label">Include reposts</div>
          <div className="form-help">Off by default — reposts aren&apos;t the creator&apos;s own content.</div>
        </div>
        <div className="form-control">
          <UiToggle
            id="settings-include-reposts"
            checked={draft.includeReposts}
            label="Include reposts"
            onChange={(includeReposts) => onChange({ includeReposts })}
          />
        </div>
      </div>
      <div className="form-row">
        <div>
          <div className="form-label">Include quote posts</div>
          <div className="form-help">Quote posts are always tracked as their own card with the quoted context.</div>
        </div>
        <div className="form-control">
          <UiToggle
            id="settings-include-quotes"
            checked
            fixed
            label="Include quote posts"
          />
        </div>
      </div>
    </section>
  );
}
