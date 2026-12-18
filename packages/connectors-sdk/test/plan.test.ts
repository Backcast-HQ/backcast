import { describe, expect, it } from "vitest";
import {
  apiSunsetWarnings,
  backfillWindows,
  checkLiveIds,
  checkRestatement,
  incrementalWindow,
  liveIdsDue,
  isDateString,
  nextState,
  addDays,
  daysBetween,
} from "../src/index.ts";

const stream = { restatementWindowDays: 60, reportingLagDays: 0, backfillDays: 365 };

describe("dates", () => {
  it("validates real calendar dates only", () => {
    expect(isDateString("2026-02-28")).toBe(true);
    expect(isDateString("2026-02-30")).toBe(false);
    expect(isDateString("2026-2-3")).toBe(false);
  });

  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysBetween("2026-12-01", "2026-12-07")).toBe(6);
  });
});

describe("incrementalWindow", () => {
  it("covers the restatement window, inclusive, ending today", () => {
    expect(incrementalWindow(stream, "2026-12-07")).toEqual({
      from: "2026-10-09",
      to: "2026-12-07",
    });
  });

  it("ends before today by the reporting lag", () => {
    const gsc = { ...stream, restatementWindowDays: 5, reportingLagDays: 3 };
    expect(incrementalWindow(gsc, "2026-12-07")).toEqual({ from: "2026-11-30", to: "2026-12-04" });
  });
});

describe("backfillWindows", () => {
  it("starts just before the incremental window and works backwards in 30-day chunks", () => {
    expect(backfillWindows(stream, "2026-12-07", null)).toEqual([
      { from: "2026-09-09", to: "2026-10-08" },
      { from: "2026-08-10", to: "2026-09-08" },
      { from: "2026-07-11", to: "2026-08-09" },
    ]);
  });

  it("continues from the earliest date loaded and stops at the backfill horizon", () => {
    const short = { ...stream, backfillDays: 100 };
    // Horizon: 2026-12-07 minus 99 days = 2026-08-30.
    expect(backfillWindows(short, "2026-12-07", { backfilledFrom: "2026-09-15" })).toEqual([
      { from: "2026-08-30", to: "2026-09-14" },
    ]);
    expect(backfillWindows(short, "2026-12-07", { backfilledFrom: "2026-08-30" })).toEqual([]);
  });

  it("loads the whole year across runs with no gaps or overlaps", () => {
    let state: { backfilledFrom: string | null } = { backfilledFrom: null };
    const days = new Set<string>();
    const first = incrementalWindow(stream, "2026-12-07");
    for (let d = first.from; d <= first.to; d = addDays(d, 1)) days.add(d);
    for (let run = 0; run < 10; run++) {
      for (const w of backfillWindows(stream, "2026-12-07", state)) {
        for (let d = w.from; d <= w.to; d = addDays(d, 1)) {
          expect(days.has(d), d).toBe(false);
          days.add(d);
        }
        state = { backfilledFrom: w.from };
      }
    }
    expect(days.size).toBe(365);
  });
});

describe("liveIdsDue", () => {
  const weekly = { liveIds: { everyHours: 168 } };
  const now = "2026-12-16T12:00:00.000Z";
  const hoursAgo = (h: number) => new Date(Date.parse(now) - h * 3_600_000).toISOString();
  const state = (liveIdsAt: string | null, liveIdsTriedAt: string | null) => ({
    liveIdsAt,
    liveIdsTriedAt,
  });

  it("never lists a stream without liveIds", () => {
    expect(liveIdsDue({}, null, now)).toBe(false);
  });

  it("lists first, then once the last finished listing is a week old, with slack", () => {
    expect(liveIdsDue(weekly, null, now)).toBe(true);
    expect(liveIdsDue(weekly, state(null, null), now)).toBe(true);
    expect(liveIdsDue(weekly, state(hoursAgo(100), hoursAgo(100.1)), now)).toBe(false);
    expect(liveIdsDue(weekly, state(hoursAgo(167.75), hoursAgo(168)), now)).toBe(true);
    // A finish in the future (clock skew) doesn't hold it back.
    expect(liveIdsDue(weekly, state(hoursAgo(-5), hoursAgo(-5)), now)).toBe(true);
  });

  it("tries a failed listing again at most once a day", () => {
    // Started after the last finish and never finished: it failed.
    expect(liveIdsDue(weekly, state(hoursAgo(200), hoursAgo(3)), now)).toBe(false);
    expect(liveIdsDue(weekly, state(hoursAgo(200), hoursAgo(25)), now)).toBe(true);
    expect(liveIdsDue(weekly, state(null, hoursAgo(3)), now)).toBe(false);
    expect(liveIdsDue(weekly, state(null, hoursAgo(25)), now)).toBe(true);
  });
});

