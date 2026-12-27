"use client";

import { useEffect, useMemo, useState } from "react";
import {
  TAG_COLORS,
  TAG_COLOR_LABELS,
  deterministicTagColor,
  normalizeTagSlug,
  tagColorClass,
  type TagColor,
  type TagSource,
  type TagView,
} from "@/lib/tags";
import { TAG_STARTER_PRESETS } from "@/lib/tags/presets";
import { CardHead } from "./CardHead";
import { SettingsIcon } from "./icons";

interface TagsCardProps {
  initialTags: TagView[];
  notify: (message: string, tone?: "ok" | "error") => void;
}

const SOURCE_TABS: Array<{ key: "all" | TagSource; label: string }> = [
  { key: "all", label: "All" },
  { key: "user", label: "User" },
  { key: "ai", label: "AI" },
];

function sortTags(tags: TagView[]): TagView[] {
  return [...tags].sort((a, b) => {
    if (a.source !== b.source) return a.source === "user" ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}

function ColorSwatches({
  value,
  onPick,
  ariaLabel,
}: {
  value?: TagColor | null;
  onPick: (color: TagColor) => void;
  ariaLabel: string;
}) {
  return (
    <div className="tag-palette" role="group" aria-label={ariaLabel}>
      {TAG_COLORS.map((color) => (
        <button
          key={color}
          type="button"
          className={`tag-swatch tag-swatch-${color} ${value === color ? "active" : ""}`.trim()}
          aria-label={TAG_COLOR_LABELS[color]}
          aria-pressed={value === color}
          title={TAG_COLOR_LABELS[color]}
          onClick={() => onPick(color)}
        />
      ))}
    </div>
  );
}

function TagManagerRow({
  tag,
  allTags,
  notify,
  onChanged,
}: {
  tag: TagView;
  allTags: TagView[];
  notify: (message: string, tone?: "ok" | "error") => void;
  onChanged: () => Promise<void>;
}) {
  const [nameDraft, setNameDraft] = useState(tag.name);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => setNameDraft(tag.name), [tag.name]);

  const mergeTargets = useMemo(
    () => allTags.filter((item) => item.id !== tag.id && item.source === tag.source),
    [allTags, tag.id, tag.source],
  );

  async function commitName() {
    const nextName = nameDraft.trim();
    if (!nextName || nextName === tag.name) {
      setNameDraft(tag.name);
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/tags", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: tag.id, name: nextName }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Could not rename tag.");
      notify(`Renamed tag to “${nextName}”`);
      await onChanged();
    } catch (error) {
      setNameDraft(tag.name);
      notify(error instanceof Error && error.message ? error.message : "Could not rename tag.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function pickColor(color: TagColor) {
    setPaletteOpen(false);
    if (color === tag.color) return;
    setBusy(true);
    try {
      const response = await fetch("/api/tags", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: tag.id, color }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Could not recolor tag.");
      notify(`${tag.name} recolored to ${TAG_COLOR_LABELS[color].toLowerCase()}`);
      await onChanged();
    } catch (error) {
      notify(error instanceof Error && error.message ? error.message : "Could not recolor tag.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function merge() {
    if (!mergeTargetId) {
      notify("Choose a tag to merge into.", "error");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/tags/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceIds: [tag.id], targetId: mergeTargetId }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        tag?: { name?: string };
      };
      if (!response.ok) throw new Error(data.error ?? "Could not merge tags.");
      notify(`Merged “${tag.name}” into “${data.tag?.name ?? "tag"}”`);
      setMergeOpen(false);
      setMergeTargetId("");
      await onChanged();
    } catch (error) {
      notify(error instanceof Error && error.message ? error.message : "Could not merge tags.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      const response = await fetch(`/api/tags?id=${encodeURIComponent(tag.id)}`, {
        method: "DELETE",
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Could not delete tag.");
      notify(`Deleted tag “${tag.name}”`);
      await onChanged();
    } catch (error) {
      notify(error instanceof Error && error.message ? error.message : "Could not delete tag.", "error");
    } finally {
      setBusy(false);
      setConfirmDelete(false);
    }
  }

  return (
    <div className="tag-manager-row" data-tag-id={tag.id}>
      <div className="tag-manager-main">
        <div className="tag-manager-color-wrap">
          <button
            type="button"
            className={`tag-color-btn tag-swatch tag-swatch-${tag.color}`}
            aria-label={`Change color for ${tag.name}`}
            aria-expanded={paletteOpen}
            title="Change color"
            disabled={busy}
            onClick={() => setPaletteOpen((open) => !open)}
          />
          {paletteOpen ? (
            <div className="tag-palette-pop">
              <ColorSwatches
                value={tag.color}
                onPick={(color) => void pickColor(color)}
                ariaLabel={`Colors for ${tag.name}`}
              />
            </div>
          ) : null}
        </div>
        <div className="tag-manager-name">
          <input
            className="input tag-name-input"
            aria-label={`Rename ${tag.name}`}
            value={nameDraft}
            maxLength={80}
            disabled={busy}
            onChange={(event) => setNameDraft(event.target.value)}
            onBlur={() => void commitName()}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                (event.target as HTMLInputElement).blur();
              }
              if (event.key === "Escape") setNameDraft(tag.name);
            }}
          />
          {tag.source === "ai" ? <span className="tag-ai-badge">AI</span> : null}
        </div>
        <div className="tag-manager-usage">
          <span className="pill gray">{tag.creatorCount} creators</span>
          <span className="pill gray">{tag.postCount} posts</span>
        </div>
        <div className="tag-manager-actions">
          <button
            type="button"
            className="btn xs"
            disabled={busy || mergeTargets.length === 0}
            title={
              mergeTargets.length === 0
                ? "No other tag in this namespace to merge into"
                : "Merge duplicate tag"
            }
            onClick={() => {
              setMergeOpen((open) => !open);
              setConfirmDelete(false);
            }}
          >
            Merge
          </button>
          <button
            type="button"
            className="btn xs danger"
            disabled={busy}
            onClick={() => setConfirmDelete((open) => !open)}
          >
            Delete
          </button>
        </div>
      </div>

      {mergeOpen ? (
        <div className="tag-manager-expand">
          <label htmlFor={`merge-target-${tag.id}`}>Merge “{tag.name}” into</label>
          <select
            id={`merge-target-${tag.id}`}
            className="input"
            value={mergeTargetId}
            onChange={(event) => setMergeTargetId(event.target.value)}
            disabled={busy}
          >
            <option value="">Choose target tag…</option>
            {mergeTargets.map((target) => (
              <option key={target.id} value={target.id}>
                {target.name} ({target.creatorCount} creators · {target.postCount} posts)
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn xs primary"
            disabled={busy || !mergeTargetId}
            onClick={() => void merge()}
          >
            {busy ? "Merging…" : "Merge tags"}
          </button>
          <button type="button" className="btn xs" onClick={() => setMergeOpen(false)} disabled={busy}>
            Cancel
          </button>
        </div>
      ) : null}

      {confirmDelete ? (
        <div className="tag-manager-expand tag-manager-danger">
          <span>
            Delete “{tag.name}”? It will be removed from {tag.creatorCount} creators and{" "}
            {tag.postCount} posts.
          </span>
          <button
            type="button"
            className="btn xs danger"
            disabled={busy}
            onClick={() => void remove()}
          >
            {busy ? "Deleting…" : "Delete tag"}
          </button>
          <button
            type="button"
            className="btn xs"
            disabled={busy}
            onClick={() => setConfirmDelete(false)}
          >
            Cancel
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function TagsCard({ initialTags, notify }: TagsCardProps) {
  const [tags, setTags] = useState<TagView[]>(() => sortTags(initialTags));
  const [sourceTab, setSourceTab] = useState<"all" | TagSource>("all");
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState<TagColor | "auto">("auto");
  const [creating, setCreating] = useState(false);
  const [presetBusy, setPresetBusy] = useState<string | null>(null);

  useEffect(() => {
    setTags(sortTags(initialTags));
  }, [initialTags]);

  async function reload() {
    try {
      const response = await fetch("/api/tags", { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as { tags?: TagView[] };
      if (response.ok && Array.isArray(data.tags)) setTags(sortTags(data.tags));
    } catch {
      // Keep the optimistic local state when refreshing fails.
    }
  }

  const visibleTags = useMemo(
    () => (sourceTab === "all" ? tags : tags.filter((tag) => tag.source === sourceTab)),
    [tags, sourceTab],
  );

  const previewColor =
    newColor === "auto" ? deterministicTagColor(normalizeTagSlug(newName || "tag")) : newColor;

  async function createTagByName(name: string, color?: TagColor) {
    const response = await fetch("/api/tags", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, ...(color ? { color } : {}) }),
    });
    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
      tag?: TagView;
      created?: boolean;
    };
    if (!response.ok || !data.tag) {
      throw new Error(data.error ?? "Could not create tag.");
    }
    return { tag: data.tag, created: Boolean(data.created) };
  }

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    const name = newName.trim();
    if (!name || creating) return;
    setCreating(true);
    try {
      const result = await createTagByName(name, newColor === "auto" ? undefined : newColor);
      setNewName("");
      setNewColor("auto");
      notify(result.created ? `Created tag “${result.tag.name}”` : `Tag “${result.tag.name}” already exists`);
      await reload();
    } catch (error) {
      notify(error instanceof Error && error.message ? error.message : "Could not create tag.", "error");
    } finally {
      setCreating(false);
    }
  }

  async function addPreset(name: string) {
    if (presetBusy) return;
    setPresetBusy(name);
    try {
      const existing = tags.some((tag) => tag.name.toLowerCase() === name.toLowerCase());
      if (existing) {
        notify(`“${name}” is already in your tags`);
        return;
      }
      const result = await createTagByName(name);
      notify(`Added starter tag “${result.tag.name}”`);
      await reload();
    } catch (error) {
      notify(error instanceof Error && error.message ? error.message : "Could not add preset.", "error");
    } finally {
      setPresetBusy(null);
    }
  }

  async function addAllPresets() {
    if (presetBusy) return;
    setPresetBusy("__all__");
    try {
      const existing = new Set(tags.map((tag) => tag.name.toLowerCase()));
      const missing = TAG_STARTER_PRESETS.filter(
        (preset) => !existing.has(preset.name.toLowerCase()),
      );
      for (const preset of missing) {
        await createTagByName(preset.name, preset.color as TagColor | undefined);
      }
      notify(
        missing.length === 0
          ? "Starter presets are already in your tags"
          : `Added ${missing.length} starter tag${missing.length === 1 ? "" : "s"}`,
      );
      await reload();
    } catch (error) {
      notify(error instanceof Error && error.message ? error.message : "Could not add presets.", "error");
    } finally {
      setPresetBusy(null);
    }
  }

  return (
    <section className="settings-card" id="set-tags">
      <CardHead
        icon="tag"
        title="Tags"
        aside={<span className="pill gray">{tags.length} tags</span>}
      />
      <p className="sc-sub">
        Tags are flexible, workspace-scoped labels for creators and individual posts. Create as
        many as you like, pick from ten semantic colors, merge duplicates, or remove them.
      </p>

      <form className="tag-create-form" onSubmit={(event) => void handleCreate(event)}>
        <div className="tag-create-main">
          <input
            className="input"
            id="tags-new-name"
            aria-label="New tag name"
            placeholder="New tag name… e.g. Great Hook"
            value={newName}
            maxLength={80}
            onChange={(event) => setNewName(event.target.value)}
          />
          <span
            className={`tag-preview type-tag ${tagColorClass(previewColor)}`}
            aria-hidden="true"
          >
            {newName.trim() || "Preview"}
          </span>
          <button
            type="submit"
            className="btn sm primary"
            id="tags-add-btn"
            disabled={!newName.trim() || creating}
          >
            <SettingsIcon name="plus" size={13} />
            {creating ? "Adding…" : "Add tag"}
          </button>
        </div>
        <div className="tag-create-color">
          <span className="tag-create-label">Color</span>
          <button
            type="button"
            className={`tag-auto-swatch ${newColor === "auto" ? "active" : ""}`.trim()}
            aria-pressed={newColor === "auto"}
            title="Pick a deterministic color automatically"
            onClick={() => setNewColor("auto")}
          >
            Auto
          </button>
          <ColorSwatches
            value={newColor === "auto" ? null : newColor}
            onPick={setNewColor}
            ariaLabel="New tag color"
          />
        </div>
      </form>

      <div className="tag-presets">
        <div className="tag-presets-head">
          <div>
            <h3>Starter presets</h3>
            <p>
              Optional one-click ideas across different niches. Skip them if you prefer your own tags.
            </p>
          </div>
          <button
            type="button"
            className="btn xs"
            id="tags-add-presets"
            disabled={presetBusy !== null}
            onClick={() => void addAllPresets()}
          >
            {presetBusy === "__all__" ? "Adding…" : "Add all presets"}
          </button>
        </div>
        <div className="tag-preset-chips">
          {TAG_STARTER_PRESETS.map((preset) => {
            const added = tags.some((tag) => tag.name.toLowerCase() === preset.name.toLowerCase());
            return (
              <button
                key={preset.name}
                type="button"
                className={`tag-preset-chip ${added ? "added" : ""}`.trim()}
                disabled={presetBusy !== null || added}
                onClick={() => void addPreset(preset.name)}
              >
                <span
                  className={`tag-dot tag-dot-${preset.color ?? deterministicTagColor(preset.name)}`}
                />
                {preset.name}
                {added ? <SettingsIcon name="check" size={12} /> : <SettingsIcon name="plus" size={12} />}
              </button>
            );
          })}
        </div>
      </div>

      <div className="tag-manager-tabs" role="group" aria-label="Filter tags by source">
        {SOURCE_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={`tag-manager-tab ${sourceTab === tab.key ? "active" : ""}`.trim()}
            aria-pressed={sourceTab === tab.key}
            onClick={() => setSourceTab(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {visibleTags.length === 0 ? (
        <div className="tag-manager-empty">
          No tags yet — create one above or pick a starter preset.
        </div>
      ) : (
        <div className="tag-manager-list" id="tags-list">
          {visibleTags.map((tag) => (
            <TagManagerRow
              key={`${tag.id}:${tag.name}:${tag.color}:${tag.creatorCount}:${tag.postCount}`}
              tag={tag}
              allTags={tags}
              notify={notify}
              onChanged={reload}
            />
          ))}
        </div>
      )}
    </section>
  );
}
