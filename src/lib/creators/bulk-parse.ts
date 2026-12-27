import {
  detectPlatformFromInput,
  looksLikeProfileUrl,
  normalizeCreatorHandle,
  normalizePlatform,
} from "@/lib/creators/handle";
import { PLATFORMS, type Platform } from "@/lib/adapters/registry";

export const MAX_BULK_IMPORT_LINES = 50;
export const BULK_IMPORT_MAX_LINES = MAX_BULK_IMPORT_LINES;
export const BULK_MAX_LINES = MAX_BULK_IMPORT_LINES;

export type BulkLineStatus = "ready" | "already-tracked" | "duplicate" | "invalid";
export type BulkLineStatusLabel = "Ready" | "Already tracked" | "Duplicate" | "Invalid";

export const BULK_STATUS_LABELS: Record<BulkLineStatus, BulkLineStatusLabel> = {
  ready: "Ready",
  "already-tracked": "Already tracked",
  duplicate: "Duplicate",
  invalid: "Invalid",
};

export interface BulkLineResult {
  lineNumber: number;
  line: number;
  raw: string;
  input: string;
  platform: Platform | null;
  platformLabel: string;
  handle: string | null;
  normalizedHandle: string | null;
  profileUrl: string | null;
  url: string | null;
  handleKey: string | null;
  status: BulkLineStatus;
  statusLabel: BulkLineStatusLabel;
  error: string | null;
  reason: string | null;
  duplicateOf: number | null;
  duplicateLine: number | null;
  tracked: boolean;
}

export interface BulkParseOptions {
  defaultPlatform?: Platform | string | null;
  existingKeys?: Iterable<string> | null;
  existing?: Iterable<string> | null;
  existingHandles?: Iterable<string> | null;
  knownHandles?: Iterable<string> | null;
}

export interface BulkParseResult {
  rows: BulkLineResult[];
  entries: BulkLineResult[];
  total: number;
  totalLines: number;
  lineLimit: number;
  tooMany: boolean;
  error: string | null;
  readyCount: number;
  alreadyTrackedCount: number;
  duplicateCount: number;
  invalidCount: number;
  ready: number;
  alreadyTracked: number;
  duplicate: number;
  invalid: number;
  ok: boolean;
}

const PREFIX_PATTERN = /^(x|twitter|linkedin|instagram|ig|youtube|yt|substack|li):\s*(.+)$/i;

function platformFromPrefix(prefix: string): Platform | null {
  const key = prefix.trim().toLowerCase();
  if (key === "twitter") return "x";
  if (key === "ig") return "instagram";
  if (key === "yt") return "youtube";
  if (key === "li") return "linkedin";
  return normalizePlatform(key);
}

function normalizeExistingKeys(rawKeys: Iterable<string> | null | undefined): Set<string> {
  const set = new Set<string>();
  if (!rawKeys) return set;
  for (const entry of rawKeys) {
    if (entry && typeof entry === "object") {
      const record = entry as Record<string, unknown>;
      const platform = normalizePlatform(record.platform ?? record.platformKey ?? null);
      const handleRaw = record.handle ?? record.handleKey ?? record.normalizedHandle ?? record.value;
      if (handleRaw !== undefined && handleRaw !== null) {
        const handle = String(handleRaw).trim().toLowerCase().replace(/^@+/, "");
        if (handle) {
          if (platform) set.add(`${platform}:${handle}`);
          set.add(handle);
        }
      }
      continue;
    }
    const raw = String(entry ?? "").trim().toLowerCase();
    if (!raw) continue;
    const stripped = raw.replace(/^@+/, "");
    set.add(stripped);
    const colonIndex = stripped.indexOf(":");
    if (colonIndex > 0) {
      const platform = stripped.slice(0, colonIndex).trim();
      const handle = stripped.slice(colonIndex + 1).trim().replace(/^@+/, "");
      if (platform && handle) {
        set.add(`${platform}:${handle}`);
        set.add(`${platform === "twitter" ? "x" : platform}:${handle}`);
      }
    }
  }
  return set;
}

function isTracked(existing: Set<string>, platform: Platform, handle: string): boolean {
  const key = handle.toLowerCase();
  if (existing.has(`${platform}:${key}`)) return true;
  if (platform === "x" && existing.has(`twitter:${key}`)) return true;
  return existing.has(key);
}