describe("checkLiveIds", () => {
  it("deletes what's missing when it's few, or nothing's held", () => {
    expect(checkLiveIds({ held: 0, missing: 0, listed: 0 })).toEqual({ safe: true });
    expect(checkLiveIds({ held: 100, missing: 0, listed: 100 })).toEqual({ safe: true });
    // Up to 10 always; past that, up to a tenth.
    expect(checkLiveIds({ held: 20, missing: 10, listed: 10 })).toEqual({ safe: true });
    expect(checkLiveIds({ held: 1000, missing: 100, listed: 900 })).toEqual({ safe: true });
  });

  it("holds an empty listing, one that deletes everything, or one sharply smaller", () => {
    expect(checkLiveIds({ held: 5, missing: 5, listed: 0 })).toMatchObject({
      safe: false,
      reason:
        "The weekly check found no records on the platform, though Backcast holds 5, so nothing was removed.",
    });
    expect(checkLiveIds({ held: 3, missing: 3, listed: 7 })).toMatchObject({
      safe: false,
      reason:
        "The weekly check found none of the 3 records Backcast holds still on the platform, so nothing was removed.",
    });
    expect(checkLiveIds({ held: 1000, missing: 101, listed: 899 })).toMatchObject({
      safe: false,
      reason:
        "The weekly check found 101 of 1,000 records no longer on the platform (10.1%), over the 10% limit, so nothing was removed.",
    });
    expect(checkLiveIds({ held: 120, missing: 24, listed: 96 })).toMatchObject({
      reason: expect.stringContaining("24 of 120 records no longer on the platform (20%)"),
    });
    expect(checkLiveIds({ held: 1, missing: 1, listed: 4 })).toMatchObject({
      reason: expect.stringContaining("the one record Backcast holds"),
    });
    expect(checkLiveIds({ held: 50, missing: 11, listed: 39 })).toMatchObject({ safe: false });
  });
});

describe("checkRestatement", () => {
  it("allows equal, growing or modestly shrinking windows", () => {
    expect(checkRestatement({ existingRows: 0, newRows: 0 })).toEqual({ safe: true });
    expect(checkRestatement({ existingRows: 100, newRows: 120 })).toEqual({ safe: true });
    expect(checkRestatement({ existingRows: 100, newRows: 50 })).toEqual({ safe: true });
  });

  it("holds an empty read over existing rows", () => {
    expect(checkRestatement({ existingRows: 10, newRows: 0 })).toMatchObject({ safe: false });
  });

  it("holds a read that loses more than half the rows", () => {
    const d = checkRestatement({ existingRows: 100, newRows: 49 });
    expect(d).toMatchObject({ safe: false });
    expect(d.safe ? "" : d.reason).toMatch(/51.0% fewer/);
  });
});

describe("nextState", () => {
  const ok = (from: string, to: string) =>
    ({ ok: true, window: { from, to }, cursor: "c", at: "2026-12-07T10:00:00Z" }) as const;

  it("starts fresh and records the earliest date loaded", () => {
    expect(nextState(null, ok("2026-10-09", "2026-12-07"))).toEqual({
      cursor: "c",
      backfilledFrom: "2026-10-09",
      lastSuccessAt: "2026-12-07T10:00:00Z",
      status: "ok",
      consecutiveFailures: 0,
      notBefore: null,
      lastFullAt: null,
      liveIdsAt: null,
      liveIdsTriedAt: null,
    });
  });

  it("only moves backfilledFrom earlier", () => {
    const s = nextState(null, ok("2026-09-01", "2026-09-30"));
    expect(nextState(s, ok("2026-10-09", "2026-12-07")).backfilledFrom).toBe("2026-09-01");
  });

  it("counts failures and keeps the last good cursor", () => {
    const s = nextState(null, ok("2026-10-09", "2026-12-07"));
    const failed = nextState(nextState(s, { ok: false, status: "failing" }), {
      ok: false,
      status: "reauth_required",
    });
    expect(failed).toMatchObject({
      cursor: "c",
      status: "reauth_required",
      consecutiveFailures: 2,
    });
  });
});

describe("apiSunsetWarnings", () => {
  const api = (sunsetsOn: string | null) => ({
    version: "v1",
    sunsetsOn,
    docsUrl: "https://x.test",
  });

  it("warns within 90 days, including after the sunset", () => {
    const warnings = apiSunsetWarnings(
      [
        { id: "soon", api: api("2027-03-01") },
        { id: "later", api: api("2027-06-01") },
        { id: "never", api: api(null) },
        { id: "past", api: api("2026-12-01") },
      ],
      "2026-12-07",
    );
    expect(warnings.map((w) => [w.connector, w.daysLeft])).toEqual([
      ["soon", 84],
      ["past", -6],
    ]);
  });
});
