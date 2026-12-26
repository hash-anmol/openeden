"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  deterministicTagColor,
  normalizeTagSlug,
  tagColorClass,
  type TagSelection,
  type TagSource,
  type TagSummary,
} from "@/lib/tags";

export function selectionFromTag(tag: TagSummary): TagSelection {
  return {
    id: tag.id,
    name: tag.name,
    slug: tag.slug,
    color: tag.color,
    source: tag.source,
  };
}

export function tagSelectionsFromTags(tags: TagSummary[], sources: TagSource[] = ["user"]): TagSelection[] {
  return tags.filter((tag) => sources.includes(tag.source)).map(selectionFromTag);
}

export function tagsPayloadFromSelections(selections: TagSelection[]): {
  tagIds: string[];
  tagNames: string[];
} {
  const tagIds: string[] = [];
  const tagNames: string[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  for (const selection of selections) {
    const name = selection.name.trim();
    if (!name) continue;
    if (selection.id) {
      if (seenIds.has(selection.id)) continue;
      seenIds.add(selection.id);
      tagIds.push(selection.id);
    } else {
      const key = name.toLowerCase();
      if (seenNames.has(key)) continue;
      seenNames.add(key);
      tagNames.push(name);
    }
  }
  return { tagIds, tagNames };
}

function selectionColor(selection: TagSelection): string {
  if (selection.color) return selection.color;
  return deterministicTagColor(selection.slug ?? normalizeTagSlug(selection.name));
}

export function TagChip({
  tag,
  onRemove,
  readOnly,
  className = "",
}: {
  tag: TagSelection;
  onRemove?: () => void;
  readOnly?: boolean;
  className?: string;
}) {
  const color = selectionColor(tag);
  return (
    <span
      className={`type-tag tag-chip ${tagColorClass(color)} ${className}`.trim()}
      data-source={tag.source ?? "user"}
      title={tag.source === "ai" ? `${tag.name} · AI tag` : tag.name}
    >
      <span className="tag-chip-label">
        {tag.name}
        {tag.source === "ai" ? <span className="tag-ai-mark">AI</span> : null}
      </span>
      {onRemove && !readOnly ? (
        <button
          type="button"
          className="tag-chip-remove"
          aria-label={`Remove ${tag.name}`}
          title={`Remove ${tag.name}`}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onRemove();
          }}
        >
          ×
        </button>
      ) : null}
    </span>
  );
}

export interface TagPickerProps {
  value: TagSelection[];
  onChange: (next: TagSelection[]) => void;
  options?: TagSummary[];
  placeholder?: string;
  ariaLabel?: string;
  id?: string;
  disabled?: boolean;
  allowCreate?: boolean;
  autoFocus?: boolean;
  compact?: boolean;
  allowedSources?: TagSource[];
}

