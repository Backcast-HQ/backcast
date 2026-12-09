import { describe, expect, it } from "vitest";
import {
  apiSunsetWarnings,
  backfillWindows,
  checkRestatement,
  incrementalWindow,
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
