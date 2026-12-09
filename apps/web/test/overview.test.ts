import { getMetric } from "@backcast/semantic";
import { describe, expect, it } from "vitest";
import {
  changeTone,
  chartGranularity,
  formatDays,
  OVERVIEW_TILES,
  overviewTiles,
  parseView,
  rangeDays,
  todayIn,
  viewQuery,
} from "../lib/overview.ts";

describe("parseView", () => {
  it("reads the range, comparison and charted metric", () => {
    expect(parseView({ range: "last-7", compare: "previous_year", metric: "spend" })).toEqual({
      range: "last-7",
      compare: "previous_year",
      metric: "spend",
    });
  });

  it("falls back to defaults for anything unknown", () => {
    expect(parseView({ range: "forever", compare: "toString", metric: "constructor" })).toEqual({
      range: "last-month",
      compare: "previous_period",
      metric: null,
    });
    expect(parseView({ range: ["last-28", "last-7"] }).range).toBe("last-28");
  });

  it("round-trips through the query string, leaving defaults out", () => {
    expect(viewQuery(parseView({}))).toBe("");
    const view = parseView({ range: "last-90", compare: "none", metric: "roas" });
    expect(viewQuery(view)).toBe("?range=last-90&compare=none&metric=roas");
    expect(parseView(Object.fromEntries(new URLSearchParams(viewQuery(view))))).toEqual(view);
  });
});

describe("overviewTiles", () => {
  it("starts a store from sales, a lead generation business from leads, and both from each", () => {
    expect(overviewTiles("online_store").slice(0, 2)).toEqual(["revenue", "orders"]);
    expect(overviewTiles("lead_generation").slice(0, 2)).toEqual(["leads", "cost_per_lead"]);
    expect(overviewTiles("both")).toEqual(expect.arrayContaining(["revenue", "leads"]));
    expect(overviewTiles("lead_generation")).not.toContain("revenue");
  });

  it("shows eight catalog metrics for every kind, each once", () => {
    for (const tiles of Object.values(OVERVIEW_TILES)) {
      expect(tiles).toHaveLength(8);
      expect(new Set(tiles).size).toBe(8);
      for (const key of tiles) expect(getMetric(key), key).toBeDefined();
    }
  });

  it("charts any tile's metric from a shared link", () => {
    expect(parseView({ metric: "cost_per_lead" }).metric).toBe("cost_per_lead");
  });
});

describe("rangeDays", () => {
  const today = "2026-12-07";
  it("ends every range by yesterday", () => {
    expect(rangeDays("last-7", today)).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(rangeDays("last-28", today)).toEqual({ from: "2026-11-09", to: "2026-12-06" });
    expect(rangeDays("last-90", today)).toEqual({ from: "2026-09-08", to: "2026-12-06" });
  });

  it("takes whole calendar months, across a year end", () => {
    expect(rangeDays("last-month", today)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(rangeDays("last-month", "2027-01-01")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(rangeDays("last-12-months", today)).toEqual({ from: "2025-12-01", to: "2026-11-30" });
  });
});

describe("todayIn", () => {
  it("is the date in the brand's zone, not the server's", () => {
    const now = new Date("2026-12-07T03:00:00Z");
    expect(todayIn("America/New_York", now)).toBe("2026-12-06");
    expect(todayIn("Asia/Tokyo", now)).toBe("2026-12-07");
  });
});

describe("chartGranularity", () => {
  it("charts days up to about a quarter, then weeks", () => {
    expect(chartGranularity("2026-09-08", "2026-12-06")).toBe("day");
    expect(chartGranularity("2025-12-01", "2026-11-30")).toBe("week");
  });
});

describe("changeTone", () => {
  it("knows which way is good", () => {
    expect(changeTone(0.1, "up")).toBe("better");
    expect(changeTone(-0.1, "up")).toBe("worse");
    expect(changeTone(0.1, "down")).toBe("worse");
    expect(changeTone(-0.1, "down")).toBe("better");
    expect(changeTone(0.0001, "up")).toBe("same");
    // Neutral metrics (spend) are neither good nor bad news.
    expect(changeTone(0.35, "neutral")).toBe("neutral");
    expect(changeTone(-0.35, "neutral")).toBe("neutral");
    expect(changeTone(0.0001, "neutral")).toBe("same");
  });
});

describe("formatDays", () => {
  it("writes a span of days in the locale", () => {
    expect(formatDays("2026-11-01", "2026-11-30", "en-US")).toBe("Nov 1\u2009–\u200930, 2026");
  });
});
