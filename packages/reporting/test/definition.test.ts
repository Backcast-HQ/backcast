import { describe, expect, it } from "vitest";
import {
  checkDefinition,
  comboLines,
  isDataModule,
  MAX_SUBTITLE,
  MAX_TABS,
  metricsOf,
  Module,
  readDefinition,
  type ReportDefinition,
} from "../src/definition.ts";

const valid: ReportDefinition = {
  version: 1,
  controls: [
    { id: "dates", type: "date_range", default: "last_month", interactive: true },
    { id: "vs", type: "compare", default: "previous_period", interactive: true },
    { id: "platform", type: "filter", dimension: "platform", default: [], interactive: true },
    {
      id: "funnel",
      type: "filter",
      label: "Funnel",
      dimension: "funnel",
      default: ["Top"],
      interactive: false,
    },
  ],
  tabs: [
    {
      id: "summary",
      name: "Summary",
      modules: [
        { id: "kpis", type: "kpis", metrics: ["revenue", "orders", "roas"], targets: true },
        { id: "trend", type: "chart", chart: "line", metrics: ["revenue"], width: "half" },
        {
          id: "by-channel",
          type: "chart",
          chart: "bar",
          metrics: ["spend"],
          breakdown: "channel",
          limit: 6,
        },
        {
          id: "table",
          type: "table",
          rows: { breakdown: "channel" },
          metrics: ["spend", "clicks", "ctr"],
          totals: true,
          sort: { by: "spend", direction: "desc" },
          directions: { spend: "neutral" },
        },
        { id: "targets", type: "targets" },
        {
          id: "note",
          type: "text",
          title: "What happened",
          subtitle: "Shopify and Meta",
          body: "A good month.",
        },
      ],
    },
    {
      id: "store",
      name: "Store",
      modules: [
        {
          id: "sales",
          type: "table",
          rows: { period: "week" },
          metrics: ["gross_sales", "custom.offline_leads"],
          revenue_basis: "gross",
          ignore_controls: ["dates", "vs", "funnel"],
          range: "year_to_date",
          compare: "previous_year",
          filters: [{ dimension: "campaign_name", values: ["Brand", null] }],
        },
      ],
    },
  ],
};

const withRange = (range: unknown) =>
  valid.controls.map((c) => (c.type === "date_range" ? { ...c, default: range } : c));

const withModule = (m: unknown) => ({
  ...valid,
  tabs: [{ id: "t", name: "T", modules: [m] }],
});

