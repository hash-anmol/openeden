"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { SettingsSnapshot } from "@/server/settings/types";
import { CardHead } from "./CardHead";
import { PasskeyManager } from "./PasskeyManager";
import { SettingsIcon } from "./icons";

export function AccountCard({
  snapshot,
  onWorkspaceNameChange,
  onDemoModeChange,
  notify,
}: {
  snapshot: SettingsSnapshot;
  onWorkspaceNameChange: (name: string) => void;
  onDemoModeChange: (demoMode: boolean) => void;
  notify: (message: string, tone?: "ok" | "error") => void;
}) {
  const router = useRouter();
  const [workspaceName, setWorkspaceName] = useState(snapshot.workspace.name);
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [switchingMode, setSwitchingMode] = useState(false);

  useEffect(() => {
    setWorkspaceName(snapshot.workspace.name);
  }, [snapshot.workspace.name]);

  const trimmedName = workspaceName.trim();
  const nameDirty = trimmedName !== snapshot.workspace.name;

  async function handleSaveName(event: React.FormEvent) {
    event.preventDefault();
    if (!trimmedName) {
      setNameError("Workspace name is required.");
      return;
    }
    if (trimmedName.length > 80) {
      setNameError("Workspace name must be 80 characters or fewer.");
      return;
    }
    setSavingName(true);
    setNameError(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceName: trimmedName }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        workspaceName?: string;
        error?: string;
      };
      if (!res.ok || !data.workspaceName) {
        const message = data.error ?? "Could not update the workspace name.";
        setNameError(message);
        notify(message, "error");
        return;
      }
      onWorkspaceNameChange(data.workspaceName);
      setWorkspaceName(data.workspaceName);
      notify("Workspace name updated");
      router.refresh();
    } catch {
      const message = "Could not reach the server to update the workspace name.";
      setNameError(message);
      notify(message, "error");
    } finally {
      setSavingName(false);
    }
  }

  async function handleDemoModeChange(nextDemoMode: boolean) {
    if (switchingMode) return;
    setSwitchingMode(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ demoMode: nextDemoMode }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        settings?: { demoMode?: boolean };
        error?: string;
      };
      if (!res.ok || !data.settings) {
        notify(data.error ?? "Could not change the workspace mode.", "error");
        return;
      }
      onDemoModeChange(Boolean(data.settings.demoMode));
      notify(
        nextDemoMode
          ? "Demo mode enabled — scrapes use simulated fixture posts."
          : "Live mode selected — add an Apify key if you have not connected one yet.",
      );
      router.refresh();
    } catch {
      notify("Could not reach the server to change the workspace mode.", "error");
    } finally {
      setSwitchingMode(false);
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    try {
      const res = await fetch("/api/auth/sign-out", { method: "POST" });
      if (!res.ok) {
        notify("Could not sign out. Try again.", "error");
        return;
      }
      router.push("/login");
      router.refresh();
    } catch {
      notify("Could not reach the server to sign out.", "error");
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <section className="settings-card" id="set-account">
      <CardHead
        icon="user"
        title="Account & workspace"
        aside={
          <span className={snapshot.workspace.demoMode ? "pill amber" : "pill gray"}>
            {snapshot.workspace.demoMode ? "Demo mode on" : "Demo mode off"}
          </span>
        }
      />
      <p className="sc-sub">Workspace identity, admin access and setup controls.</p>

      <form onSubmit={(event) => void handleSaveName(event)}>
        <div className="form-row">
          <div>
            <label className="form-label" htmlFor="settings-workspace-name">
              Workspace name
            </label>
            <div className="form-help">Shown in the sidebar and onboarding summary.</div>
          </div>
          <div className="form-control settings-name-control">
            <input
              id="settings-workspace-name"
              className="input"
              value={workspaceName}
              maxLength={80}
              onChange={(event) => {
                setWorkspaceName(event.target.value);
                setNameError(null);
              }}
            />
            <button
              type="submit"
              className="btn xs dark"
              id="settings-save-workspace-name"
              disabled={!nameDirty || savingName}
            >
              {savingName ? "Saving…" : "Save name"}
            </button>
          </div>
        </div>
        {nameError ? (
          <div className="validation" role="alert">
            <SettingsIcon name="alert" size={13} />
            {nameError}
          </div>
        ) : null}
      </form>

      <div className="form-row">
        <div>
          <div className="form-label">Admin</div>
          <div className="form-help">The signed-in workspace owner.</div>
        </div>
        <div className="form-control settings-admin">
          <div className="settings-admin-name">{snapshot.user.name}</div>
          <div className="settings-admin-email">{snapshot.user.email}</div>
        </div>
      </div>

      <div className="form-row settings-passkey-row">
        <div>
          <div className="form-label">Passkeys</div>
          <div className="form-help">
            Sign in with Touch ID, Face ID, Windows Hello or 1Password. Add or manage passkeys for
            this account.
          </div>
        </div>
        <div className="form-control settings-passkey-control">
          <PasskeyManager notify={notify} />
        </div>
      </div>

      <div className="form-row" id="demo-mode-setting">
        <div>
          <div className="form-label">Demo mode</div>
          <div className="form-help">
            Demo mode runs scrapes against mocked Apify actor data with simulated posts, and never
            makes external network calls or spends credits. Settings and scoring changes still
            persist to your database.
          </div>
          {snapshot.instanceDemoMode && !snapshot.workspace.demoMode ? (
            <div className="form-help" style={{ color: "#eccb86", marginTop: 6 }}>
              OPENEDEN_DEMO_MODE=1 is set on this instance, so demo mode still applies. Set
              OPENEDEN_DEMO_MODE=0 in .env for live scraping.
            </div>
          ) : null}
        </div>
        <div className="form-control" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span className={snapshot.workspace.demoMode ? "pill amber" : "pill gray"}>
            {snapshot.workspace.demoMode ? "On" : "Off"}
          </span>
          <button
            type="button"
            className={`btn sm ${snapshot.workspace.demoMode ? "primary" : "dark"}`}
            id={snapshot.workspace.demoMode ? "settings-switch-live-mode" : "settings-enable-demo-mode"}
            disabled={switchingMode}
            onClick={() => void handleDemoModeChange(!snapshot.workspace.demoMode)}
          >
            {switchingMode
              ? "Saving…"
              : snapshot.workspace.demoMode
                ? "Switch to Live Mode"
                : "Enable Demo Mode"}
          </button>
        </div>
      </div>

      <div className="form-row">
        <div>
          <div className="form-label">Setup & session</div>
          <div className="form-help">
            Replay the onboarding wizard without wiping creators, runs or lists. Signing out ends
            this browser session.
          </div>
        </div>
        <div className="form-control settings-account-actions">
          <Link href="/onboarding?replay=1" className="btn sm dark" id="settings-replay-onboarding">
            <SettingsIcon name="book" size={14} /> Replay setup guide
          </Link>
          <button
            type="button"
            className="btn sm dark"
            id="settings-sign-out"
            onClick={() => void handleSignOut()}
            disabled={signingOut}
          >
            <SettingsIcon name="logout" size={14} /> {signingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </div>

      <div className="settings-version-line">
        <SettingsIcon name="shield" size={13} />
        OpenEden v{snapshot.version} · AGPL-3.0-only · self-hosted instance
      </div>
    </section>
  );
}
