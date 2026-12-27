export type TranscriptViewMode = "plain" | "timestamps";

export type TranscriptStatus = "idle" | "loading" | "loaded" | "error";

export interface TranscriptSegment {
  startMs: number;
  durationMs: number;
  text: string;
}

export interface TranscriptRecord {
  postId: string;
  source: string;
  language: string;
  fullText: string;
  segments: TranscriptSegment[];
  fetchedAt: string;
  costUsd: number;
  error: string | null;
}

export interface TranscriptFetchResult {
  transcript: TranscriptRecord;
  cached: boolean;
  demo: boolean;
}

export interface TranscriptPanelState {
  status: TranscriptStatus;
  data: TranscriptFetchResult | null;
  error: string | null;
  viewMode: TranscriptViewMode;
  query: string;
}

export const INITIAL_TRANSCRIPT_STATE: TranscriptPanelState = {
  status: "idle",
  data: null,
  error: null,
  viewMode: "plain",
  query: "",
};

export type TranscriptAction =
  | { type: "fetch_start" }
  | { type: "fetch_success"; payload: TranscriptFetchResult }
  | { type: "fetch_error"; error: string }
  | { type: "set_mode"; mode: TranscriptViewMode }
  | { type: "set_query"; query: string }
  | { type: "reset" };

export function transcriptReducer(
  state: TranscriptPanelState,
  action: TranscriptAction,
): TranscriptPanelState {
  switch (action.type) {
    case "fetch_start":
      return { ...state, status: "loading", error: null };
    case "fetch_success":
      return {
        ...state,
        status: "loaded",
        data: action.payload,
        error: null,
      };
    case "fetch_error":
      return {
        ...state,
        status: "error",
        data: null,
        error: action.error || "Could not fetch transcript.",
      };
    case "set_mode":
      return { ...state, viewMode: action.mode };
    case "set_query":
      return { ...state, query: action.query };
    case "reset":
      return { ...INITIAL_TRANSCRIPT_STATE };
    default:
      return state;
  }
}

export function parseTranscriptErrorBody(status: number, body: unknown): string {
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    if (typeof record.error === "string" && record.error.trim()) {
      return record.error.trim();
    }
    if (typeof record.message === "string" && record.message.trim()) {
      return record.message.trim();
    }
  }
  if (status === 401) return "Sign in to fetch transcripts.";
  if (status === 402) return "Transcript budget cap reached.";
  if (status === 404) return "Transcript is not available for this post.";
  return `Transcript request failed (${status}).`;
}

export async function fetchTranscriptRequest(
  postId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TranscriptFetchResult> {
  let response: Response;
  try {
    response = await fetchImpl(
      `/api/posts/${encodeURIComponent(postId)}/transcript`,
      {
        method: "POST",
        headers: { Accept: "application/json" },
      },
    );
  } catch {
    throw new Error("Could not reach the transcript service.");
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) {
    throw new Error(parseTranscriptErrorBody(response.status, body));
  }
  if (
    !body ||
    typeof body !== "object" ||
    !("transcript" in body) ||
    !(body as { transcript?: unknown }).transcript
  ) {
    throw new Error("Invalid transcript response.");
  }
  return body as TranscriptFetchResult;
}

export function formatTranscriptTimestamp(ms: number | null | undefined): string {
  const value = typeof ms === "number" && Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const total = Math.floor(value / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  const lowerHaystack = haystack.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  let count = 0;
  let index = 0;
  while (index <= lowerHaystack.length) {
    const found = lowerHaystack.indexOf(lowerNeedle, index);
    if (found === -1) break;
    count += 1;
    index = found + lowerNeedle.length;
  }
  return count;
}

export interface TranscriptSearchResult {
  plainText: string;
  plainMatchCount: number;
  segments: TranscriptSegment[];
  segmentMatchCount: number;
  totalSegments: number;
  hasQuery: boolean;
}

export function searchTranscript(
  transcript: TranscriptRecord,
  query: string,
): TranscriptSearchResult {
  const segments = Array.isArray(transcript.segments) ? transcript.segments : [];
  const plainText =
    transcript.fullText.trim() ||
    segments
      .map((segment) => segment.text)
      .join(" ")
      .trim();
  const needle = query.trim();
  if (!needle) {
    return {
      plainText,
      plainMatchCount: 0,
      segments,
      segmentMatchCount: 0,
      totalSegments: segments.length,
      hasQuery: false,
    };
  }
  const lowerNeedle = needle.toLowerCase();
  const filteredSegments = segments.filter((segment) =>
    segment.text.toLowerCase().includes(lowerNeedle),
  );
  return {
    plainText,
    plainMatchCount: countOccurrences(plainText, needle),
    segments: filteredSegments,
    segmentMatchCount: filteredSegments.reduce(
      (sum, segment) => sum + countOccurrences(segment.text, needle),
      0,
    ),
    totalSegments: segments.length,
    hasQuery: true,
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface HighlightPart {
  text: string;
  match: boolean;
}

export function splitTranscriptHighlights(text: string, query: string): HighlightPart[] {
  const needle = query.trim();
  if (!needle) return text ? [{ text, match: false }] : [];
  const pattern = new RegExp(`(${escapeRegExp(needle)})`, "ig");
  const parts = text.split(pattern);
  const lowerNeedle = needle.toLowerCase();
  return parts
    .filter((part) => part.length > 0)
    .map((part) => ({ text: part, match: part.toLowerCase() === lowerNeedle }));
}

export function buildTranscriptMarkdown(input: {
  postId: string;
  title?: string | null;
  url?: string | null;
  transcript: TranscriptRecord;
  viewMode?: TranscriptViewMode;
}): string {
  const { postId, transcript } = input;
  const title = input.title?.trim() || "YouTube transcript";
  const lines: string[] = [`# ${title}`, "", `- Post ID: ${postId}`];
  if (input.url) lines.push(`- URL: ${input.url}`);
  if (transcript.language) lines.push(`- Language: ${transcript.language}`);
  if (transcript.source) lines.push(`- Source: ${transcript.source}`);
  lines.push(`- Fetched: ${transcript.fetchedAt}`, "", "## Transcript", "");
  const segments = Array.isArray(transcript.segments) ? transcript.segments : [];
  if (input.viewMode === "timestamps" && segments.length > 0) {
    for (const segment of segments) {
      lines.push(`[${formatTranscriptTimestamp(segment.startMs)}] ${segment.text}`);
    }
  } else {
    const plain =
      transcript.fullText.trim() ||
      segments.map((segment) => segment.text).join(" ");
    lines.push(plain);
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export function buildTranscriptFilename(
  title: string | null | undefined,
  postId: string,
): string {
  const slug = (title ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  const safeId = postId.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  const base = slug || safeId || "transcript";
  return `${base}.md`;
}

export function buildAgentReference(input: {
  postId: string;
  url?: string | null;
  platform?: string | null;
  title?: string | null;
  creatorHandle?: string | null;
}): string {
  const lines = [`postId: ${input.postId}`, `url: ${input.url ?? ""}`];
  if (input.platform) lines.push(`platform: ${input.platform}`);
  if (input.title?.trim()) lines.push(`title: ${input.title.trim()}`);
  if (input.creatorHandle?.trim()) {
    lines.push(`creator: @${input.creatorHandle.trim().replace(/^@+/, "")}`);
  }
  return lines.join("\n");
}
