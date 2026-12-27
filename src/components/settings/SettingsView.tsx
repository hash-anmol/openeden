"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { GuardrailsSnapshot } from "@/lib/scraping/types";
import type { PublicApifyAccount } from "@/server/scraping/apify-accounts";
import type {
  ActorOverrideMap,
  LibrarySettingsView,
  PublicSettingsConnection,
  SettingsDraft,
  SettingsSnapshot,
  SettingsView,
} from "@/server/settings/types";
import { DEFAULT_OUTLIER_RULES } from "@/server/settings/rules";
import { AccountCard } from "./AccountCard";
import { AgentsCard } from "./AgentsCard";
import { ApiMcpCard } from "./ApiMcpCard";
import { ApifyCard } from "./ApifyCard";
import { LibraryCard } from "./LibraryCard";
import { GuardrailsCard } from "./GuardrailsCard";
import { OutlierRulesCard } from "./OutlierRulesCard";
import { PlatformsCard } from "./PlatformsCard";
import { ScheduleCard } from "./ScheduleCard";
import { TagsCard } from "./TagsCard";
import { SettingsRail } from "./SettingsRail";
import { YouTubeCard } from "./YouTubeCard";
import { SettingsIcon } from "./icons";
import {
  applyActorConfigToPlatforms,
  draftFromSettings,
  draftsEqual,
} from "./helpers";

interface SaveSettingsResponse {
  ok?: boolean;
  error?: string;
  settings?: SettingsView;
  workspaceName?: string;
  recompute?: { posts: number; baselines: number } | null;
  posts?: number;
  baselines?: number;
}

const DEFAULT_DRAFT: SettingsDraft = {
  dailyTime: "06:00",
  timezone: "Asia/Kolkata",
  maxPostsPerRun: 200,
  runFrequency: "daily",
  includeReplies: true,
  includeReposts: false,
  outlierRules: { ...DEFAULT_OUTLIER_RULES },
};

