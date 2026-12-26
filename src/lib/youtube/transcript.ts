import {
  containsUnsafeXmlDeclarations,
  decodeXmlEntities,
  readXmlAttr,
  stripXmlTags,
} from "./xml";

export type TranscriptSource = "youtube_captions" | "yt_dlp" | "apify";

export interface TranscriptSegment {
  startMs: number;
  durationMs: number;
  text: string;
}

export interface TranscriptContent {
  language: string;
  fullText: string;
  segments: TranscriptSegment[];
}

function normalizeText(value: string): string {
  return decodeXmlEntities(value)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function joinSegmentText(segments: TranscriptSegment[]): string {
  return segments
    .map((segment) => segment.text.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseSeconds(value: string | null, fallback = 0): number {
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.round(parsed * 1000);
}

function parseMillis(value: string | null, fallback = 0): number {
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.round(parsed);
}

/**
 * Parses YouTube timedtext XML (srv1 `<text start dur>` and srv3 `<p t d>`)
 * without executing XML entities or DTDs.
 */
export function parseYouTubeCaptionXml(
  xml: string,
  options: { language?: string } = {},
): TranscriptContent {
  const language = options.language?.trim() || "en";
  if (typeof xml !== "string" || !xml.trim() || containsUnsafeXmlDeclarations(xml)) {
    return { language, fullText: "", segments: [] };
  }

  const segments: TranscriptSegment[] = [];
  const textRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  let match: RegExpExecArray | null;
  while ((match = textRe.exec(xml)) !== null) {
    const attrs = match[1] ?? "";
    const rawText = normalizeText(match[2] ?? "");
    if (!rawText) continue;
    const startMs = parseSeconds(readXmlAttr(attrs, "start"), 0);
    const durationMs = parseSeconds(readXmlAttr(attrs, "dur"), 0);
    segments.push({ startMs, durationMs, text: rawText });
  }

  if (segments.length === 0) {
    const pRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
    while ((match = pRe.exec(xml)) !== null) {
      const attrs = match[1] ?? "";
      const rawText = normalizeText(match[2] ?? "");
      if (!rawText) continue;
      const startMs = parseMillis(readXmlAttr(attrs, "t"), 0);
      const durationMs = parseMillis(readXmlAttr(attrs, "d"), 0);
      segments.push({ startMs, durationMs, text: rawText });
    }
  }

  return { language, fullText: joinSegmentText(segments), segments };
}

function parseTimestampMs(value: string): number | null {
  const text = value.trim().replace(",", ".");
  const match = text.match(/^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/);
  if (!match) return null;
  const hours = match[1] ? Number(match[1]) : 0;
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = match[4] ? Number(match[4].padEnd(3, "0")) : 0;
  if (![hours, minutes, seconds, millis].every((n) => Number.isFinite(n) && n >= 0)) return null;
  if (minutes >= 60 || seconds >= 60) return null;
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis;
}

function parseSubtitleBlocks(value: string): TranscriptSegment[] {
  const normalized = value.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (!normalized) return [];
  if (!/-->/.test(normalized)) return [];
  const blocks = normalized.split(/\n{2,}/);
  const segments: TranscriptSegment[] = [];
  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    const timingIndex = lines.findIndex((line) => line.includes("-->"));
    if (timingIndex < 0) continue;
    const [startRaw, endPart] = lines[timingIndex].split("-->");
    if (!startRaw || !endPart) continue;
    const endRaw = endPart.trim().split(/\s+/)[0] ?? "";
    const startMs = parseTimestampMs(startRaw);
    const endMs = parseTimestampMs(endRaw);
    if (startMs === null || endMs === null) continue;
    const text = normalizeText(lines.slice(timingIndex + 1).join(" "));
    if (!text) continue;
    segments.push({
      startMs,
      durationMs: Math.max(0, endMs - startMs),
      text,
    });
  }
  return segments;
}

/** Parses WebVTT / SRT cue text, falling back to one plain-text segment. */
export function parseSubtitleText(value: string): TranscriptContent {
  const raw = typeof value === "string" ? value.replace(/^\uFEFF/, "").trim() : "";
  const segments = parseSubtitleBlocks(raw);
  if (segments.length > 0) {
    return { language: "en", fullText: joinSegmentText(segments), segments };
  }
  const plain = normalizeText(raw);
  return {
    language: "en",
    fullText: plain,
    segments: plain ? [{ startMs: 0, durationMs: 0, text: plain }] : [],
  };
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function textField(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value;
  return null;
}

function parseSegmentArray(value: unknown): TranscriptSegment[] {
  if (!Array.isArray(value)) return [];
  const segments: TranscriptSegment[] = [];
  for (const entry of value) {
    const rec = recordOf(entry);
    if (!rec) {
      if (typeof entry === "string" && entry.trim()) {
        segments.push({ startMs: 0, durationMs: 0, text: normalizeText(entry) });
      }
      continue;
    }
    const text = textField(rec.text ?? rec.content ?? rec.caption);
    if (!text) continue;
    const startSource = rec.startMs ?? rec.start_ms ?? rec.start ?? rec.startTime;
    const durationSource = rec.durationMs ?? rec.duration_ms ?? rec.dur ?? rec.duration;
    const startMs = typeof startSource === "number" ? Math.max(0, Math.round(startSource)) : 0;
    const durationMs =
      typeof durationSource === "number" ? Math.max(0, Math.round(durationSource)) : 0;
    segments.push({ startMs, durationMs, text: normalizeText(text) });
  }
  return segments;
}

function contentFromUnknown(value: unknown, language?: string): TranscriptContent | null {
  if (typeof value === "string") {
    const parsed = parseSubtitleText(value);
    if (!parsed.fullText) return null;
    return { ...parsed, language: language?.trim() || parsed.language };
  }
  if (Array.isArray(value)) {
    const segments = parseSegmentArray(value);
    if (!segments.length) {
      for (const entry of value) {
        const nested = contentFromUnknown(entry, language);
        if (nested?.fullText) return nested;
      }
      return null;
    }
    return {
      language: language?.trim() || "en",
      fullText: joinSegmentText(segments),
      segments,
    };
  }
  const rec = recordOf(value);
  if (!rec) return null;
  const nestedLanguage =
    language ?? textField(rec.language ?? rec.lang ?? rec.languageCode) ?? undefined;
  for (const key of ["text", "fullText", "full_text", "content", "transcript", "vtt", "srt", "subtitles"]) {
    if (!(key in rec) || rec[key] === undefined || rec[key] === null) continue;
    if (key === "text" || key === "fullText" || key === "full_text" || key === "content") {
      const text = textField(rec[key]);
      if (text) {
        const parsed = parseSubtitleText(text);
        if (parsed.fullText) {
          return { ...parsed, language: nestedLanguage?.trim() || "en" };
        }
      }
    } else {
      const nested = contentFromUnknown(rec[key], nestedLanguage);
      if (nested?.fullText) return nested;
    }
  }
  if (Array.isArray(rec.segments)) {
    const segments = parseSegmentArray(rec.segments);
    if (segments.length) {
      return {
        language: nestedLanguage?.trim() || "en",
        fullText: joinSegmentText(segments),
        segments,
      };
    }
  }
  return null;
}

export interface ExtractedTranscript extends TranscriptContent {
  source: TranscriptSource;
}

/** Extracts transcript text from common YouTube Apify actor dataset item shapes. */
export function extractTranscriptFromApifyItems(
  items: readonly Record<string, unknown>[],
): ExtractedTranscript | null {
  for (const item of items) {
    const rec = recordOf(item);
    if (!rec) continue;
    const language =
      textField(rec.language ?? rec.lang ?? rec.subtitleLanguage ?? rec.subtitlesLanguage) ??
      undefined;
    const candidates: unknown[] = [
      rec.subtitles,
      rec.subtitlesText,
      rec.subtitles_text,
      rec.transcript,
      rec.transcription,
      rec.text,
      rec.fullText,
      rec.full_text,
      rec.captions,
      rec.captionTracks,
      rec.segments,
    ];
    for (const candidate of candidates) {
      if (candidate === undefined || candidate === null) continue;
      const content = contentFromUnknown(candidate, language);
      if (content?.fullText) {
        return { ...content, source: "apify" };
      }
    }
  }
  return null;
}

export function buildDemoTranscript(input: {
  postId: string;
  title?: string | null;
  text?: string | null;
}): ExtractedTranscript {
  const topic = (input.title || input.text || "this video").trim().replace(/\s+/g, " ").slice(0, 90);
  const lines = [
    `Welcome back. Today we are breaking down ${topic}.`,
    "The core idea is simple: start with the signal, then remove every step that does not change the decision.",
    "First, capture the raw input once and keep it in a durable place so you never pay to fetch it twice.",
    "Second, enrich only what you need on demand. Metadata can stay cheap; transcripts should wait for a click.",
    "Third, wrap every paid call in a budget guardrail and settle the actual usage when the run finishes.",
    `That is the playbook for ${topic}. Save this one and test it on your next workflow.`,
  ];
  const segments: TranscriptSegment[] = lines.map((text, index) => ({
    startMs: index * 6500,
    durationMs: 5800,
    text,
  }));
  return {
    source: "youtube_captions",
    language: "en",
    fullText: joinSegmentText(segments),
    segments,
  };
}

export function buildDemoInstagramTranscript(input: {
  postId: string;
  title?: string | null;
  text?: string | null;
}): ExtractedTranscript {
  const topic = (input.title || input.text || "this Reel").trim().replace(/\s+/g, " ").slice(0, 90);
  const lines = [
    `Demo Instagram Reel transcript for ${topic}.`,
    "Hook: the first three seconds promise one concrete outcome, then the Reel delivers the steps.",
    "Step one: capture the post URL and persist the transcript once so repeat clicks never pay twice.",
    "Step two: keep Reel transcription strictly on-demand, guarded by the workspace budget hold.",
    "Step three: settle the observed actor cost after the run so transcripts stay reasonably priced.",
    `That is the on-demand Reel transcript fixture for ${topic}.`,
  ];
  const segments: TranscriptSegment[] = lines.map((text, index) => ({
    startMs: index * 4200,
    durationMs: 3800,
    text,
  }));
  return {
    source: "apify",
    language: "en",
    fullText: joinSegmentText(segments),
    segments,
  };
}

export function formatTranscriptTimestamp(ms: number): string {
  const safe = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatTranscriptPlainText(input: {
  fullText?: string | null;
  segments?: readonly TranscriptSegment[] | null;
}): string {
  const full = (input.fullText ?? "").trim();
  if (full) return full;
  return joinSegmentText([...(input.segments ?? [])]);
}

export function formatTranscriptMarkdown(
  input: {
    fullText?: string | null;
    segments?: readonly TranscriptSegment[] | null;
  },
  options: { title?: string | null } = {},
): string {
  const title = options.title?.trim();
  const segments = (input.segments ?? []).filter((segment) => segment.text.trim());
  let body: string;
  if (segments.length > 0) {
    body = segments
      .map((segment) => `**${formatTranscriptTimestamp(segment.startMs)}** ${segment.text.trim()}`)
      .join("\n\n");
  } else {
    body = formatTranscriptPlainText(input);
  }
  if (!title) return body;
  return body ? `## ${title}\n\n${body}` : `## ${title}`;
}

export { stripXmlTags };
