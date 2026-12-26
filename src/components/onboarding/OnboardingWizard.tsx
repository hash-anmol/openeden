"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PLATFORM_ORDER, PLATFORMS, type Platform } from "@/lib/adapters/registry";
import { normalizeCreatorHandle } from "@/lib/creators/handle";
import { timezoneShortLabel } from "@/lib/scraping/time";
import { PlatformIcon, ScrapingIcon } from "@/components/scraping/icons";
import { Toast } from "@/components/ui";
import {
  DEFAULT_ONBOARDING_TIMEZONE,
  ONBOARDING_DAILY_TIMES,
  ONBOARDING_GOALS,
  ONBOARDING_MAX_POSTS_OPTIONS,
  ONBOARDING_POINTS,
  ONBOARDING_ROLES,
  ONBOARDING_STEPS,
} from "@/lib/onboarding/constants";
import { avatarForCreator, fmtInt } from "@/lib/onboarding/format";
import type {
  LibraryCreatorItem,
  OnboardingBootstrap,
  OnboardingConnectionResponse,
  OnboardingDraft,
  OnboardingFinishResponse,
  OnboardingPlatforms,
  TestApifyResult,
  XCreatorOption,
} from "@/lib/onboarding/types";
import { BrandMark } from "@/components/BrandMark";
import { ArrowRightIcon, EyeIcon } from "./icons";
import { LibraryModal } from "./LibraryModal";

type DraftPatch = Partial<OnboardingDraft>;

