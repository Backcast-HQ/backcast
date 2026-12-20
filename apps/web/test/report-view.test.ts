import { BUILT_IN_DIMENSIONS, isIdDimension, type QueryResponse } from "@backcast/core";
import { pickChoices } from "../lib/report-run.ts";
import { describe, expect, it } from "vitest";
import {
  barParts,
  breakdownBars,
  breakdownRows,
  canShare,
  columnMax,
  comboParts,
  comparedDays,
  BUILT_IN_BREAKDOWNS,
  differenceWords,
  dimensionLabel,
  dimensionPhrase,
  isApproximate,
  isBuiltInDimension,
  donutSlices,
  funnelSteps,
  mapPlaces,
  metricInfo,
  paragraphs,
  pivotGrid,
  shade,
  sparkPaths,
  tableLines,
  unnamedIn,
  tableNumbers,
  valueLabel,
  inColumns,
  fileLabel,
  metricNames,
} from "../lib/report-view.ts";
import { funnelCrossings, stepsCrossSources } from "../lib/funnel-sources.ts";

const SHEET = "6f1c2a9e-4b7d-4c1e-9a2b-3d4e5f6a7b8c";
/** An answer with a custom metric across sources and a sheet's column (ADR 0042, 0045). */
const sourcedAnswer: QueryResponse = {
  rows: [
    {
      from: "2026-11-01",
      to: "2026-11-30",
      values: { "metric.mer": "4", [`custom.calls@${SHEET}`]: "12" },
    },
  ],
  meta: {
    currency: "USD",
    time_zone: "America/New_York",
    complete_through: "2026-11-30",
    warnings: [],
    metrics: [
      {
        key: "metric.mer",
        id: SHEET,
        label: "Whole-store ROAS (MER)",
        unit: "ratio",
        direction: "up",
        source: null,
        sources: ["google-ads", "meta-ads", "shopify"],
        definition: {
          kind: "calculated",
          op: "divide",
          left: { kind: "metric", key: "revenue@shopify" },
          right: {
            kind: "calculated",
            op: "add",
            left: { kind: "metric", key: "spend@google-ads" },
            right: { kind: "metric", key: "spend@meta-ads" },
          },
        },
        archived_at: null,
        created_at: "2026-12-01T00:00:00.000Z",
        updated_at: "2026-12-01T00:00:00.000Z",
      },
    ],
    custom_metrics: [
      {
        metric: `custom.calls@${SHEET}`,
        connections: [{ id: SHEET, name: "Call log", header: "Calls" }],
      },
    ],
  },
};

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
      dimensions: { platform: "zoomcast" },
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
      dimensions: { platform: "zoomcast" },
      values: { spend: null },
    },
  ],
  meta,
};

