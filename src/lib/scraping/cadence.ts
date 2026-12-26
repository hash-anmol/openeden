import {
  INACTIVITY_BACKOFF_DAYS,
  MAX_INACTIVITY_BACKOFF_DAYS,
} from "./constants";
import { nextDailyRunAt } from "./time";

export type Cadence = "Every 12h" | "Daily" | "Weekly";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export function normalizeCadence(value: unknown): Cadence {
  if (typeof value !== "string") return "Daily";
  const key = value.trim().toLowerCase().replace(/\s+/g, " ");
  if (key === "every 12h" || key === "12h" || key === "every12h" || key === "twice daily") {
    return "Every 12h";
  }
  if (key === "weekly" || key === "week") return "Weekly";
  return "Daily";
}

export function cadenceIntervalMs(cadence: unknown): number {
  const normalized = normalizeCadence(cadence);
  if (normalized === "Every 12h") return 12 * HOUR_MS;
  if (normalized === "Weekly") return 7 * DAY_MS;
  return DAY_MS;
}

export function nextRunAtForCadence(
  cadence: unknown,
  dailyTime: string,
  timezone: string,
  from: Date,
): Date {
  const normalized = normalizeCadence(cadence);
  if (normalized === "Every 12h") return new Date(from.getTime() + 12 * HOUR_MS);
  if (normalized === "Weekly") return new Date(from.getTime() + 7 * DAY_MS);
  return nextDailyRunAt(dailyTime, timezone, from);
}

export function inactivityBackoffDays(consecutiveEmptyRuns: number): number | null {
  const count = Number.isFinite(consecutiveEmptyRuns) ? Math.floor(consecutiveEmptyRuns) : 0;
  if (count <= 0) return null;
  const index = Math.min(count - 1, INACTIVITY_BACKOFF_DAYS.length - 1);
  return INACTIVITY_BACKOFF_DAYS[Math.max(0, index)];
}

export function computeNextRunAt(input: {
  cadence: unknown;
  dailyTime: string;
  timezone: string;
  from: Date;
  consecutiveEmptyRuns?: number;
  pinActive?: boolean;
}): Date {
  const normal = nextRunAtForCadence(input.cadence, input.dailyTime, input.timezone, input.from);
  if (input.pinActive) return normal;
  const backoffDays = inactivityBackoffDays(input.consecutiveEmptyRuns ?? 0);
  if (backoffDays === null) return normal;
  const backoffAt = new Date(input.from.getTime() + Math.min(backoffDays, MAX_INACTIVITY_BACKOFF_DAYS) * DAY_MS);
  return backoffAt.getTime() > normal.getTime() ? backoffAt : normal;
}