describe("checkDefinition", () => {
  it("accepts sourced keys and custom metrics (ADR 0042, 0045), with their own settings", () => {
    const table = {
      id: "t",
      type: "table",
      rows: { breakdown: "campaign_name" },
      metrics: ["metric.total_ad_spend", "spend@meta-ads", "spend@google-ads"],
      sort: { by: "metric.total_ad_spend", direction: "desc" },
      directions: { "spend@meta-ads": "down" },
      number_style: { "metric.total_ad_spend": "compact" },
      totals: true,
    };
    expect(checkDefinition(withModule(table)).ok).toBe(true);
  });

  it("accepts a definition of every module type", () => {
    const result = checkDefinition(valid);
    expect(result).toEqual({ ok: true, definition: valid });
  });

  it("draws a donut only by a breakdown", () => {
    const chart = { id: "c", type: "chart", metrics: ["spend"] };
    expect(Module.safeParse({ ...chart, chart: "donut", breakdown: "platform" }).success).toBe(
      true,
    );
    expect(Module.safeParse({ ...chart, chart: "donut" }).success).toBe(false);
    expect(Module.safeParse({ ...chart, chart: "line", breakdown: "platform" }).success).toBe(
      false,
    );
  });

  it("draws a funnel of at least two steps, never by a breakdown", () => {
    const chart = { id: "c", type: "chart", chart: "funnel" };
    expect(Module.safeParse({ ...chart, metrics: ["clicks", "orders"] }).success).toBe(true);
    expect(Module.safeParse({ ...chart, metrics: ["clicks"] }).success).toBe(false);
    expect(Module.safeParse({ ...chart, metrics: ["clicks"], breakdown: "platform" }).success).toBe(
      false,
    );
  });

  it("draws a combo of bars and lines over time, keeping a metric as bars", () => {
    const chart = { id: "c", type: "chart", chart: "combo" };
    const ok = (m: object) => Module.safeParse({ ...chart, ...m }).success;
    expect(ok({ metrics: ["spend", "roas"] })).toBe(true);
    expect(ok({ metrics: ["spend", "clicks", "roas"], lines: ["roas"] })).toBe(true);
    expect(ok({ metrics: ["spend"] })).toBe(false);
    expect(ok({ metrics: ["spend", "roas"], lines: ["spend", "roas"] })).toBe(false);
    expect(ok({ metrics: ["spend", "roas"], lines: ["ctr"] })).toBe(false);
    expect(ok({ metrics: ["spend", "roas"], breakdown: "platform" })).toBe(false);
    // Lines belong to a combo only.
    expect(
      Module.safeParse({
        id: "c",
        type: "chart",
        chart: "line",
        metrics: ["spend", "roas"],
        lines: ["roas"],
      }).success,
    ).toBe(false);
    expect(comboLines({ metrics: ["spend", "roas"] })).toEqual(["roas"]);
    expect(comboLines({ metrics: ["spend", "roas"], lines: ["spend"] })).toEqual(["spend"]);
  });

  it("draws bars by a breakdown for up to four metrics, stacked or upright", () => {
    const bars = { id: "b", type: "chart", chart: "bar", breakdown: "platform" };
    const ok = (m: object) => Module.safeParse({ ...bars, ...m }).success;
    expect(ok({ metrics: ["spend", "clicks"], stacked: true, vertical: true })).toBe(true);
    expect(ok({ metrics: ["spend"], vertical: true })).toBe(true);
    // Stacking needs two metrics; neither setting is for a chart over time.
    expect(ok({ metrics: ["spend"], stacked: true })).toBe(false);
    const overTime = { id: "b", type: "chart", chart: "bar", metrics: ["spend", "clicks"] };
    expect(Module.safeParse({ ...overTime, stacked: true }).success).toBe(false);
    expect(Module.safeParse({ ...overTime, vertical: true }).success).toBe(false);
  });

  it("shades a table, names its columns, writes its numbers and puts the change in a column", () => {
    const table = {
      id: "t",
      type: "table",
      rows: { breakdown: "platform" },
      metrics: ["spend", "clicks"],
    };
    const ok = (m: object) => Module.safeParse({ ...table, ...m }).success;
    expect(
      ok({
        shading: true,
        change_columns: true,
        change_as: "difference",
        labels: { label: "Channel", spend: "Cost" },
        number_style: { spend: "compact" },
        decimals: { spend: 1, clicks: 0 },
      }),
    ).toBe(true);
    // Only for what the table shows.
    expect(ok({ labels: { orders: "Sales" } })).toBe(false);
    expect(ok({ number_style: { orders: "compact" } })).toBe(false);
    expect(ok({ decimals: { orders: 1 } })).toBe(false);
    expect(ok({ decimals: { spend: 5 } })).toBe(false);
    expect(ok({ labels: { spend: " " } })).toBe(false);
    // How to write the change needs change columns; a pivot isn't compared.
    expect(ok({ change_as: "percent" })).toBe(false);
    expect(ok({ metrics: ["spend"], columns: { period: "month" }, change_columns: true })).toBe(
      false,
    );
  });

  it("draws a pie of one metric, only by a breakdown", () => {
    const pie = { id: "p", type: "chart", chart: "pie", metrics: ["spend"] };
    expect(Module.safeParse({ ...pie, breakdown: "platform", limit: 4 }).success).toBe(true);
    expect(Module.safeParse(pie).success).toBe(false);
    expect(
      Module.safeParse({ ...pie, breakdown: "platform", metrics: ["spend", "orders"] }).success,
    ).toBe(false);
  });

  it("draws a map of one metric, only by country or by state or region", () => {
    const map = { id: "m", type: "chart", chart: "map", metrics: ["sessions"] };
    expect(Module.safeParse({ ...map, breakdown: "geo.country" }).success).toBe(true);
    expect(Module.safeParse({ ...map, breakdown: "geo.region" }).success).toBe(true);
    expect(Module.safeParse(map).success).toBe(false);
    expect(Module.safeParse({ ...map, breakdown: "platform" }).success).toBe(false);
    expect(Module.safeParse({ ...map, breakdown: "geo.region", limit: 10 }).success).toBe(false);
    expect(
      Module.safeParse({ ...map, breakdown: "geo.region", metrics: ["sessions", "orders"] })
        .success,
    ).toBe(false);
  });

  it("shows one metric on a scorecard, as a data module", () => {
    const card = { id: "s", type: "scorecard" };
    expect(Module.safeParse({ ...card, metrics: ["revenue"], spark: true }).success).toBe(true);
    expect(Module.safeParse({ ...card, metrics: ["revenue", "orders"] }).success).toBe(false);
    expect(Module.safeParse({ ...card, metrics: [] }).success).toBe(false);
    expect(Module.safeParse({ ...card, metrics: ["revenue"], chart: "line" }).success).toBe(false);
    expect(isDataModule({ type: "scorecard" })).toBe(true);
    expect(isDataModule({ type: "text" })).toBe(false);
    // Its controls are checked as any data module's.
    const report = {
      ...valid,
      tabs: [
        { id: "t", name: "T", modules: [{ ...card, metrics: ["revenue"], range: "last_7_days" }] },
      ],
    };
    expect(checkDefinition(report).ok).toBe(false);
  });

  it("stacks modules in a column on their tab, never a column in a column", () => {
    const tab = (modules: unknown[]) => ({ ...valid, tabs: [{ id: "t", name: "T", modules }] });
    const column = { id: "c", type: "column", width: "half", divider: true };
    const kpis = { id: "k", type: "kpis", metrics: ["revenue"] };
    expect(Module.safeParse(column).success).toBe(true);
    expect(Module.safeParse({ ...column, metrics: ["revenue"] }).success).toBe(false);
    expect(isDataModule({ type: "column" })).toBe(false);
    expect(checkDefinition(tab([column, { ...kpis, column: "c" }])).ok).toBe(true);
    // An empty column is a valid page; readers just don't see it.
    expect(checkDefinition(tab([column, kpis])).ok).toBe(true);
    // The column must be one on its own tab.
    expect(checkDefinition(tab([{ ...kpis, column: "nope" }])).ok).toBe(false);
    expect(checkDefinition(tab([{ ...kpis, column: "k" }])).ok).toBe(false);
    expect(
      checkDefinition({
        ...valid,
        tabs: [
          { id: "a", name: "A", modules: [column] },
          { id: "b", name: "B", modules: [{ ...kpis, column: "c" }] },
        ],
      }).ok,
    ).toBe(false);
    // A column doesn't sit in another.
    expect(checkDefinition(tab([column, { ...column, id: "d", column: "c" }])).ok).toBe(false);
  });

  it("pivots a table by a breakdown into columns by period, for one metric", () => {
    const table = { id: "t", type: "table", columns: { period: "month" } };
    const by = { rows: { breakdown: "platform" } };
    expect(Module.safeParse({ ...table, ...by, metrics: ["spend"] }).success).toBe(true);
    expect(Module.safeParse({ ...table, ...by, metrics: ["spend", "clicks"] }).success).toBe(false);
    expect(
      Module.safeParse({ ...table, rows: { period: "day" }, metrics: ["spend"] }).success,
    ).toBe(false);
  });

  it("takes a subtitle on any module, trimmed, never blank or too long", () => {
    const kpis = { id: "k", type: "kpis", metrics: ["revenue"] };
    expect(Module.parse({ ...kpis, subtitle: "  Shopify  " }).subtitle).toBe("Shopify");
    expect(Module.parse({ id: "h", type: "text", title: "Paid", subtitle: "Google Ads" })).toEqual({
      id: "h",
      type: "text",
      title: "Paid",
      subtitle: "Google Ads",
    });
    expect(Module.safeParse({ ...kpis, subtitle: " " }).success).toBe(false);
    expect(Module.safeParse({ ...kpis, subtitle: "x".repeat(MAX_SUBTITLE + 1) }).success).toBe(
      false,
    );
  });

  it("takes every width on the 12-column grid, and no other", () => {
    for (const width of ["full", "two_thirds", "half", "third", "quarter", "sixth"]) {
      expect(Module.safeParse({ id: "k", type: "kpis", metrics: ["spend"], width }).success).toBe(
        true,
      );
    }
    expect(
      Module.safeParse({ id: "k", type: "kpis", metrics: ["spend"], width: "fifth" }).success,
    ).toBe(false);
  });

  it("takes a height of one to four rows, and no other", () => {
    const kpis = { id: "k", type: "kpis", metrics: ["spend"] };
    for (const height of [1, 2, 3, 4]) {
      expect(Module.safeParse({ ...kpis, height }).success).toBe(true);
    }
    for (const height of [0, 5, 1.5, "2"]) {
      expect(Module.safeParse({ ...kpis, height }).success).toBe(false);
    }
  });

  it("accepts a custom range", () => {
    const d = { ...valid, controls: withRange({ from: "2026-11-01", to: "2026-11-30" }) };
    expect(checkDefinition(d).ok).toBe(true);
  });

  it.each([
    [
      "a setting another type uses",
      { id: "k", type: "kpis", metrics: ["spend"], chart: "line" },
      /Unrecognized key/,
    ],
    [
      "a donut with two metrics",
      {
        id: "c",
        type: "chart",
        chart: "donut",
        metrics: ["spend", "clicks"],
        breakdown: "channel",
      },
      /Metrics: a donut, pie or map shows one metric/,
    ],
    [
      "a breakdown chart drawn as a line",
      { id: "c", type: "chart", chart: "line", metrics: ["spend"], breakdown: "channel" },
      /Chart: a chart by a breakdown is bars, a donut, a pie or a map/,
    ],
    [
      "a limit on a chart over time",
      { id: "c", type: "chart", chart: "line", metrics: ["spend"], limit: 5 },
      /Limit: a limit is for a chart by a breakdown/,
    ],
    [
      "a metric twice",
      { id: "k", type: "kpis", metrics: ["spend", "spend"] },
      /Metrics: each metric once/,
    ],
    ["no metrics", { id: "k", type: "kpis", metrics: [] }, /Metrics: pick a metric/],
    [
      "too many KPIs",
      { id: "k", type: "kpis", metrics: ["a", "b", "c", "d", "e", "f", "g", "h", "i"] },
      /at most 8 metrics/,
    ],
    [
      "a key that isn't a metric's shape",
      { id: "k", type: "kpis", metrics: ["Spend; drop table"] },
      /a metric key/,
    ],
    [
      "a direction for a metric not shown",
      { id: "k", type: "kpis", metrics: ["spend"], directions: { clicks: "up" } },
      /Directions: a direction is set for a metric the module doesn't show/,
    ],
    [
      "a sort by a metric not shown",
      {
        id: "t",
        type: "table",
        rows: { period: "month" },
        metrics: ["spend"],
        sort: { by: "clicks", direction: "asc" },
      },
      /sort by the label or a metric the table shows/,
    ],
    [
      "table rows by both",
      {
        id: "t",
        type: "table",
        rows: { period: "month", breakdown: "channel" },
        metrics: ["spend"],
      },
      /Rows/,
    ],
    [
      "a breakdown named like a campaign field that isn't built in",
      { id: "c", type: "chart", chart: "bar", metrics: ["spend"], breakdown: "campaign_type" },
      /Breakdown/,
    ],
    [
      "two filters on one dimension",
      {
        id: "k",
        type: "kpis",
        metrics: ["spend"],
        filters: [
          { dimension: "platform", values: ["meta-ads"] },
          { dimension: "platform", values: ["google-ads"] },
        ],
      },
      /Filters: filter each dimension once/,
    ],
    [
      "ignoring a control the report doesn't have",
      { id: "k", type: "kpis", metrics: ["spend"], ignore_controls: ["nope"] },
      /Ignored controls: the report has no control "nope"/,
    ],
    [
      "ignoring the date range without a range of its own",
      { id: "k", type: "kpis", metrics: ["spend"], ignore_controls: ["dates"] },
      /Date range: a module that ignores the report's date range sets its own/,
    ],
    [
      "its own comparison while following the report's",
      { id: "k", type: "kpis", metrics: ["spend"], compare: "none" },
      /Comparison: a module sets its own comparison only when it ignores the report's/,
    ],
    [
      "more filtered dimensions than one query takes",
      {
        id: "k",
        type: "kpis",
        metrics: ["spend"],
        filters: ["a", "b", "c", "d"].map((dimension) => ({ dimension, values: ["x"] })),
      },
      /at most 5 dimensions/,
    ],
    [
      "a blank subtitle",
      { id: "k", type: "kpis", metrics: ["spend"], subtitle: " " },
      /Subtitle: can't be empty/,
    ],
    ["an empty text module", { id: "x", type: "text", body: "  " }, /write a heading or some text/],
    ["an unknown type", { id: "x", type: "pie", metrics: ["spend"] }, /module 1/],
    ["an id with capitals", { id: "Kpis", type: "kpis", metrics: ["spend"] }, /Id: lowercase/],
    [
      "a bare key beside sourced ones, which one query can't read (ADR 0042)",
      { id: "k", type: "kpis", metrics: ["spend@meta-ads", "clicks"] },
      /pick every metric with its source, or none so/,
    ],
    [
      "a custom metric beside a bare key",
      { id: "k", type: "kpis", metrics: ["metric.total_ad_spend", "revenue"] },
      /pick every metric with its source, or none so/,
    ],
    [
      "a blend's key, which blends no longer have (ADR 0045)",
      { id: "k", type: "kpis", metrics: ["blend.total_ad_spend"] },
      /a metric key/,
    ],
  ])("refuses %s, in words", (_, module, message) => {
    const result = checkDefinition(withModule(module));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems.join("\n")).toMatch(message);
  });

  it("names where a problem is", () => {
    const result = checkDefinition(
      withModule({
        id: "c",
        type: "chart",
        chart: "line",
        metrics: ["spend"],
        breakdown: "channel",
      }),
    );
    expect(result).toEqual({
      ok: false,
      problems: [
        "Tab 1, module 1 (chart), Chart: a chart by a breakdown is bars, a donut, a pie or a map",
      ],
    });
  });

  it("refuses two modules with one id, across tabs", () => {
    const d = structuredClone(valid);
    const [, second] = d.tabs;
    const [first] = second?.modules ?? [];
    if (first) first.id = "kpis";
    const result = checkDefinition(d);
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.problems).toContain("Tab 2, module 1 (table), Id: two modules share an id");
  });

  it("refuses two tabs with one id, no tabs, and too many", () => {
    const tab = { ...valid.tabs[0], id: "store", name: "Store", modules: [] };
    const twice = { ...valid, tabs: [tab, { ...tab, modules: [] }] };
    expect(checkDefinition(twice)).toMatchObject({
      ok: false,
      problems: ["Tab 2, Id: two tabs share an id"],
    });
    expect(checkDefinition({ ...valid, tabs: [] })).toMatchObject({ ok: false });
    const many = Array.from({ length: MAX_TABS + 1 }, (_, i) => ({
      id: `t${i}`,
      name: "T",
      modules: [],
    }));
    expect(checkDefinition({ ...valid, tabs: many })).toMatchObject({ ok: false });
  });

  it("refuses a range past the query API's limit, or backwards", () => {
    for (const range of [
      { from: "2020-01-01", to: "2026-01-01" },
      { from: "2026-02-01", to: "2026-01-01" },
      { from: "1999-12-30", to: "2000-01-02" },
      "last_week",
    ]) {
      expect(checkDefinition({ ...valid, controls: withRange(range) }).ok).toBe(false);
    }
  });

  it("refuses controls that don't add up", () => {
    const [dates, vs, platform, funnel] = valid.controls;
    for (const controls of [
      [vs, platform],
      [dates, dates, vs],
      [dates, vs, platform, { ...platform, id: "platform-2" }],
      [dates, vs, { ...platform, dimension: "Platform" }],
      [dates, vs, { ...platform, default: ["x", "x"] }],
      [dates, { ...vs, interactive: "yes" }],
    ]) {
      expect(checkDefinition({ ...valid, controls }).ok).toBe(false);
    }
    expect(checkDefinition({ ...valid, controls: [vs, funnel, dates] }).ok).toBe(true);
  });

  it("refuses a version it doesn't know", () => {
    expect(checkDefinition({ ...valid, version: 2 }).ok).toBe(false);
  });
});

