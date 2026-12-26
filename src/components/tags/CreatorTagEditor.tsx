"use client";

import { useEffect, useMemo, useState } from "react";
import type { TagSelection, TagSummary, TagView } from "@/lib/tags";
import { CreatorIcon } from "@/components/creators/icons";
import {
  TagChip,
  TagPicker,
  tagSelectionsFromTags,
  tagsPayloadFromSelections,
} from "./TagPicker";

interface CreatorTagEditorProps {
  creatorHandle: string;
  creatorTags: TagSummary[];
  options?: TagView[];
  variant?: "inline" | "profile";
  onTagsChange?: (tags: TagSummary[]) => void;
  onError?: (message: string) => void;
}

export function CreatorTagEditor({
  creatorHandle,
  creatorTags,
  options,
  variant = "inline",
  onTagsChange,
  onError,
}: CreatorTagEditorProps) {
  const [tags, setTags] = useState<TagSummary[]>(creatorTags);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [knownTags, setKnownTags] = useState<TagSummary[]>(() => options ?? []);

  useEffect(() => {
    setTags(creatorTags);
  }, [creatorTags]);

  useEffect(() => {
    if (options) setKnownTags(options);
  }, [options]);

  const userTags = useMemo(
    () => tags.filter((tag) => tag.source === "user"),
    [tags],
  );
  const aiTags = useMemo(() => tags.filter((tag) => tag.source === "ai"), [tags]);
  const selections = useMemo(() => tagSelectionsFromTags(tags, ["user"]), [tags]);

  async function saveSelections(next: TagSelection[]) {
    if (saving) return;
    const previous = tags;
    const payload = tagsPayloadFromSelections(next);
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/creators/${encodeURIComponent(creatorHandle)}/tags`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        tags?: TagSummary[];
      };
      if (!response.ok || !Array.isArray(data.tags)) {
        throw new Error(data.error ?? "Could not update tags.");
      }
      setTags(data.tags);
      setKnownTags((current) => {
        const seen = new Set(current.map((tag) => tag.id));
        const merged = [...current];
        for (const tag of data.tags ?? []) {
          if (!seen.has(tag.id)) {
            seen.add(tag.id);
            merged.push(tag);
          }
        }
        return merged;
      });
      onTagsChange?.(data.tags);
    } catch (saveError) {
      setTags(previous);
      const message =
        saveError instanceof Error && saveError.message
          ? saveError.message
          : "Could not update tags.";
      setError(message);
      onError?.(message);
    } finally {
      setSaving(false);
    }
  }

  const mergeOptions = useMemo(() => {
    const seen = new Set<string>();
    const merged: TagSummary[] = [];
    for (const tag of [...(options ?? []), ...knownTags]) {
      if (seen.has(tag.id)) continue;
      seen.add(tag.id);
      merged.push(tag);
    }
    return merged;
  }, [options, knownTags]);

  if (!editing) {
    return (
      <div className={`creator-tag-editor ${variant}`.trim()}>
        <div className="creator-tag-chips">
          {tags.map((tag) => (
            <TagChip key={tag.id} tag={tag} readOnly />
          ))}
          <button
            type="button"
            className="tag-edit-btn"
            aria-label={`Edit tags for @${creatorHandle}`}
            title="Edit tags"
            onClick={() => setEditing(true)}
          >
            <CreatorIcon name="plus" size={12} />
            {tags.length === 0 ? "Add tags" : "Edit"}
          </button>
        </div>
        {error ? (
          <div className="tag-editor-error" role="alert">
            {error}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className={`creator-tag-editor editing ${variant}`.trim()}>
      <div className="creator-tag-chips">
        {aiTags.map((tag) => (
          <TagChip key={tag.id} tag={tag} readOnly />
        ))}
        <TagPicker
          value={selections}
          options={options ? mergeOptions : undefined}
          onChange={(next) => void saveSelections(next)}
          disabled={saving}
          placeholder="Add or create a tag…"
          ariaLabel={`Tags for @${creatorHandle}`}
          compact
        />
        <button
          type="button"
          className="btn xs"
          onClick={() => {
            setEditing(false);
            setError(null);
          }}
          disabled={saving}
        >
          {saving ? "Saving…" : "Done"}
        </button>
      </div>
      {userTags.length === 0 ? (
        <div className="tag-editor-hint">Tags are optional — leave empty if none fit.</div>
      ) : null}
      {error ? (
        <div className="tag-editor-error" role="alert">
          {error}
        </div>
      ) : null}
    </div>
  );
}
