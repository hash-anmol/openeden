import type { DiscoverListOption } from "@/lib/discover/types";

export class DiscoverApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "DiscoverApiError";
    this.status = status;
  }
}

export function parseSavedPostIds(payload: unknown): string[] {
  const source =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Record<string, unknown>).postIds ??
        (payload as Record<string, unknown>).savedPostIds ??
        (payload as Record<string, unknown>).items
      : payload;
  if (!Array.isArray(source)) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const entry of source) {
    let id: unknown = entry;
    if (entry && typeof entry === "object") {
      const record = entry as Record<string, unknown>;
      id = record.postId ?? record.post_id ?? record.id;
    }
    if (typeof id === "string" && id && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

function toCount(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : 0;
}

export function parseListOptions(payload: unknown): DiscoverListOption[] {
  const source =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Record<string, unknown>).lists ??
        (payload as Record<string, unknown>).items
      : payload;
  if (!Array.isArray(source)) return [];
  const lists: DiscoverListOption[] = [];
  const seen = new Set<string>();
  for (const entry of source) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const rawId = record.id ?? record.slug;
    if (typeof rawId !== "string" || !rawId || seen.has(rawId)) continue;
    if (typeof record.name !== "string" || !record.name.trim()) continue;
    const kind = record.kind === "creators" ? "creators" : "posts";
    seen.add(rawId);
    lists.push({
      id: rawId,
      name: record.name.trim(),
      description: typeof record.description === "string" ? record.description : "",
      builtin: Boolean(record.builtin),
      kind,
      postCount: toCount(record.postCount ?? record.postsCount),
    });
  }
  return lists;
}

export function parseCreatedList(payload: unknown): DiscoverListOption | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const candidate =
    record.list && typeof record.list === "object" ? record.list : record;
  const parsed = parseListOptions({ lists: [candidate] });
  return parsed[0] ?? null;
}

export function postTargetLists(lists: DiscoverListOption[]): DiscoverListOption[] {
  const saved = lists.filter((list) => list.id === "saved");
  const others = lists.filter((list) => list.id !== "saved" && list.kind === "posts");
  return [...saved, ...others];
}

export function defaultSavedListOption(postCount = 0): DiscoverListOption {
  return {
    id: "saved",
    name: "Saved posts",
    description: "Posts you bookmarked from the feed.",
    builtin: true,
    kind: "posts",
    postCount,
  };
}

async function requestJson(path: string, init?: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(path, {
      cache: "no-store",
      ...init,
      headers: {
        Accept: "application/json",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new DiscoverApiError("Couldn't reach the server. Please try again.", 0);
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const record =
      payload && typeof payload === "object"
        ? (payload as Record<string, unknown>)
        : null;
    const serverMessage =
      typeof record?.error === "string"
        ? record.error
        : typeof record?.message === "string"
          ? record.message
          : null;
    const fallback =
      response.status === 404 || response.status === 405
        ? "That action isn't available yet."
        : `Request failed (${response.status}).`;
    throw new DiscoverApiError(serverMessage || fallback, response.status);
  }
  return payload;
}

export async function fetchSavedPostIds(): Promise<string[]> {
  return parseSavedPostIds(await requestJson("/api/saved-posts"));
}

export async function addSavedPost(postId: string): Promise<void> {
  await requestJson("/api/saved-posts", {
    method: "POST",
    body: JSON.stringify({ postId }),
  });
}

export interface SavedNoteResponse {
  ok: boolean;
  postId: string;
  userNote: string | null;
}

export async function updateSavedPostNote(
  postId: string,
  userNote: string | null,
): Promise<SavedNoteResponse> {
  return (await requestJson("/api/saved-posts", {
    method: "PATCH",
    body: JSON.stringify({ postId, userNote }),
  })) as SavedNoteResponse;
}

export async function updateListItemNote(
  listId: string,
  postId: string,
  userNote: string | null,
): Promise<SavedNoteResponse & { listId: string }> {
  return (await requestJson(
    `/api/lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(postId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ userNote }),
    },
  )) as SavedNoteResponse & { listId: string };
}

export async function removeSavedPost(postId: string): Promise<void> {
  await requestJson(`/api/saved-posts?postId=${encodeURIComponent(postId)}`, {
    method: "DELETE",
  });
}

export async function fetchLists(): Promise<DiscoverListOption[]> {
  return parseListOptions(await requestJson("/api/lists"));
}

export async function addListItem(listId: string, postId: string): Promise<void> {
  await requestJson(`/api/lists/${encodeURIComponent(listId)}/items`, {
    method: "POST",
    body: JSON.stringify({ postId }),
  });
}

export async function removeListItem(listId: string, postId: string): Promise<void> {
  await requestJson(
    `/api/lists/${encodeURIComponent(listId)}/items?postId=${encodeURIComponent(postId)}`,
    { method: "DELETE" },
  );
}

export async function createPostsList(name: string): Promise<DiscoverListOption> {
  const payload = await requestJson("/api/lists", {
    method: "POST",
    body: JSON.stringify({ name, description: "", kind: "posts" }),
  });
  const list = parseCreatedList(payload);
  if (!list) throw new DiscoverApiError("The list was created but the response was invalid.", 500);
  return list;
}

export function apiErrorMessage(error: unknown): string {
  if (error instanceof DiscoverApiError) {
    if (error.status === 404 || error.status === 405) {
      return "Saving to lists isn't available right now. Please try again later.";
    }
    return error.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Please try again.";
}