describe("readDefinition", () => {
  it("reads a valid definition module by module", () => {
    const result = readDefinition(valid);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.definition.tabs[0]?.modules.every((m) => m.ok)).toBe(true);
    expect(result.definition.controls).toEqual(valid.controls);
  });

  it("keeps the rest of a tab when one module no longer parses", () => {
    const stored = structuredClone(valid) as unknown as { tabs: { modules: unknown[] }[] };
    const modulesOf = stored.tabs[0]?.modules ?? [];
    modulesOf[1] = { id: "trend", type: "chart", chart: "pie", metrics: ["spend"] };
    const result = readDefinition(stored);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const modules = result.definition.tabs[0]?.modules ?? [];
    expect(modules[0]).toMatchObject({ ok: true });
    expect(modules[1]).toMatchObject({ ok: false, id: "trend" });
    expect(modules[1]?.ok === false && modules[1]?.problems[0]).toMatch(/^Chart: /);
    expect(modules[2]).toMatchObject({ ok: true });
  });

  it("still reads a module that no longer fits the report's controls", () => {
    const stored = structuredClone(valid) as unknown as { tabs: { modules: unknown[] }[] };
    stored.tabs[0]?.modules.push({
      id: "k",
      type: "kpis",
      metrics: ["spend"],
      ignore_controls: ["gone"],
    });
    const result = readDefinition(stored);
    expect(result.ok && result.definition.tabs[0]?.modules.at(-1)?.ok).toBe(true);
  });

  it("keeps the rest of a tab when a module has no id", () => {
    const stored = structuredClone(valid) as unknown as { tabs: { modules: unknown[] }[] };
    stored.tabs[0]?.modules.push({ type: "text" });
    const result = readDefinition(stored);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const modules = result.definition.tabs[0]?.modules ?? [];
    expect(modules.at(-1)).toMatchObject({ ok: false, id: "module-7" });
    expect(modules.slice(0, -1).every((m) => m.ok)).toBe(true);
  });

  it("refuses a report saved by a newer version, and a broken frame", () => {
    expect(readDefinition({ ...valid, version: 7 })).toEqual({
      ok: false,
      problems: ["This report was saved by a newer version of Backcast."],
    });
    expect(readDefinition({ version: 1, tabs: [] }).ok).toBe(false);
    expect(readDefinition(null).ok).toBe(false);
  });
});

describe("metricsOf", () => {
  it("lists every metric once, in order of first use", () => {
    expect(metricsOf(valid)).toEqual([
      "revenue",
      "orders",
      "roas",
      "spend",
      "clicks",
      "ctr",
      "gross_sales",
      "custom.offline_leads",
    ]);
  });
});

describe("Module", () => {
  it("leaves absent settings absent, so a stored module round-trips", () => {
    const m = { id: "k", type: "kpis", metrics: ["spend"] };
    expect(Module.parse(m)).toEqual(m);
  });
});