function cleanLine(raw: string): string {
  let text = raw.trim();
  if (!text) return "";
  if (text.startsWith("#") || text.startsWith("//")) return "";
  text = text.replace(/\s+#.*$/, "").trim();
  return text;
}

function classifyLine(
  lineNumber: number,
  rawLine: string,
  defaultPlatform: Platform,
  existing: Set<string>,
  seen: Map<string, number>,
): BulkLineResult {
  const raw = cleanLine(rawLine);
  const base = {
    lineNumber,
    line: lineNumber,
    raw,
    input: raw,
    platform: null as Platform | null,
    platformLabel: "",
    handle: null as string | null,
    normalizedHandle: null as string | null,
    profileUrl: null as string | null,
    url: null as string | null,
    handleKey: null as string | null,
    error: null as string | null,
    reason: null as string | null,
    duplicateOf: null as number | null,
    duplicateLine: null as number | null,
    tracked: false,
  };

  let platform: Platform | null = null;
  let input = raw;
  const prefix = raw.match(PREFIX_PATTERN);
  if (prefix) {
    const prefixed = platformFromPrefix(prefix[1]);
    if (prefixed) {
      platform = prefixed;
      input = prefix[2].trim();
    }
  }

  if (!platform) {
    const detected = detectPlatformFromInput(raw);
    if (detected) platform = detected;
  }

  if (!platform && looksLikeProfileUrl(raw)) {
    const substack = normalizeCreatorHandle("substack", raw);
    if (substack.ok) platform = "substack";
  }

  platform = platform ?? defaultPlatform;
  const parsed = normalizeCreatorHandle(platform, input);
  if (!parsed.ok) {
    return {
      ...base,
      platform,
      platformLabel: PLATFORMS[platform]?.name ?? platform,
      status: "invalid",
      statusLabel: BULK_STATUS_LABELS.invalid,
      error: parsed.error,
      reason: parsed.error,
    };
  }

  const handleKey = `${platform}:${parsed.handle}`;
  const duplicateOf = seen.get(handleKey) ?? null;
  const resultBase: BulkLineResult = {
    ...base,
    platform,
    platformLabel: PLATFORMS[platform]?.name ?? platform,
    handle: parsed.handle,
    normalizedHandle: parsed.handle,
    profileUrl: parsed.profileUrl,
    url: parsed.profileUrl,
    handleKey,
    status: "ready",
    statusLabel: BULK_STATUS_LABELS.ready,
    error: null,
    reason: null,
    duplicateOf,
    duplicateLine: duplicateOf,
    tracked: false,
  };

  if (duplicateOf !== null) {
    resultBase.status = "duplicate";
    resultBase.statusLabel = BULK_STATUS_LABELS.duplicate;
    resultBase.error = `Duplicate of line ${duplicateOf}.`;
    resultBase.reason = resultBase.error;
    return resultBase;
  }
  seen.set(handleKey, lineNumber);

  if (isTracked(existing, platform, parsed.handle)) {
    resultBase.status = "already-tracked";
    resultBase.statusLabel = BULK_STATUS_LABELS["already-tracked"];
    resultBase.error = `@${parsed.handle} is already tracked on ${resultBase.platformLabel}.`;
    resultBase.reason = resultBase.error;
    resultBase.tracked = true;
    return resultBase;
  }

  return resultBase;
}

export function parseBulkCreatorInput(
  raw: string | string[] | null | undefined,
  options: BulkParseOptions = {},
): BulkParseResult {
  const input = Array.isArray(raw) ? raw.join("\n") : raw ?? "";
  const defaultPlatform = normalizePlatform(options.defaultPlatform ?? "x") ?? "x";
  const existing = normalizeExistingKeys({
    *[Symbol.iterator]() {
      for (const source of [
        options.existingKeys,
        options.existing,
        options.existingHandles,
        options.knownHandles,
      ]) {
        if (!source) continue;
        yield* source;
      }
    },
  });

  const rawLines = input.split(/\r?\n/);
  const meaningful: Array<{ lineNumber: number; text: string }> = [];
  for (let index = 0; index < rawLines.length; index += 1) {
    const cleaned = cleanLine(rawLines[index] ?? "");
    if (!cleaned) continue;
    meaningful.push({ lineNumber: index + 1, text: rawLines[index] ?? "" });
  }

  const tooMany = meaningful.length > MAX_BULK_IMPORT_LINES;
  const accepted = tooMany ? meaningful.slice(0, MAX_BULK_IMPORT_LINES) : meaningful;
  const seen = new Map<string, number>();
  const rows = accepted.map((entry) =>
    classifyLine(entry.lineNumber, entry.text, defaultPlatform, existing, seen),
  );

  let error: string | null = null;
  if (tooMany) {
    error = `Paste ${MAX_BULK_IMPORT_LINES} lines or fewer (found ${meaningful.length}).`;
  } else if (meaningful.length === 0) {
    error = "Paste at least one creator URL or handle.";
  }

  const readyCount = rows.filter((row) => row.status === "ready").length;
  const alreadyTrackedCount = rows.filter((row) => row.status === "already-tracked").length;
  const duplicateCount = rows.filter((row) => row.status === "duplicate").length;
  const invalidCount = rows.filter((row) => row.status === "invalid").length;

  return {
    rows,
    entries: rows,
    total: meaningful.length,
    totalLines: rawLines.length,
    lineLimit: MAX_BULK_IMPORT_LINES,
    tooMany,
    error,
    readyCount,
    alreadyTrackedCount,
    duplicateCount,
    invalidCount,
    ready: readyCount,
    alreadyTracked: alreadyTrackedCount,
    duplicate: duplicateCount,
    invalid: invalidCount,
    ok: !tooMany && error === null,
  };
}

export const parseBulkCreators = parseBulkCreatorInput;
export const parseBulkImport = parseBulkCreatorInput;
export const parseBulkCreatorLines = parseBulkCreatorInput;
export const parseBulkInput = parseBulkCreatorInput;
export const parseBulkLines = parseBulkCreatorInput;
export const parseBulkCreatorsPaste = parseBulkCreatorInput;
export const parseBulkPaste = parseBulkCreatorInput;
