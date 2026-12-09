import { describe, expect, it } from "vitest";
import {
  describeChange,
  lastCompleteMonth,
  monthLabel,
  monthLastYear,
  monthSpan,
  parseReportView,
  previousMonth,
  recentMonths,
} from "../lib/report.ts";

describe("months", () => {
  it("spans a month, leap Februaries included", () => {
    expect(monthSpan("2026-11")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(monthSpan("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });

  it("steps back a month and a year, across the new year", () => {
    expect(previousMonth("2026-01")).toBe("2025-12");
    expect(monthLastYear("2026-11")).toBe("2025-11");
  });

  it("offers only finished months, latest first", () => {
    expect(lastCompleteMonth("2026-12-15")).toBe("2026-11");
    expect(lastCompleteMonth("2026-12-01")).toBe("2026-11");
    expect(recentMonths("2026-02-03", 3)).toEqual(["2026-01", "2025-12", "2025-11"]);
  });

  it("names a month", () => {
    expect(monthLabel("2026-11", "en-US")).toBe("November 2026");
  });
});

describe("parseReportView", () => {
  it("reads the month and whether internal targets show", () => {
    expect(parseReportView({ month: "2026-10", internal: "1" }, "2026-12-15")).toEqual({
      month: "2026-10",
      internal: true,
    });
  });

  it("falls back to the last complete month, and hides internal targets", () => {
    for (const month of [undefined, "2026-12", "2027-01", "nope", "2026-13"]) {
      expect(parseReportView({ month }, "2026-12-15")).toEqual({
        month: "2026-11",
        internal: false,
      });
    }
  });
});

describe("describeChange", () => {
  it("says which way in words", () => {
    expect(describeChange("112", "100", "en-US")).toBe("up 12%");
    expect(describeChange("96.5", "100", "en-US")).toBe("down 3.5%");
    expect(describeChange("100", "100", "en-US")).toBe("no change");
    expect(describeChange("100", null, "en-US")).toBe("–");
  });
});
