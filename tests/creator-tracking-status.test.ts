import { describe, expect, it } from "vitest";
import { getCreatorTrackingStatus } from "@/lib/creators/status";

describe("creator tracking status", () => {
  const base = {
    enabled: true,
    pending: false,
    platform: "youtube",
    lastScrapedAt: "2026-12-24T00:30:00.000Z",
    nextRunAt: "2026-12-25T00:30:00.000Z",
    lastError: null,
    metadataError: null,
    metadataStatus: "synced",
  };

  it("shows active creators with their next scheduled run", () => {
    const status = getCreatorTrackingStatus(base);
    expect(status.kind).toBe("active");
    expect(status.label).toContain("Active · next run");
    expect(status.label).toContain("25 Dec");
  });

  it("shows Syncing… while a sync is in flight", () => {
    expect(getCreatorTrackingStatus({ ...base, syncing: true })).toMatchObject({
      kind: "syncing",
      label: "Syncing…",
    });
  });

  it("shows No videos yet for pending YouTube creators and No posts yet for other platforms", () => {
    expect(
      getCreatorTrackingStatus({ ...base, pending: true, lastScrapedAt: null }),
    ).toMatchObject({ kind: "pending", label: "No videos yet" });
    expect(
      getCreatorTrackingStatus({
        ...base,
        platform: "x",
        pending: true,
        lastScrapedAt: null,
      }),
    ).toMatchObject({ kind: "pending", label: "No posts yet" });
  });

  it("shows Paused when tracking is disabled", () => {
    expect(getCreatorTrackingStatus({ ...base, enabled: false })).toMatchObject({
      kind: "paused",
      label: "Paused",
    });
  });

  it("surfaces real scrape and metadata error messages", () => {
    expect(
      getCreatorTrackingStatus({ ...base, lastError: "Budget cap reached" }),
    ).toMatchObject({ kind: "error", label: "Error: Budget cap reached" });
    expect(
      getCreatorTrackingStatus({
        ...base,
        metadataStatus: "pending",
        metadataError: "YouTube returned a consent page",
      }),
    ).toMatchObject({ kind: "error", label: "Error: YouTube returned a consent page" });
  });
});
