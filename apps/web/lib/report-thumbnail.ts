// A template's layout drawn small, for the template gallery (New report and Add tab): its first
// page's modules as blocks on the 12-column grid, each marked with its type. Pure and small, so
// the server can send it with each choice and the tests can check it.
import type { Module, ReportDefinition } from "@backcast/reporting";

/** What a block shows: a module's type, or for a chart its kind. */
export type ThumbKind =
  | "kpis"
  | "line"
  | "area"
  | "bar"
  | "combo"
  | "donut"
  | "funnel"
  | "table"
  | "pivot"
  | "targets"
  | "text"
  | "other";

export interface ThumbBlock {
  kind: ThumbKind;
  /** Columns of 12 it spans, as on a wide screen. */
  span: number;
  /** Grid rows it spans. */
  rows: number;
}

export interface Thumbnail {
  blocks: ThumbBlock[];
  /** Pages in the template; the blocks are the first one's. */
  pages: number;
}

/** The most blocks a thumbnail draws: more would be too small to read anyway. */
export const MAX_THUMB_BLOCKS = 24;

const SPAN: Record<NonNullable<Module["width"]>, number> = {
  full: 12,
  two_thirds: 8,
  half: 6,
  third: 4,
  quarter: 3,
  sixth: 2,
};

const CHARTS = new Set<string>(["line", "area", "bar", "combo", "donut", "funnel"]);

/** A module's kind for its block. A type this file doesn't know yet is drawn as "other". */
export function thumbKind(m: Module): ThumbKind {
  switch (m.type) {
    case "kpis":
    case "targets":
    case "text":
      return m.type;
    case "chart":
      return CHARTS.has(m.chart) ? (m.chart as ThumbKind) : "bar";
    case "table":
      return m.columns ? "pivot" : "table";
    default:
      return "other";
  }
}

/** One page's modules as blocks, in order. */
export function thumbnail(modules: readonly Module[], pages = 1): Thumbnail {
  return {
    pages,
    // A column draws nothing itself; what it holds is drawn in order at its own width, as a
    // sketch of the page rather than its exact layout.
    blocks: modules
      .filter((m) => m.type !== "column")
      .slice(0, MAX_THUMB_BLOCKS)
      .map((m) => ({
        kind: thumbKind(m),
        span: SPAN[m.width ?? "full"] ?? 12,
        rows: m.height ?? 1,
      })),
  };
}

/** A whole template's thumbnail: its first page, and how many pages it has. */
export function definitionThumbnail(d: ReportDefinition): Thumbnail {
  return thumbnail(d.tabs[0]?.modules ?? [], d.tabs.length);
}
