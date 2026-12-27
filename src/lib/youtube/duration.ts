const ISO_DURATION_RE =
  /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/;

function nonEmptyGroups(match: RegExpMatchArray): string[] {
  return match.slice(1).filter((part): part is string => part !== undefined);
}

/**
 * Parses an ISO-8601 duration such as `PT1H2M3S`, `PT45S` or `P1DT2H`
 * into whole seconds. Returns null for invalid or empty durations.
 */
export function parseIsoDurationToSeconds(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  const match = text.match(ISO_DURATION_RE);
  if (!match) return null;
  const groups = nonEmptyGroups(match);
  if (groups.length === 0) {
    // Reject a bare "P" or "PT".
    return null;
  }
  if (text.endsWith("T") && match[3] === undefined && match[4] === undefined && match[5] === undefined) {
    return null;
  }
  const weeks = Number(match[1] ?? 0);
  const days = Number(match[2] ?? 0);
  const hours = Number(match[3] ?? 0);
  const minutes = Number(match[4] ?? 0);
  const seconds = Number(match[5] ?? 0);
  const total = weeks * 604800 + days * 86400 + hours * 3600 + minutes * 60 + seconds;
  if (!Number.isFinite(total) || total < 0) return null;
  return Math.round(total);
}

/**
 * Accepts ISO-8601 durations, numeric/string seconds, or `h:mm:ss` / `m:ss`
 * timestamps (the shape returned by several Apify YouTube actors).
 */
export function parseDurationSeconds(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const seconds = Number(text);
    return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds) : null;
  }
  const iso = parseIsoDurationToSeconds(text);
  if (iso !== null) return iso;
  const parts = text.split(":");
  if (parts.length < 2 || parts.length > 3) return null;
  if (!parts.every((part) => /^\d+(?:\.\d+)?$/.test(part))) return null;
  const nums = parts.map(Number);
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) {
    if (nums[1] >= 60) return null;
    return Math.round(nums[0] * 60 + nums[1]);
  }
  if (nums[1] >= 60 || nums[2] >= 60) return null;
  return Math.round(nums[0] * 3600 + nums[1] * 60 + nums[2]);
}