function formatBudgetDisplay(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function serverTokenFields(serverDraft: Partial<OnboardingDraft>, extra: DraftPatch = {}): DraftPatch {
  const patch: DraftPatch = { ...extra };
  if (typeof serverDraft.tokenTested === "boolean") patch.tokenTested = serverDraft.tokenTested;
  if (typeof serverDraft.tokenSkipped === "boolean") patch.tokenSkipped = serverDraft.tokenSkipped;
  if ("last4" in serverDraft) patch.last4 = serverDraft.last4 ?? null;
  if ("connectionMode" in serverDraft) patch.connectionMode = serverDraft.connectionMode ?? null;
  if ("accountLabel" in serverDraft) patch.accountLabel = serverDraft.accountLabel ?? null;
  if ("plan" in serverDraft) patch.plan = serverDraft.plan ?? null;
  if (typeof serverDraft.budget === "number") patch.budget = serverDraft.budget;
  return patch;
}

export function OnboardingWizard({
  initial,
  replay,
}: {
  initial: OnboardingBootstrap;
  replay: boolean;
}) {
  const [draft, setDraft] = useState<OnboardingDraft>(initial.draft);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const [xCreators] = useState<XCreatorOption[]>(initial.xCreators);
  const [libraryIndex, setLibraryIndex] = useState<Record<string, LibraryCreatorItem>>(() =>
    Object.fromEntries(initial.libraryIndex.map((item) => [item.id, item])),
  );
  const [libraryOpen, setLibraryOpen] = useState(false);

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [workspaceError, setWorkspaceError] = useState("");
  const [creatorsError, setCreatorsError] = useState("");
  const [finishError, setFinishError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [stepBusy, setStepBusy] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [skipping, setSkipping] = useState(false);

  const [token, setToken] = useState("");
  const [tokenShown, setTokenShown] = useState(false);
  const [tokenError, setTokenError] = useState("");
  const [testing, setTesting] = useState(false);
  const [keySkipping, setKeySkipping] = useState(false);
  const [addHandle, setAddHandle] = useState("");

  const pendingRef = useRef<DraftPatch>({});
  const saveChainRef = useRef<Promise<boolean>>(Promise.resolve(true));
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const replayRef = useRef(replay);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [draft.step]);

  async function flushSave(): Promise<boolean> {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const patch = pendingRef.current;
    if (Object.keys(patch).length === 0) return saveChainRef.current;
    pendingRef.current = {};
    const previous = saveChainRef.current;
    const next = previous.then(async () => {
      try {
        const res = await fetch("/api/onboarding", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...patch,
            ...(replayRef.current ? { replay: true } : {}),
          }),
        });
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error || "Could not save your progress.");
        }
        setSaveError(null);
        return true;
      } catch (err) {
        pendingRef.current = { ...patch, ...pendingRef.current };
        setSaveError(err instanceof Error ? err.message : "Could not save your progress.");
        return false;
      }
    });
    saveChainRef.current = next;
    return next;
  }

  function scheduleSave(patch: DraftPatch) {
    pendingRef.current = { ...pendingRef.current, ...patch };
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      void flushSave();
    }, 300);
  }

  function updateDraft(patch: DraftPatch) {
    setDraft((prev) => ({
      ...prev,
      ...patch,
      ...(patch.platforms
        ? { platforms: { ...prev.platforms, ...patch.platforms } as OnboardingPlatforms }
        : {}),
    }));
    scheduleSave(patch);
  }

  function applyTokenFields(serverDraft: Partial<OnboardingDraft>, extra: DraftPatch = {}) {
    const patch = serverTokenFields(serverDraft, extra);
    setDraft((prev) => ({ ...prev, ...patch }));
  }

  function setWorkspaceName(value: string) {
    setDraft((prev) => ({ ...prev, workspaceName: value }));
    setWorkspaceError("");
    if (value.trim()) scheduleSave({ workspaceName: value.trim() });
  }

  async function goToStep(nextStep: number, extra: DraftPatch = {}): Promise<boolean> {
    if (stepBusy || finishing) return false;
    setStepBusy(true);
    try {
      const patch: DraftPatch = { ...extra, step: nextStep };
      pendingRef.current = { ...pendingRef.current, ...patch };
      const ok = await flushSave();
      if (!ok) return false;
      setDraft((prev) => ({
        ...prev,
        ...extra,
        step: nextStep,
        ...(extra.platforms
          ? { platforms: { ...prev.platforms, ...extra.platforms } as OnboardingPlatforms }
          : {}),
      }));
      return true;
    } finally {
      setStepBusy(false);
    }
  }

  async function handleBack() {
    if (draft.step <= 1 || stepBusy || finishing) return;
    setTokenError("");
    setCreatorsError("");
    setWorkspaceError("");
    setFinishError(null);
    await goToStep(draft.step - 1);
  }

  async function handleStep1Next() {
    if (stepBusy || finishing) return;
    const name = draft.workspaceName.trim();
    if (!name) {
      setWorkspaceError("Workspace name is required.");
      return;
    }
    if (!(ONBOARDING_ROLES as readonly string[]).includes(draft.role)) {
      setWorkspaceError("Choose a role that describes you best.");
      return;
    }
    if (!(ONBOARDING_GOALS as readonly string[]).includes(draft.goal)) {
      setWorkspaceError("Choose what you want to do first.");
      return;
    }
    setWorkspaceError("");
    await goToStep(2, { workspaceName: name, role: draft.role, goal: draft.goal });
  }

  function adjustBudget(delta: number) {
    const next = Math.min(100, Math.max(1, Math.round(draft.budget + delta)));
    if (next === draft.budget) return;
    updateDraft({ budget: next });
  }

  async function testConnection() {
    if (testing || stepBusy || finishing) return;
    if (draft.tokenTested && !token.trim()) {
      setTesting(true);
      setTokenError("");
      try {
        const res = await fetch("/api/scraping/apify/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          demo?: boolean;
        };
        if (!res.ok || !data.ok) {
          setTokenError(data.error || "Apify rejected the stored key.");
          return;
        }
        showToast(`Apify connection OK${data.demo ? " · demo mode, no request sent" : ""}`);
      } catch {
        setTokenError("Could not reach the server to test the token.");
      } finally {
        setTesting(false);
      }
      return;
    }

    const trimmed = token.trim();
    if (trimmed.length < 6) {
      setTokenError("Paste an Apify API token first (demo: any 6+ characters works).");
      return;
    }
    const demoBypass = initial.demoMode || trimmed.startsWith("apify_api_demo_");
    if (!demoBypass && !trimmed.startsWith("apify_api_")) {
      setTokenError("Apify token must start with apify_api_.");
      return;
    }
    if (!demoBypass && trimmed.length < 15) {
      setTokenError("Apify token looks too short (expected apify_api_…).");
      return;
    }

    setTesting(true);
    setTokenError("");
    try {
      const testRes = await fetch("/api/apify/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: trimmed }),
      });
      const testData = (await testRes.json().catch(() => ({}))) as Partial<TestApifyResult> & {
        error?: string;
      };
      if (!testRes.ok || !testData.ok) {
        setTokenError(testData.error || `Could not verify the token (HTTP ${testRes.status}).`);
        return;
      }
      const saveRes = await fetch("/api/onboarding/connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: trimmed, budgetCapUsd: draft.budget }),
      });
      const saveData = (await saveRes.json().catch(() => ({}))) as Partial<
        OnboardingConnectionResponse
      > & { error?: string };
      if (!saveRes.ok || !saveData.ok || !saveData.draft) {
        setTokenError(saveData.error || "Token verified, but it could not be saved. Try again.");
        return;
      }
      applyTokenFields(saveData.draft, {
        tokenTested: true,
        tokenSkipped: false,
        last4: saveData.draft.last4 ?? null,
        connectionMode: saveData.draft.connectionMode ?? testData.mode ?? null,
        accountLabel: saveData.draft.accountLabel ?? testData.accountLabel ?? null,
        plan: saveData.draft.plan ?? testData.plan ?? null,
      });
      setToken("");
      setTokenShown(false);
      setTokenError("");
    } catch {
      setTokenError("Could not reach the server to test the token.");
    } finally {
      setTesting(false);
    }
  }

  async function handleReplaceKey() {
    if (testing || stepBusy || finishing) return;
    setTesting(true);
    setTokenError("");
    setToken("");
    setTokenShown(false);
    try {
      const res = await fetch("/api/onboarding/connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset" }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<OnboardingConnectionResponse> & {
        error?: string;
      };
      if (!res.ok || !data.ok || !data.draft) {
        setTokenError(data.error || "Could not reset the key.");
        return;
      }
      applyTokenFields(data.draft, {
        tokenTested: false,
        tokenSkipped: false,
        last4: null,
        connectionMode: null,
        accountLabel: null,
        plan: null,
      });
    } catch {
      setTokenError("Could not reach the server to replace the key.");
    } finally {
      setTesting(false);
    }
  }

  async function handleSkipKey() {
    if (testing || stepBusy || keySkipping || finishing) return;
    setKeySkipping(true);
    setTokenError("");
    try {
      const res = await fetch("/api/onboarding/connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "skip" }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<OnboardingConnectionResponse> & {
        error?: string;
      };
      if (!res.ok || !data.ok || !data.draft) {
        setTokenError(data.error || "Could not skip the Apify key step.");
        return;
      }
      applyTokenFields(data.draft, { tokenSkipped: true, tokenTested: false });
      setToken("");
      setTokenShown(false);
      await goToStep(3, { tokenSkipped: true, tokenTested: false });
    } catch {
      setTokenError("Could not reach the server to skip the key step.");
    } finally {
      setKeySkipping(false);
    }
  }

  async function handleStep2Next() {
    if (stepBusy || finishing) return;
    if (!(draft.tokenTested || draft.tokenSkipped)) {
      setTokenError("Test your key first, or skip for now.");
      return;
    }
    setTokenError("");
    await goToStep(3);
  }

  const creatorOptions: XCreatorOption[] = (() => {
    const existing = new Set(xCreators.map((creator) => creator.handle.toLowerCase()));
    const added: XCreatorOption[] = draft.addedHandles
      .filter((handle) => !existing.has(handle.toLowerCase()))
      .map((handle) => ({
        handle,
        name: `@${handle}`,
        avatarUrl: null,
        followers: null,
        added: true,
      }));
    return [...added, ...xCreators];
  })();
  const selectedLower = new Set(draft.selected.map((handle) => handle.toLowerCase()));
  const allSelected =
    creatorOptions.length > 0 &&
    creatorOptions.every((creator) => selectedLower.has(creator.handle.toLowerCase()));

  function toggleCreator(handle: string) {
    const key = handle.toLowerCase();
    const isOn = selectedLower.has(key);
    const next = isOn
      ? draft.selected.filter((item) => item.toLowerCase() !== key)
      : [...draft.selected, handle];
    updateDraft({ selected: next });
  }

  function toggleAllCreators() {
    const next = allSelected ? [] : creatorOptions.map((creator) => creator.handle);
    updateDraft({ selected: next });
  }

  function addCreatorByHandle() {
    const raw = addHandle.trim();
    if (!raw) {
      setCreatorsError("Type an X handle or profile URL first.");
      return;
    }
    const parsed = normalizeCreatorHandle("x", raw);
    if (!parsed.ok) {
      setCreatorsError(parsed.error);
      return;
    }
    const canonical = parsed.handle;
    const existing = creatorOptions.find(
      (creator) => creator.handle.toLowerCase() === canonical.toLowerCase(),
    );
    if (existing) {
      if (selectedLower.has(existing.handle.toLowerCase())) {
        setCreatorsError(`@${existing.handle} is already selected.`);
        return;
      }
      updateDraft({ selected: [...draft.selected, existing.handle] });
      setAddHandle("");
      setCreatorsError("");
      showToast(`@${existing.handle} selected`);
      return;
    }
    const nextAdded = draft.addedHandles.some(
      (handle) => handle.toLowerCase() === canonical.toLowerCase(),
    )
      ? draft.addedHandles
      : [...draft.addedHandles, canonical];
    updateDraft({
      addedHandles: nextAdded,
      selected: [...draft.selected, canonical],
    });
    setAddHandle("");
    setCreatorsError("");
    showToast(`@${canonical} added to tracking`);
  }

  function removeLibraryItem(id: string) {
    updateDraft({ libraryAdded: draft.libraryAdded.filter((item) => item !== id) });
  }

  const handleRegisterLibrary = useCallback((items: LibraryCreatorItem[]) => {
    setLibraryIndex((prev) => {
      const next = { ...prev };
      for (const item of items) next[item.id] = item;
      return next;
    });
  }, []);

  function handleLibraryToggle(item: LibraryCreatorItem, add: boolean) {
    setLibraryIndex((prev) => ({ ...prev, [item.id]: item }));
    const current = draftRef.current.libraryAdded;
    const next = add
      ? current.includes(item.id)
        ? current
        : [...current, item.id]
      : current.filter((id) => id !== item.id);
    updateDraft({ libraryAdded: next });
  }

  function handleLibraryDone() {
    const count = draftRef.current.libraryAdded.length;
    setLibraryOpen(false);
    if (count > 0) {
      showToast(`${count} creator${count === 1 ? "" : "s"} added from the OpenEden Library`);
    }
  }

  async function handleStep3Next() {
    if (stepBusy || finishing) return;
    setCreatorsError("");
    await goToStep(4);
  }

  async function handleFinish() {
    if (finishing || stepBusy) return;
    if (!(draft.tokenTested || draft.tokenSkipped)) {
      setFinishError("Test your Apify key first, or skip for now.");
      return;
    }
    setFinishing(true);
    setFinishError(null);
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    pendingRef.current = {};
    try {
      const finalDraft: OnboardingDraft = {
        ...draft,
        step: 4,
        workspaceName: draft.workspaceName.trim(),
      };
      const saveRes = await fetch("/api/onboarding", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...finalDraft,
          ...(replayRef.current ? { replay: true } : {}),
        }),
      });
      if (!saveRes.ok) {
        const data = (await saveRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "Could not save your setup.");
      }
      const res = await fetch("/api/onboarding/finish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ replay: replayRef.current, draft: finalDraft }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<OnboardingFinishResponse> & {
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Could not finish onboarding.");
      }
      window.location.assign(data.redirectTo || "/scraping");
    } catch (err) {
      setFinishError(err instanceof Error ? err.message : "Could not finish onboarding.");
      setFinishing(false);
    }
  }

  async function handleSkipAll() {
    if (skipping || finishing) return;
    setSkipping(true);
    setSaveError(null);
    try {
      await flushSave();
      const res = await fetch("/api/onboarding/skip", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        redirectTo?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Could not skip onboarding.");
      }
      window.location.assign(data.redirectTo || "/discover");
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Could not skip onboarding.");
      setSkipping(false);
    }
  }

  const stepDef = ONBOARDING_STEPS[Math.min(3, Math.max(0, draft.step - 1))];
  const libraryItems = draft.libraryAdded
    .map((id) => libraryIndex[id])
    .filter((item): item is LibraryCreatorItem => Boolean(item));

  const onPlatforms = PLATFORM_ORDER.filter((platform) => draft.platforms[platform]);
  const onNames = onPlatforms.map((platform) => PLATFORMS[platform].short);
  const selectedCount = draft.selected.length;
  const libraryCount = draft.libraryAdded.length;
  const shortTz =
    draft.timezone === DEFAULT_ONBOARDING_TIMEZONE
      ? "IST"
      : timezoneShortLabel(draft.timezone);
  const tzLabel =
    draft.timezone === DEFAULT_ONBOARDING_TIMEZONE
      ? "Asia/Kolkata (IST)"
      : `${draft.timezone} (${shortTz})`;
  const firstRunPosts = selectedCount * draft.maxPosts;
  const firstRunCost = (firstRunPosts * 0.0003 + 0.006).toFixed(2);
  const keyLabel = draft.tokenTested
    ? `Connected · key ••••${draft.last4 ?? "demo"}`
    : draft.tokenSkipped
      ? "Skipped · connect later in Scraping"
      : "Not tested";
  const connectedLabel = [
    draft.accountLabel || (draft.connectionMode === "demo" ? "demo account" : "Apify account"),
    draft.plan,
  ]
    .filter(Boolean)
    .join(" · ");
  const maskedTokenValue = `apify_api_${"•".repeat(18)}${draft.last4 ?? ""}`;

  function renderStep1() {
    return (
      <div className="ob-fields">
        <div>
          <label className="ob-field-label" htmlFor="ob-workspace">
            Workspace name
          </label>
          <input
            className="ob-input"
            id="ob-workspace"
            value={draft.workspaceName}
            onChange={(event) => setWorkspaceName(event.target.value)}
            placeholder="Your workspace"
            autoComplete="off"
            maxLength={120}
          />
          {workspaceError ? (
            <div className="validation" id="ob-workspace-error" role="alert">
              <ScrapingIcon name="alert" size={14} /> {workspaceError}
            </div>
          ) : null}
        </div>
        <div>
          <span className="ob-field-label">What describes you best?</span>
          <div className="ob-choices" id="ob-roles">
            {ONBOARDING_ROLES.map((role) => (
              <button
                key={role}
                type="button"
                className={`ob-choice ${draft.role === role ? "active" : ""}`}
                aria-pressed={draft.role === role}
                onClick={() => {
                  setWorkspaceError("");
                  updateDraft({ role });
                }}
              >
                {role}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className="ob-field-label">What do you want to do first?</span>
          <div className="ob-choices" id="ob-goals">
            {ONBOARDING_GOALS.map((goal) => (
              <button
                key={goal}
                type="button"
                className={`ob-choice ${draft.goal === goal ? "active" : ""}`}
                aria-pressed={draft.goal === goal}
                onClick={() => {
                  setWorkspaceError("");
                  updateDraft({ goal });
                }}
              >
                {draft.goal === goal ? <ScrapingIcon name="check" size={13} /> : null}
                {goal}
              </button>
            ))}
          </div>
        </div>
        <div className="ob-note-box">
          <ScrapingIcon name="shield" size={16} />
          <div>
            <b style={{ color: "rgba(255,255,255,.76)", fontWeight: 500 }}>
              Nothing is created until you finish.
            </b>{" "}
            This takes about two minutes. You can skip steps and edit everything later in Settings.
          </div>
        </div>
      </div>
    );
  }

  function renderStep1Footer() {
    return (
      <>
        <div className="foot-note">Step 1 of 4 · Workspace</div>
        <div className="foot-left">
          <button
            type="button"
            className="ob-btn primary"
            id="ob-next"
            onClick={() => void handleStep1Next()}
            disabled={stepBusy || finishing}
          >
            Continue <ArrowRightIcon size={16} />
          </button>
        </div>
      </>
    );
  }

  function renderStep2() {
    return (
      <div className="ob-fields">
        <div>
          <label className="ob-field-label" htmlFor="ob-token">
            Apify API token
          </label>
          <div className="ob-input-wrap">
            <input
              className="ob-input"
              id="ob-token"
              type={draft.tokenTested ? "text" : tokenShown ? "text" : "password"}
              value={draft.tokenTested ? maskedTokenValue : token}
              onChange={(event) => {
                setToken(event.target.value);
                setTokenError("");
              }}
              placeholder="apify_api_…"
              autoComplete="off"
              spellCheck={false}
              readOnly={draft.tokenTested}
              disabled={testing || stepBusy}
            />
            <div className="ob-input-trail">
              {draft.tokenTested ? (
                <button
                  type="button"
                  className="ob-mini-btn"
                  id="ob-replace-key"
                  onClick={() => void handleReplaceKey()}
                  disabled={testing || stepBusy}
                >
                  Replace
                </button>
              ) : (
                <button
                  type="button"
                  className="ob-mini-btn"
                  id="ob-keyvis"
                  onClick={() => setTokenShown((value) => !value)}
                  title="Show or hide key"
                  aria-label={tokenShown ? "Hide key" : "Show key"}
                  disabled={testing || stepBusy}
                >
                  <EyeIcon off={!tokenShown} size={14} />
                </button>
              )}
            </div>
          </div>
          <div className="ob-help">
            Where to find it:{" "}
            <b style={{ color: "rgba(255,255,255,.66)", fontWeight: 500 }}>
              Apify Console → Settings → API &amp; Integrations → Personal API token
            </b>
            . Create a token and paste it here.
          </div>
          {tokenError ? (
            <div
              className="validation"
              id="ob-token-error"
              role="alert"
              style={{
                color: "#ffb0a0",
                fontSize: 12.5,
                marginTop: 8,
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <ScrapingIcon name="alert" size={14} /> {tokenError}
            </div>
          ) : null}
        </div>
        <div className="ob-connect-row">
          <button
            type="button"
            className="ob-btn outline"
            id="ob-test"
            onClick={() => void testConnection()}
            disabled={testing || stepBusy || finishing}
          >
            {testing ? (
              <>
                <ScrapingIcon name="spinner" size={15} className="rd-spin" /> Testing…
              </>
            ) : draft.tokenTested ? (
              <>
                <ScrapingIcon name="refresh" size={15} /> Test again
              </>
            ) : (
              <>
                <ScrapingIcon name="zap" size={15} /> Test connection
              </>
            )}
          </button>
          <span className="ob-help" style={{ margin: 0 }}>
            {draft.tokenTested
              ? draft.connectionMode === "demo"
                ? "Connected to Apify · demo account"
                : "Connected to Apify · live account"
              : "Checks the token with Apify before saving. Demo: any value works."}
          </span>
        </div>
        {draft.tokenTested ? (
          <div className="ob-result ok" id="ob-test-result">
            <span className="ob-result-ico">
              <ScrapingIcon name="check" size={16} />
            </span>
            <div>
              <div className="ob-result-title">Connected · {connectedLabel}</div>
              <div className="ob-result-sub">
                Key ••••••••{draft.last4 ?? "demo"} verified. Stored encrypted on this instance.
              </div>
            </div>
          </div>
        ) : null}
        <div>
          <span className="ob-field-label">Monthly budget cap</span>
          <div className="ob-budget-row">
            <div className="stepper" style={{ height: 40 }}>
              <button
                type="button"
                onClick={() => adjustBudget(-1)}
                aria-label="Decrease budget cap"
                disabled={draft.budget <= 1 || stepBusy}
              >
                −
              </button>
              <span className="val">${formatBudgetDisplay(draft.budget)}</span>
              <button
                type="button"
                onClick={() => adjustBudget(1)}
                aria-label="Increase budget cap"
                disabled={draft.budget >= 100 || stepBusy}
              >
                +
              </button>
            </div>
            <span className="ob-help" style={{ margin: 0 }}>
              Runs stop before they exceed this cap, using Apify&apos;s reported run cost. Demo
              default: $5.
            </span>
          </div>
        </div>
        <div className="ob-note-box">
          <ScrapingIcon name="lock" size={16} />
          <div>
            <b style={{ color: "rgba(255,255,255,.76)", fontWeight: 500 }}>
              Encrypted at rest.
            </b>{" "}
            Your token is sealed with AES-256-GCM on your own instance and only decrypted inside a
            worker when a run starts. It never reaches the shared library, your lists or another
            workspace.
          </div>
        </div>
      </div>
    );
  }

  function renderStep2Footer() {
    const keyReady = draft.tokenTested || draft.tokenSkipped;
    return (
      <>
        <div className="foot-left">
          <button
            type="button"
            className="ob-btn ghost"
            id="ob-back"
            onClick={() => void handleBack()}
            disabled={stepBusy || testing || finishing || keySkipping}
          >
            Back
          </button>
        </div>
        <div className="foot-left">
          <button
            type="button"
            className="ob-btn ghost"
            id="ob-skip"
            onClick={() => void handleSkipKey()}
            disabled={stepBusy || testing || finishing || keySkipping}
          >
            {keySkipping ? "Skipping…" : "Skip for now"}
          </button>
          <button
            type="button"
            className="ob-btn primary"
            id="ob-next"
            disabled={!keyReady || stepBusy || testing || finishing || keySkipping}
            onClick={() => void handleStep2Next()}
          >
            Continue <ArrowRightIcon size={16} />
          </button>
        </div>
      </>
    );
  }

  function renderStep3() {
    return (
      <div className="ob-fields ob-step3">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <span className="ob-field-label" style={{ margin: 0 }}>
              Platforms
            </span>
            <span className="ob-help" style={{ margin: 0 }}>
              All four integrations ship together · Apify actor prices per 1,000 results
            </span>
          </div>
          <div className="ob-platform-grid" id="ob-platforms">
            {PLATFORM_ORDER.map((key) => {
              const meta = PLATFORMS[key];
              const on = Boolean(draft.platforms[key]);
              return (
                <button
                  key={key}
                  type="button"
                  className={`ob-platform ${on ? "on" : ""}`}
                  id={`ob-platform-${key}`}
                  aria-pressed={on}
                  title={meta.note}
                  onClick={() =>
                    updateDraft({
                      platforms: {
                        ...draft.platforms,
                        [key]: !on,
                      } as OnboardingPlatforms,
                    })
                  }
                >
                  <div className="ob-platform-top">
                    <span className="ob-platform-logo">
                      <PlatformIcon platform={key} size={17} />
                    </span>
                    <div>
                      <div className="ob-platform-name">{meta.name}</div>
                      <div className="ob-platform-meta">
                        {on ? "Tracked via Apify · connected" : "Off"}
                      </div>
                    </div>
                    <span className="ob-checkbox">
                      <ScrapingIcon name="check" size={13} />
                    </span>
                  </div>
                  <div className="ob-platform-actor">
                    <span>{meta.actor}</span>
                    <b>{meta.price}/1k</b>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="ob-creators-head">
            <span className="lbl">Creators to track on X</span>
            <span className="cnt">
              <b style={{ color: "#ECEEEC", fontWeight: 500 }}>{draft.selected.length}</b> of{" "}
              {creatorOptions.length} selected ·{" "}
              <button
                type="button"
                className="int-link"
                id="ob-select-all"
                onClick={toggleAllCreators}
                style={{ fontSize: 12 }}
              >
                {allSelected ? "Clear all" : "Select all"}
              </button>
            </span>
          </div>
          <div className="ob-creator-chips" id="ob-creator-chips">
            {creatorOptions.map((creator) => {
              const on = selectedLower.has(creator.handle.toLowerCase());
              return (
                <button
                  key={creator.handle}
                  type="button"
                  className={`ob-creator-chip ${on ? "on" : ""}`}
                  data-handle={creator.handle}
                  aria-pressed={on}
                  title={creator.name}
                  onClick={() => toggleCreator(creator.handle)}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={avatarForCreator(creator.handle, creator.avatarUrl)}
                    alt=""
                    loading="lazy"
                  />
                  @{creator.handle}
                  {on ? <ScrapingIcon name="check" size={11} /> : null}
                </button>
              );
            })}
          </div>
          <div className="ob-add-row">
            <input
              className="ob-input"
              id="ob-add-handle"
              value={addHandle}
              onChange={(event) => {
                setAddHandle(event.target.value);
                setCreatorsError("");
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addCreatorByHandle();
                }
              }}
              placeholder="Add a creator: @handle or profile URL"
              autoComplete="off"
              spellCheck={false}
              aria-label="Add a creator by X handle or profile URL"
            />
            <button
              type="button"
              className="ob-btn outline"
              id="ob-add-handle-btn"
              onClick={addCreatorByHandle}
            >
              <ScrapingIcon name="plus" size={15} /> Add
            </button>
          </div>
          {creatorsError ? (
            <div
              className="validation"
              id="ob-creators-error"
              role="alert"
              style={{
                color: "#ffb0a0",
                fontSize: 12.5,
                marginTop: 8,
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <ScrapingIcon name="alert" size={14} /> {creatorsError}
            </div>
          ) : null}
        </div>

        <div className="ob-lib-strip" id="ob-library-strip">
          <div className="ob-lib-strip-left">
            <span className="ob-lib-strip-ico">
              <ScrapingIcon name="globe" size={16} />
            </span>
            <div>
              <div className="ob-lib-strip-title">Or pull creators from the OpenEden Library</div>
              <div className="ob-lib-strip-sub">
                Add public posts and metrics other instances already collected. Demo index:{" "}
                {initial.libraryIndex.length} sample creators across X, LinkedIn, Instagram and
                YouTube.
              </div>
            </div>
          </div>
          <button
            type="button"
            className="ob-btn outline"
            id="ob-open-library"
            onClick={() => setLibraryOpen(true)}
          >
            <ScrapingIcon name="search" size={14} /> Browse library
          </button>
        </div>

        {libraryItems.length > 0 ? (
          <div className="ob-lib-added" id="ob-lib-added">
            <span className="ob-lib-added-lbl">Added from Library</span>
            {libraryItems.map((item) => (
              <span className="ob-lib-chip" id={`ob-lib-chip-${item.id}`} key={item.id}>
                <PlatformIcon platform={item.platform} size={12} /> {item.name} ·{" "}
                {PLATFORMS[item.platform as Platform]?.short ?? item.platform}{" "}
                <button
                  type="button"
                  onClick={() => removeLibraryItem(item.id)}
                  aria-label={`Remove ${item.name}`}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        ) : null}

        <div className="ob-note-box">
          <ScrapingIcon name="info" size={16} />
          <div>
            Creating an account on another platform is easy: after setup, paste its profile URL in
            Creators. OpenEden picks the matching Apify actor for that platform and adds it to the
            same daily queue.
          </div>
        </div>
      </div>
    );
  }

  function renderStep3Footer() {
    return (
      <>
        <div className="foot-left">
          <button
            type="button"
            className="ob-btn ghost"
            id="ob-back"
            onClick={() => void handleBack()}
            disabled={stepBusy || finishing}
          >
            Back
          </button>
        </div>
        <div className="foot-left">
          <button
            type="button"
            className="ob-btn primary"
            id="ob-next"
            onClick={() => void handleStep3Next()}
            disabled={stepBusy || finishing}
          >
            Continue <ArrowRightIcon size={16} />
          </button>
        </div>
      </>
    );
  }

  function renderStep4() {
    return (
      <div className="ob-fields">
        <div className="ob-time-grid">
          <div>
            <span className="ob-field-label">Daily scrape time</span>
            <div className="ob-choices" id="ob-times">
              {ONBOARDING_DAILY_TIMES.map((time) => (
                <button
                  key={time}
                  type="button"
                  className={`ob-choice ${draft.time === time ? "active" : ""}`}
                  aria-pressed={draft.time === time}
                  onClick={() => updateDraft({ time })}
                >
                  {time}
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="ob-field-label">Max new posts per creator / run</span>
            <div className="ob-choices" id="ob-maxposts">
              {ONBOARDING_MAX_POSTS_OPTIONS.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={`ob-choice ${draft.maxPosts === value ? "active" : ""}`}
                  aria-pressed={draft.maxPosts === value}
                  onClick={() => updateDraft({ maxPosts: value })}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="ob-note-box" style={{ padding: "10px 13px" }}>
          <ScrapingIcon name="clock" size={15} />
          <div>
            Timezone <b style={{ color: "rgba(255,255,255,.74)", fontWeight: 500 }}>{tzLabel}</b>{" "}
            · first run starts as soon as you finish. Only new posts are fetched after that.
          </div>
        </div>

        <div className="ob-toggle-row" id="ob-library-row">
          <div>
            <div className="tt">Contribute public posts to the OpenEden Library</div>
            <div className="ts">
              Share only public post text, metrics, media links, author info and timestamps, tagged
              with the scraper actor. No keys, lists, notes or workspace data. Every instance can
              read the shared index, so creator coverage grows for everyone.
            </div>
          </div>
          <button
            type="button"
            className={`toggle ${draft.contribute ? "on" : ""}`}
            id="ob-contribute-toggle"
            role="switch"
            aria-checked={draft.contribute}
            aria-label="Contribute public posts to the OpenEden Library"
            onClick={() => updateDraft({ contribute: !draft.contribute })}
          >
            <span className="knob" />
          </button>
        </div>

        <div className="ob-summary" id="ob-summary">
          <div className="ob-sum-row">
            <span>Platforms</span>
            <b>{onNames.length ? `${onNames.join(", ")} · via Apify` : "None selected"}</b>
          </div>
          <div className="ob-sum-row">
            <span>Creators</span>
            <b>
              {selectedCount} on X
              {libraryCount > 0 ? ` + ${libraryCount} from OpenEden Library` : ""}
              {onNames.length > 1 ? " · other platforms ready" : ""}
            </b>
          </div>
          <div className="ob-sum-row">
            <span>Apify key</span>
            <b>{keyLabel}</b>
          </div>
          <div className="ob-sum-row">
            <span>Schedule</span>
            <b>
              {draft.time} {shortTz} daily · up to {draft.maxPosts} posts per creator
            </b>
          </div>
          <div className="ob-sum-row">
            <span>Monthly cap</span>
            <b>${Number(draft.budget).toFixed(2)} · stop at cap</b>
          </div>
          <div className="ob-sum-row">
            <span>Shared library</span>
            <b>{draft.contribute ? "Contributing public posts" : "Off"}</b>
          </div>
        </div>

        <div className="ob-help" style={{ marginTop: 2 }}>
          First X run: up to {fmtInt(firstRunPosts)} posts, about ${firstRunCost} at $0.30 per 1,000
          + $0.006 start. Later runs only fetch new posts. Demo estimate, not a bill.
        </div>

        {finishError ? (
          <div className="validation" id="ob-finish-error" role="alert">
            <ScrapingIcon name="alert" size={14} /> {finishError}
          </div>
        ) : null}
      </div>
    );
  }

  function renderStep4Footer() {
    return (
      <>
        <div className="foot-left">
          <button
            type="button"
            className="ob-btn ghost"
            id="ob-back"
            onClick={() => void handleBack()}
            disabled={finishing || stepBusy}
          >
            Back
          </button>
        </div>
        <div className="foot-left">
          <button
            type="button"
            className="ob-btn primary"
            id="ob-finish"
            onClick={() => void handleFinish()}
            disabled={finishing || stepBusy}
          >
            {finishing ? (
              <>
                <ScrapingIcon name="spinner" size={15} className="rd-spin" /> Starting…
              </>
            ) : (
              <>
                <ScrapingIcon name="zap" size={15} /> Start first scrape
              </>
            )}
          </button>
        </div>
      </>
    );
  }

  return (
    <div className="onboard" id="onboarding">
      <div className="ob-top">
        <div className="ob-brand">
          <span className="sb-brand-mark">
            <BrandMark size={16} />
          </span>
          <span className="ob-brand-name">OpenEden</span>
          <span className="ob-brand-tag">Open source · self-hosted</span>
        </div>
        <div className="ob-top-right">
          <span>
            Already set up?{" "}
            <button
              type="button"
              className="ob-skip"
              id="ob-skip-all"
              onClick={() => void handleSkipAll()}
              disabled={skipping || finishing}
              style={{ display: "inline", padding: "4px 6px", color: "#a9c8f3" }}
            >
              {skipping ? "Skipping…" : "Skip to app"}
            </button>
          </span>
        </div>
      </div>

      <div className="ob-wrap">
        <div className="ob-left">
          <div className="ob-eyebrow">
            Step {draft.step} of 4 · {stepDef.label}
          </div>
          <h1 className="ob-title">{stepDef.title}</h1>
          <p className="ob-sub">{stepDef.subtitle}</p>
          <div className="ob-steps" id="ob-steps">
            {ONBOARDING_STEPS.map((step, index) => {
              const number = index + 1;
              const cls =
                number === draft.step ? "active" : number < draft.step ? "done" : "";
              return (
                <div className={`ob-step ${cls}`} key={step.label}>
                  <span className="ob-step-num">
                    {number < draft.step ? <ScrapingIcon name="check" size={12} /> : number}
                  </span>
                  {step.label}
                </div>
              );
            })}
          </div>
          <div className="ob-points">
            {ONBOARDING_POINTS.map(([title, text]) => (
              <div className="ob-point" key={title}>
                <ScrapingIcon name="check" size={14} />
                <div>
                  <b>{title}</b> {text}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="ob-card" id="ob-card">
          <div className="ob-card-head">
            <div className="ob-card-kicker">{stepDef.label}</div>
            <h2 className="ob-card-title">{stepDef.cardTitle}</h2>
            <p className="ob-card-sub">{stepDef.cardSubtitle}</p>
          </div>
          {draft.step === 1 ? renderStep1() : null}
          {draft.step === 2 ? renderStep2() : null}
          {draft.step === 3 ? renderStep3() : null}
          {draft.step >= 4 ? renderStep4() : null}
          {saveError ? (
            <div
              className="validation"
              id="ob-save-error"
              role="alert"
              style={{ marginTop: 12 }}
            >
              <ScrapingIcon name="alert" size={13} /> {saveError}
            </div>
          ) : null}
          <div className="ob-card-foot">
            {draft.step === 1 ? renderStep1Footer() : null}
            {draft.step === 2 ? renderStep2Footer() : null}
            {draft.step === 3 ? renderStep3Footer() : null}
            {draft.step >= 4 ? renderStep4Footer() : null}
          </div>
        </div>
      </div>

      {libraryOpen ? (
        <LibraryModal
          open={libraryOpen}
          selectedIds={draft.libraryAdded}
          onToggle={handleLibraryToggle}
          onRegister={handleRegisterLibrary}
          onClose={() => setLibraryOpen(false)}
          onDone={handleLibraryDone}
        />
      ) : null}
      <Toast message={toast} />
    </div>
  );
}
