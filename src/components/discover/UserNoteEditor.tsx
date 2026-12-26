"use client";

import { useEffect, useRef, useState } from "react";
import {
  apiErrorMessage,
  updateListItemNote,
  updateSavedPostNote,
} from "@/lib/discover/client-api";

const MAX_NOTE_LENGTH = 2_000;

export function UserNoteEditor({
  postId,
  initialNote = null,
  variant = "saved",
  listId,
  idPrefix,
  compact = false,
  onSaved,
  onToast,
}: {
  postId: string;
  initialNote?: string | null;
  variant?: "saved" | "list";
  listId?: string;
  idPrefix?: string;
  compact?: boolean;
  onSaved?: (note: string | null) => void;
  onToast?: (message: string) => void;
}) {
  const baseId = idPrefix ?? `user-note-${postId}`;
  const [note, setNote] = useState(initialNote ?? "");
  const [lastSaved, setLastSaved] = useState(initialNote ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savingRef = useRef(false);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    setNote(initialNote ?? "");
    setLastSaved(initialNote ?? "");
    setError(null);
    setJustSaved(false);
  }, [postId, listId, initialNote]);

  useEffect(() => {
    return () => {
      if (savedTimer.current) clearTimeout(savedTimer.current);
    };
  }, []);

  const normalized = note.trim();
  const dirty = normalized !== lastSaved.trim();

  async function persist(nextValue: string) {
    if (savingRef.current) return;
    const value = nextValue.trim() ? nextValue.trim() : null;
    if ((value ?? "") === lastSaved.trim()) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const result =
        variant === "list" && listId
          ? await updateListItemNote(listId, postId, value)
          : await updateSavedPostNote(postId, value);
      const stored = result.userNote ?? null;
      setLastSaved(stored ?? "");
      setNote(stored ?? "");
      setJustSaved(true);
      onSaved?.(stored);
      onToast?.(stored ? "Note saved" : "Note cleared");
      if (savedTimer.current) clearTimeout(savedTimer.current);
      savedTimer.current = setTimeout(() => setJustSaved(false), 1800);
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div
      className={`user-note-editor ${compact ? "compact" : ""}`.trim()}
      id={`${baseId}-wrap`}
      onClick={(event) => event.stopPropagation()}
    >
      <label className="user-note-label" htmlFor={`${baseId}-input`}>
        Why I saved this
      </label>
      <textarea
        id={`${baseId}-input`}
        className="user-note-input"
        value={note}
        rows={compact ? 1 : 2}
        maxLength={MAX_NOTE_LENGTH}
        placeholder="Add a quick reminder for future you…"
        aria-label="Why I saved this"
        aria-invalid={error ? true : undefined}
        disabled={saving}
        onChange={(event) => {
          setNote(event.target.value);
          if (error) setError(null);
        }}
        onBlur={() => {
          if (dirty) void persist(note);
        }}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
            event.preventDefault();
            void persist(note);
          }
        }}
      />
      <div className="user-note-foot">
        <span className="user-note-count">
          {note.length}/{MAX_NOTE_LENGTH}
        </span>
        {error ? (
          <span className="user-note-error" role="alert" id={`${baseId}-error`}>
            {error}
          </span>
        ) : justSaved ? (
          <span className="user-note-saved" role="status">
            Saved
          </span>
        ) : null}
        <button
          type="button"
          className="btn xs"
          id={`${baseId}-save`}
          disabled={saving || !dirty}
          onClick={() => void persist(note)}
        >
          {saving ? "Saving…" : "Save note"}
        </button>
      </div>
    </div>
  );
}
