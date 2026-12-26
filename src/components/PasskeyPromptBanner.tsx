"use client";

import { useEffect, useState } from "react";
import { Button, Icon } from "@/components/ui";
import { addPasskeyRequest } from "@/lib/auth-client";
import { describeAuthError } from "@/lib/auth-errors";

interface PasskeyItem {
  id: string;
  name?: string | null;
  credentialID?: string;
  createdAt?: string;
  aaguid?: string | null;
  deviceType?: string;
  backedUp?: boolean;
}

export function PasskeyPromptBanner({ userEmail }: { userEmail: string }) {
  const storageKey = `openeden-passkey-prompt-dismissed:${userEmail.toLowerCase()}`;
  const [visible, setVisible] = useState(false);
  const [added, setAdded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function check() {
      try {
        if (localStorage.getItem(storageKey) === "1") return;
        if (typeof window === "undefined" || !("PublicKeyCredential" in window)) return;
        const res = await fetch("/api/auth/passkey/list-user-passkeys", {
          headers: { Accept: "application/json" },
        });
        if (!res.ok) return;
        const list = (await res.json()) as PasskeyItem[];
        if (!cancelled && Array.isArray(list) && list.length === 0) setVisible(true);
      } catch {
        // ignore banner load failures
      }
    }
    void check();
    return () => {
      cancelled = true;
    };
  }, [storageKey]);

  function dismiss() {
    try {
      localStorage.setItem(storageKey, "1");
    } catch {
      // ignore storage failures
    }
    setVisible(false);
  }

  async function handleAdd() {
    setAdding(true);
    setError(null);
    try {
      const result = await addPasskeyRequest("This device");
      if (result.error) {
        const info = result.error as { code?: string; message?: string };
        const code = info.code;
        if (code === "REGISTRATION_CANCELLED" || code === "AUTH_CANCELLED") {
          setError("Passkey prompt was cancelled.");
        } else if (code === "SESSION_NOT_FRESH") {
          setError("Please sign in again to add a passkey.");
        } else if (code === "PREVIOUSLY_REGISTERED") {
          setError("This device already has a passkey for OpenEden.");
          dismiss();
        } else {
          setError(
            describeAuthError(code, info.message) ??
              "Could not add a passkey. Try again or use Settings → Account.",
          );
        }
        return;
      }
      setAdded(true);
    } catch {
      setError("Could not add a passkey. Try again from Settings → Account.");
    } finally {
      setAdding(false);
    }
  }

  if (!visible) return null;

  return (
    <div className="passkey-banner" role="region" aria-label="Passkey suggestion">
      <span className="passkey-banner-icon">
        <Icon name="key" size={16} />
      </span>
      <div className="passkey-banner-copy">
        {added ? (
          <>
            <b>Passkey added</b>
            <span>You can now sign in with Touch ID, Face ID or Windows Hello next time.</span>
          </>
        ) : (
          <>
            <b>Sign in faster with a passkey</b>
            <span>
              Add a passkey to this account and use Touch ID, Face ID or Windows Hello next time.
            </span>
          </>
        )}
        {error ? <span className="passkey-banner-error">{error}</span> : null}
      </div>
      <div className="passkey-banner-actions">
        {!added ? (
          <Button size="sm" type="button" onClick={() => void handleAdd()} disabled={adding}>
            {adding ? "Waiting for Touch ID…" : "Add passkey"}
          </Button>
        ) : null}
        <button
          type="button"
          className="passkey-banner-dismiss"
          aria-label="Dismiss passkey suggestion"
          onClick={dismiss}
        >
          <Icon name="x" size={14} />
        </button>
      </div>
    </div>
  );
}
