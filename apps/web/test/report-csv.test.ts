import type { QueryResponse } from "@backcast/core";
import { describe, expect, it } from "vitest";
import { csvCell, csvFileName, moduleCsv } from "../lib/report-csv.ts";

const meta: QueryResponse["meta"] = {
  currency: "USD",
  time_zone: "America/New_York",
  complete_through: "2026-11-30",
  warnings: [],
};
const labels = {
  metricLabel: (k: string) => ({ spend: "Spend", clicks: "Clicks" })[k] ?? k,
  dimensionLabel: (k: string) => (k === "platform" ? "Platform" : k),
  valueLabel: (_d: string, v: string | null) => v ?? "(not set)",
};

describe("csvCell", () => {
  it("leaves numbers and plain text alone, and empties no data", () => {
    expect(csvCell("-12.50")).toBe("-12.50");
    expect(csvCell("1200")).toBe("1200");
    expect(csvCell("Spring sale")).toBe("Spring sale");
    expect(csvCell(null)).toBe("");
  });

  it("writes text a spreadsheet would run as text", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("+1 offer")).toBe("'+1 offer");
    expect(csvCell("-sale")).toBe("'-sale");
    expect(csvCell("@here")).toBe("'@here");
    expect(csvCell("\tx")).toBe("'\tx");
  });

  it("quotes commas, quotes and line breaks", () => {
    expect(csvCell('Say "hi", then')).toBe('"Say ""hi"", then"');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
    expect(csvCell("=a,b")).toBe('"\'=a,b"');
  });
});

describe("moduleCsv", () => {
  it("writes a table by a dimension, with its comparison and totals", () => {
    const main: QueryResponse = {
      rows: [
        {
          from: "2026-11-01",
          to: "2026-11-30",
          dimensions: { platform: "meta_ads" },
          values: { spend: "100.00", clicks: "40" },
        },
        {
          from: "2026-11-01",
          to: "2026-11-30",
          dimensions: { platform: null },
          values: { spend: null, clicks: "2" },
        },
      ],
      compare_rows: [
        {
          from: "2026-10-01",
          to: "2026-10-31",
          dimensions: { platform: "meta_ads" },
          values: { spend: "90.00", clicks: "30" },
        },
        {
          from: "2026-10-01",
          to: "2026-10-31",
          dimensions: { platform: null },
          values: { spend: null, clicks: null },
        },
      ],
      meta,
    };
    const totals: QueryResponse = {
      rows: [{ from: "2026-11-01", to: "2026-11-30", values: { spend: "100.00", clicks: "42" } }],
      compare_rows: [
        { from: "2026-10-01", to: "2026-10-31", values: { spend: "90.00", clicks: "30" } },
      ],
      meta,
    };
    const csv = moduleCsv(
      {
        id: "t",
        type: "table",
        rows: { breakdown: "platform" },
        metrics: ["spend", "clicks"],
        totals: true,
      },
      main,
      { ...labels, totals },
    );
    expect(csv.split("\r\n")).toEqual([
      "Platform,Spend,Clicks,Spend (compared),Clicks (compared)",
      "meta_ads,100.00,40,90.00,30",
      "(not set),,2,,",
      "Total,100.00,42,90.00,30",
      "",
    ]);
  });

  it("writes rows over time with their days", () => {
    const main: QueryResponse = {
      rows: [
        { from: "2026-11-01", to: "2026-11-07", values: { spend: "10" } },
        { from: "2026-11-08", to: "2026-11-14", values: { spend: "-1.5" } },
      ],
      meta,
    };
    const csv = moduleCsv(
      { id: "c", type: "chart", chart: "line", metrics: ["spend"] },
      main,
      labels,
    );
    expect(csv).toBe("From,To,Spend\r\n2026-11-01,2026-11-07,10\r\n2026-11-08,2026-11-14,-1.5\r\n");
  });

  it("guards campaign names from the data", () => {
    const main: QueryResponse = {
      rows: [
        {
          from: "2026-11-01",
          to: "2026-11-30",
          dimensions: { campaign_name: "=cmd()" },
          values: { spend: "1" },
        },
      ],
      meta,
    };
    const csv = moduleCsv(
      { id: "c", type: "chart", chart: "bar", metrics: ["spend"], breakdown: "campaign_name" },
      main,
      labels,
    );
    expect(csv.split("\r\n")[1]).toBe("'=cmd(),1");
  });
});

describe("csvFileName", () => {
  it("makes a safe file name", () => {
    expect(csvFileName("Monthly report: Spend by platform")).toBe(
      "monthly-report-spend-by-platform.csv",
    );
    expect(csvFileName("***")).toBe("report.csv");
  });
});
