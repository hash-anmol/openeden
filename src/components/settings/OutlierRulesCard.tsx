"use client";

import type { SettingsDraft } from "@/server/settings/types";
import { PERCENTILE_OPTIONS } from "@/server/settings/rules";
import { CardHead } from "./CardHead";
import { Seg, Stepper } from "./Controls";
import { formatCompactFollowerCeiling, formatMultiple } from "./helpers";

export function OutlierRulesCard({
  draft,
  onChange,
}: {
  draft: SettingsDraft;
  onChange: (patch: Partial<SettingsDraft>) => void;
}) {
  const rules = draft.outlierRules;

  function updateRules(patch: Partial<SettingsDraft["outlierRules"]>) {
    onChange({ outlierRules: { ...rules, ...patch } });
  }

  const followerOptions = [5000, 10000, 25000];
  if (!followerOptions.includes(rules.hiddenFollowers)) {
    followerOptions.push(rules.hiddenFollowers);
    followerOptions.sort((a, b) => a - b);
  }
  const viralDayOptions = [7, 14, 30];
  if (!viralDayOptions.includes(rules.viralDays)) {
    viralDayOptions.push(rules.viralDays);
    viralDayOptions.sort((a, b) => a - b);
  }
  const percentileOptions = PERCENTILE_OPTIONS.some(
    (option) => option.value === rules.allTimePercentile,
  )
    ? [...PERCENTILE_OPTIONS]
    : [
        ...PERCENTILE_OPTIONS,
        {
          value: rules.allTimePercentile,
          label: `Top ${Math.round((1 - rules.allTimePercentile) * 10000) / 100}%`,
        },
      ];

  return (
    <section className="settings-card" id="set-outliers">
      <CardHead icon="flame" title="Outlier rules" />
      <p className="sc-sub">
        These power the outlier badges, percentile tags and Discover chips. Changing a threshold
        rescales scores immediately.
      </p>

      <div className="form-row">
        <div>
          <div className="form-label">Creator baseline</div>
          <div className="form-help">
            Each post is compared with the creator&apos;s median across their last 30 posts plus any
            posts from the past 7 days. Badges need 20+ posts and 5+ samples.
          </div>
        </div>
        <div className="form-control">
          <span className="pill gray">Automatic</span>
        </div>
      </div>

      <div className="form-row">
        <div>
          <div className="form-label">Breakout threshold</div>
          <div className="form-help">
            A post is a breakout when its primary metric reaches this multiple of the creator&apos;s
            median.
          </div>
        </div>
        <div className="form-control">
          <Stepper
            label="breakout threshold"
            ariaLabel="Breakout threshold multiple"
            value={rules.breakoutX}
            min={2}
            max={50}
            step={1}
            format={formatMultiple}
            onChange={(breakoutX) => updateRules({ breakoutX })}
          />
        </div>
      </div>

      <div className="form-row">
        <div>
          <div className="form-label">Hidden gems</div>
          <div className="form-help">
            Outlier at or above the hidden-gem multiple from creators under the follower ceiling.
          </div>
        </div>
        <div className="form-control settings-inline-controls">
          <Stepper
            label="hidden gem multiple"
            ariaLabel="Hidden gem multiple"
            value={rules.hiddenGemX}
            min={2}
            max={25}
            step={1}
            format={formatMultiple}
            onChange={(hiddenGemX) => updateRules({ hiddenGemX })}
          />
          <Seg
            ariaLabel="Hidden gem follower ceiling"
            options={followerOptions.map((value) => ({
              value,
              label: `${formatCompactFollowerCeiling(value)} followers`,
            }))}
            value={rules.hiddenFollowers}
            onChange={(hiddenFollowers) => updateRules({ hiddenFollowers })}
          />
        </div>
      </div>

      <div className="form-row">
        <div>
          <div className="form-label">Viral now</div>
          <div className="form-help">
            Posted within this window and at least the viral multiple of the creator median.
          </div>
        </div>
        <div className="form-control settings-inline-controls">
          <Seg
            ariaLabel="Viral now window"
            options={viralDayOptions.map((value) => ({
              value,
              label: `${value} days`,
            }))}
            value={rules.viralDays}
            onChange={(viralDays) => updateRules({ viralDays })}
          />
          <Stepper
            label="viral multiple"
            ariaLabel="Viral now multiple"
            value={rules.viralX}
            min={2}
            max={25}
            step={1}
            format={formatMultiple}
            onChange={(viralX) => updateRules({ viralX })}
          />
        </div>
      </div>

      <div className="form-row">
        <div>
          <div className="form-label">All-time greats</div>
          <div className="form-help">Top percentage of all scraped posts by primary metric.</div>
        </div>
        <div className="form-control">
          <Seg
            ariaLabel="All-time greats percentile"
            options={percentileOptions.map((option) => ({ value: option.value, label: option.label }))}
            value={rules.allTimePercentile}
            onChange={(allTimePercentile) => updateRules({ allTimePercentile })}
          />
        </div>
      </div>

      <div className="settings-subsection">
        <div className="settings-subhead">
          <h3>Creator tags</h3>
          <p>
            Creator types were replaced by flexible tags. Manage creator and post tags in the{" "}
            <a href="#set-tags">Tags section</a> below.
          </p>
        </div>
      </div>
    </section>
  );
}
