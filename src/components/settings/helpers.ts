import type {
  ActorOverrideMap,
  SettingsDraft,
  SettingsPlatformView,
  SettingsView,
} from "@/server/settings/types";

export function draftFromSettings(settings: SettingsView): SettingsDraft {
  return {
    dailyTime: settings.dailyTime,
    timezone: settings.timezone,
    maxPostsPerRun: settings.maxPostsPerRun,
    runFrequency: settings.runFrequency,
    includeReplies: settings.includeReplies,
    includeReposts: settings.includeReposts,
    outlierRules: { ...settings.outlierRules },
    creatorTypes: [...settings.creatorTypes],
  };
}

export function draftsEqual(a: SettingsDraft, b: SettingsDraft): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const ZONE_SHORT: Record<string, string> = {
  "Asia/Kolkata": "IST",
  UTC: "UTC",
  "America/New_York": "ET",
  "America/Los_Angeles": "PT",
  "Europe/London": "GMT",
  "Europe/Berlin": "CET",
  "Asia/Singapore": "SGT",
  "Australia/Sydney": "AEST",
};

export function zoneShort(timezone: string): string {
  return ZONE_SHORT[timezone] ?? timezone.split("/").pop() ?? timezone;
}

export function formatNumber(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

export function formatMultiple(value: number): string {
  return `${Number.isInteger(value) ? value : Math.round(value * 100) / 100}×`;
}

export function formatCompactFollowerCeiling(value: number): string {
  if (value >= 1_000_000) {
    const m = value / 1_000_000;
    return `${Number.isInteger(m) ? m : Math.round(m * 10) / 10}M`;
  }
  if (value >= 1000) {
    const k = value / 1000;
    return `${Number.isInteger(k) ? k : Math.round(k * 10) / 10}K`;
  }
  return String(value);
}

export function formatUsd(value: number, digits = 2): string {
  return `$${value.toFixed(digits)}`;
}

export function formatIsoDateTime(iso: string | null | undefined, timezone: string): string {
  if (!iso) return "Not yet";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Not yet";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date);
  } catch {
    return date.toISOString().replace("T", " ").slice(0, 16) + " UTC";
  }
}

export function formatUtcDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const formatted = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
  return `${formatted} UTC`;
}

export function applyActorConfigToPlatforms(
  platforms: SettingsPlatformView[],
  actorConfig: ActorOverrideMap,
): SettingsPlatformView[] {
  return platforms.map((platform) => {
    const entry = actorConfig[platform.key];
    const knownSlugs = new Set([
      platform.primaryActor,
      platform.fallbackActor,
      ...(platform.actorOptions ?? []).map((option) => option.slug),
    ]);
    const requested = entry?.actor;
    const actor =
      requested && knownSlugs.has(requested) ? requested : platform.primaryActor;
    const enabled = entry?.enabled !== false;
    return { ...platform, actor, enabled };
  });
}

export function connectionPill(status: string): { label: string; className: string } {
  if (status === "demo") return { label: "Demo key", className: "pill green" };
  if (status === "connected" || status === "active") {
    return { label: "Connected · encrypted", className: "pill green" };
  }
  if (status === "cooldown") return { label: "Cooling down", className: "pill amber" };
  if (status === "exhausted") return { label: "Budget exhausted", className: "pill amber" };
  if (status === "disabled") return { label: "Disabled", className: "pill gray" };
  if (status === "invalid") return { label: "Invalid key", className: "pill amber" };
  return { label: status || "Not connected", className: "pill gray" };
}

export function runStatusPill(status: string): { label: string; tone: "green" | "amber" | "red" | "blue" | "gray" } {
  if (status === "succeeded") return { label: "Completed", tone: "green" };
  if (status === "partial") return { label: "Completed with notes", tone: "amber" };
  if (status === "failed") return { label: "Failed", tone: "red" };
  if (status === "running") return { label: "Running", tone: "blue" };
  if (status === "queued") return { label: "Queued", tone: "gray" };
  return { label: status, tone: "gray" };
}
