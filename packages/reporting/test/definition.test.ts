import { describe, expect, it } from "vitest";
import {
  checkDefinition,
  MAX_TABS,
  metricsOf,
  Module,
  readDefinition,
  type ReportDefinition,
} from "../src/definition.ts";

const valid: ReportDefinition = {
  version: 1,
  controls: { range: "last_month", compare: "previous_period", filter: { dimension: "channel" } },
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
        { id: "note", type: "text", title: "What happened", body: "A good month." },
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
        },
      ],
    },
  ],
};

const withModule = (m: unknown) => ({
  ...valid,
  tabs: [{ id: "t", name: "T", modules: [m] }],
});

describe("checkDefinition", () => {
  it("accepts a definition of every module type", () => {
    const result = checkDefinition(valid);
    expect(result).toEqual({ ok: true, definition: valid });
  });

  it("accepts a custom range", () => {
    const d = {
      ...valid,
      controls: { range: { from: "2026-11-01", to: "2026-11-30" }, compare: "none" },
    };
    expect(checkDefinition(d).ok).toBe(true);
  });

  it.each([
    [
      "a setting another type uses",
      { id: "k", type: "kpis", metrics: ["spend"], chart: "line" },
      /Unrecognized key/,
    ],
    [
      "a breakdown chart with two metrics",
      { id: "c", type: "chart", chart: "bar", metrics: ["spend", "clicks"], breakdown: "channel" },
      /Metrics: a chart by a breakdown shows one metric/,
    ],
    [
      "a breakdown chart drawn as a line",
      { id: "c", type: "chart", chart: "line", metrics: ["spend"], breakdown: "channel" },
      /Chart: a chart by a breakdown is a bar chart/,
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
      "a breakdown named like a campaign field",
      { id: "c", type: "chart", chart: "bar", metrics: ["spend"], breakdown: "platform" },
      /campaign field/,
    ],
    ["an empty text module", { id: "x", type: "text", body: "  " }, /write a heading or some text/],
    ["an unknown type", { id: "x", type: "pie", metrics: ["spend"] }, /module 1/],
    ["an id with capitals", { id: "Kpis", type: "kpis", metrics: ["spend"] }, /Id: lowercase/],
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
      problems: ["Tab 1, module 1 (chart), Chart: a chart by a breakdown is a bar chart"],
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
      expect(checkDefinition({ ...valid, controls: { range, compare: "none" } }).ok).toBe(false);
    }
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