describe("inColumns", () => {
  it("lays a tab out as the page shows it: each column with what it holds, in order", () => {
    const ready = (module: Record<string, unknown>) => ({ kind: "ready", module }) as never;
    const runs = [
      ready({ id: "a", type: "kpis", metrics: ["spend"] }),
      ready({ id: "col", type: "column", width: "half" }),
      ready({ id: "b", type: "text", body: "x", column: "col" }),
      { kind: "broken", id: "x" } as never,
      ready({ id: "c", type: "text", body: "y", column: "col" }),
      // A column the tab doesn't have: it sits on the page.
      ready({ id: "d", type: "text", body: "z", column: "gone" }),
    ];
    const placed = inColumns(runs as { kind: string; id?: string; module?: never }[]);
    expect(
      placed.map((p) =>
        "inside" in p
          ? `${p.column.id}[${p.inside.map((r) => (r.module as unknown as { id: string }).id).join(",")}]`
          : ((p.run.module as unknown as { id: string } | undefined)?.id ?? p.run.id),
      ),
    ).toEqual(["a", "col[b,c]", "x", "d"]);
  });
});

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
      name: "Offline leads",
      unit: "count",
      direction: "neutral",
    });
  });

  it("says a sourced key's source after its name, and a custom metric's name comes from its answer", () => {
    expect(metricInfo("spend@meta-ads")).toMatchObject({
      label: "Spend · Meta Ads",
      name: "Spend",
      source: "Meta Ads",
      unit: "currency",
    });
    expect(metricInfo("ctr@google-ads", { "ctr@google-ads": "down" })).toMatchObject({
      label: "Click-through rate · Google Ads",
      unit: "percent",
      direction: "down",
    });
    expect(fileLabel(metricInfo("spend@meta-ads"))).toBe("Spend (Meta Ads)");
    // A source that counts a metric its own way says so (ADR 0050).
    expect(metricInfo("social_video_views@tiktok")).toMatchObject({
      label: "Social video views (organic and paid) · TikTok",
      name: "Social video views (organic and paid)",
      source: "TikTok",
    });
    expect(metricInfo("social_outbound_clicks@tiktok").label).toBe(
      "Social outbound clicks (bio link clicks) · TikTok",
    );
    expect(metricInfo("social_outbound_clicks@pinterest").label).toBe(
      "Social outbound clicks · Pinterest",
    );
    // A custom metric's answer names it; before one, the key's own words.
    expect(metricInfo("metric.total_ad_spend")).toMatchObject({ label: "Total ad spend" });
    const names = metricNames([sourcedAnswer]);
    expect(metricInfo("metric.mer", undefined, names)).toEqual({
      key: "metric.mer",
      label: "Whole-store ROAS (MER)",
      name: "Whole-store ROAS (MER)",
      unit: "ratio",
      direction: "up",
    });
    expect(metricInfo("metric.mer", { "metric.mer": "neutral" }, names).direction).toBe("neutral");
    expect(fileLabel(metricInfo("metric.mer", undefined, names))).toBe("Whole-store ROAS (MER)");
    expect(metricInfo(`custom.calls@${SHEET}`, undefined, names)).toMatchObject({
      label: "Calls · Call log",
      source: "Call log",
      unit: "count",
    });
  });

  it("never shows a custom metric or a rate as shares, whatever its source", () => {
    expect(canShare("spend@meta-ads")).toBe(true);
    expect(canShare("ctr@meta-ads")).toBe(false);
    expect(canShare("metric.total_ad_spend")).toBe(false);
  });

  it("names dimensions and their values for people", () => {
    expect(dimensionLabel("platform")).toBe("Platform");
    expect(dimensionLabel("campaign_name")).toBe("Campaign");
    expect(dimensionLabel("channel", new Map([["channel", "Channel group"]]))).toBe(
      "Channel group",
    );
    expect(dimensionLabel("funnel")).toBe("funnel");
    expect(valueLabel("platform", "meta-ads")).toBe("Meta Ads");
    expect(valueLabel("platform", "zoomcast")).toBe("zoomcast");
    expect(valueLabel("channel", null)).toBe("(not set)");
    expect(valueLabel("campaign_name", "meta-ads")).toBe("meta-ads");
    expect(dimensionLabel("geo.country")).toBe("Country");
    expect(dimensionLabel("geo.region")).toBe("State or region");
    expect(valueLabel("social.traffic_source", "related_video")).toBe("Suggested videos");
    expect(valueLabel("social.traffic_source", "some_new_source")).toBe("Some new source");
    expect(valueLabel("social.content_type", "short")).toBe("Shorts");
    expect(valueLabel("post.format", "reel")).toBe("Reel");
    expect(valueLabel("post.format", "status")).toBe("Text");
    expect(valueLabel("post.hour", "09")).toBe("09:00");
    expect(valueLabel("geo.country", "US")).toBe("United States");
    expect(valueLabel("geo.country", "CA")).toBe("Canada");
    expect(valueLabel("geo.country", null)).toBe("(not set)");
    expect(valueLabel("geo.region", "California")).toBe("California");
    expect(valueLabel("ad.device", "CONNECTED_TV")).toBe("Connected TV");
    expect(valueLabel("ad.ad_type", "RESPONSIVE_SEARCH_AD")).toBe("Responsive search ad");
    expect(valueLabel("ad.match_type", "PERFORMANCE_MAX")).toBe("Performance Max");
    expect(valueLabel("ad.match_type", "NEAR_PHRASE")).toBe("Near phrase");
    // A keyword or term is the searcher's own text, never reworded.
    expect(valueLabel("ad.keyword", "RUNNING_SHOES")).toBe("RUNNING_SHOES");
  });

  it("names a source's own breakdowns, and Search Console's devices", () => {
    expect(dimensionLabel("web.channel_group")).toBe("GA4 channel");
    expect(dimensionLabel("web.source")).toBe("GA4 source");
    expect(dimensionLabel("web.medium")).toBe("GA4 medium");
    expect(dimensionLabel("search.query")).toBe("Search query");
    expect(dimensionLabel("search.device")).toBe("Search device");
    // A custom key named like a built-in's label is still the brand's own.
    expect(dimensionLabel("source", new Map([["source", "Lead source"]]))).toBe("Lead source");
    // The id dimensions come with lookup tables (ADR 0043), on by default.
    expect(BUILT_IN_BREAKDOWNS).toEqual([...BUILT_IN_DIMENSIONS]);
    expect(BUILT_IN_BREAKDOWNS.filter(isIdDimension)).toContain("campaign_id");
    expect(isBuiltInDimension("web.medium")).toBe(true);
    expect(BUILT_IN_BREAKDOWNS).toContain("geo.region");
    expect(dimensionPhrase("geo.region")).toBe("state or region");
    expect(dimensionPhrase("web.channel_group")).toBe("GA4 channel");
    expect(dimensionPhrase("search.query")).toBe("search query");
    expect(dimensionPhrase("campaign_name")).toBe("campaign");
    expect(isBuiltInDimension("medium")).toBe(false);
    expect(valueLabel("search.device", "MOBILE")).toBe("Mobile");
    expect(valueLabel("search.device", "DESKTOP")).toBe("Desktop");
    expect(valueLabel("web.medium", "(none)")).toBe("(none)");
    expect(valueLabel("search.query", "MOBILE")).toBe("MOBILE");
  });
});