export function TagPicker({
  value,
  onChange,
  options,
  placeholder = "Type a tag and press Enter…",
  ariaLabel = "Tags",
  id,
  disabled,
  allowCreate = true,
  autoFocus,
  compact,
  allowedSources = ["user"],
}: TagPickerProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [loadedOptions, setLoadedOptions] = useState<TagSummary[]>([]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const usingProvidedOptions = options !== undefined;
  useEffect(() => {
    if (usingProvidedOptions) return;
    let cancelled = false;
    fetch("/api/tags?source=user", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : { tags: [] }))
      .then((data: { tags?: TagSummary[] }) => {
        if (!cancelled && Array.isArray(data.tags)) setLoadedOptions(data.tags);
      })
      .catch(() => {
        if (!cancelled) setLoadedOptions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [usingProvidedOptions]);

  const allOptions = useMemo(() => {
    const source = usingProvidedOptions ? options ?? [] : loadedOptions;
    const seen = new Set<string>();
    const result: TagSummary[] = [];
    for (const option of source) {
      if (!allowedSources.includes(option.source)) continue;
      if (seen.has(option.id)) continue;
      seen.add(option.id);
      result.push(option);
    }
    return result;
  }, [usingProvidedOptions, options, loadedOptions, allowedSources]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (rootRef.current && target && rootRef.current.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  const selectedIds = useMemo(
    () => new Set(value.map((item) => item.id).filter((item): item is string => Boolean(item))),
    [value],
  );
  const selectedNames = useMemo(
    () => new Set(value.map((item) => item.name.trim().toLowerCase())),
    [value],
  );

  const trimmedQuery = query.trim();
  const lowerQuery = trimmedQuery.toLowerCase();
  const suggestions = useMemo(() => {
    return allOptions
      .filter((option) => !selectedIds.has(option.id))
      .filter((option) => {
        if (!lowerQuery) return true;
        return (
          option.name.toLowerCase().includes(lowerQuery) ||
          option.slug.toLowerCase().includes(lowerQuery)
        );
      })
      .slice(0, 8);
  }, [allOptions, selectedIds, lowerQuery]);

  const exactMatch = useMemo(() => {
    if (!trimmedQuery) return null;
    return (
      allOptions.find(
        (option) =>
          option.id.toLowerCase() === lowerQuery ||
          option.slug.toLowerCase() === lowerQuery ||
          option.name.trim().toLowerCase() === lowerQuery,
      ) ?? null
    );
  }, [allOptions, trimmedQuery, lowerQuery]);

  const canCreate =
    allowCreate && trimmedQuery.length > 0 && !exactMatch && !selectedNames.has(lowerQuery);
  const createIndex = suggestions.length;
  const totalRows = suggestions.length + (canCreate ? 1 : 0);

  function addSelection(selection: TagSelection) {
    const key = selection.name.trim().toLowerCase();
    if (!key) return;
    if (selection.id && selectedIds.has(selection.id)) return;
    if (!selection.id && selectedNames.has(key)) return;
    onChange([...value, selection]);
  }

  function addExisting(option: TagSummary) {
    addSelection(selectionFromTag(option));
    setQuery("");
    setHighlight(0);
    setOpen(true);
    inputRef.current?.focus();
  }

  function addTyped(raw: string) {
    const name = raw.trim();
    if (!name) return;
    const match = allOptions.find(
      (option) =>
        option.id.toLowerCase() === name.toLowerCase() ||
        option.slug.toLowerCase() === name.toLowerCase() ||
        option.name.trim().toLowerCase() === name.toLowerCase(),
    );
    if (match) {
      addExisting(match);
      return;
    }
    if (!allowCreate) return;
    const slug = normalizeTagSlug(name);
    addSelection({
      name,
      slug,
      color: deterministicTagColor(slug),
      source: allowedSources[0] ?? "user",
    });
    setQuery("");
    setHighlight(0);
    setOpen(true);
    inputRef.current?.focus();
  }

  function chooseRow(index: number) {
    if (index < suggestions.length) {
      addExisting(suggestions[index]);
    } else if (canCreate) {
      addTyped(trimmedQuery);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      if (totalRows > 0) setHighlight((current) => (current + 1) % totalRows);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (totalRows > 0) setHighlight((current) => (current - 1 + totalRows) % totalRows);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (open && totalRows > 0) {
        chooseRow(Math.min(highlight, totalRows - 1));
      } else if (trimmedQuery) {
        addTyped(trimmedQuery);
      }
      return;
    }
    if (event.key === ",") {
      if (trimmedQuery) {
        event.preventDefault();
        addTyped(trimmedQuery);
      }
      return;
    }
    if (event.key === "Backspace" && !query && value.length > 0) {
      onChange(value.slice(0, -1));
      return;
    }
    if (event.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div
      className={`tag-picker ${compact ? "compact" : ""}`.trim()}
      ref={rootRef}
      data-tag-picker
    >
      <div className="tag-picker-field">
        {value.map((tag, index) => (
          <TagChip
            key={tag.id ?? `${tag.name}-${index}`}
            tag={tag}
            onRemove={
              disabled
                ? undefined
                : () => onChange(value.filter((_, itemIndex) => itemIndex !== index))
            }
          />
        ))}
        <input
          id={id}
          ref={inputRef}
          className="tag-picker-input"
          value={query}
          aria-label={ariaLabel}
          placeholder={value.length === 0 ? placeholder : "Add tag…"}
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          disabled={disabled}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            setHighlight(0);
          }}
          onKeyDown={handleKeyDown}
        />
      </div>
      {open && !disabled && (suggestions.length > 0 || canCreate) ? (
        <div className="tag-picker-menu" role="listbox" aria-label={`${ariaLabel} suggestions`}>
          {suggestions.map((option, index) => (
            <button
              key={option.id}
              type="button"
              role="option"
              aria-selected={highlight === index}
              className={`tag-picker-option ${highlight === index ? "active" : ""}`.trim()}
              onMouseEnter={() => setHighlight(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => addExisting(option)}
            >
              <span className={`tag-dot tag-dot-${option.color}`} />
              <span className="tag-picker-option-name">{option.name}</span>
              {option.source === "ai" ? <span className="tag-ai-mark">AI</span> : null}
            </button>
          ))}
          {canCreate ? (
            <button
              type="button"
              role="option"
              aria-selected={highlight === createIndex}
              className={`tag-picker-option tag-picker-create ${highlight === createIndex ? "active" : ""}`.trim()}
              onMouseEnter={() => setHighlight(createIndex)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => addTyped(trimmedQuery)}
            >
              <span className={`tag-dot tag-dot-${deterministicTagColor(normalizeTagSlug(trimmedQuery))}`} />
              <span className="tag-picker-option-name">
                Create <b>{trimmedQuery}</b>
              </span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
