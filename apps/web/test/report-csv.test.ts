import type { QueryResponse, QueryRow } from "@backcast/core";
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
  dimensionLabel: (k: string) => (k === "platform" ? "Platform" : "Campaign"),
};
const BOM = "﻿";
/** The file's lines, without its byte order mark. */
const linesOf = (file: string | null) => {
  const csv = file ?? "";
  expect(csv.startsWith(BOM)).toBe(true);
  return csv.slice(BOM.length).split("\r\n");
};
const row = (
  dimensions: Record<string, string | null>,
  values: Record<string, string | null>,
  from = "2026-11-01",
): QueryRow => ({ from, to: "2026-11-30", dimensions, values });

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
        row({ platform: null }, { spend: null, clicks: "2" }),
        row({ platform: "meta-ads" }, { spend: "100.00", clicks: "40" }),
      ],
      compare_rows: [
        row({ platform: null }, { spend: null, clicks: null }, "2026-10-01"),
        row({ platform: "meta-ads" }, { spend: "90.00", clicks: "30" }, "2026-10-01"),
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
    // Largest spend first, as the page shows it, each compared value kept with its row.
    expect(linesOf(csv)).toEqual([
      "Platform,Spend,Clicks,Spend (compared),Clicks (compared)",
      "Meta Ads,100.00,40,90.00,30",
      "(not set),,2,,",
      "Total,100.00,42,90.00,30",
      "",
    ]);
  });

  it("sorts and cuts a table as the module says", () => {
    const main: QueryResponse = {
      rows: [
        row({ campaign_name: "B" }, { spend: "5" }),
        row({ campaign_name: "A" }, { spend: "9" }),
        row({ campaign_name: "C" }, { spend: "1" }),
      ],
      meta,
    };
    const csv = moduleCsv(
      {
        id: "t",
        type: "table",
        rows: { breakdown: "campaign_name" },
        metrics: ["spend"],
        sort: { by: "label", direction: "asc" },
        limit: 2,
      },
      main,
      labels,
    );
    expect(linesOf(csv)).toEqual(["Campaign,Spend", "A,9", "B,5", ""]);
  });

  it("names a table's columns as the page does, its numbers exact whatever their style", () => {
    const main: QueryResponse = { rows: [row({ campaign_name: "A" }, { spend: "1234.56" })], meta };
    const csv = moduleCsv(
      {
        id: "t",
        type: "table",
        rows: { breakdown: "campaign_name" },
        metrics: ["spend"],
        labels: { label: "Ad set", spend: "Cost" },
        number_style: { spend: "compact" },
        decimals: { spend: 0 },
      },
      main,
      labels,
    );
    expect(linesOf(csv)).toEqual(["Ad set,Cost", "A,1234.56", ""]);
  });

  it("writes a breakdown chart's bars largest first, cut to its limit", () => {
    const main: QueryResponse = {
      rows: [
        row({ campaign_name: "Small" }, { spend: "1" }),
        row({ campaign_name: "None" }, { spend: null }),
        row({ campaign_name: "Big" }, { spend: "50" }),
        row({ campaign_name: "Mid" }, { spend: "20" }),
      ],
      compare_rows: [
        row({ campaign_name: "Small" }, { spend: "2" }),
        row({ campaign_name: "None" }, { spend: null }),
        row({ campaign_name: "Big" }, { spend: "40" }),
        row({ campaign_name: "Mid" }, { spend: "25" }),
      ],
      meta,
    };
    const csv = moduleCsv(
      {
        id: "c",
        type: "chart",
        chart: "bar",
        metrics: ["spend"],
        breakdown: "campaign_name",
        limit: 2,
      },
      main,
      labels,
    );
    expect(linesOf(csv)).toEqual(["Campaign,Spend,Spend (compared)", "Big,50,40", "Mid,20,25", ""]);

    // A donut's file has every value, exact: its Other slice is only drawn.
    const donut = moduleCsv(
      {
        id: "c",
        type: "chart",
        chart: "donut",
        metrics: ["spend"],
        breakdown: "campaign_name",
        limit: 2,
      },
      main,
      labels,
    );
    expect(linesOf(donut)).toEqual([
      "Campaign,Spend,Spend (compared)",
      "Big,50,40",
      "Mid,20,25",
      "Small,1,2",
      "None,,",
      "",
    ]);
  });

  it("writes a pivot: a column per period and the row's total, then each period's total", () => {
    const cell = (platform: string | null, from: string, to: string, spend: string | null) => ({
      from,
      to,
      dimensions: { platform },
      values: { spend },
    });
    const main: QueryResponse = {
      rows: [
        row({ platform: "meta-ads" }, { spend: "30" }),
        row({ platform: "google-ads" }, { spend: "50" }),
      ],
      meta,
    };
    const cells: QueryResponse = {
      rows: [
        cell("google-ads", "2026-11-01", "2026-11-15", "20"),
        cell("google-ads", "2026-11-16", "2026-11-30", "30"),
        cell("meta-ads", "2026-11-16", "2026-11-30", "30"),
      ],
      meta,
    };
    const csv = moduleCsv(
      {
        id: "p",
        type: "table",
        rows: { breakdown: "platform" },
        columns: { period: "month" },
        metrics: ["spend"],
        totals: true,
      },
      main,
      {
        ...labels,
        cells,
        totals: { rows: [row({}, { spend: "80" })], meta },
        columnTotals: {
          rows: [
            { from: "2026-11-01", to: "2026-11-15", dimensions: {}, values: { spend: "20" } },
            { from: "2026-11-16", to: "2026-11-30", dimensions: {}, values: { spend: "60" } },
          ],
          meta,
        },
      },
    );
    expect(linesOf(csv)).toEqual([
      "Platform,Spend 2026-11-01 to 2026-11-15,Spend 2026-11-16 to 2026-11-30,Spend total",
      "Google Ads,20,30,50",
      // No row in a period is no data, not zero.
      "Meta Ads,,30,30",
      "Total,20,60,80",
      "",
    ]);
    // Without its cells, a pivot has no file rather than a different one.
    const pivot = {
      id: "p",
      type: "table" as const,
      rows: { breakdown: "platform" },
      columns: { period: "month" as const },
      metrics: ["spend"],
    };
    expect(moduleCsv(pivot, main, labels)).toBeNull();
    // With only the whole's total answered, the totals row still has it.
    const partial = moduleCsv({ ...pivot, totals: true }, main, {
      ...labels,
      cells,
      totals: { rows: [row({}, { spend: "80" })], meta },
    });
    expect(linesOf(partial).at(-2)).toBe("Total,,,80");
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
    expect(csv).toBe(
      `${BOM}From,To,Spend\r\n2026-11-01,2026-11-07,10\r\n2026-11-08,2026-11-14,-1.5\r\n`,
    );
  });

  it("writes a table by period with its days", () => {
    const main: QueryResponse = {
      rows: [
        { from: "2026-11-01", to: "2026-11-07", values: { spend: "10" } },
        { from: "2026-11-08", to: "2026-11-14", values: { spend: "20" } },
      ],
      meta,
    };
    const csv = moduleCsv(
      { id: "t", type: "table", rows: { period: "week" }, metrics: ["spend"] },
      main,
      labels,
    );
    expect(linesOf(csv)).toEqual([
      "From,To,Spend",
      "2026-11-01,2026-11-07,10",
      "2026-11-08,2026-11-14,20",
      "",
    ]);
  });

  it("guards campaign names from the data", () => {
    const main: QueryResponse = {
      rows: [row({ campaign_name: "=cmd()" }, { spend: "1" })],
      meta,
    };
    const csv = moduleCsv(
      { id: "c", type: "chart", chart: "bar", metrics: ["spend"], breakdown: "campaign_name" },
      main,
      labels,
    );
    expect(linesOf(csv)[1]).toBe("'=cmd(),1");
  });
});

