import { describe, expect, it } from "vitest";
import {
  getZonedParts,
  isWorkspaceDue,
  latestDailySlot,
  nextDailyRunAt,
  parseDailyTime,
  pickDueWorkspaces,
  timezoneShortLabel,
  zonedTimeToUtc,
  type SchedulerCandidate,
} from "@/lib/scraping/time";

function candidate(overrides: Partial<SchedulerCandidate> = {}): SchedulerCandidate {
  return {
    workspaceId: "ws-test",
    timezone: "Asia/Kolkata",
    dailyTime: "06:00",
    nextRunAt: null,
    lastRunAt: null,
    activeRuns: 0,
    ...overrides,
  };
}

describe("daily time parsing", () => {
  it("parses valid HH:MM and rejects invalid values", () => {
    expect(parseDailyTime("06:00")).toEqual({ hour: 6, minute: 0 });
    expect(parseDailyTime("23:59")).toEqual({ hour: 23, minute: 59 });
    expect(parseDailyTime("24:00")).toBeNull();
    expect(parseDailyTime("06:60")).toBeNull();
    expect(parseDailyTime("6am")).toBeNull();
    expect(parseDailyTime(null)).toBeNull();
  });
});

describe("timezone schedule math", () => {
  it("computes the next 06:00 IST run before and after the daily time", () => {
    // 2026-12-23T19:33Z = 2026-12-24 01:03 IST -> today 06:00 IST = 00:30Z
    const morning = nextDailyRunAt("06:00", "Asia/Kolkata", new Date("2026-12-23T19:33:00Z"));
    expect(morning.toISOString()).toBe("2026-12-24T00:30:00.000Z");
    // 2026-12-24T01:00Z = 06:30 IST -> tomorrow 06:00 IST = 2026-12-25T00:30Z
    const after = nextDailyRunAt("06:00", "Asia/Kolkata", new Date("2026-12-24T01:00:00Z"));
    expect(after.toISOString()).toBe("2026-12-25T00:30:00.000Z");
  });

  it("computes UTC and DST-aware times", () => {
    expect(nextDailyRunAt("06:00", "UTC", new Date("2026-12-24T05:00:00Z")).toISOString()).toBe(
      "2026-12-24T06:00:00.000Z",
    );
    // US DST begins 2026-03-08; 06:00 is EDT (UTC-4) after the switch.
    const ny = nextDailyRunAt("06:00", "America/New_York", new Date("2026-03-08T12:00:00Z"));
    expect(ny.toISOString()).toBe("2026-03-09T10:00:00.000Z");
    const beforeDst = nextDailyRunAt("06:00", "America/New_York", new Date("2026-03-07T12:00:00Z"));
    expect(beforeDst.toISOString()).toBe("2026-03-08T10:00:00.000Z");
  });

  it("converts zoned wall time to UTC and falls back to UTC for bad timezones", () => {
    expect(zonedTimeToUtc(2026, 12, 24, 6, 0, 0, "Asia/Kolkata").toISOString()).toBe(
      "2026-12-24T00:30:00.000Z",
    );
    expect(zonedTimeToUtc(2026, 12, 24, 6, 0, 0, "Not/A_Zone").toISOString()).toBe(
      "2026-12-24T06:00:00.000Z",
    );
    expect(getZonedParts(new Date("2026-12-23T19:33:00Z"), "Asia/Kolkata")).toMatchObject({
      year: 2026,
      month: 12,
      day: 24,
      hour: 1,
      minute: 3,
    });
    expect(timezoneShortLabel("Asia/Kolkata")).toBe("IST");
  });

  it("finds the latest daily slot", () => {
    const slotAfter = latestDailySlot("06:00", "Asia/Kolkata", new Date("2026-12-24T01:00:00Z"));
    expect(slotAfter?.toISOString()).toBe("2026-12-24T00:30:00.000Z");
    const slotBefore = latestDailySlot("06:00", "Asia/Kolkata", new Date("2026-12-23T23:00:00Z"));
    expect(slotBefore?.toISOString()).toBe("2026-12-23T00:30:00.000Z");
  });
});

describe("due workspace selection", () => {
  const now = new Date("2026-12-24T01:00:00Z"); // 06:30 IST

  it("is not due before nextRunAt and is due once nextRunAt has passed", () => {
    expect(
      isWorkspaceDue(candidate({ nextRunAt: new Date("2026-12-25T00:30:00Z") }), now),
    ).toBe(false);
    expect(
      isWorkspaceDue(candidate({ nextRunAt: new Date("2026-12-24T00:30:00Z") }), now),
    ).toBe(true);
  });

  it("does not re-run the same due slot after lastRunAt caught up", () => {
    const slot = new Date("2026-12-24T00:30:00Z");
    expect(
      isWorkspaceDue(candidate({ nextRunAt: slot, lastRunAt: new Date("2026-12-24T00:45:00Z") }), now),
    ).toBe(false);
    expect(
      isWorkspaceDue(candidate({ nextRunAt: slot, lastRunAt: new Date("2026-12-23T00:45:00Z") }), now),
    ).toBe(true);
  });

  it("never schedules a workspace with an active run", () => {
    expect(
      isWorkspaceDue(
        candidate({ nextRunAt: new Date("2026-12-24T00:30:00Z"), activeRuns: 1 }),
        now,
      ),
    ).toBe(false);
  });

  it("falls back to daily_time in the workspace timezone when nextRunAt is null", () => {
    expect(isWorkspaceDue(candidate({ nextRunAt: null, lastRunAt: null }), now)).toBe(true);
    expect(
      isWorkspaceDue(
        candidate({ nextRunAt: null, lastRunAt: new Date("2026-12-24T00:40:00Z") }),
        now,
      ),
    ).toBe(false);
    // 05:30 IST before today's 06:00 slot: latest slot is yesterday; not run yet -> due (catch-up)
    const early = new Date("2026-12-23T23:30:00Z");
    expect(isWorkspaceDue(candidate({ nextRunAt: null, lastRunAt: null }), early)).toBe(true);
    expect(
      isWorkspaceDue(
        candidate({ nextRunAt: null, lastRunAt: new Date("2026-12-23T01:00:00Z") }),
        early,
      ),
    ).toBe(false);
  });

  it("picks only due workspaces and honors the concurrency ceiling", () => {
    const list: SchedulerCandidate[] = [
      candidate({ workspaceId: "due-1", nextRunAt: new Date("2026-12-24T00:30:00Z") }),
      candidate({ workspaceId: "future", nextRunAt: new Date("2026-12-25T00:30:00Z") }),
      candidate({ workspaceId: "active", nextRunAt: new Date("2026-12-24T00:30:00Z"), activeRuns: 1 }),
      candidate({ workspaceId: "done", nextRunAt: new Date("2026-12-24T00:30:00Z"), lastRunAt: new Date("2026-12-24T00:40:00Z") }),
      candidate({ workspaceId: "seeded-like", nextRunAt: new Date("2026-12-24T23:59:59Z") }),
    ];
    const due = pickDueWorkspaces(list, now);
    expect(due.map((w) => w.workspaceId)).toEqual(["due-1"]);
    const capped = pickDueWorkspaces(
      [candidate({ workspaceId: "busy", activeRuns: 2, nextRunAt: new Date("2026-12-24T00:30:00Z") })],
      now,
      2,
    );
    expect(capped).toHaveLength(0);
  });
});
