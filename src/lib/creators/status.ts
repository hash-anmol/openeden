import { fmtDayTime } from "./format";

export type CreatorTrackingStatusKind =
  | "syncing"
  | "dead_letter"
  | "error"
  | "paused"
  | "pending"
  | "active";

export interface CreatorTrackingStatusInput {
  enabled: boolean;
  pending: boolean;
  platform?: string | null;
  lastScrapedAt?: string | null;
  nextRunAt?: string | null;
  lastError?: string | null;
  lastErrorKind?: string | null;
  deadLetterAt?: string | null;
  metadataError?: string | null;
  metadataStatus?: string | null;
  syncing?: boolean;
}

export interface CreatorTrackingStatusView {
  kind: CreatorTrackingStatusKind;
  label: string;
  detail: string | null;
  tone: "ok" | "warn" | "error" | "muted" | "info";
}

export function getCreatorTrackingStatus(
  input: CreatorTrackingStatusInput,
): CreatorTrackingStatusView {
  if (input.syncing) {
    return {
      kind: "syncing",
      label: "Syncing…",
      detail: "Fetching public profile details.",
      tone: "info",
    };
  }
  const error = (input.lastError || input.metadataError || "").trim();
  if (input.deadLetterAt) {
    const kindLabel =
      input.lastErrorKind === "permanent" ? "permanent error" : "retries exhausted";
    return {
      kind: "dead_letter",
      label: `Dead-lettered · ${kindLabel}`,
      detail: error
        ? `${error} · Automatic retries stopped. Use Retry now to clear.`
        : "Automatic retries stopped. Use Retry now to clear.",
      tone: "error",
    };
  }
  if (error) {
    return {
      kind: "error",
      label: `Error: ${error}`,
      detail: error,
      tone: "error",
    };
  }
  if (!input.enabled) {
    return { kind: "paused", label: "Paused", detail: "Tracking is paused.", tone: "muted" };
  }
  const empty = input.pending || (!input.lastScrapedAt && input.pending);
  if (empty) {
    const noun = input.platform === "youtube" || !input.platform ? "videos" : "posts";
    return {
      kind: "pending",
      label: `No ${noun} yet`,
      detail: input.nextRunAt ? `Next run ${fmtDayTime(input.nextRunAt)} UTC` : null,
      tone: "warn",
    };
  }
  if (input.nextRunAt) {
    const next = fmtDayTime(input.nextRunAt);
    return {
      kind: "active",
      label: `Active · next run ${next} UTC`,
      detail: `Next run ${next} UTC`,
      tone: "ok",
    };
  }
  return {
    kind: "active",
    label: "Active",
    detail: "Waiting for the next scheduled run.",
    tone: "ok",
  };
}
