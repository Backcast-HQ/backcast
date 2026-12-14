// One report module's numbers as CSV (ADR 0019): what the module shows, as exact decimals, for a
// spreadsheet. Labels come from the data (campaign names, field values), so a cell that a
// spreadsheet would read as a formula is written as text.
import type { QueryResponse, QueryRow } from "@backcast/core";
import type { DataModule, TableModule } from "@backcast/reporting";
import { blendPartsOf, breakdownRows, pivotGrid, tableLines } from "./report-view.ts";

interface CsvRow {
  label: (string | null)[];
  values: Record<string, string | null | undefined>;
  /** Each blend's parts, by blend key then part key (ADR 0042). */
  parts?: QueryRow["parts"];
  previous?: Record<string, string | null | undefined> | undefined;
  previousParts?: QueryRow["parts"];
}

/**
 * The rows the module shows, in its order: a table sorted and cut as the page does
 * (`tableLines`), a breakdown chart's bars largest first and cut to its limit (`breakdownRows`;
 * a donut's every value, as its Other slice is only drawn),
 * anything else as the query gave it.
 */
function shownRows(module: DataModule, main: QueryResponse): CsvRow[] {
  if (module.type === "table") {
    const byBreakdown = "breakdown" in module.rows;
    return tableLines(module, main, (r) => r.from).lines.map((line) => ({
      label: byBreakdown ? [line.label] : [line.from, line.to],
      values: line.values,
      parts: line.parts,
      previous: line.previous,
      previousParts: line.previousParts,
    }));
  }
  if (module.type === "chart" && module.breakdown) {
    // A donut's or pie's file holds every value, exact: its Other slice is a sum drawn for
    // display only. Bars hold the values drawn, every metric, in the chart's order.
    const shares = module.chart === "donut" || module.chart === "pie";
    const limit = shares ? undefined : module.limit;
    return breakdownRows(main, module.breakdown, module.metrics, limit).rows.map((row) => ({
      label: [row.label],
      values: row.values,
      parts: row.parts,
      previous: row.previous,
    }));
  }
  return main.rows.map((row, i) => ({
    label: [row.from, row.to],
    values: row.values,
    parts: row.parts,
    previous: main.compare_rows?.[i]?.values,
    previousParts: main.compare_rows?.[i]?.parts,
  }));
}

/** A number as the query API gives it: exact decimal, maybe negative. Never a formula. */
const DECIMAL = /^-?\d+(\.\d+)?$/;

/**
 * One CSV cell. Text starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading
 * apostrophe, so a spreadsheet shows it rather than running it; numbers are left as they are.
 */
export function csvCell(value: string | null | undefined): string {
  if (value === null || value === undefined) return "";
  const safe = !DECIMAL.test(value) && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export const csvLine = (cells: readonly (string | null | undefined)[]) =>
  cells.map(csvCell).join(",");

/**
 * The module's rows as CSV lines: a column per dimension or the period's days, then a column per
 * metric, then, with a comparison, the compared value of each. A table's totals row comes last.
 */
export function moduleCsv(
  module: DataModule,
  main: QueryResponse,
  opts: {
    totals?: QueryResponse | undefined;
    /** A pivot's cells by period, and with totals each period's total. */
    cells?: QueryResponse | undefined;
    columnTotals?: QueryResponse | undefined;
    metricLabel: (key: string) => string;
    dimensionLabel: (key: string) => string;
  },
): string | null {
  // A table's own column names, as on the page.
  const labels = module.type === "table" ? module.labels : undefined;
  if (labels) {
    const { metricLabel, dimensionLabel } = opts;
    opts = {
      ...opts,
      metricLabel: (key) => labels[key] ?? metricLabel(key),
      dimensionLabel: (key) => labels.label ?? dimensionLabel(key),
    };
  }
  if (module.type === "table" && module.columns) {
    // Never a different file: without its cells a pivot has no CSV.
    if (!opts.cells) return null;
    return pivotCsv(module, main, opts.cells, opts);
  }
  const breakdown =
    module.type === "chart"
      ? module.breakdown
      : module.type === "table" && "breakdown" in module.rows
        ? module.rows.breakdown
        : undefined;
  const compared = main.compare_rows !== undefined;
  // A blend's column has one column per part beside it, so the file never holds a total without
  // what it adds (ADR 0042).
  const columns = module.metrics.flatMap((m) => [
    { head: opts.metricLabel(m), blend: m, part: null as string | null },
    ...blendPartsOf(main, m).map((p) => ({ head: opts.metricLabel(p), blend: m, part: p })),
  ]);
  type Cells = Pick<CsvRow, "values" | "parts">;
  const cell = (row: Cells | undefined, c: (typeof columns)[number]) =>
    c.part === null ? (row?.values[c.blend] ?? null) : (row?.parts?.[c.blend]?.[c.part] ?? null);
  const head = [
    ...(breakdown ? [opts.dimensionLabel(breakdown)] : ["From", "To"]),
    ...columns.map((c) => c.head),
    ...(compared ? columns.map((c) => `${c.head} (compared)`) : []),
  ];
  const lines = [csvLine(head)];
  for (const row of shownRows(module, main)) {
    const before = row.previous ? { values: row.previous, parts: row.previousParts } : undefined;
    lines.push(
      csvLine([
        ...row.label,
        ...columns.map((c) => cell(row, c)),
        ...(compared ? columns.map((c) => cell(before, c)) : []),
      ]),
    );
  }
  const total = opts.totals?.rows[0];
  if (total) {
    const before = opts.totals?.compare_rows?.[0];
    lines.push(
      csvLine([
        ...(breakdown ? ["Total"] : ["Total", ""]),
        ...columns.map((c) => cell(total, c)),
        ...(compared ? columns.map((c) => cell(before, c)) : []),
      ]),
    );
  }
  // A byte order mark, so a spreadsheet reads the file as UTF-8.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/**
 * A pivot as CSV: the breakdown, a column per period (its first and last day) and the row's total;
 * with totals, a last row of each period's total and the whole's.
 */
function pivotCsv(
  module: TableModule,
  main: QueryResponse,
  cells: QueryResponse,
  opts: {
    totals?: QueryResponse | undefined;
    columnTotals?: QueryResponse | undefined;
    metricLabel: (key: string) => string;
    dimensionLabel: (key: string) => string;
  },
): string {
  const grid = pivotGrid(
    module,
    main,
    cells,
    (r) => (r.from === r.to ? r.from : `${r.from} to ${r.to}`),
    opts.totals || opts.columnTotals
      ? { whole: opts.totals, columns: opts.columnTotals }
      : undefined,
  );
  const first = "breakdown" in module.rows ? opts.dimensionLabel(module.rows.breakdown) : "";
  const metric = opts.metricLabel(module.metrics[0] ?? "");
  const lines = [
    csvLine([first, ...grid.columns.map((c) => `${metric} ${c.label}`), `${metric} total`]),
    ...grid.rows.map((r) => csvLine([r.label, ...r.cells, r.total])),
  ];
  if (grid.totals) lines.push(csvLine(["Total", ...grid.totals.cells, grid.totals.total]));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** A file name from the module's title: letters, numbers and hyphens. */
export function csvFileName(title: string): string {
  const stem = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${stem || "report"}.csv`;
}
