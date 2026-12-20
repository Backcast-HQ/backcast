import { QueryRequest } from "@backcast/core/query";
import { describe, expect, it } from "vitest";
import { compileModule, requestKey, type CompileContext } from "../src/compile.ts";
import { resolveControls, type Controls, type ResolvedControls } from "../src/controls.ts";
import type { Module } from "../src/definition.ts";

const brandId = "00000000-0000-4000-8000-000000000001";
const controls: Controls = [
  { id: "dates", type: "date_range", default: "last_month", interactive: true },
  { id: "vs", type: "compare", default: "previous_period", interactive: true },
];
const TODAY = "2026-12-09";
const ctx: CompileContext = {
  brandId,
  today: TODAY,
  controls,
  resolved: resolveControls(controls, {}, TODAY),
};
/** The context with some resolved values changed, as a viewer's picks would. */
const view = (r: Partial<ResolvedControls>): CompileContext => ({
  ...ctx,
  resolved: { ...ctx.resolved, ...r },
});
const days = (from: string, to: string) => ({ range: { id: "dates", days: { from, to } } });
const span = { brand_id: brandId, from: "2026-11-01", to: "2026-11-30" };

/** Every request a module makes must be one the query API accepts. */
function compile(module: Module, context: CompileContext = ctx) {
  const compiled = compileModule(module, context);
  for (const q of compiled.queries) expect(QueryRequest.safeParse(q.request).success).toBe(true);
  return compiled;
}

