"use client";

import { useEffect, useState } from "react";
import type { Platform } from "@/lib/adapters/registry";
import type { PlatformCard } from "@/lib/scraping/types";
import { ScrapingIcon } from "./icons";

export function ActorConfigModal({
  platform,
  onClose,
  onSave,
}: {
  platform: PlatformCard | null;
  onClose: () => void;
  onSave: (platform: Platform, actor: string) => Promise<void>;
}) {
  const [selected, setSelected] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (platform) {
      setSelected(platform.actorChoice);
      setSaving(false);
      setError(null);
    }
  }, [platform]);

  useEffect(() => {
    if (!platform) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [platform, onClose]);

  if (!platform) return null;

  const actorRow = (
    slug: string,
    label: string,
    desc: string,
    price: string,
    idSuffix: string,
  ) => {
    const on = selected === slug;
    return (
      <div
        className={`ac-actor-row ${on ? "on" : ""}`}
        role="radio"
        aria-checked={on}
        tabIndex={0}
        id={`actor-${idSuffix}`}
        onClick={() => setSelected(slug)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setSelected(slug);
          }
        }}
      >
        <span className="ac-radio" />
        <div>
          <div className="ac-actor-name">{slug}</div>
          <div className="ac-actor-meta">
            <b style={{ color: "rgba(255,255,255,.72)", fontWeight: 500 }}>{label}</b> · {desc}
          </div>
        </div>
        <span className="ac-actor-price">{price}</span>
      </div>
    );
  };

  const slugify = (slug: string) => slug.replace(/[^a-z0-9]+/gi, "-");

  async function handleSave() {
    if (!platform || !selected || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(platform.key, selected);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the actor choice.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div
        className="modal medium"
        id="actor-config-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`${platform.name} integration`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <h2 className="modal-title">{platform.name} integration</h2>
            <div className="modal-sub">Choose which Apify actor the worker calls for this platform.</div>
          </div>
          <button className="close-x" aria-label="Close" onClick={onClose}>
            <ScrapingIcon name="x" size={16} />
          </button>
        </div>
        <div className="modal-body">
          <div className="field-block" role="radiogroup" aria-label="Apify actor">
            <label>Apify actor</label>
            {(platform.actorOptions && platform.actorOptions.length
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
                    note: "Same normalized fields; switch if the primary is rate-limited or you prefer it.",
                  },
                ]
            ).map((option) =>
              actorRow(
                option.slug,
                option.label,
                option.note,
                `${option.price} / ${option.unit}`,
                slugify(option.slug),
              ),
            )}
          </div>
          <div className="field-block">
            <label>Handle format</label>
            <div
              className="text-input"
              style={{ display: "flex", alignItems: "center", color: "#aeb3bc", fontSize: 13 }}
            >
              {platform.handleHint}
            </div>
          </div>
          {error ? (
            <div className="validation" role="alert">
              <ScrapingIcon name="alert" size={13} />
              {error}
            </div>
          ) : null}
          <div className="ob-note-box">
            <ScrapingIcon name="info" size={16} />
            <div>
              The worker resolves each tracked creator to this platform, runs the actor with your
              encrypted token, then maps the dataset into the canonical post + metrics tables so
              outlier scoring is identical across platforms.
            </div>
          </div>
        </div>
        <div className="modal-foot">
          <span className="modal-sub" style={{ margin: 0 }}>
            Stored per workspace
          </span>
          <div className="mf-right">
            <button className="btn sm ghost" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button
              className="btn sm primary"
              id="actor-save"
              onClick={() => void handleSave()}
              disabled={saving || !selected}
            >
              {saving ? "Saving…" : "Save actor"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
