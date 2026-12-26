import { randomUUID } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { accessSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pool } from "@/lib/db";
import { env, isDemoMode } from "@/lib/env";
import { decryptSecret } from "@/lib/crypto";
import { getApifyClient, waitForRun, type ApifyClient } from "@/lib/apify/client";
import { BudgetCapError } from "@/server/scraping/errors";
import { releaseBudgetHold, reserveBudget, settleBudget } from "@/server/scraping/budget";
import type { TranscriptSegment, TranscriptSource } from "@/lib/youtube/transcript";
import {
  buildDemoInstagramTranscript,
  buildDemoTranscript,
  extractTranscriptFromApifyItems,
  parseSubtitleText,
  parseYouTubeCaptionXml,
} from "@/lib/youtube/transcript";
import { getYouTubeRuntimeConfig } from "./settings";
import type { TranscriptContent } from "@/lib/youtube/transcript";

export interface TranscriptRecord {
  postId: string;
  source: TranscriptSource;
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

export class TranscriptServiceError extends Error {
  readonly code: string;
  readonly status: number;
  readonly costUsd?: number;
  constructor(code: string, message: string, status = 400, costUsd?: number) {
    super(message);
    this.name = "TranscriptServiceError";
    this.code = code;
    this.status = status;
    this.costUsd = costUsd;
  }
}

export interface TranscriptFetchDeps {
  fetchImpl?: typeof fetch;
  apifyClient?: ApifyClient;
  now?: () => Date;
  disableYtDlp?: boolean;
  ytDlpBinary?: string | null;
  captionTimeoutMs?: number;
  apifyPollIntervalMs?: number;
  apifyMaxWaitMs?: number;
}

interface PostRow {
  id: string;
  platform: string;
  platformPostId: string;
  kind: string;
  title: string | null;
  text: string;
  url: string | null;
}

const DEFAULT_CAPTION_TIMEOUT_MS = 8000;
const MAX_CAPTION_BYTES = 2_500_000;

export const DEFAULT_INSTAGRAM_TRANSCRIPT_ACTOR = "firsthand/instagram-reel-transcripts";
export const DEFAULT_INSTAGRAM_TRANSCRIPT_COST_CAP_USD = 0.05;

function normalizeSegmentArray(value: unknown): TranscriptSegment[] {
  if (!Array.isArray(value)) return [];
  const out: TranscriptSegment[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const text = typeof rec.text === "string" ? rec.text.trim() : "";
    if (!text) continue;
    const startMs = typeof rec.startMs === "number" && Number.isFinite(rec.startMs) ? Math.max(0, Math.round(rec.startMs)) : 0;
    const durationMs =
      typeof rec.durationMs === "number" && Number.isFinite(rec.durationMs)
        ? Math.max(0, Math.round(rec.durationMs))
        : 0;
    out.push({ startMs, durationMs, text });
  }
  return out;
}

function mapTranscriptRow(row: Record<string, unknown>): TranscriptRecord {
  const fetchedAt =
    row.fetched_at instanceof Date
      ? row.fetched_at.toISOString()
      : Number.isNaN(new Date(String(row.fetched_at ?? "")).getTime())
        ? new Date(0).toISOString()
        : new Date(String(row.fetched_at)).toISOString();
  return {
    postId: String(row.post_id),
    source: String(row.source) as TranscriptSource,
    language: String(row.language ?? "en"),
    fullText: String(row.full_text ?? ""),
    segments: normalizeSegmentArray(row.segments),
    fetchedAt,
    costUsd: Number(row.cost_usd ?? 0),
    error: row.error ? String(row.error) : null,
  };
}

async function loadPost(postId: string): Promise<PostRow | null> {
  const res = await pool.query(
    `select id, platform, platform_post_id, kind, title, text, url
       from posts
      where id = $1
      limit 1`,
    [postId],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: String(row.id),
    platform: String(row.platform),
    platformPostId: String(row.platform_post_id),
    kind: String(row.kind ?? "post"),
    title: row.title ? String(row.title) : null,
    text: String(row.text ?? ""),
    url: row.url ? String(row.url) : null,
  };
}

export async function getCachedTranscript(postId: string): Promise<TranscriptRecord | null> {
  const res = await pool.query(
    `select post_id, source, language, full_text, segments, fetched_at, cost_usd, error
       from post_transcripts
      where post_id = $1
      limit 1`,
    [postId],
  );
  return res.rows[0] ? mapTranscriptRow(res.rows[0]) : null;
}

async function saveTranscriptRow(input: {
  postId: string;
  source: TranscriptSource;
  language: string;
  fullText: string;
  segments: TranscriptSegment[];
  costUsd: number;
  error: string | null;
  now: Date;
}): Promise<TranscriptRecord> {
  const cost = Number.isFinite(input.costUsd) && input.costUsd >= 0 ? input.costUsd : 0;
  const res = await pool.query(
    `insert into post_transcripts
       (post_id, source, language, full_text, segments, fetched_at, cost_usd, error)
     values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)
     on conflict (post_id) do update
       set source = excluded.source,
           language = excluded.language,
           full_text = excluded.full_text,
           segments = excluded.segments,
           fetched_at = excluded.fetched_at,
           cost_usd = excluded.cost_usd,
           error = excluded.error
     returning post_id, source, language, full_text, segments, fetched_at, cost_usd, error`,
    [
      input.postId,
      input.source,
      input.language?.trim() || "en",
      input.fullText,
      JSON.stringify(input.segments),
      input.now.toISOString(),
      cost.toFixed(6),
      input.error,
    ],
  );
  return mapTranscriptRow(res.rows[0]);
}

function isAllowedYouTubeCaptionPageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return false;
    if (url.username || url.password || url.port) return false;
    const host = url.hostname.toLowerCase();
    if (!["youtube.com", "www.youtube.com", "m.youtube.com"].includes(host)) return false;
    return url.pathname === "/watch";
  } catch {
    return false;
  }
}

function isAllowedYouTubeCaptionTextUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return false;
    if (url.username || url.password || url.port) return false;
    const host = url.hostname.toLowerCase();
    if (!["youtube.com", "www.youtube.com", "m.youtube.com"].includes(host)) return false;
    return url.pathname.startsWith("/api/timedtext");
  } catch {
    return false;
  }
}

async function fetchLimitedText(
  url: string,
  options: {
    fetchImpl?: typeof fetch;
    timeoutMs: number;
    maxBytes: number;
    accept: string;
  },
): Promise<string | null> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") return null;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      redirect: "error",
      headers: {
        Accept: options.accept,
        "Accept-Language": "en-US,en;q=0.8",
        "User-Agent": "OpenEden/0.1 (+https://github.com/hash-anmol/openeden)",
      },
      signal: AbortSignal.timeout(options.timeoutMs),
      cache: "no-store",
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;
  const header = response.headers?.get?.("content-length");
  if (header && Number(header) > options.maxBytes) return null;
  try {
    const body = response.body;
    if (body && typeof body.getReader === "function") {
      const reader = body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > options.maxBytes) {
          await reader.cancel().catch(() => undefined);
          return null;
        }
        chunks.push(value);
      }
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return new TextDecoder().decode(merged);
    }
    const text = await response.text();
    if (typeof Buffer !== "undefined" && Buffer.byteLength(text, "utf8") > options.maxBytes) {
      return null;
    }
    return text;
  } catch {
    return null;
  }
}

function extractJsonArrayAfterKey(source: string, key: string): unknown[] | null {
  const marker = `"${key}"`;
  const startKey = source.indexOf(marker);
  if (startKey < 0) return null;
  const bracketStart = source.indexOf("[", startKey + marker.length);
  if (bracketStart < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = bracketStart; i < source.length; i += 1) {
    const char = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === "[") {
      depth += 1;
    } else if (char === "]") {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(source.slice(bracketStart, i + 1)) as unknown;
          return Array.isArray(parsed) ? parsed : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function decodeJsonString(raw: string): string | null {
  try {
    const parsed = JSON.parse(`"${raw}"`) as unknown;
    return typeof parsed === "string" ? parsed : null;
  } catch {
    return null;
  }
}

interface CaptionTrackCandidate {
  baseUrl: string;
  language: string;
}

function pickCaptionTracks(html: string): CaptionTrackCandidate[] {
  const directTracks = extractJsonArrayAfterKey(html, "captionTracks");
  const candidates: CaptionTrackCandidate[] = [];
  const addCandidate = (baseUrl: unknown, language: unknown) => {
    if (typeof baseUrl !== "string" || !baseUrl.trim()) return;
    const decoded = baseUrl.includes("\\u") || baseUrl.includes("\\/")
      ? decodeJsonString(baseUrl)
      : baseUrl;
    if (!decoded) return;
    if (!isAllowedYouTubeCaptionTextUrl(decoded)) return;
    candidates.push({
      baseUrl: decoded,
      language: typeof language === "string" && language.trim() ? language.trim() : "en",
    });
  };

  if (directTracks) {
    for (const track of directTracks) {
      if (!track || typeof track !== "object" || Array.isArray(track)) continue;
      const rec = track as Record<string, unknown>;
      addCandidate(rec.baseUrl, rec.languageCode ?? rec.language);
    }
  }
  if (candidates.length === 0) {
    const re = /"baseUrl":"((?:[^"\\]|\\.)*)"/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(html)) !== null) {
      const decoded = decodeJsonString(match[1]);
      if (decoded && isAllowedYouTubeCaptionTextUrl(decoded)) {
        candidates.push({ baseUrl: decoded, language: "en" });
      }
    }
  }

  candidates.sort((a, b) => {
    const aEn = a.language.toLowerCase().startsWith("en") ? 0 : 1;
    const bEn = b.language.toLowerCase().startsWith("en") ? 0 : 1;
    return aEn - bEn;
  });
  return candidates;
}