describe("compileModule", () => {
  it("KPIs: one total with the comparison and targets, and a daily trend", () => {
    const { queries } = compile({
      id: "k",
      type: "kpis",
      metrics: ["revenue", "roas"],
      targets: true,
      spark: true,
    });
    expect(queries).toEqual([
      {
        role: "main",
        request: {
          ...span,
          metrics: ["revenue", "roas"],
          granularity: "total",
          compare: "previous_period",
          targets: true,
        },
      },
      { role: "spark", request: { ...span, metrics: ["revenue", "roas"], granularity: "day" } },
    ]);
  });

  it("KPIs over a long range trend by week, and ask no targets unless shown", () => {
    const { queries } = compile(
      { id: "k", type: "kpis", metrics: ["spend"], spark: true },
      view(days("2026-01-01", "2026-11-30")),
    );
    expect(queries[0]?.request.targets).toBeUndefined();
    expect(queries[1]?.request.granularity).toBe("week");
  });

  it("a chart over time picks its granularity from the range, or takes the module's, with its flags", () => {
    const line: Module = { id: "c", type: "chart", chart: "line", metrics: ["sessions"] };
    expect(compile(line).queries).toEqual([
      {
        role: "main",
        request: {
          ...span,
          metrics: ["sessions"],
          granularity: "day",
          compare: "previous_period",
          flags: true,
        },
      },
    ]);
    const year = view(days("2025-12-01", "2026-11-30"));
    expect(compile(line, year).queries[0]?.request.granularity).toBe("month");
    expect(compile({ ...line, granularity: "week" }).queries[0]?.request.granularity).toBe("week");
  });

  it("a combo reads its bars and lines in one request over time, compared", () => {
    const { queries } = compile({
      id: "c",
      type: "chart",
      chart: "combo",
      metrics: ["spend", "roas"],
      lines: ["roas"],
      granularity: "week",
    });
    expect(queries).toEqual([
      {
        role: "main",
        request: {
          ...span,
          metrics: ["spend", "roas"],
          granularity: "week",
          compare: "previous_period",
          flags: true,
        },
      },
    ]);
  });

  it("a scorecard reads its total, compared, with targets and its trend as key numbers do", () => {
    const { queries } = compile({
      id: "s",
      type: "scorecard",
      metrics: ["revenue"],
      targets: true,
      spark: true,
    });
    expect(queries).toEqual([
      {
        role: "main",
        request: {
          ...span,
          metrics: ["revenue"],
          granularity: "total",
          compare: "previous_period",
          targets: true,
        },
      },
      { role: "spark", request: { ...span, metrics: ["revenue"], granularity: "day" } },
    ]);
  });

  it("a funnel is one total of its steps, whatever its granularity", () => {
    const { queries } = compile({
      id: "f",
      type: "chart",
      chart: "funnel",
      metrics: ["impressions", "clicks", "orders"],
      granularity: "day",
    });
    expect(queries).toEqual([
      {
        role: "main",
        request: {
          ...span,
          metrics: ["impressions", "clicks", "orders"],
          granularity: "total",
          compare: "previous_period",
        },
      },
    ]);
  });

  it("a pivot reads its rows' totals, its cells by period and, with totals, each period's", () => {
    const pivot: Module = {
      id: "p",
      type: "table",
      rows: { breakdown: "platform" },
      columns: { period: "week" },
      metrics: ["spend"],
      totals: true,
    };
    const base = { ...span, metrics: ["spend"] };
    expect(compile(pivot)).toMatchObject({
      compare: "none",
      queries: [
        { role: "main", request: { ...base, granularity: "total", group_by: "platform" } },
        { role: "cells", request: { ...base, granularity: "week", group_by: "platform" } },
        { role: "totals", request: { ...base, granularity: "total" } },
        { role: "column_totals", request: { ...base, granularity: "week" } },
      ],
    });
    // Never compared, whatever the report's comparison.
    for (const q of compile(pivot).queries) expect(q.request.compare).toBeUndefined();
  });

  it("a pivot by day reads up to 92 days; past that it's a note, not a query", () => {
    const pivot: Module = {
      id: "p",
      type: "table",
      rows: { breakdown: "platform" },
      columns: { period: "day" },
      metrics: ["spend"],
    };
    expect(compile(pivot, view(days("2026-08-31", "2026-11-30"))).queries).toHaveLength(2);
    expect(compile(pivot, view(days("2026-08-30", "2026-11-30")))).toMatchObject({
      queries: [],
      notes: [{ code: "too_many_columns", days: 92 + 1 }],
    });
    // By week, any length is fine.
    const weeks = compile(
      { ...pivot, columns: { period: "week" } },
      view(days("2025-12-01", "2026-11-30")),
    );
    expect(weeks.queries).toHaveLength(2);
  });

  it("a chart by a breakdown is one total grouped by it", () => {
    const { queries } = compile({
      id: "c",
      type: "chart",
      chart: "bar",
      metrics: ["spend"],
      breakdown: "channel",
      granularity: "day",
    });
    expect(queries).toEqual([
      {
        role: "main",
        request: {
          ...span,
          metrics: ["spend"],
          granularity: "total",
          compare: "previous_period",
          group_by: "channel",
        },
      },
    ]);
  });

  it("a table's totals are their own request, never a sum of its rows", () => {
    const byChannel = compile({
      id: "t",
      type: "table",
      rows: { breakdown: "channel" },
      metrics: ["spend", "ctr"],
      totals: true,
    });
    expect(
      byChannel.queries.map((q) => [q.role, q.request.granularity, q.request.group_by]),
    ).toEqual([
      ["main", "total", "channel"],
      ["totals", "total", undefined],
    ]);
    const byMonth = compile({
      id: "t",
      type: "table",
      rows: { period: "month" },
      metrics: ["spend"],
    });
    expect(byMonth.queries).toEqual([
      {
        role: "main",
        request: { ...span, metrics: ["spend"], granularity: "month", compare: "previous_period" },
      },
    ]);
  });

  it("follows the report's comparison, or the module's own when it ignores the report's", () => {
    const m: Module = { id: "k", type: "kpis", metrics: ["spend"] };
    const none = view({ compare: { id: "vs", value: "none" } });
    expect(compile(m, none).queries[0]?.request.compare).toBeUndefined();
    const year = view({ compare: { id: "vs", value: "previous_year" } });
    expect(compile(m, year).queries[0]?.request.compare).toBe("previous_year");
    const own: Module = { ...m, ignore_controls: ["vs"], compare: "none" };
    expect(compile(own, year)).toMatchObject({ compare: "none" });
    expect(compile(own, year).queries[0]?.request.compare).toBeUndefined();
    // Ignoring it with no comparison of its own (a hand-edited row) compares with nothing.
    expect(compile({ ...m, ignore_controls: ["vs"] }, year).queries[0]?.request.compare).toBe(
      undefined,
    );
  });

  it("follows the report's date range, or its own fixed range when it ignores the report's", () => {
    const m: Module = { id: "k", type: "kpis", metrics: ["spend"] };
    const picked = view(days("2026-06-01", "2026-06-30"));
    expect(compile(m, picked)).toMatchObject({ range: { from: "2026-06-01", to: "2026-06-30" } });
    const ytd: Module = { ...m, ignore_controls: ["dates"], range: "year_to_date" };
    const compiled = compile(ytd, picked);
    expect(compiled.range).toEqual({ from: "2026-01-01", to: "2026-12-08" });
    expect(compiled.queries[0]?.request).toMatchObject({ from: "2026-01-01", to: "2026-12-08" });
    const fixed: Module = {
      ...m,
      ignore_controls: ["dates"],
      range: { from: "2025-11-01", to: "2025-11-30" },
    };
    expect(compile(fixed, picked).range).toEqual({ from: "2025-11-01", to: "2025-11-30" });
    // Ignored with no range of its own: the control's default, never the viewer's pick.
    const bare: Module = { ...m, ignore_controls: ["dates"] };
    expect(compile(bare, picked).range).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });

  it("passes the module's revenue scope and basis", () => {
    const { queries } = compile({
      id: "k",
      type: "kpis",
      metrics: ["roas"],
      revenue_scope: "attributed",
      revenue_basis: "gross",
    });
    expect(queries[0]?.request).toMatchObject({
      revenue_scope: "attributed",
      revenue_basis: "gross",
    });
  });

  it("text and targets modules make no query", () => {
    const none = {
      range: { from: "2026-11-01", to: "2026-11-30" },
      compare: "previous_period",
      queries: [],
      notes: [],
    };
    expect(compile({ id: "x", type: "text", body: "Hi" })).toEqual(none);
    expect(compile({ id: "x", type: "targets" })).toEqual(none);
  });

  describe("filters", () => {
    const own = { dimension: "channel", values: ["Search", "Social"] };
    const kpis: Module = { id: "k", type: "kpis", metrics: ["spend"] };
    const filters = (...f: { id: string; dimension: string; values: (string | null)[] }[]) =>
      view({ filters: f });

    it("a module follows each filter control with values", () => {
      const { queries, notes } = compile(
        kpis,
        filters({ id: "p", dimension: "platform", values: ["meta-ads", null] }),
      );
      expect(queries[0]?.request.filter).toEqual({
        dimension: "platform",
        values: ["meta-ads", null],
      });
      expect(notes).toEqual([]);
    });

    it("a control with no values filters nothing", () => {
      const { queries } = compile(kpis, filters({ id: "p", dimension: "platform", values: [] }));
      expect(queries[0]?.request.filter).toBeUndefined();
    });

    it("on the same dimension, keeps the values both allow", () => {
      const { queries } = compile(
        { ...kpis, filters: [own] },
        filters({ id: "c", dimension: "channel", values: ["Social", "Email"] }),
      );
      expect(queries[0]?.request.filter).toEqual({ dimension: "channel", values: ["Social"] });
    });

    it("with nothing in common, makes no query and says why", () => {
      expect(
        compile(
          { ...kpis, filters: [own] },
          filters({ id: "c", dimension: "channel", values: ["Email"] }),
        ),
      ).toMatchObject({
        queries: [],
        notes: [{ code: "filter_excludes_all", dimension: "channel" }],
      });
    });

    it("on different dimensions, sends a list that must all match", () => {
      const { queries, notes } = compile(
        { ...kpis, filters: [own] },
        filters(
          { id: "p", dimension: "platform", values: ["google-ads"] },
          { id: "f", dimension: "funnel", values: ["Top"] },
        ),
      );
      expect(queries[0]?.request.filter).toEqual([
        own,
        { dimension: "platform", values: ["google-ads"] },
        { dimension: "funnel", values: ["Top"] },
      ]);
      expect(notes).toEqual([]);
    });

    it("leaves out the controls a module ignores", () => {
      const { queries } = compile(
        { ...kpis, ignore_controls: ["p"] },
        filters(
          { id: "p", dimension: "platform", values: ["google-ads"] },
          { id: "f", dimension: "funnel", values: ["Top"] },
        ),
      );
      expect(queries[0]?.request.filter).toEqual({ dimension: "funnel", values: ["Top"] });
    });

    it("a map by region reads only the United States, whose states it draws", () => {
      const map: Module = {
        id: "m",
        type: "chart",
        chart: "map",
        metrics: ["sessions"],
        breakdown: "geo.region",
      };
      const states = compile(map).queries[0]?.request;
      expect(states).toMatchObject({ group_by: "geo.region" });
      expect(states?.filter).toEqual({ dimension: "geo.country", values: ["US"] });
      // The world by country keeps every country.
      const world = compile({ ...map, breakdown: "geo.country" }).queries[0]?.request;
      expect(world?.filter).toBeUndefined();
      // A country filter that leaves out the US leaves the map of states nothing to read.
      const { queries, notes } = compile(
        map,
        filters({ id: "c", dimension: "geo.country", values: ["CA"] }),
      );
      expect(queries).toEqual([]);
      expect(notes).toEqual([{ code: "filter_excludes_all", dimension: "geo.country" }]);
    });

    it("never changes the module's own filter", () => {
      const filter = { dimension: "channel", values: ["Search"] };
      compile(
        { ...kpis, filters: [filter] },
        filters({ id: "c", dimension: "channel", values: ["Social"] }),
      );
      expect(filter).toEqual({ dimension: "channel", values: ["Search"] });
    });
  });
});

describe("requestKey", () => {
  it("is the same whatever order the keys were written in", () => {
    const a = {
      ...span,
      metrics: ["spend"],
      granularity: "total" as const,
      compare: "previous_period" as const,
    };
    const b = {
      compare: "previous_period" as const,
      granularity: "total" as const,
      metrics: ["spend"],
      ...span,
    };
    expect(requestKey(a)).toBe(requestKey(b));
    expect(requestKey(a)).not.toBe(requestKey({ ...a, metrics: ["clicks"] }));
  });
});