describe("mapPlaces", () => {
  const row = (country: string | null, sessions: string | null) => ({
    from: "2026-11-01",
    to: "2026-11-30",
    dimensions: { "geo.country": country },
    values: { sessions },
  });
  const byCountry: QueryResponse = {
    rows: [row("US", "120"), row(null, "15"), row("CA", "40"), row("GB", null)],
    compare_rows: [row("US", "100"), row(null, "10"), row("CA", "50"), row("GB", null)],
    meta: { ...meta, compare_range: { from: "2026-10-02", to: "2026-10-31" } },
  };

  it("shades places with a number, largest first, and says what it can't draw", () => {
    const { places, unplaced, blank } = mapPlaces(byCountry, "geo.country", "sessions");
    expect(places.map((p) => [p.value, p.label, p.amount, p.previous])).toEqual([
      ["US", "United States", "120", "100"],
      ["CA", "Canada", "40", "50"],
    ]);
    expect(unplaced).toMatchObject({ value: null, label: "(not set)", amount: "15" });
    expect(blank).toBe(1);
  });

  it("has nothing to shade with no rows", () => {
    expect(
      mapPlaces({ ...byCountry, rows: [], compare_rows: [] }, "geo.country", "sessions"),
    ).toEqual({ places: [], unplaced: undefined, blank: 0 });
  });
});