export async function fetchPublicYouTubeCaptions(
  videoId: string,
  deps: Pick<TranscriptFetchDeps, "fetchImpl" | "captionTimeoutMs"> = {},
): Promise<TranscriptContent | null> {
  if (!/^[A-Za-z0-9_-]{3,64}$/.test(videoId)) return null;
  const timeoutMs = deps.captionTimeoutMs ?? DEFAULT_CAPTION_TIMEOUT_MS;
  const fetchImpl = deps.fetchImpl;

  const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  if (isAllowedYouTubeCaptionPageUrl(watchUrl)) {
    const html = await fetchLimitedText(watchUrl, {
      fetchImpl,
      timeoutMs,
      maxBytes: MAX_CAPTION_BYTES,
      accept: "text/html,application/xhtml+xml",
    });
    if (html) {
      const tracks = pickCaptionTracks(html);
      for (const track of tracks.slice(0, 3)) {
        let xmlUrl: URL;
        try {
          xmlUrl = new URL(track.baseUrl);
        } catch {
          continue;
        }
        if (!xmlUrl.searchParams.has("fmt")) xmlUrl.searchParams.set("fmt", "srv1");
        if (!isAllowedYouTubeCaptionTextUrl(xmlUrl.toString())) continue;
        const xml = await fetchLimitedText(xmlUrl.toString(), {
          fetchImpl,
          timeoutMs,
          maxBytes: MAX_CAPTION_BYTES,
          accept: "text/xml,application/xml,text/plain",
        });
        if (!xml) continue;
        const parsed = parseYouTubeCaptionXml(xml, { language: track.language });
        if (parsed.fullText) return parsed;
      }
    }
  }

  const directUrl = `https://www.youtube.com/api/timedtext?v=${encodeURIComponent(videoId)}&lang=en`;
  if (isAllowedYouTubeCaptionTextUrl(directUrl)) {
    const xml = await fetchLimitedText(directUrl, {
      fetchImpl,
      timeoutMs,
      maxBytes: MAX_CAPTION_BYTES,
      accept: "text/xml,application/xml,text/plain",
    });
    if (xml) {
      const parsed = parseYouTubeCaptionXml(xml);
      if (parsed.fullText) return parsed;
    }
  }
  return null;
}

function resolveBinaryOnPath(binary: string): string | null {
  const pathValue = process.env.PATH ?? "";
  for (const dir of pathValue.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, binary);
    try {
      accessSync(candidate, fsConstants.X_OK);
      return candidate;
    } catch {
      // continue searching PATH
    }
  }
  return null;
}

const execFileAsync = promisify(execFile);

