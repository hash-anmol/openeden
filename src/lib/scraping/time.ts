import { MAX_WORKSPACE_CONCURRENT_RUNS } from "./constants";

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export interface SchedulerCandidate {
  workspaceId: string;
  timezone: string;
  dailyTime: string;
  nextRunAt: Date | null;
  lastRunAt: Date | null;
  activeRuns?: number;
  dueConfigIds?: string[];
}

export function parseDailyTime(value: string | null | undefined): { hour: number; minute: number } | null {
  if (!value) return null;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

export function safeTimezone(timezone: string | null | undefined): string {
  const tz = (timezone || "UTC").trim() || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
    return tz;
  } catch {
    return "UTC";
  }
}

export function getZonedParts(date: Date, timezone: string): ZonedParts {
  const tz = safeTimezone(timezone);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const read = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  const hourRaw = read("hour");
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: hourRaw === 24 ? 0 : hourRaw,
    minute: read("minute"),
    second: read("second"),
  };
}

function tzOffsetMs(date: Date, timezone: string): number {
  const p = getZonedParts(date, timezone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const floored = Math.floor(date.getTime() / 1000) * 1000;
  return asUtc - floored;
}

/** Convert a wall-clock time in `timezone` to the matching UTC Date (handles DST). */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timezone: string,
): Date {
  const tz = safeTimezone(timezone);
  const target = Date.UTC(year, month - 1, day, hour, minute, second);
  const offset1 = tzOffsetMs(new Date(target), tz);
  let utc = target - offset1;
  const offset2 = tzOffsetMs(new Date(utc), tz);
  if (offset2 !== offset1) utc = target - offset2;
  return new Date(utc);
}

function addLocalDays(parts: ZonedParts, days: number): { year: number; month: number; day: number } {
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** Next future occurrence of daily HH:MM in the workspace timezone. */
export function nextDailyRunAt(dailyTime: string, timezone: string, from: Date): Date {
  const tz = safeTimezone(timezone);
  const parsed = parseDailyTime(dailyTime) ?? { hour: 6, minute: 0 };
  const local = getZonedParts(from, tz);
  let candidate = zonedTimeToUtc(local.year, local.month, local.day, parsed.hour, parsed.minute, 0, tz);
  if (candidate.getTime() <= from.getTime()) {
    const nextDate = addLocalDays(local, 1);
    candidate = zonedTimeToUtc(nextDate.year, nextDate.month, nextDate.day, parsed.hour, parsed.minute, 0, tz);
  }
  return candidate;
}

/** Most recent daily HH:MM slot at or before `now` in the workspace timezone. */
export function latestDailySlot(dailyTime: string, timezone: string, now: Date): Date | null {
  const parsed = parseDailyTime(dailyTime);
  if (!parsed) return null;
  const tz = safeTimezone(timezone);
  const local = getZonedParts(now, tz);
  let slot = zonedTimeToUtc(local.year, local.month, local.day, parsed.hour, parsed.minute, 0, tz);
  if (slot.getTime() > now.getTime()) {
    const prev = addLocalDays(local, -1);
    slot = zonedTimeToUtc(prev.year, prev.month, prev.day, parsed.hour, parsed.minute, 0, tz);
  }
  return slot;
}

export function isWorkspaceDue(ws: SchedulerCandidate, now: Date): boolean {
  if ((ws.activeRuns ?? 0) > 0) return false;
  const lastRunAt = ws.lastRunAt ? ws.lastRunAt.getTime() : null;

  if (ws.nextRunAt) {
    const dueAt = ws.nextRunAt.getTime();
    if (dueAt > now.getTime()) return false;
    if (lastRunAt !== null && lastRunAt >= dueAt) return false;
    return true;
  }

  const slot = latestDailySlot(ws.dailyTime, ws.timezone, now);
  if (!slot) return false;
  if (lastRunAt !== null && lastRunAt >= slot.getTime()) return false;
  return true;
}

export function pickDueWorkspaces(
  workspaces: SchedulerCandidate[],
  now: Date,
  maxConcurrent = MAX_WORKSPACE_CONCURRENT_RUNS,
): SchedulerCandidate[] {
  return workspaces.filter((ws) => {
    const active = ws.activeRuns ?? 0;
    if (active >= maxConcurrent) return false;
    return isWorkspaceDue(ws, now);
  });
}

const TZ_SHORT: Record<string, string> = {
  "Asia/Kolkata": "IST",
  "Asia/Calcutta": "IST",
  "Asia/Dubai": "GST",
  "Asia/Singapore": "SGT",
  "Asia/Tokyo": "JST",
  UTC: "UTC",
  "Etc/UTC": "UTC",
  GMT: "GMT",
  "Europe/London": "GMT",
  "Europe/Berlin": "CET",
  "America/New_York": "ET",
  "America/Chicago": "CT",
  "America/Denver": "MT",
  "America/Los_Angeles": "PT",
  "Australia/Sydney": "AEST",
};

export function timezoneShortLabel(timezone: string): string {
  const tz = safeTimezone(timezone);
  if (TZ_SHORT[tz]) return TZ_SHORT[tz];
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(
      new Date(),
    );
    const name = parts.find((p) => p.type === "timeZoneName")?.value;
    if (name) return name.replace("GMT+", "UTC+").replace("GMT-", "UTC-");
  } catch {
    // ignore
  }
  return tz.split("/").pop() ?? tz;
}
