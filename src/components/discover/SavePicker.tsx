"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { DiscoverListOption } from "@/lib/discover/types";
import {
  addListItem,
  apiErrorMessage,
  createPostsList,
  defaultSavedListOption,
  fetchLists,
  postTargetLists,
  removeListItem,
} from "@/lib/discover/client-api";
import { DIcon } from "@/components/discover/icons";

interface SavePickerProps {
  postId: string;
  saved: boolean;
  savedCount: number;
  savedBusy: boolean;
  onToggleSaved: (postId: string, nextSaved: boolean) => Promise<boolean>;
  onToast: (message: string) => void;
}

export function SavePicker({
  postId,
  saved,
  savedCount,
  savedBusy,
  onToggleSaved,
  onToast,
}: SavePickerProps) {
  const [lists, setLists] = useState<DiscoverListOption[] | null>(null);
  const [loadingLists, setLoadingLists] = useState(true);
  const [listsError, setListsError] = useState<string | null>(null);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [membership, setMembership] = useState<Set<string>>(new Set());
  const [pendingLists, setPendingLists] = useState<Set<string>>(new Set());
  const [savedBusyLocal, setSavedBusyLocal] = useState(false);
  const [newListName, setNewListName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const loadLists = useCallback(async () => {
    setLoadingLists(true);
    setListsError(null);
    try {
      setLists(await fetchLists());
    } catch (error) {
      setLists([]);
      setListsError(apiErrorMessage(error));
    } finally {
      setLoadingLists(false);
    }
  }, []);

  useEffect(() => {
    void loadLists();
  }, [loadLists]);

  const targetLists = useMemo(() => {
    const fromApi = postTargetLists(lists ?? []);
    const hasSaved = fromApi.some((list) => list.id === "saved");
    return hasSaved ? fromApi : [defaultSavedListOption(savedCount), ...fromApi];
  }, [lists, savedCount]);

  const savedList = targetLists.find((list) => list.id === "saved") ?? defaultSavedListOption(savedCount);
  const customLists = targetLists.filter((list) => list.id !== "saved");

  async function handleSavedToggle() {
    if (savedBusy || savedBusyLocal) return;
    setSavedBusyLocal(true);
    setPickerError(null);
    try {
      await onToggleSaved(postId, !saved);
    } finally {
      setSavedBusyLocal(false);
    }
  }

  async function handleListToggle(list: DiscoverListOption, nextChecked: boolean) {
    if (pendingLists.has(list.id)) return;
    setPickerError(null);
    setPendingLists((prev) => new Set(prev).add(list.id));
    try {
      if (nextChecked) {
        await addListItem(list.id, postId);
      } else {
        await removeListItem(list.id, postId);
      }
      setMembership((prev) => {
        const next = new Set(prev);
        if (nextChecked) next.add(list.id);
        else next.delete(list.id);
        return next;
      });
      setLists((prev) =>
        prev
          ? prev.map((item) =>
              item.id === list.id
                ? { ...item, postCount: Math.max(0, item.postCount + (nextChecked ? 1 : -1)) }
                : item,
            )
          : prev,
      );
      onToast(nextChecked ? `Saved to ${list.name}` : `Removed from ${list.name}`);
    } catch (error) {
      setPickerError(apiErrorMessage(error));
    } finally {
      setPendingLists((prev) => {
        const next = new Set(prev);
        next.delete(list.id);
        return next;
      });
    }
  }

  async function handleCreateList() {
    if (creating) return;
    const name = newListName.trim();
    if (!name) {
      setCreateError("Type a list name first.");
      return;
    }
    setCreating(true);
    setCreateError(null);
    setPickerError(null);
    try {
      const created = await createPostsList(name);
      setLists((prev) => [...(prev ?? []), created]);
      try {
        await addListItem(created.id, postId);
        setMembership((prev) => new Set(prev).add(created.id));
        setLists((prev) =>
          prev
            ? prev.map((item) =>
                item.id === created.id ? { ...item, postCount: item.postCount + 1 } : item,
              )
            : prev,
        );
        setNewListName("");
        onToast(`Created list “${name}” and added post`);
      } catch (addError) {
        setPickerError(
          `Created “${name}”, but adding the post failed: ${apiErrorMessage(addError)}`,
        );
        onToast(`List “${name}” created`);
      }
    } catch (error) {
      setCreateError(apiErrorMessage(error));
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="save-picker" id="save-picker">
      <div className="pd-side-title" style={{ marginTop: 0 }}>
        Save to list
      </div>

      <label className="save-list-row">
        <input
          type="checkbox"
          data-list="saved"
          checked={saved}
          disabled={savedBusy || savedBusyLocal}
          onChange={() => void handleSavedToggle()}
        />
        <span>
          {savedList.name}
          {savedList.builtin ? " (built in)" : ""}
        </span>
        <span className="slr-count">{savedCount}</span>
      </label>

      {loadingLists ? (
        <div className="save-picker-note" id="save-picker-loading">
          <DIcon name="loader" size={13} className="discover-spin" /> Loading your lists…
        </div>
      ) : null}

      {listsError ? (
        <div className="save-picker-error" role="alert">
          <span>{listsError}</span>
          <button
            type="button"
            className="btn xs"
            onClick={() => void loadLists()}
            style={{ marginLeft: "auto" }}
          >
            Retry
          </button>
        </div>
      ) : null}

      {customLists.map((list) => {
        const checked = membership.has(list.id);
        const busy = pendingLists.has(list.id);
        return (
          <label className="save-list-row" key={list.id}>
            <input
              type="checkbox"
              data-list={list.id}
              checked={checked}
              disabled={busy}
              onChange={(event) => void handleListToggle(list, event.target.checked)}
            />
            <span>
              {list.name}
              {list.builtin ? " (built in)" : ""}
            </span>
            <span className="slr-count">{list.postCount}</span>
          </label>
        );
      })}

      {pickerError ? (
        <div className="save-picker-error" role="alert">
          <DIcon name="alert" size={13} />
          <span>{pickerError}</span>
        </div>
      ) : null}

      <div className="new-list-inline">
        <input
          id="picker-new-list"
          value={newListName}
          onChange={(event) => {
            setNewListName(event.target.value);
            if (createError) setCreateError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void handleCreateList();
            }
          }}
          placeholder="New list name…"
          aria-label="New list name"
          maxLength={80}
          disabled={creating}
        />
        <button
          type="button"
          className="btn xs"
          onClick={() => void handleCreateList()}
          disabled={creating || !newListName.trim()}
        >
          {creating ? "Creating…" : "Create & add"}
        </button>
      </div>
      {createError ? (
        <div className="save-picker-error" role="alert">
          <DIcon name="alert" size={13} />
          <span>{createError}</span>
        </div>
      ) : null}
    </div>
  );
}