export interface YtDlpDeps {
  binary?: string | null;
  disableYtDlp?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export async function fetchTranscriptWithYtDlp(
  videoId: string,
  deps: YtDlpDeps = {},
): Promise<TranscriptContent | null> {
  if (deps.disableYtDlp) return null;
  if (!/^[A-Za-z0-9_-]{3,64}$/.test(videoId)) return null;
  const binary = deps.binary === undefined ? resolveBinaryOnPath("yt-dlp") : deps.binary;
  if (!binary) return null;
  // Transcripts only: --skip-download keeps MP4 files out of automated fetches.
  // Any future explicit video download hook belongs behind a separate user action.
  const workdir = await mkdtemp(path.join(tmpdir(), "openeden-yt-dlp-"));
  try {
    const url = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    await execFileAsync(
      binary,
      [
        "--skip-download",
        "--no-playlist",
        "--no-progress",
        "--no-warnings",
        "--write-subs",
        "--write-auto-subs",
        "--sub-langs",
        "en.*,en",
        "--sub-format",
        "vtt/srt/best",
        "--output",
        path.join(workdir, "%(id)s.%(ext)s"),
        url,
      ],
      {
        timeout: deps.timeoutMs ?? 30000,
        maxBuffer: 4_000_000,
        windowsHide: true,
      },
    );
    const files = (await readdir(workdir)).filter((name) => /\.(vtt|srt)$/i.test(name));
    if (!files.length) return null;
    const contents: string[] = [];
    for (const file of files) {
      contents.push(await readFile(path.join(workdir, file), "utf8"));
    }
    const best = contents.sort((a, b) => b.length - a.length)[0];
    if (!best) return null;
    const parsed = parseSubtitleText(best);
    if (!parsed.fullText) return null;
    return { ...parsed, language: "en" };
  } catch {
    return null;
  } finally {
    await rm(workdir, { recursive: true, force: true }).catch(() => undefined);
  }
}

interface ApifyConnectionRow {
  id: string;
  provider: string;
  secretCiphertext: string | null;
}

async function loadApifyConnection(workspaceId: string): Promise<ApifyConnectionRow | null> {
  const res = await pool.query(
    `select id, provider, secret_ciphertext
       from provider_connections
      where workspace_id = $1 and provider = 'apify'
      order by priority asc, created_at asc, id asc
      limit 1`,
    [workspaceId],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: String(row.id),
    provider: String(row.provider),
    secretCiphertext: row.secret_ciphertext ? String(row.secret_ciphertext) : null,
  };
}

function buildTranscriptActorInput(videoId: string): Record<string, unknown> {
  return {
    startUrls: [{ url: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}` }],
    maxResults: 1,
    maxItems: 1,
    downloadSubtitles: true,
    subtitlesFormat: "vtt",
    subtitlesLanguage: "en",
  };
}

function buildInstagramTranscriptActorInput(reelUrl: string): Record<string, unknown> {
  return {
    reelUrls: [reelUrl],
    maxItems: 1,
    includeSegments: true,
    includeSrt: false,
  };
}

async function loadInstagramTranscriptRuntime(workspaceId: string): Promise<{
  actor: string;
  costCapUsd: number;
  demoMode: boolean;
}> {
  const res = await pool.query(
    `select instagram_transcript_actor, instagram_transcript_cost_cap_usd, demo_mode
       from workspace_settings
      where workspace_id = $1
      limit 1`,
    [workspaceId],
  );
  const row = res.rows[0];
  const actorRaw = typeof row?.instagram_transcript_actor === "string"
    ? row.instagram_transcript_actor.trim()
    : "";
  const capRaw = Number(row?.instagram_transcript_cost_cap_usd ?? DEFAULT_INSTAGRAM_TRANSCRIPT_COST_CAP_USD);
  return {
    actor: actorRaw || DEFAULT_INSTAGRAM_TRANSCRIPT_ACTOR,
    costCapUsd:
      Number.isFinite(capRaw) && capRaw > 0 ? capRaw : DEFAULT_INSTAGRAM_TRANSCRIPT_COST_CAP_USD,
    demoMode: Boolean(row?.demo_mode) || isDemoMode(),
  };
}

async function fetchTranscriptViaApify(input: {
  workspaceId: string;
  postId: string;
  actor: string;
  actorInput: Record<string, unknown>;
  subject?: string;
  capUsd: number;
  deps: TranscriptFetchDeps;
  now: Date;
}): Promise<{ content: TranscriptContent; costUsd: number }> {
  const connection = await loadApifyConnection(input.workspaceId);
  if (!connection?.secretCiphertext) {
    throw new TranscriptServiceError(
      "APIFY_NOT_CONFIGURED",
      "No Apify key is connected for transcript fallback. Add an Apify key in Settings or enable Demo Mode.",
      400,
    );
  }
  let token: string;
  try {
    token = decryptSecret(connection.secretCiphertext, {
      workspaceId: input.workspaceId,
      connectionId: connection.id,
      provider: connection.provider,
      masterKey: env.OPENEDEN_MASTER_KEY,
    });
  } catch {
    throw new TranscriptServiceError(
      "APIFY_KEY_INVALID",
      "Stored Apify key could not be decrypted. Replace the key in Settings → Scraping.",
      400,
    );
  }

  const client =
    input.deps.apifyClient ??
    getApifyClient({ demoMode: token.startsWith("apify_api_demo_"), token });
  const operationId = `transcript-${randomUUID()}`;
  const reserved = await reserveBudget({
    workspaceId: input.workspaceId,
    runId: operationId,
    connectionId: connection.id,
    amountUsd: input.capUsd,
    now: input.now,
  });

  let startedId: string | null = null;
  try {
    const started = await client.startActorRun({
      token,
      actor: input.actor,
      input: input.actorInput,
      maxTotalChargeUsd: input.capUsd,
    });
    startedId = started.id;
    const finished = await waitForRun(client, started.id, token, {
      timeoutMs: input.deps.apifyMaxWaitMs ?? 2 * 60 * 1000,
      initialDelayMs: input.deps.apifyPollIntervalMs ?? 500,
      maxDelayMs: 5000,
      maxPolls: 120,
    });
    const observedUsd = Math.max(0, Number(finished.usageTotalUsd ?? 0));
    if (finished.status !== "SUCCEEDED") {
      await settleBudget({
        workspaceId: input.workspaceId,
        runId: operationId,
        observedUsd,
        reservedUsd: reserved.amountUsd,
        now: input.now,
      }).catch(() => undefined);
      throw new TranscriptServiceError(
        "APIFY_RUN_FAILED",
        finished.error ?? `Transcript actor run ended with status ${finished.status}.`,
        502,
      );
    }
    let items: Record<string, unknown>[] = [];
    if (finished.datasetId) {
      try {
        items = await client.fetchDatasetItems(finished.datasetId, token);
      } catch {
        items = [];
      }
    }
    const settlement = await settleBudget({
      workspaceId: input.workspaceId,
      runId: operationId,
      observedUsd,
      reservedUsd: reserved.amountUsd,
      now: input.now,
    });
    const extracted = extractTranscriptFromApifyItems(items);
    if (!extracted) {
      const subject = input.subject ?? "video";
      const message = `The transcript actor returned no usable captions for this ${subject}.`;
      throw new TranscriptServiceError("TRANSCRIPT_NOT_FOUND", message, 422, settlement.settledUsd);
    }
    return {
      content: {
        language: extracted.language,
        fullText: extracted.fullText,
        segments: extracted.segments,
      },
      costUsd: settlement.settledUsd,
    };
  } catch (error) {
    if (!(error instanceof TranscriptServiceError) && !(error instanceof BudgetCapError)) {
      await releaseBudgetHold({
        workspaceId: input.workspaceId,
        runId: operationId,
        now: input.now,
      }).catch(() => undefined);
      throw new TranscriptServiceError(
        "APIFY_RUN_FAILED",
        error instanceof Error ? error.message : "Apify transcript run failed.",
        502,
      );
    }
    if (!startedId && !(error instanceof BudgetCapError)) {
      await releaseBudgetHold({
        workspaceId: input.workspaceId,
        runId: operationId,
        now: input.now,
      }).catch(() => undefined);
    }
    throw error;
  }
}

export async function fetchPostTranscript(input: {
  workspaceId: string;
  postId: string;
  deps?: TranscriptFetchDeps;
}): Promise<TranscriptFetchResult> {
  const deps = input.deps ?? {};
  const now = deps.now?.() ?? new Date();
  const post = await loadPost(input.postId);
  if (!post) {
    throw new TranscriptServiceError("POST_NOT_FOUND", "Post not found.", 404);
  }
  if (post.platform !== "youtube" && post.platform !== "instagram") {
    throw new TranscriptServiceError(
      "UNSUPPORTED_PLATFORM",
      "On-demand transcripts are only available for YouTube and Instagram posts.",
      400,
    );
  }

  if (post.platform === "instagram") {
    const runtime = await loadInstagramTranscriptRuntime(input.workspaceId);
    const cached = await getCachedTranscript(post.id);
    if (cached && cached.fullText.trim()) {
      return { transcript: cached, cached: true, demo: runtime.demoMode };
    }
    if (runtime.demoMode) {
      const demo = buildDemoInstagramTranscript({
        postId: post.id,
        title: post.title,
        text: post.text,
      });
      const saved = await saveTranscriptRow({
        postId: post.id,
        source: "apify",
        language: demo.language,
        fullText: demo.fullText,
        segments: demo.segments,
        costUsd: 0,
        error: null,
        now,
      });
      return { transcript: saved, cached: false, demo: true };
    }
    const reelUrl =
      post.url && /^https?:\/\//i.test(post.url)
        ? post.url
        : `https://www.instagram.com/reel/${encodeURIComponent(post.platformPostId)}/`;
    try {
      const apify = await fetchTranscriptViaApify({
        workspaceId: input.workspaceId,
        postId: post.id,
        actor: runtime.actor,
        actorInput: buildInstagramTranscriptActorInput(reelUrl),
        subject: "reel",
        capUsd: runtime.costCapUsd,
        deps,
        now,
      });
      const saved = await saveTranscriptRow({
        postId: post.id,
        source: "apify",
        language: apify.content.language,
        fullText: apify.content.fullText,
        segments: apify.content.segments,
        costUsd: apify.costUsd,
        error: null,
        now,
      });
      return { transcript: saved, cached: false, demo: false };
    } catch (error) {
      if (error instanceof TranscriptServiceError && error.code === "TRANSCRIPT_NOT_FOUND") {
        await saveTranscriptRow({
          postId: post.id,
          source: "apify",
          language: "en",
          fullText: "",
          segments: [],
          costUsd: error.costUsd ?? 0,
          error: error.message,
          now,
        }).catch(() => undefined);
      }
      throw error;
    }
  }

  const runtime = await getYouTubeRuntimeConfig(input.workspaceId);
  const cached = await getCachedTranscript(post.id);
  if (cached && cached.fullText.trim()) {
    return { transcript: cached, cached: true, demo: runtime.demoMode };
  }

  if (runtime.demoMode) {
    const demo = buildDemoTranscript({
      postId: post.id,
      title: post.title,
      text: post.text,
    });
    const saved = await saveTranscriptRow({
      postId: post.id,
      source: "youtube_captions",
      language: demo.language,
      fullText: demo.fullText,
      segments: demo.segments,
      costUsd: 0,
      error: null,
      now,
    });
    return { transcript: saved, cached: false, demo: true };
  }

  const videoId = post.platformPostId.trim();
  const captions = await fetchPublicYouTubeCaptions(videoId, {
    fetchImpl: deps.fetchImpl,
    captionTimeoutMs: deps.captionTimeoutMs,
  });
  if (captions?.fullText) {
    const saved = await saveTranscriptRow({
      postId: post.id,
      source: "youtube_captions",
      language: captions.language,
      fullText: captions.fullText,
      segments: captions.segments,
      costUsd: 0,
      error: null,
      now,
    });
    return { transcript: saved, cached: false, demo: false };
  }

  const ytDlp = await fetchTranscriptWithYtDlp(videoId, {
    binary: deps.ytDlpBinary,
    disableYtDlp: deps.disableYtDlp,
  });
  if (ytDlp?.fullText) {
    const saved = await saveTranscriptRow({
      postId: post.id,
      source: "yt_dlp",
      language: ytDlp.language,
      fullText: ytDlp.fullText,
      segments: ytDlp.segments,
      costUsd: 0,
      error: null,
      now,
    });
    return { transcript: saved, cached: false, demo: false };
  }

  try {
    const apify = await fetchTranscriptViaApify({
      workspaceId: input.workspaceId,
      postId: post.id,
      actor: runtime.transcriptActor,
      actorInput: buildTranscriptActorInput(videoId),
      subject: "video",
      capUsd: runtime.transcriptCostCapUsd,
      deps,
      now,
    });
    const saved = await saveTranscriptRow({
      postId: post.id,
      source: "apify",
      language: apify.content.language,
      fullText: apify.content.fullText,
      segments: apify.content.segments,
      costUsd: apify.costUsd,
      error: null,
      now,
    });
    return { transcript: saved, cached: false, demo: false };
  } catch (error) {
    if (error instanceof TranscriptServiceError && error.code === "TRANSCRIPT_NOT_FOUND") {
      await saveTranscriptRow({
        postId: post.id,
        source: "apify",
        language: "en",
        fullText: "",
        segments: [],
        costUsd: error.costUsd ?? 0,
        error: error.message,
        now,
      }).catch(() => undefined);
    }
    throw error;
  }
}

export async function readCachedPostTranscript(input: {
  workspaceId: string;
  postId: string;
}): Promise<TranscriptRecord | null> {
  void input.workspaceId;
  const post = await loadPost(input.postId);
  if (!post) {
    throw new TranscriptServiceError("POST_NOT_FOUND", "Post not found.", 404);
  }
  return getCachedTranscript(post.id);
}