describe("moduleCsv with blends (ADR 0042)", () => {
  const blendMeta: QueryResponse["meta"] = {
    ...meta,
    blends: [
      {
        key: "blend.total_ad_spend",
        id: "5d7f6c1e-2a3b-4c5d-8e9f-0a1b2c3d4e5f",
        label: "Total ad spend",
        unit: "currency",
        direction: "neutral",
        definition: { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] },
        template_key: "total-ad-spend",
        archived_at: null,
        created_at: "2026-12-01T00:00:00.000Z",
        updated_at: "2026-12-01T00:00:00.000Z",
      },
    ],
  };
  const named = {
    metricLabel: (k: string) =>
      ({
        "blend.total_ad_spend": "Total ad spend (blend)",
        "spend@google-ads": "Spend (Google Ads)",
        "spend@meta-ads": "Spend (Meta Ads)",
      })[k] ?? k,
    dimensionLabel: () => "Platform",
  };
  const parted = (from: string, google: string | null, meta: string | null): QueryRow => ({
    from,
    to: from,
    values: {
      "blend.total_ad_spend": String(Number(google ?? 0) + Number(meta ?? 0)),
    },
    parts: { "blend.total_ad_spend": { "spend@google-ads": google, "spend@meta-ads": meta } },
  });

  it("puts each part beside the blend, by source, in every row, the compared ones and the total", () => {
    const main: QueryResponse = {
      rows: [parted("2026-11-01", "10", "5"), parted("2026-11-02", null, "7")],
      compare_rows: [parted("2026-10-01", "8", "4"), parted("2026-10-02", "1", null)],
      meta: blendMeta,
    };
    const totals: QueryResponse = {
      rows: [{ ...parted("2026-11-01", "10", "12"), to: "2026-11-02" }],
      compare_rows: [{ ...parted("2026-10-01", "9", "4"), to: "2026-10-02" }],
      meta: blendMeta,
    };
    const csv = moduleCsv(
      {
        id: "t",
        type: "table",
        rows: { period: "day" },
        metrics: ["blend.total_ad_spend"],
        totals: true,
      },
      main,
      { ...named, totals },
    );
    expect(linesOf(csv)).toEqual([
      "From,To,Total ad spend (blend),Spend (Google Ads),Spend (Meta Ads),Total ad spend (blend) (compared),Spend (Google Ads) (compared),Spend (Meta Ads) (compared)",
      "2026-11-01,2026-11-01,15,10,5,12,8,4",
      "2026-11-02,2026-11-02,7,,7,1,1,",
      "Total,,22,10,12,13,9,4",
      "",
    ]);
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