export function SettingsView({ initialSnapshot }: { initialSnapshot: SettingsSnapshot }) {
  const router = useRouter();
  const [snap, setSnap] = useState<SettingsSnapshot>(initialSnapshot);
  const [draft, setDraft] = useState<SettingsDraft>(() =>
    draftFromSettings(initialSnapshot.settings),
  );
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone: "ok" | "error" } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  const notify = useCallback((message: string, tone: "ok" | "error" = "ok") => {
    setToast({ message, tone });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  }, []);

  const savedDraft = draftFromSettings(snap.settings);
  const unsaved = !draftsEqual(draft, savedDraft);

  function patchDraft(patch: Partial<SettingsDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  async function handleSaveDraft() {
    if (saving || !unsaved) return;
    setSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dailyTime: draft.dailyTime,
          timezone: draft.timezone,
          maxPostsPerRun: draft.maxPostsPerRun,
          runFrequency: draft.runFrequency,
          includeReplies: draft.includeReplies,
          includeReposts: draft.includeReposts,
          outlierRules: draft.outlierRules,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as SaveSettingsResponse;
      if (!res.ok || !data.settings) {
        notify(data.error ?? "Could not save settings.", "error");
        return;
      }
      const nextSettings = data.settings;
      setSnap((prev) => ({
        ...prev,
        settings: nextSettings,
        workspace: {
          ...prev.workspace,
          name: data.workspaceName ?? prev.workspace.name,
        },
      }));
      setDraft(draftFromSettings(nextSettings));
      const recompute = data.recompute ?? null;
      if (recompute) {
        notify(
          `Settings saved · recomputed ${recompute.posts.toLocaleString("en-US")} posts across ${recompute.baselines.toLocaleString("en-US")} baselines`,
        );
      } else {
        notify("Settings saved");
      }
      router.refresh();
    } catch {
      notify("Could not reach the server to save settings.", "error");
    } finally {
      setSaving(false);
    }
  }

  function handleResetDefaults() {
    setDraft({
      ...DEFAULT_DRAFT,
      outlierRules: { ...DEFAULT_OUTLIER_RULES },
    });
    notify("Defaults restored — click Save changes to apply");
  }

  function applyActorConfig(actorConfig: ActorOverrideMap) {
    setSnap((prev) => {
      const platforms = applyActorConfigToPlatforms(prev.platforms, actorConfig);
      return {
        ...prev,
        platforms,
        connection: { ...prev.connection, actorConfig },
        stats: {
          ...prev.stats,
          enabledPlatforms: platforms.filter((platform) => platform.enabled).map((p) => p.key),
        },
      };
    });
  }

  async function handleTogglePlatform(platformKey: SettingsSnapshot["platforms"][number]["key"], enabled: boolean) {
    const platform = snap.platforms.find((item) => item.key === platformKey);
    try {
      const res = await fetch("/api/settings/actors", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform: platformKey, enabled }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        actorConfig?: ActorOverrideMap;
        error?: string;
      };
      if (!res.ok || !data.actorConfig) {
        notify(data.error ?? "Could not update platform settings.", "error");
        return;
      }
      applyActorConfig(data.actorConfig);
      notify(`${platform?.name ?? platformKey} ${enabled ? "enabled" : "paused"}`);
      router.refresh();
    } catch {
      notify("Could not reach the server to update platform settings.", "error");
    }
  }

  async function handleSetActor(platformKey: SettingsSnapshot["platforms"][number]["key"], actor: string) {
    const platform = snap.platforms.find((item) => item.key === platformKey);
    try {
      const res = await fetch("/api/settings/actors", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform: platformKey, actor }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        actorConfig?: ActorOverrideMap;
        error?: string;
      };
      if (!res.ok || !data.actorConfig) {
        notify(data.error ?? "Could not update the actor choice.", "error");
        return;
      }
      applyActorConfig(data.actorConfig);
      const option = platform?.actorOptions?.find((item) => item.slug === actor);
      const label = option?.label ?? (actor === platform?.fallbackActor ? "Fallback" : "Recommended");
      notify(`${platform?.name ?? platformKey} actor set to ${actor} (${label})`);
      router.refresh();
    } catch {
      notify("Could not reach the server to update the actor choice.", "error");
    }
  }

  function handleConnectionChange(next: PublicSettingsConnection) {
    setSnap((prev) => {
      const capUsd = next.budgetCapUsd;
      const percent =
        capUsd > 0 ? Math.min(100, (prev.apify.spendUsd / capUsd) * 100) : 0;
      return {
        ...prev,
        connection: next,
        apify: { ...prev.apify, capUsd, percent },
        settings: { ...prev.settings, budgetCapUsd: capUsd },
      };
    });
  }

  function handleAccountsChange(next: PublicApifyAccount[]) {
    setSnap((prev) => {
      const primary = next[0];
      const connection = primary
        ? {
            ...prev.connection,
            label: primary.label,
            status: primary.status,
            last4: primary.last4,
            maskedKey: primary.maskedKey,
            hasKey: primary.hasKey,
            budgetCapUsd: primary.budgetCapUsd ?? prev.connection.budgetCapUsd,
          }
        : prev.connection;
      const capUsd = connection.budgetCapUsd;
      return {
        ...prev,
        accounts: next,
        connection,
        apify: {
          ...prev.apify,
          capUsd,
          percent: capUsd > 0 ? Math.min(100, (prev.apify.spendUsd / capUsd) * 100) : 0,
        },
      };
    });
  }

  function handleLibraryChange(next: LibrarySettingsView) {
    setSnap((prev) => ({
      ...prev,
      library: next,
      settings: { ...prev.settings, contributorOptIn: next.contributorOptIn },
    }));
  }

  function handleGuardrailsChange(next: GuardrailsSnapshot) {
    setSnap((prev) => ({
      ...prev,
      guardrails: next,
      settings: {
        ...prev.settings,
        dailyBudgetCapUsd: next.dailyBudgetCapUsd,
        scrapingPaused: next.paused,
        scrapingPausedAt: next.pausedAt,
        scrapingPauseReason: next.pauseReason,
        cacheDedupTtlHours: next.cacheDedupTtlHours,
      },
    }));
  }

  function handleWorkspaceNameChange(name: string) {
    setSnap((prev) => ({ ...prev, workspace: { ...prev.workspace, name } }));
  }

  function handleDemoModeChange(demoMode: boolean) {
    setSnap((prev) => ({
      ...prev,
      workspace: { ...prev.workspace, demoMode },
      settings: { ...prev.settings, demoMode },
    }));
  }

  return (
    <>
      <Link href="/discover" className="back-link" id="back-from-settings">
        <SettingsIcon name="arrowLeft" size={15} /> Back to Discover
      </Link>
      <div className="page-head">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-sub">
            Configure scraping behavior, outlier rules, tags and alerts. Saved settings apply to this
            workspace immediately.
          </p>
        </div>
      </div>

      <div className="settings-layout">
        <div>
          <PlatformsCard
            platforms={snap.platforms}
            onToggle={handleTogglePlatform}
            onSetActor={handleSetActor}
          />
          <ScheduleCard draft={draft} onChange={patchDraft} />
          <GuardrailsCard
            guardrails={snap.guardrails}
            onGuardrailsChange={handleGuardrailsChange}
            notify={notify}
          />
          <OutlierRulesCard draft={draft} onChange={patchDraft} />
          <TagsCard initialTags={snap.tags ?? []} notify={notify} />
          <ApifyCard
            connection={snap.connection}
            accounts={snap.accounts}
            apify={snap.apify}
            onConnectionChange={handleConnectionChange}
            onAccountsChange={handleAccountsChange}
            notify={notify}
          />
          <YouTubeCard
            youtube={snap.youtube}
            onYouTubeChange={(youtube) =>
              setSnap((prev) => ({ ...prev, youtube }))
            }
            notify={notify}
          />
          <LibraryCard
            library={snap.library}
            timezone={snap.settings.timezone}
            onLibraryChange={handleLibraryChange}
            notify={notify}
          />
          <AccountCard
            snapshot={snap}
            onWorkspaceNameChange={handleWorkspaceNameChange}
            onDemoModeChange={handleDemoModeChange}
            notify={notify}
          />
          <ApiMcpCard notify={notify} />
          <AgentsCard notify={notify} />

          <div className="save-bar" id="settings-save-bar">
            <span className="sb-text">
              {unsaved ? (
                <>
                  <b>Unsaved changes</b> · schedule and outlier rules not saved yet
                </>
              ) : (
                <>
                  <b>All changes saved</b> · workspace settings are in sync
                </>
              )}
            </span>
            <div className="sb-actions">
              <button
                type="button"
                className="btn sm ghost"
                id="reset-settings"
                onClick={handleResetDefaults}
                disabled={saving}
              >
                Reset to defaults
              </button>
              <button
                type="button"
                className="btn sm primary"
                id="save-settings"
                onClick={() => void handleSaveDraft()}
                disabled={saving || !unsaved}
              >
                {saving ? (
                  "Saving…"
                ) : (
                  <>
                    <SettingsIcon name="check" size={15} /> Save changes
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
        <SettingsRail snapshot={snap} />
      </div>

      {toast ? (
        <div id="toast-root" role={toast.tone === "error" ? "alert" : "status"} aria-live="polite">
          <div className={`toast ${toast.tone === "error" ? "settings-toast-error" : ""}`}>
            <span className="toast-check">
              <SettingsIcon name={toast.tone === "error" ? "alert" : "check"} size={12} />
            </span>
            {toast.message}
          </div>
        </div>
      ) : null}
    </>
  );
}
