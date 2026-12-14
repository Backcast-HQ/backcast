import { describe, expect, it } from "vitest";
import { autoGranularity, RANGE_PRESETS, resolvePreset } from "../src/dates.ts";

describe("resolvePreset", () => {
  const today = "2026-12-15";

  it.each([
    ["last_7_days", "2026-12-08", "2026-12-14"],
    ["last_28_days", "2026-11-17", "2026-12-14"],
    ["last_30_days", "2026-11-15", "2026-12-14"],
    ["last_90_days", "2026-09-16", "2026-12-14"],
    ["this_month", "2026-12-01", "2026-12-14"],
    ["last_month", "2026-11-01", "2026-11-30"],
    ["this_quarter", "2026-10-01", "2026-12-14"],
    ["last_quarter", "2026-07-01", "2026-09-30"],
    ["year_to_date", "2026-01-01", "2026-12-14"],
    ["last_12_months", "2025-12-01", "2026-11-30"],
  ] as const)("%s ends yesterday at the latest", (preset, from, to) => {
    expect(resolvePreset(preset, today)).toEqual({ from, to });
  });

  it("never reaches today", () => {
    for (const day of ["2026-01-01", "2026-03-01", "2024-02-29", "2026-07-01"]) {
      for (const preset of RANGE_PRESETS) {
        const r = resolvePreset(preset, day);
        expect(r.to < day).toBe(true);
        expect(r.from <= r.to).toBe(true);
      }
    }
  });

  it("on the first of a month, this month is the month just ended", () => {
    expect(resolvePreset("this_month", "2026-03-01")).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(resolvePreset("last_month", "2026-03-01")).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
  });

  it("crosses a year", () => {
    expect(resolvePreset("last_month", "2026-01-10")).toEqual({
      from: "2025-12-01",
      to: "2025-12-31",
    });
    expect(resolvePreset("last_quarter", "2026-02-10")).toEqual({
      from: "2025-10-01",
      to: "2025-12-31",
    });
  });
});

describe("autoGranularity", () => {
  it("is by day up to a month, by week to about six months, then by month", () => {
    expect(autoGranularity({ from: "2026-11-01", to: "2026-12-01" })).toBe("day");
    expect(autoGranularity({ from: "2026-11-01", to: "2026-12-02" })).toBe("week");
    expect(autoGranularity({ from: "2026-06-01", to: "2026-11-29" })).toBe("week");
    expect(autoGranularity({ from: "2026-01-01", to: "2026-12-31" })).toBe("month");
  });
});
