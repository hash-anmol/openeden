import { getZonedParts, safeTimezone, timezoneShortLabel } from "./time";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatInt(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return Math.round(value).toLocaleString("en-US");
}

export function formatUsd(value: number | null | undefined, digits = 2): string {
  const n = Number(value ?? 0);
  return `$${(Number.isFinite(n) ? n : 0).toFixed(digits)}`;
}

export function formatDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) {
    const sec = ms / 1000;
    return sec >= 10 ? `${Math.round(sec)}s` : `${sec.toFixed(1).replace(/\.0$/, "")}s`;
  }
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

export function formatZonedDateTime(iso: string | Date | null | undefined, timezone: string): string {
  if (!iso) return "—";
  const date = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return "—";
  const tz = safeTimezone(timezone);
  const p = getZonedParts(date, tz);
  const hh = String(p.hour).padStart(2, "0");
  const mm = String(p.minute).padStart(2, "0");
  return `${String(p.day).padStart(2, "0")} ${MONTHS[p.month - 1]}, ${hh}:${mm} ${timezoneShortLabel(tz)}`;
}

export function formatZonedTime(iso: string | Date, timezone: string): string {
  const date = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return "";
  const p = getZonedParts(date, safeTimezone(timezone));
  return `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}:${String(
    p.second,
  ).padStart(2, "0")}`;
}

export function formatRelativeDay(iso: string | Date | null | undefined, timezone: string, now: Date = new Date()): string {
  if (!iso) return "";
  const target = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(target.getTime())) return "";
  const tz = safeTimezone(timezone);
  const a = getZonedParts(target, tz);
  const b = getZonedParts(now, tz);
  const dayA = Date.UTC(a.year, a.month - 1, a.day);
  const dayB = Date.UTC(b.year, b.month - 1, b.day);
  const diffDays = Math.round((dayA - dayB) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Tomorrow";
  if (diffDays === -1) return "Yesterday";
  return `${String(a.day).padStart(2, "0")} ${MONTHS[a.month - 1]}`;
}

export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return "0%";
  return `${Math.round(value * 100)}%`;
}
