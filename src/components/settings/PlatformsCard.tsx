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
        X, LinkedIn, Instagram, YouTube and Substack are built in. Paid platforms run through
        Apify actors on your workspace key; Substack uses free public RSS with no API key.
      </p>
      {platforms.map((platform) => {
        const actorOptions =
          platform.actorOptions && platform.actorOptions.length
            ? platform.actorOptions
            : [
                {
                  slug: platform.primaryActor,
                  label: "Recommended",
                  role: "primary" as const,
                  price: platform.price,
                  unit: platform.unit,
                  note: platform.note,
                },
                {
                  slug: platform.fallbackActor,
                  label: "Fallback",
                  role: "fallback" as const,
                  price: "—",
                  unit: platform.unit,
                  note: "Fallback actor",
                },
              ];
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
                  {platform.key === "substack" ? "Free RSS · $0 Apify cost" : `${platform.price} / ${platform.unit}`}
                </span>
              </div>
              <div className="platform-sub">{platform.note}</div>
              {platform.key === "substack" ? (
                <div className="settings-actor-opts">
                  <span className="settings-actor-opt active settings-free-rss">
                    <span className="settings-radio" aria-hidden="true" />
                    <span className="settings-actor-tag">Free public RSS</span>
                    <code>No API key required</code>
                  </span>
                </div>
              ) : (
                <div
                  className="settings-actor-opts"
                  role="radiogroup"
                  aria-label={`${platform.name} Apify actor`}
                >
                  {actorOptions.map((option) => {
                    const active = platform.actor === option.slug;
                    return (
                      <button
                        key={option.slug}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`settings-actor-opt ${active ? "active" : ""}`}
                        disabled={busy}
                        title={option.note}
                        onClick={() => void chooseActor(platform, option.slug)}
                      >
                        <span className="settings-radio" aria-hidden="true" />
                        <span className="settings-actor-tag">
                          {option.label}
                          {option.estimate ? ` · ${option.price}` : ""}
                        </span>
                        <code>{option.slug}</code>
                      </button>
                    );
                  })}
                </div>
              )}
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