describe("breakdownBars", () => {
  it("puts the largest first and no data last, with each bar's compared value", () => {
    const { bars, more } = breakdownBars(byPlatform, "platform", "spend", undefined);
    expect(bars.map((b) => [b.label, b.amount, b.previous])).toEqual([
      ["Google Ads", "60", "60"],
      ["Meta Ads", "40", "20"],
      ["zoomcast", "5", null],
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

describe("donutSlices", () => {
  const row = (platform: string, spend: string | null) => ({
    from: "2026-11-01",
    to: "2026-11-30",
    dimensions: { platform },
    values: { spend },
  });

  it("gives each value above zero its share of the whole, largest first", () => {
    const { slices, left } = donutSlices(byPlatform, "platform", "spend", undefined);
    expect(slices.map((s) => [s.label, s.amount, s.share.toFixed(3), s.previous])).toEqual([
      ["Google Ads", "60", "0.571", "60"],
      ["Meta Ads", "40", "0.381", "20"],
      ["zoomcast", "5", "0.048", null],
    ]);
    expect(left).toBe(1);
  });

  it("sums the smallest past the limit as Other, so the shares come to the whole", () => {
    const rows = ["a", "b", "c", "d", "e", "f", "g", "h"].map((p, i) =>
      row(p, String(80 - i * 10)),
    );
    const response: QueryResponse = { rows, meta };
    const six = donutSlices(response, "platform", "spend", undefined).slices;
    expect(six.map((s) => s.label)).toEqual(["a", "b", "c", "d", "e", "Other"]);
    expect(six.at(-1)).toMatchObject({ amount: "60", other: true });
    expect(six.reduce((sum, s) => sum + s.share, 0)).toBeCloseTo(1);
    expect(donutSlices(response, "platform", "spend", 3).slices.map((s) => s.label)).toEqual([
      "a",
      "b",
      "Other",
    ]);
    expect(donutSlices(response, "platform", "spend", 40).slices).toHaveLength(6);
  });

  it("leaves out zero, negative and missing values, and has no slices when none is above zero", () => {
    const response: QueryResponse = { rows: [row("a", "0"), row("b", "-3"), row("c", null)], meta };
    expect(donutSlices(response, "platform", "spend", undefined)).toEqual({ slices: [], left: 3 });
  });
});

describe("breakdownRows", () => {
  it("keeps every metric per value, ordered and cut by the first", () => {
    const { rows, more } = breakdownRows(byPlatform, "platform", ["spend", "ctr"], 2);
    expect(rows.map((r) => [r.value, r.values])).toEqual([
      ["google-ads", { spend: "60", ctr: null }],
      ["meta-ads", { spend: "40", ctr: "0.01" }],
    ]);
    expect(rows[1]?.previous).toEqual({ spend: "20", ctr: null });
    expect(more).toBe(2);
    // No data goes last.
    expect(breakdownRows(byPlatform, "platform", ["spend"], undefined).rows.at(-1)?.value).toBe(
      null,
    );
  });
});

describe("table extras", () => {
  it("shades a cell by its column's largest shown value, in the column's color", () => {
    const rows = [{ values: { spend: "-80", clicks: null } }, { values: { spend: "40" } }];
    expect(columnMax(rows, ["spend", "clicks"])).toEqual({ spend: 80, clicks: 0 });
    expect(shade("80", 80, 0)).toBe("color-mix(in oklab, var(--viz-1) 36%, transparent)");
    expect(shade("40", 80, 7)).toBe("color-mix(in oklab, var(--viz-2) 21%, transparent)");
    // No data and zero get no shade.
    expect(shade(null, 80, 0)).toBeUndefined();
    expect(shade("0", 80, 0)).toBeUndefined();
    expect(shade("5", 0, 0)).toBeUndefined();
  });

  it("writes a difference in the metric's unit, a percentage's in points", () => {
    const usd = { unit: "currency" as const, currency: "USD", locale: "en-US" };
    expect(differenceWords("1500", "300", usd)).toBe("up $1,200");
    expect(differenceWords("2.5", "3", { ...usd, unit: "percent" })).toBe("down 0.50 points");
    expect(differenceWords("3", "3", usd)).toBe("no change");
    expect(differenceWords("3", null, usd)).toBeNull();
    // Too small to write is no change; one point is singular.
    expect(differenceWords("3.001", "3", usd)).toBe("no change");
    expect(differenceWords("4", "3", { ...usd, unit: "percent", decimals: 0 })).toBe("up 1 point");
  });

  it("reads a metric's number style and decimals", () => {
    const table = { number_style: { spend: "compact" as const }, decimals: { clicks: 1 } };
    expect(tableNumbers(table, "spend")).toEqual({ compact: true, decimals: undefined });
    expect(tableNumbers(table, "clicks")).toEqual({ compact: undefined, decimals: 1 });
  });
});

describe("barParts", () => {
  it("draws the metrics in the first metric's unit, stacked only when they add up", () => {
    const sums = barParts({ metrics: ["spend", "cost_per_click", "clicks"], stacked: true });
    // Cost per click shares spend's unit but is a rate, so nothing stacks.
    expect(sums.parts.map((p) => p.key)).toEqual(["spend", "cost_per_click"]);
    expect(sums.left.map((p) => p.key)).toEqual(["clicks"]);
    expect(sums.stacked).toBe(false);
    expect(barParts({ metrics: ["clicks", "orders"], stacked: true }).stacked).toBe(true);
    expect(barParts({ metrics: ["clicks", "orders"] }).stacked).toBe(false);
    expect(barParts({ metrics: ["clicks"], stacked: true }).stacked).toBe(false);
  });
});

describe("comboParts", () => {
  it("draws the last metric as a line by default, the rest as bars", () => {
    const { parts, left } = comboParts({ metrics: ["spend", "roas"] });
    expect(parts.map((p) => [p.key, p.draw, p.unit])).toEqual([
      ["spend", "bar", "currency"],
      ["roas", "line", "ratio"],
    ]);
    expect(left).toEqual([]);
  });

  it("keeps two units, one per axis, and leaves a third unit out", () => {
    const { parts, left, axes } = comboParts({
      metrics: ["spend", "cost_per_click", "clicks", "roas"],
      lines: ["roas"],
    });
    // Spend and cost per click share the currency axis; clicks are a second unit.
    expect(parts.map((p) => [p.key, p.draw])).toEqual([
      ["spend", "bar"],
      ["cost_per_click", "bar"],
      ["clicks", "bar"],
    ]);
    expect(left.map((m) => m.key)).toEqual(["roas"]);
    expect(axes).toEqual(["currency", "count"]);
  });
});

describe("funnelSteps", () => {
  const total = (values: Record<string, string | null>, before?: Record<string, string | null>) =>
    ({
      rows: [{ from: "2026-11-01", to: "2026-11-30", dimensions: {}, values }],
      ...(before
        ? {
            compare_rows: [
              { from: "2026-10-01", to: "2026-10-31", dimensions: {}, values: before },
            ],
          }
        : {}),
      meta,
    }) satisfies QueryResponse;

  it("gives each step its share of the step before and a bar against the widest", () => {
    const steps = funnelSteps(
      total(
        { "impressions@meta-ads": "10000", "clicks@meta-ads": "250", "orders@meta-ads": "10" },
        { "impressions@meta-ads": "8000", "clicks@meta-ads": "200", "orders@meta-ads": "8" },
      ),
      ["impressions@meta-ads", "clicks@meta-ads", "orders@meta-ads"],
    );
    expect(steps.map((s) => [s.label, s.amount, s.previous, s.rate, s.width])).toEqual([
      ["Impressions · Meta Ads", "10000", "8000", null, 1],
      ["Clicks · Meta Ads", "250", "200", 0.025, 0.025],
      ["Orders · Meta Ads", "10", "8", 0.04, 0.001],
    ]);
  });

  it("has no rate from a step that isn't a count, has no data or is zero", () => {
    const steps = funnelSteps(total({ spend: "500", clicks: "0", orders: "3", sessions: null }), [
      "spend",
      "clicks",
      "orders",
      "sessions",
    ]);
    expect(steps.map((s) => s.rate)).toEqual([null, null, null, null]);
    // Spend is its own scale; the counts share one.
    expect(steps.map((s) => s.width)).toEqual([1, 0, 1, 0]);
    expect(steps.map((s) => s.previous)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("never divides one source by another (ADR 0042), and names both sources", () => {
    const steps = funnelSteps(
      total({
        "impressions@google-ads": "10000",
        "clicks@google-ads": "250",
        "orders@shopify": "10",
        "sessions@ga4": "400",
      }),
      ["impressions@google-ads", "clicks@google-ads", "orders@shopify", "sessions@ga4"],
    );
    expect(steps.map((s) => [s.label, s.amount, s.rate, s.across])).toEqual([
      ["Impressions · Google Ads", "10000", null, undefined],
      // One source: a share of the step before, as always.
      ["Clicks · Google Ads", "250", 0.025, undefined],
      // Google Ads, then Shopify: both shown, no share between them.
      ["Orders · Shopify", "10", null, { from: "Google Ads", to: "Shopify" }],
      ["Sessions · Google Analytics 4", "400", null, { from: "Shopify", to: "Google Analytics 4" }],
    ]);
    // The bars still compare counts side by side, as any chart of two sources does.
    expect(steps.map((s) => s.width)).toEqual([1, 0.025, 0.001, 0.04]);
  });

  it("keeps a share between two connections' columns only within one sheet", () => {
    const other = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
    const steps = funnelSteps(
      total({
        [`custom.calls@${SHEET}`]: "100",
        [`custom.visits@${SHEET}`]: "40",
        [`custom.sales@${other}`]: "4",
      }),
      [`custom.calls@${SHEET}`, `custom.visits@${SHEET}`, `custom.sales@${other}`],
    );
    expect(steps.map((s) => s.rate)).toEqual([null, 0.4, null]);
    expect(steps[2]?.across).toEqual({ from: "a sheet or file", to: "a sheet or file" });
  });

  it("never divides a custom metric across sources by a source, or the other way", () => {
    const steps = funnelSteps(
      total({ "clicks@meta-ads": "300", "metric.total_ad_clicks": "900" }),
      ["clicks@meta-ads", "metric.total_ad_clicks"],
      undefined,
      new Map([
        [
          "metric.total_ad_clicks",
          {
            key: "metric.total_ad_clicks",
            label: "Total ad clicks",
            name: "Total ad clicks",
            unit: "count" as const,
            direction: "up" as const,
          },
        ],
      ]),
    );
    expect(steps[1]?.rate).toBeNull();
    expect(steps[1]?.across).toEqual({ from: "Meta Ads", to: "Total ad clicks" });
  });
});

describe("funnelCrossings", () => {
  it("lists neighboring steps of different sources", () => {
    expect(
      funnelCrossings(["impressions@google-ads", "clicks@google-ads", "orders@shopify"]),
    ).toEqual([{ from: "clicks@google-ads", to: "orders@shopify" }]);
    expect(funnelCrossings(["clicks@meta-ads", "metric.total_ad_clicks"])).toEqual([
      { from: "clicks@meta-ads", to: "metric.total_ad_clicks" },
    ]);
    expect(funnelCrossings(["metric.ad_clicks", "metric.ad_clicks"])).toEqual([]);
    expect(stepsCrossSources("clicks@google-ads", "clicks@google-ads")).toBe(false);
  });
});

describe("canShare", () => {
  it("allows sums and custom metrics, never a rate", () => {
    expect(canShare("spend")).toBe(true);
    expect(canShare("custom.leads")).toBe(true);
    expect(canShare("ctr")).toBe(false);
    expect(canShare("roas")).toBe(false);
  });
});

describe("pivotGrid", () => {
  const cell = (platform: string, from: string, to: string, spend: string | null) => ({
    from,
    to,
    dimensions: { platform },
    values: { spend },
  });
  const pivot = { rows: { breakdown: "platform" }, metrics: ["spend"] };

  it("puts the periods in order as columns, rows as the table orders them, a gap as no data", () => {
    const cells: QueryResponse = {
      rows: [
        cell("meta-ads", "2026-11-16", "2026-11-30", "15"),
        cell("google-ads", "2026-11-01", "2026-11-15", "25"),
        cell("google-ads", "2026-11-16", "2026-11-30", "35"),
      ],
      meta,
    };
    const grid = pivotGrid(pivot, byPlatform, cells, (r) => r.from);
    expect(grid.columns.map((c) => c.label)).toEqual(["2026-11-01", "2026-11-16"]);
    expect(grid.rows.slice(0, 2).map((r) => [r.label, r.cells, r.total])).toEqual([
      ["Google Ads", ["25", "35"], "60"],
      ["Meta Ads", [null, "15"], "40"],
    ]);
    expect(grid.totals).toBeUndefined();
  });

  it("has no column for a period after the last complete day", () => {
    const cells: QueryResponse = {
      rows: [
        cell("google-ads", "2026-11-23", "2026-11-29", "25"),
        cell("google-ads", "2026-11-30", "2026-12-06", null),
        cell("google-ads", "2026-12-07", "2026-12-10", null),
      ],
      meta,
    };
    const grid = pivotGrid(pivot, byPlatform, cells, (r) => r.from);
    expect(grid.columns.map((c) => c.from)).toEqual(["2026-11-23", "2026-11-30"]);
  });
});

describe("values a lookup has no name for (ADR 0043)", () => {
  const byLookup: QueryResponse = {
    rows: [
      {
        from: "2026-11-01",
        to: "2026-11-30",
        dimensions: { form_name: "Contact form" },
        values: { leads: "9" },
      },
      {
        from: "2026-11-01",
        to: "2026-11-30",
        dimensions: { form_name: "f_77" },
        values: { leads: "4" },
      },
      {
        from: "2026-11-01",
        to: "2026-11-30",
        dimensions: { form_name: null },
        values: { leads: "1" },
      },
    ],
    meta: {
      ...meta,
      lookups: [
        {
          key: "form_name",
          label: "Form name",
          source: "ga4",
          dimension: "web.event_name",
          fallback: "raw",
          entries: 1,
          updated_at: "2026-11-01T00:00:00Z",
          unnamed: ["f_77"],
        },
      ],
    },
  };

  it("are read from the answer's lookups, only for that dimension", () => {
    expect([...unnamedIn(byLookup, "form_name")]).toEqual(["f_77"]);
    expect([...unnamedIn(byLookup, "platform")]).toEqual([]);
    expect([...unnamedIn(byPlatform, "form_name")]).toEqual([]);
  });

  it("are marked in a breakdown's bars and a table's rows, never a name or (not set)", () => {
    const { bars } = breakdownBars(byLookup, "form_name", "leads", undefined);
    expect(bars.map((b) => [b.label, b.unnamed ?? false])).toEqual([
      ["Contact form", false],
      ["f_77", true],
      ["(not set)", false],
    ]);
    const { lines } = tableLines(
      { rows: { breakdown: "form_name" }, metrics: ["leads"] },
      byLookup,
      () => "",
    );
    expect(lines.filter((l) => l.unnamed).map((l) => l.label)).toEqual(["f_77"]);
  });
});

describe("tableLines", () => {
  const label = (r: { from: string }) => r.from;

  it("orders a breakdown by its first metric, largest first, unless sorted", () => {
    const rows = { breakdown: "platform" };
    expect(
      tableLines({ rows, metrics: ["spend", "ctr"] }, byPlatform, label).lines.map((l) => l.label),
    ).toEqual(["Google Ads", "Meta Ads", "zoomcast", "(not set)"]);
    const byCtr = tableLines(
      { rows, metrics: ["spend", "ctr"], sort: { by: "ctr", direction: "asc" }, limit: 3 },
      byPlatform,
      label,
    );
    // Ascending still puts no data last.
    expect(byCtr.lines.map((l) => l.label)).toEqual(["Meta Ads", "(not set)", "zoomcast"]);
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
      "zoomcast",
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
  const resolved = {
    range: { id: "dates", days: { from: "2026-11-01", to: "2026-11-30" } },
    compare: { id: "vs", value: "previous_period" as const },
    filters: [],
  };
  const answered = (
    id: string,
    compareRange: { from: string; to: string } | undefined,
    extra: Record<string, unknown> = {},
  ) => ({
    kind: "ready" as const,
    module: { id, type: "kpis" as const, metrics: ["spend"], ...extra },
    compiled: {
      range: resolved.range.days,
      compare: "previous_period" as const,
      queries: [],
      notes: [],
    },
    answers: {
      main: {
        ok: true as const,
        response: {
          rows: [],
          meta: { ...meta, ...(compareRange ? { compare_range: compareRange } : {}) },
        },
      },
    },
  });
  const oct = { from: "2026-10-01", to: "2026-10-31" };

  it("takes the compared days the modules that follow the report were answered with", () => {
    // A stream behind cut the days, so the API compared with October 3 to 31, not all October.
    const cut = { from: "2026-10-03", to: "2026-10-31" };
    expect(comparedDays({ resolved, modules: [answered("a", cut), answered("b", cut)] })).toEqual(
      cut,
    );
  });

  it("leaves out modules with their own dates or comparison, text, and failed answers", () => {
    const own = answered(
      "own",
      { from: "2025-11-01", to: "2025-11-30" },
      {
        ignore_controls: ["vs"],
        compare: "previous_year",
      },
    );
    const failed = {
      ...answered("x", undefined),
      answers: { main: { ok: false as const, message: "no" } },
    };
    const text = {
      kind: "ready" as const,
      module: { id: "t", type: "text" as const, body: "Hi" },
      compiled: answered("t", undefined).compiled,
      answers: {},
    };
    expect(comparedDays({ resolved, modules: [own, failed, text, answered("a", oct)] })).toEqual(
      oct,
    );
  });

  it("says nothing when the modules differ, none compared, or the report compares with nothing", () => {
    const nov = { from: "2026-10-02", to: "2026-10-31" };
    expect(
      comparedDays({ resolved, modules: [answered("a", oct), answered("b", nov)] }),
    ).toBeNull();
    expect(comparedDays({ resolved, modules: [answered("a", undefined)] })).toBeNull();
    expect(
      comparedDays({
        resolved: { ...resolved, compare: { id: "vs", value: "none" } },
        modules: [answered("a", oct)],
      }),
    ).toBeNull();
  });
});

describe("pickChoices", () => {
  const row = (query: string, spend: string | null, clicks: string | null) => ({
    from: "2026-03-01",
    to: "2026-03-31",
    dimensions: { "search.query": query },
    values: { spend, search_clicks: clicks },
  });
  it("sorts by the first metric with a value, biggest first, and caps the list", () => {
    const rows = [
      row("a", null, "2"),
      row("b", null, "9"),
      row("c", null, null),
      row("d", null, "5"),
    ];
    expect(pickChoices(rows, ["spend", "search_clicks"], "search.query")).toEqual(["b", "d", "a"]);
    expect(pickChoices(rows, ["spend", "search_clicks"], "search.query", 2)).toEqual(["b", "d"]);
    // A row without the sorting metric but with another goes last.
    const mixed = [row("e", "3", null), ...rows];
    expect(pickChoices(mixed, ["search_clicks", "spend"], "search.query")).toEqual([
      "b",
      "d",
      "a",
      "e",
    ]);
  });
});

describe("isApproximate", () => {
  it("is true only for the rates Google estimates the base of", () => {
    expect(isApproximate("search_impression_share")).toBe(true);
    expect(isApproximate("search_lost_is_budget")).toBe(true);
    expect(isApproximate("ctr")).toBe(false);
    expect(isApproximate("spend")).toBe(false);
    expect(isApproximate("custom.score")).toBe(false);
  });
});
