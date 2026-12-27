import type { TagMatchMode, TagSummary } from "./types";

export function parseTagFilterTokens(raw: string | string[] | undefined): string[] {
  if (raw === undefined) return [];
  const text = Array.isArray(raw) ? raw.join(",") : raw;
  const tokens: string[] = [];
  const seen = new Set<string>();
  for (const part of text.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tokens.push(trimmed);
    if (tokens.length >= 50) break;
  }
  return tokens;
}

export function normalizeTagMatchMode(raw: string | undefined): TagMatchMode {
  return raw?.trim().toLowerCase() === "all" ? "all" : "any";
}

export function matchesTagToken(tag: TagSummary, token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  return (
    tag.id === trimmed ||
    tag.id.toLowerCase() === lower ||
    tag.slug.toLowerCase() === lower ||
    tag.name.trim().toLowerCase() === lower
  );
}

export function resolveTagTokens(
  tags: TagSummary[],
  tokens: string[],
): { ids: string[]; missing: string[]; tokens: string[] } {
  const uniqueTokens: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueTokens.push(trimmed);
  }
  const ids = new Set<string>();
  const missing: string[] = [];
  for (const token of uniqueTokens) {
    const matched = tags.filter((tag) => matchesTagToken(tag, token));
    if (matched.length === 0) missing.push(token);
    for (const tag of matched) ids.add(tag.id);
  }
  return { ids: [...ids], missing, tokens: uniqueTokens };
}

export function itemMatchesTagTokens(
  itemTags: Array<Pick<TagSummary, "id" | "name" | "slug">> | undefined,
  tokens: string[],
  mode: TagMatchMode = "any",
): boolean {
  if (tokens.length === 0) return true;
  const tags = itemTags ?? [];
  const uniqueTokens = [...new Set(tokens.map((token) => token.trim()).filter(Boolean))];
  if (uniqueTokens.length === 0) return true;
  const matched = uniqueTokens.filter((token) =>
    tags.some((tag) => matchesTagToken(tag as TagSummary, token)),
  ).length;
  return mode === "all" ? matched === uniqueTokens.length : matched > 0;
}
