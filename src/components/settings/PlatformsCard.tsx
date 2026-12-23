"use client";

import { useState } from "react";
import Link from "next/link";
import type { SettingsPlatformView } from "@/server/settings/types";
import { CardHead } from "./CardHead";
import { UiToggle } from "./Controls";
import { PlatformLogo, SettingsIcon } from "./icons";

export function PlatformsCard({
  platforms,
  onToggle,
  onSetActor,
}: {
  platforms: SettingsPlatformView[];
  onToggle: (platform: SettingsPlatformView["key"], enabled: boolean) => Promise<void>;
  onSetActor: (platform: SettingsPlatformView["key"], actor: string) => Promise<void>;
}) {
  const [pending, setPending] = useState<string | null>(null);

  async function togglePlatform(platform: SettingsPlatformView, enabled: boolean) {
    if (pending) return;
    setPending(platform.key);
    try {
      await onToggle(platform.key, enabled);
    } finally {
      setPending(null);
    }
  }

  async function chooseActor(platform: SettingsPlatformView, actor: string) {
    if (pending || actor === platform.actor) return;
    setPending(platform.key);
    try {
      await onSetActor(platform.key, actor);
    } finally {
      setPending(null);
    }
  }

  return (
    <section className="settings-card" id="set-platforms">
      <CardHead icon="zap" title="Platforms" />
      <p className="sc-sub">
        All four platforms are built in. Each runs through its own Apify actor on your workspace key.
      </p>
      {platforms.map((platform) => {
        const isPrimary = platform.actor === platform.primaryActor;
        const busy = pending === platform.key;
        return (
          <div
            key={platform.key}
            className={`platform-row settings-platform-row ${platform.enabled ? "" : "is-off"}`}
          >
            <span className={`platform-logo ${platform.key === "x" ? "x" : ""}`}>
              <PlatformLogo platform={platform.icon} size={17} />
            </span>
            <div className="settings-platform-main">
              <div className="settings-platform-title">
                <span className="platform-name">{platform.name}</span>
                <span className="settings-platform-price">
                  {platform.price} / {platform.unit}
                </span>
              </div>
              <div className="platform-sub">{platform.note}</div>
              <div
                className="settings-actor-opts"
                role="radiogroup"
                aria-label={`${platform.name} Apify actor`}
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={isPrimary}
                  className={`settings-actor-opt ${isPrimary ? "active" : ""}`}
                  disabled={busy}
                  onClick={() => void chooseActor(platform, platform.primaryActor)}
                >
                  <span className="settings-radio" aria-hidden="true" />
                  <span className="settings-actor-tag">Recommended</span>
                  <code>{platform.primaryActor}</code>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={!isPrimary}
                  className={`settings-actor-opt ${!isPrimary ? "active" : ""}`}
                  disabled={busy}
                  onClick={() => void chooseActor(platform, platform.fallbackActor)}
                >
                  <span className="settings-radio" aria-hidden="true" />
                  <span className="settings-actor-tag">Fallback</span>
                  <code>{platform.fallbackActor}</code>
                </button>
              </div>
            </div>
            <div className="platform-right">
              <span className={platform.enabled ? "pill green" : "pill gray"}>
                {platform.enabled ? "Connected" : "Paused"}
              </span>
              <UiToggle
                small
                checked={platform.enabled}
                label={`Toggle ${platform.name}`}
                disabled={busy}
                onChange={(next) => void togglePlatform(platform, next)}
              />
            </div>
          </div>
        );
      })}
      <div className="settings-card-actions">
        <Link href="/scraping" className="btn sm dark" id="settings-to-scraping">
          <SettingsIcon name="activity" size={14} /> Open Scraping console
        </Link>
        <span className="settings-hint">
          Disabled platforms are excluded from scheduled and manual runs.
        </span>
      </div>
    </section>
  );
}
