// The top of a kept table read the way its connector will read it, so the wizard can show what
// each column holds and suggest a mapping. Uses the CSV connector's own cell readers: a sample
// counted as a date here is one the sync reads as a date.
import { normalizeHeader, numberText, parseDate, parseNumber } from "@backcast/connector-csv";
import {
  columnLetter,
  type ColumnRole,
  type PreviewColumn,
  type SampleCell,
  type TablePreview,
} from "./table-mapping.ts";

export interface ReadOptions {
  dateOrder: "mdy" | "dmy";
  decimalSeparator: "." | ",";
}

const SAMPLES = 3;
/** How much of a column must read as a type for it to be suggested as one. */
const MOSTLY = 0.8;
// On the normalized header: a date word at either end ("enddate", "weekstart"), never inside
// another word ("candidates", "consolidated").
const DATE_NAME = /^(date|day|datum|fecha|jour|data|week|month)|(date|datum|fecha)$/;

function cellText(cell: unknown): string {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "number") return Number.isFinite(cell) ? numberText(cell) : "";
  return String(cell).trim();
}

/** Reads the header row and the rows under it into columns with samples and counts. */
export function previewTable(
  values: readonly (readonly unknown[])[],
  opts: ReadOptions,
): TablePreview {
  const [header = [], ...rest] = values;
  const rows = rest.filter((row) => row.some((cell) => cellText(cell) !== ""));
  const seen = new Map<string, number>();
  const columns: PreviewColumn[] = header.map((cell, index) => {
    const name = cellText(cell);
    const key = normalizeHeader(name);
    let problem: string | null = null;
    if (!key) problem = `Column ${columnLetter(index)} has no header, so it can't be read.`;
    else if (seen.has(key)) {
      problem = `${name} has the same header as column ${columnLetter(seen.get(key) ?? 0)}, which is the one read.`;
    } else seen.set(key, index);

    const samples: SampleCell[] = [];
    let filled = 0;
    let dates = 0;
    let numbers = 0;
    for (const row of rows) {
      const value = row[index];
      const text = cellText(value);
      if (text === "") continue;
      filled++;
      const date = parseDate(value, opts.dateOrder);
      if (date !== null) dates++;
      if (parseNumber(value, opts.decimalSeparator) !== undefined) numbers++;
      if (samples.length < SAMPLES) samples.push({ text, date });
    }
    // A sheet date reads as a number too (its serial), so a column of dates with a date's name
    // (an end date, a week start) is skipped, not added up.
    const datesByName = dates >= filled * MOSTLY && DATE_NAME.test(key);
    const suggested: ColumnRole =
      problem !== null || filled === 0 || datesByName
        ? "skip"
        : numbers >= filled * MOSTLY
          ? "number"
          : "text";
    return { index, header: name, samples, filled, dates, numbers, problem, suggested };
  });

  // The column most like dates: at least half dates (a totals row isn't one), and a date-like
  // name breaks a tie.
  let suggestedDate: string | null = null;
  let best = 0;
  for (const c of columns) {
    if (c.problem !== null || c.filled === 0 || c.dates < c.filled / 2) continue;
    const score =
      c.dates / Math.max(rows.length, 1) + (DATE_NAME.test(normalizeHeader(c.header)) ? 1 : 0);
    if (score > best) [best, suggestedDate] = [score, c.header];
  }
  return { rows: rows.length, columns, suggestedDate };
}
