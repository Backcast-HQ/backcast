import { QueryRequest } from "@backcast/core/query";
import { describe, expect, it } from "vitest";
import { compileModule, effectiveFilter, requestKey, type CompileContext } from "../src/compile.ts";
import type { Module } from "../src/definition.ts";

const brandId = "00000000-0000-4000-8000-000000000001";
const ctx: CompileContext = {
  brandId,
  range: { from: "2026-11-01", to: "2026-11-30" },
  compare: "previous_period",
};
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
      { ...ctx, range: { from: "2026-01-01", to: "2026-11-30" } },
    );
    expect(queries[0]?.request.targets).toBeUndefined();
    expect(queries[1]?.request.granularity).toBe("week");
  });

  it("a chart over time picks its granularity from the range, or takes the module's", () => {
    const line: Module = { id: "c", type: "chart", chart: "line", metrics: ["sessions"] };
    expect(compile(line).queries).toEqual([
      {
        role: "main",
        request: { ...span, metrics: ["sessions"], granularity: "day", compare: "previous_period" },
      },
    ]);
    const year = { ...ctx, range: { from: "2025-12-01", to: "2026-11-30" } };
    expect(compile(line, year).queries[0]?.request.granularity).toBe("month");
    expect(compile({ ...line, granularity: "week" }).queries[0]?.request.granularity).toBe("week");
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

  it("drops the comparison when the report or the module has none", () => {
    const m: Module = { id: "k", type: "kpis", metrics: ["spend"] };
    expect(compile(m, { ...ctx, compare: "none" }).queries[0]?.request.compare).toBeUndefined();
    expect(compile({ ...m, compare: "none" }).queries[0]?.request.compare).toBeUndefined();
    expect(compile(m, { ...ctx, compare: "previous_year" }).queries[0]?.request.compare).toBe(
      "previous_year",
    );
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
    expect(compile({ id: "x", type: "text", body: "Hi" })).toEqual({ queries: [], notes: [] });
    expect(compile({ id: "x", type: "targets" })).toEqual({ queries: [], notes: [] });
  });

  describe("filters", () => {
    const own = { dimension: "channel", values: ["Search", "Social"] };
    const kpis: Module = { id: "k", type: "kpis", metrics: ["spend"] };

    it("a module takes the control's pick when it has no filter of its own", () => {
      const { queries, notes } = compile(kpis, {
        ...ctx,
        pick: { dimension: "channel", values: ["Search", null] },
      });
      expect(queries[0]?.request.filter).toEqual({
        dimension: "channel",
        values: ["Search", null],
      });
      expect(notes).toEqual([]);
    });

    it("an empty pick filters nothing", () => {
      const { queries } = compile(kpis, { ...ctx, pick: { dimension: "channel", values: [] } });
      expect(queries[0]?.request.filter).toBeUndefined();
    });

    it("on the same dimension, keeps the values both allow", () => {
      const { queries } = compile(
        { ...kpis, filter: own },
        { ...ctx, pick: { dimension: "channel", values: ["Social", "Email"] } },
      );
      expect(queries[0]?.request.filter).toEqual({ dimension: "channel", values: ["Social"] });
    });

    it("with nothing in common, makes no query and says why", () => {
      expect(
        compile(
          { ...kpis, filter: own },
          { ...ctx, pick: { dimension: "channel", values: ["Email"] } },
        ),
      ).toEqual({ queries: [], notes: [{ code: "filter_excludes_all", dimension: "channel" }] });
    });

    it("on another dimension, keeps its own filter and says the control doesn't reach it", () => {
      const { queries, notes } = compile(
        { ...kpis, filter: own },
        { ...ctx, pick: { dimension: "funnel", values: ["Top"] } },
      );
      expect(queries[0]?.request.filter).toEqual(own);
      expect(notes).toEqual([{ code: "not_filtered_by_control", dimension: "funnel" }]);
    });

    it("never changes the module's own filter object", () => {
      const filter = { dimension: "channel", values: ["Search"] };
      effectiveFilter(filter, { dimension: "channel", values: ["Search", "Social"] });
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
