"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Icon, Input } from "@/components/ui";
import { addPasskeyRequest } from "@/lib/auth-client";

interface PasskeyItem {
  id: string;
  name?: string | null;
  createdAt?: string;
  aaguid?: string | null;
  deviceType?: string;
  backedUp?: boolean;
}

function addErrorMessage(code: string | undefined, message: string | undefined): string {
  switch ((code ?? "").toUpperCase()) {
    case "REGISTRATION_CANCELLED":
    case "AUTH_CANCELLED":
      return "Passkey prompt was cancelled.";
    case "PREVIOUSLY_REGISTERED":
      return "This device already has a passkey for OpenEden.";
    case "SESSION_NOT_FRESH":
      return "Please sign in again before adding a passkey.";
    case "YOU_ARE_NOT_ALLOWED_TO_REGISTER_THIS_PASSKEY":
      return "You aren't allowed to add this passkey.";
    default:
      return message?.trim() || "Could not add a passkey. Try again.";
  }
}

function formatCreatedAt(value: string | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function PasskeyManager({
  notify,
}: {
  notify: (message: string, tone?: "ok" | "error") => void;
}) {
  const [passkeys, setPasskeys] = useState<PasskeyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [savingRename, setSavingRename] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadPasskeys = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/passkey/list-user-passkeys", {
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (!res.ok) {
        setLoadError(
          res.status === 401
            ? "Sign in again to manage passkeys."
            : "Could not load passkeys right now.",
        );
        return;
      }
      const list = (await res.json()) as PasskeyItem[];
      setPasskeys(Array.isArray(list) ? list : []);
      setLoadError(null);
    } catch {
      setLoadError("Could not load passkeys right now.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPasskeys();
  }, [loadPasskeys]);

  async function handleAdd(event: React.FormEvent) {
    event.preventDefault();
    if (adding) return;
    setAdding(true);
    try {
      const result = await addPasskeyRequest(newName.trim() || "This device");
      if (result.error) {
        const info = result.error as { code?: string; message?: string };
        const message = addErrorMessage(info.code, info.message);
        notify(message, "error");
        return;
      }
      setNewName("");
      await loadPasskeys();
      notify("Passkey added");
    } catch {
      notify("Could not add a passkey. Check HTTPS/localhost and try again.", "error");
    } finally {
      setAdding(false);
    }
  }

  function startRename(item: PasskeyItem) {
    setEditingId(item.id);
    setEditName(item.name ?? "Passkey");
  }

  async function handleRename(id: string) {
    const name = editName.trim();
    if (!name) {
      notify("Passkey name can't be empty.", "error");
      return;
    }
    setSavingRename(true);
    try {
      const res = await fetch("/api/auth/passkey/update-passkey", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, name }),
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
      if (!res.ok) {
        notify(body.message?.trim() || "Could not rename the passkey.", "error");
        return;
      }
      setEditingId(null);
      setEditName("");
      await loadPasskeys();
      notify("Passkey renamed");
    } catch {
      notify("Could not reach the server to rename the passkey.", "error");
    } finally {
      setSavingRename(false);
    }
  }

  async function handleDelete(item: PasskeyItem) {
    const label = item.name?.trim() || "this passkey";
    if (typeof window !== "undefined" && !window.confirm(`Remove ${label}? You won't be able to use it to sign in anymore.`)) {
      return;
    }
    setDeletingId(item.id);
    try {
      const res = await fetch("/api/auth/passkey/delete-passkey", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id }),
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) {
        notify(body.message?.trim() || "Could not remove the passkey.", "error");
        return;
      }
      await loadPasskeys();
      notify("Passkey removed");
    } catch {
      notify("Could not reach the server to remove the passkey.", "error");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="passkey-manager">
      <form onSubmit={(event) => void handleAdd(event)} className="passkey-add-row">
        <Input
          aria-label="New passkey name"
          placeholder="Passkey name (e.g. MacBook Touch ID)"
          maxLength={60}
          value={newName}
          onChange={(event) => setNewName(event.target.value)}
        />
        <Button type="submit" size="sm" disabled={adding}>
          <Icon name="plus" size={13} />
          {adding ? "Waiting for Touch ID…" : "Add passkey"}
        </Button>
      </form>
      <div className="form-help">
        Touch ID, Face ID, Windows Hello and security keys are supported. Passkeys require HTTPS
        (or localhost).
      </div>
      {loading ? <div className="passkey-empty">Loading passkeys…</div> : null}
      {!loading && loadError ? (
        <div className="passkey-error" role="alert">
          {loadError}
        </div>
      ) : null}
      {!loading && !loadError && passkeys.length === 0 ? (
        <div className="passkey-empty">No passkeys yet. Add one to sign in without email codes.</div>
      ) : null}
      {!loading && !loadError && passkeys.length > 0 ? (
        <ul className="passkey-list">
          {passkeys.map((item) => {
            const created = formatCreatedAt(item.createdAt);
            const editing = editingId === item.id;
            return (
              <li key={item.id} className="passkey-row">
                <span className="passkey-row-icon">
                  <Icon name="key" size={14} />
                </span>
                <div className="passkey-row-info">
                  {editing ? (
                    <div className="passkey-rename-row">
                      <Input
                        aria-label="Passkey name"
                        value={editName}
                        maxLength={60}
                        onChange={(event) => setEditName(event.target.value)}
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={savingRename}
                        onClick={() => void handleRename(item.id)}
                      >
                        {savingRename ? "Saving…" : "Save"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setEditingId(null);
                          setEditName("");
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <>
                      <div className="passkey-row-name">{item.name?.trim() || "Passkey"}</div>
                      <div className="passkey-row-meta">
                        {[created, item.backedUp ? "Synced" : null, item.deviceType]
                          .filter(Boolean)
                          .join(" · ") || "Registered passkey"}
                      </div>
                    </>
                  )}
                </div>
                {!editing ? (
                  <div className="passkey-row-actions">
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Rename ${item.name ?? "passkey"}`}
                      title="Rename"
                      onClick={() => startRename(item)}
                    >
                      <Icon name="edit" size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Remove ${item.name ?? "passkey"}`}
                      title="Remove"
                      disabled={deletingId === item.id}
                      onClick={() => void handleDelete(item)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
