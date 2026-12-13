import type { Module, ReportDefinition } from "@backcast/reporting";
import { describe, expect, it } from "vitest";
import {
  definitionThumbnail,
  MAX_THUMB_BLOCKS,
  thumbKind,
  thumbnail,
} from "../lib/report-thumbnail.ts";
import { START_ALL, START_BLANK, startChoices } from "../lib/report-start.ts";
import { newDefinition } from "../lib/report-edit.ts";
import { templateChoices } from "../lib/report-templates.ts";

const kpis: Module = { id: "k", type: "kpis", metrics: ["spend"], width: "two_thirds" };
const donut: Module = {
  id: "d",
  type: "chart",
  chart: "donut",
  metrics: ["spend"],
  breakdown: "platform",
  width: "third",
  height: 2,
};
const pivot: Module = {
  id: "p",
  type: "table",
  rows: { breakdown: "platform" },
  columns: { period: "month" },
  metrics: ["spend"],
};
const text: Module = { id: "t", type: "text", title: "Notes", width: "sixth" };

describe("a template's thumbnail", () => {
  it("draws each module at its width of 12 columns and its height in rows", () => {
    expect(thumbnail([kpis, donut, pivot, text]).blocks).toEqual([
      { kind: "kpis", span: 8, rows: 1 },
      { kind: "donut", span: 4, rows: 2 },
      { kind: "pivot", span: 12, rows: 1 },
      { kind: "text", span: 2, rows: 1 },
    ]);
  });

  it("marks a chart by its kind, and a table with columns by period as a pivot", () => {
    expect(thumbKind({ ...donut, chart: "bar" })).toBe("bar");
    expect(
      thumbKind({ id: "c", type: "chart", chart: "combo", metrics: ["spend", "clicks"] }),
    ).toBe("combo");
    expect(thumbKind({ id: "l", type: "chart", chart: "line", metrics: ["spend"] })).toBe("line");
    const { columns: _columns, ...table } = pivot as Extract<Module, { type: "table" }>;
    expect(thumbKind(table)).toBe("table");
    expect(thumbKind({ id: "g", type: "targets" })).toBe("targets");
  });

  it("draws a type it doesn't know yet as a plain block", () => {
    expect(thumbKind({ id: "x", type: "map" } as unknown as Module)).toBe("other");
  });

  it("draws the first page, counts the pages, and caps the blocks", () => {
    const many = Array.from({ length: MAX_THUMB_BLOCKS + 5 }, (_, i) => ({ ...text, id: `t${i}` }));
    const d = {
      version: 1,
      controls: [],
      tabs: [
        { id: "a", name: "A", modules: many },
        { id: "b", name: "B", modules: [kpis] },
      ],
    } as unknown as ReportDefinition;
    const t = definitionThumbnail(d);
    expect(t.pages).toBe(2);
    expect(t.blocks).toHaveLength(MAX_THUMB_BLOCKS);
    expect(t.blocks[0]?.kind).toBe("text");
  });

  it("comes with every New report choice", () => {
    const store = { brandType: "online_store" as const, dimensions: [] };
    const saved = templateChoices([
      {
        id: "00000000-0000-4000-8000-000000000001",
        kind: "tab",
        name: "Mine",
        purpose: "",
        definition: {
          version: 1,
          controls: newDefinition().controls,
          tabs: [{ id: "m", name: "Mine", modules: [kpis] }],
        },
      },
    ]);
    const key = saved[0]?.key ?? "";
    const choices = startChoices(store, new Set(), saved);
    const by = (k: string) => choices.find((c) => c.key === k)?.thumbnail;
    expect(by(START_BLANK)).toEqual({ blocks: [], pages: 1 });
    expect(by(START_ALL)?.pages).toBeGreaterThan(1);
    expect(by("paid-media")?.blocks.length).toBeGreaterThan(0);
    expect(by(key)?.blocks).toEqual([{ kind: "kpis", span: 8, rows: 1 }]);
  });
});
