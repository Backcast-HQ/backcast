import type { QueryResponse } from "@backcast/core";
import { describe, expect, it } from "vitest";
import {
  breakdownBars,
  comparedDays,
  dimensionLabel,
  metricInfo,
  paragraphs,
  sparkPaths,
  tableLines,
  valueLabel,
} from "../lib/report-view.ts";

const meta = { currency: "USD", time_zone: "UTC", complete_through: "2026-11-30", warnings: [] };
const byPlatform: QueryResponse = {
  rows: [
    {
      from: "2026-11-01",
      to: "2026-11-30",
      dimensions: { platform: "meta-ads" },
      values: { spend: "40", ctr: "0.01" },
    },
    {
      from: "2026-11-01",
      to: "2026-11-30",
      dimensions: { platform: "google-ads" },
      values: { spend: "60", ctr: null },
    },
    {
      from: "2026-11-01",
      to: "2026-11-30",
      dimensions: { platform: null },
      values: { spend: null, ctr: "0.02" },
    },
    {
      from: "2026-11-01",
      to: "2026-11-30",
      dimensions: { platform: "tiktok" },
      values: { spend: "5", ctr: "0.03" },
    },
  ],
  compare_rows: [
    {
      from: "2026-10-01",
      to: "2026-10-30",
      dimensions: { platform: "meta-ads" },
      values: { spend: "20" },
    },
    {
      from: "2026-10-01",
      to: "2026-10-30",
      dimensions: { platform: "google-ads" },
      values: { spend: "60" },
    },
    {
      from: "2026-10-01",
      to: "2026-10-30",
      dimensions: { platform: null },
      values: { spend: null },
    },
    {
      from: "2026-10-01",
      to: "2026-10-30",
      dimensions: { platform: "tiktok" },
      values: { spend: null },
    },
  ],
  meta,
};

describe("labels", () => {
  it("names catalog metrics from the catalog, with a module's own direction", () => {
    expect(metricInfo("spend")).toMatchObject({
      label: "Spend",
      unit: "currency",
      direction: "neutral",
    });
    expect(metricInfo("spend", { spend: "down" }).direction).toBe("down");
    expect(metricInfo("custom.offline_leads")).toEqual({
      key: "custom.offline_leads",
      label: "Offline leads",
      unit: "count",
      direction: "neutral",
    });
  });

  it("names dimensions and their values for people", () => {
    expect(dimensionLabel("platform")).toBe("Platform");
    expect(dimensionLabel("campaign_name")).toBe("Campaign");
    expect(dimensionLabel("channel", new Map([["channel", "Channel group"]]))).toBe(
      "Channel group",
    );
    expect(dimensionLabel("funnel")).toBe("funnel");
    expect(valueLabel("platform", "meta-ads")).toBe("Meta Ads");
    expect(valueLabel("platform", "tiktok")).toBe("tiktok");
    expect(valueLabel("channel", null)).toBe("(not set)");
    expect(valueLabel("campaign_name", "meta-ads")).toBe("meta-ads");
  });
});

describe("breakdownBars", () => {
  it("puts the largest first and no data last, with each bar's compared value", () => {
    const { bars, more } = breakdownBars(byPlatform, "platform", "spend", undefined);
    expect(bars.map((b) => [b.label, b.amount, b.previous])).toEqual([
      ["Google Ads", "60", "60"],
      ["Meta Ads", "40", "20"],
      ["tiktok", "5", null],
      ["(not set)", null, null],
    ]);
    expect(more).toBe(0);
  });

  it("shows at most the limit and counts the rest", () => {
    const { bars, more } = breakdownBars(byPlatform, "platform", "spend", 2);
    expect(bars.map((b) => b.label)).toEqual(["Google Ads", "Meta Ads"]);
    expect(more).toBe(2);
  });
});

describe("tableLines", () => {
  const label = (r: { from: string }) => r.from;

  it("orders a breakdown by its first metric, largest first, unless sorted", () => {
    const rows = { breakdown: "platform" };
    expect(
      tableLines({ rows, metrics: ["spend", "ctr"] }, byPlatform, label).lines.map((l) => l.label),
    ).toEqual(["Google Ads", "Meta Ads", "tiktok", "(not set)"]);
    const byCtr = tableLines(
      { rows, metrics: ["spend", "ctr"], sort: { by: "ctr", direction: "asc" }, limit: 3 },
      byPlatform,
      label,
    );
    // Ascending still puts no data last.
    expect(byCtr.lines.map((l) => l.label)).toEqual(["Meta Ads", "(not set)", "tiktok"]);
    expect(byCtr.more).toBe(1);
    const byName = tableLines(
      { rows, metrics: ["spend"], sort: { by: "label", direction: "asc" } },
      byPlatform,
      label,
    );
    expect(byName.lines.map((l) => l.label)).toEqual([
      "(not set)",
      "Google Ads",
      "Meta Ads",
      "tiktok",
    ]);
    expect(byName.lines[1]?.previous).toEqual({ spend: "60" });
  });

  it("keeps periods oldest first unless sorted", () => {
    const weeks: QueryResponse = {
      rows: [
        { from: "2026-11-02", to: "2026-11-08", values: { spend: "1" } },
        { from: "2026-11-09", to: "2026-11-15", values: { spend: "3" } },
      ],
      meta,
    };
    const rows = { period: "week" as const };
    expect(
      tableLines({ rows, metrics: ["spend"] }, weeks, label).lines.map((l) => l.label),
    ).toEqual(["2026-11-02", "2026-11-09"]);
    expect(
      tableLines(
        { rows, metrics: ["spend"], sort: { by: "label", direction: "desc" } },
        weeks,
        label,
      ).lines.map((l) => l.label),
    ).toEqual(["2026-11-09", "2026-11-02"]);
  });
});

describe("text and trend lines", () => {
  it("splits text on blank lines and keeps it as text", () => {
    expect(paragraphs("One\nstill one\n\n  \n<b>Two</b>  \n\n")).toEqual([
      "One\nstill one",
      "<b>Two</b>",
    ]);
    expect(paragraphs(undefined)).toEqual([]);
  });

  it("draws a trend line that breaks at gaps and never drops to zero", () => {
    expect(sparkPaths(["1", null, "3", "2"])).toBe("M0.00 22.00 M66.67 2.00 L100.00 12.00");
    expect(sparkPaths(["1"])).toBeNull();
    expect(sparkPaths(["5", "5"])).toBe("M0.00 22.00 L100.00 22.00");
  });
});

describe("comparedDays", () => {
  it("shifts the report's days as the query API does, or gives none", () => {
    const nov = { from: "2026-11-01", to: "2026-11-30" };
    expect(comparedDays(nov, "previous_period")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(comparedDays(nov, "previous_year")).toEqual({ from: "2025-11-01", to: "2025-11-30" });
    const days = { from: "2026-11-10", to: "2026-12-09" };
    expect(comparedDays(days, "previous_period")).toEqual({ from: "2026-10-11", to: "2026-11-09" });
    expect(comparedDays({ from: "2028-02-29", to: "2028-03-05" }, "previous_year")).toEqual({
      from: "2027-02-28",
      to: "2027-03-05",
    });
    expect(comparedDays(nov, "none")).toBeNull();
  });
});
