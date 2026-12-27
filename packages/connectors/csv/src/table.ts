// A table a person keeps (a spreadsheet tab, a CSV file) read into daily rows: headers matched
// loosely, dates and numbers read the way people type them, blank cells kept as blank.
import { decimalString, PermanentError, type DateWindow } from "@backcast/connectors-sdk";
import { z } from "zod";

/** A column listed twice would be read, and summed, twice. */
function distinct(headers: readonly string[]): boolean {
  return new Set(headers.map(normalizeHeader)).size === headers.length;
}

/** Larger than this and it's a data dump, not a table a person keeps. */
export const MAX_TABLE_BYTES = 50 * 1024 * 1024;
/**
 * Distinct days and text values one window may land, as the HTTP connector allows. Each one makes
 * a warehouse row per number column.
 */
export const MAX_TABLE_ROWS = 100_000;

/** The table is past a size limit. Its message says which, in words a person can act on. */
export class TableTooLargeError extends PermanentError {}

/** The columns to read, chosen when connecting. Shared by every table connector's config. */
export const tableColumns = {
  /** The header of the column that dates each row. */
  dateColumn: z.string().min(1),
  /** Headers read as text: the row's dimensions. */
  dimensions: z.array(z.string().min(1)).max(20).refine(distinct, "lists a column twice"),
  /** Headers read as numbers. */
  measures: z.array(z.string().min(1)).min(1).max(50).refine(distinct, "lists a column twice"),
  /** How a date typed as text orders its day and month, as in 1/2/2026. Default month first. */
  dateOrder: z.enum(["mdy", "dmy"]).optional(),
  /** The decimal point in numbers typed as text: "1,234.5" or "1.234,5". Default ".". */
  decimalSeparator: z.enum([".", ","]).optional(),
};

export interface TableOptions {
  dateColumn: string;
  dimensions: readonly string[];
  measures: readonly string[];
  dateOrder: "mdy" | "dmy";
  decimalSeparator: "." | ",";
}

/** The table options from a config, with the defaults filled in. */
export function tableOptions(
  c: {
    dateColumn: string;
    dimensions: readonly string[];
    measures: readonly string[];
    dateOrder?: "mdy" | "dmy" | undefined;
    decimalSeparator?: "." | "," | undefined;
  },
  defaults: Pick<TableOptions, "dateOrder" | "decimalSeparator"> = {
    dateOrder: "mdy",
    decimalSeparator: ".",
  },
): TableOptions {
  return {
    dateColumn: c.dateColumn,
    dimensions: c.dimensions,
    measures: c.measures,
    dateOrder: c.dateOrder ?? defaults.dateOrder,
    decimalSeparator: c.decimalSeparator ?? defaults.decimalSeparator,
  };
}

/**
 * One row per date and dimension values. Columns come from the config, so they sit in maps;
 * `key` joins the dimension values so a date's rows can be told apart. A blank cell is null:
 * nothing was entered, which is not zero.
 */
export const tableRow = z.object({
  date: z.iso.date(),
  key: z.string(),
  dimensions: z.record(z.string(), z.string().nullable()),
  measures: z.record(z.string(), decimalString.nullable()),
});
export type TableRow = z.infer<typeof tableRow>;

/** Headers compared without case, spaces or punctuation: "Spend ($)" matches "spend". */
export function normalizeHeader(header: string): string {
  return header.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/** Where each field's column is. The first of two matching headers wins. */
export function mapColumns(header: readonly unknown[], fields: readonly string[]) {
  const at = new Map<string, number>();
  header.forEach((cell, i) => {
    const key = normalizeHeader(cellText(cell));
    if (key && !at.has(key)) at.set(key, i);
  });
  const resolved = new Map<string, number>();
  const missing: string[] = [];
  for (const field of fields) {
    const i = at.get(normalizeHeader(field));
    if (i === undefined) missing.push(field);
    else resolved.set(field, i);
  }
  return { resolved, missing };
}

function cellText(cell: unknown): string {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "number") return Number.isFinite(cell) ? numberText(cell) : "";
  return String(cell).trim();
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * A date as YYYY-MM-DD, or null if the cell isn't one. Reads spreadsheet serial numbers, ISO,
 * YYYYMMDD, year-first with slashes or dots, day and month in the configured order, dots meaning
 * day first, and English month names. An impossible date (February 30) is not a date.
 */
export function parseDate(cell: unknown, order: "mdy" | "dmy"): string | null {
  if (typeof cell === "number") return fromSerial(cell);
  const text = cellText(cell);
  let m: RegExpExecArray | null;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(text)))
    return ymd(m[1], m[2], m[3]);
  if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(text))) return ymd(m[1], m[2], m[3]);
  if ((m = /^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/.exec(text))) return ymd(m[1], m[2], m[3]);
  if ((m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text))) return ymd(m[3], m[2], m[1]);
  if ((m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text))) {
    return order === "mdy" ? ymd(m[3], m[1], m[2]) : ymd(m[3], m[2], m[1]);
  }
  if ((m = /^(\d{1,2})[ -]([a-z]{3,9})\.?[ ,-]+(\d{4})$/i.exec(text)))
    return ymd(m[3], month(m[2]), m[1]);
  if ((m = /^([a-z]{3,9})\.? (\d{1,2}),? (\d{4})$/i.exec(text)))
    return ymd(m[3], month(m[1]), m[2]);
  if (/^\d{5}(?:\.\d+)?$/.test(text)) return fromSerial(Number(text));
  return null;
}

function month(name: string | undefined): string {
  const i = MONTHS.indexOf((name ?? "").slice(0, 3).toLowerCase());
  const full = (name ?? "").toLowerCase();
  // "Mar" and "March" read; "Marchh" doesn't.
  const ok = i >= 0 && (full.length === 3 || MONTH_NAMES[i] === full || full === "sept");
  return ok ? String(i + 1) : "0";
}

const MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/** Spreadsheets count days from December 30, 1899; the time of day is dropped. */
function fromSerial(serial: number): string | null {
  // 1954 to 2119. Outside that, a number in a date column is a year, a month like 202612 or a
  // count, not a day anyone reports on; reading it as one would drop the row without a word.
  if (!Number.isFinite(serial) || serial < 20_000 || serial > 80_000) return null;
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

function ymd(y = "", m = "", d = ""): string | null {
  const [year, mon, day] = [Number(y), Number(m), Number(d)];
  const date = new Date(Date.UTC(year, mon - 1, day));
  if (year < 1000 || date.getUTCFullYear() !== year || date.getUTCMonth() !== mon - 1) return null;
  if (date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

/**
 * A number as an exact decimal string; null for a blank cell; undefined for a cell that holds
 * something else ("n/a", "-", a note). Reads what people type: currency symbols and codes,
 * thousands separators (commas, dots, spaces, apostrophes), either decimal mark, a percent sign
 * (12% is 0.12), and a minus sign or accounting parentheses. A lone separator is read by
 * `decimal`, unless it can only be a thousands separator or only a decimal mark: with "." as the
 * decimal mark, "1,234" is 1234 but "12,5" is 12.5.
 */
export function parseNumber(cell: unknown, decimal: "." | ","): string | null | undefined {
  if (cell === null || cell === undefined) return null;
  if (typeof cell === "number") return Number.isFinite(cell) ? numberText(cell) : undefined;
  if (typeof cell !== "string") return undefined;
  let text = cell.replace(/[\s\u00a0\u202f]+/g, " ").trim();
  if (text === "") return null;

  let negative = false;
  if (/^\(.*\)$/.test(text)) [negative, text] = [true, text.slice(1, -1).trim()];
  text = text
    .replace(/^[A-Z]{3} ?|(?<=\d) ?[A-Z]{3}$/g, "")
    .replace(/\p{Sc}/gu, "")
    .trim();
  if (/^[-\u2212]/.test(text)) [negative, text] = [!negative, text.slice(1).trim()];
  else if (/-$/.test(text)) [negative, text] = [!negative, text.slice(0, -1).trim()];
  const percent = text.endsWith("%");
  if (percent) text = text.slice(0, -1).trim();

  if (!/^[\d.,][\d.,' ]*$/.test(text) || !/\d$/.test(text)) return undefined;
  const digits = splitNumber(text.replace(/'/g, " "), decimal);
  if (digits === undefined) return undefined;
  let [int, frac] = digits;
  if (percent) [int, frac] = [int.slice(0, -2) || "0", int.slice(-2).padStart(2, "0") + frac];
  int = int.replace(/^0+(?=\d)/, "") || "0";
  frac = frac.replace(/(?<!0)0+$/, "");
  const out = frac ? `${int}.${frac}` : int;
  return negative && /[1-9]/.test(out) ? `-${out}` : out;
}

/** Splits "1.234,5" into ["1234", "5"], checking the thousands groups. */
function splitNumber(text: string, decimal: "." | ","): [string, string] | undefined {
  const marks = [...text.matchAll(/[.,]/g)].map((m) => m[0]);
  let point: string | null = null;
  if (new Set(marks).size === 2) point = marks.at(-1) ?? null;
  else if (marks.length === 1) {
    const [mark = ""] = marks;
    const thousandsOnly = /^\d{1,3}[.,]\d{3}$/.test(text);
    point = mark === decimal || !thousandsOnly ? mark : null;
  }
  const at = point === null ? -1 : text.lastIndexOf(point);
  const intPart = at < 0 ? text : text.slice(0, at);
  const frac = at < 0 ? "" : text.slice(at + 1);
  if (!/^\d*$/.test(frac)) return undefined;
  const groups = intPart.split(/[., ]/);
  if (groups.length > 1) {
    const separators = new Set(intPart.replace(/\d/g, ""));
    if (separators.size > 1) return undefined;
    if (!/^\d{1,3}$/.test(groups[0] ?? "") || groups.slice(1).some((g) => !/^\d{3}$/.test(g)))
      return undefined;
  }
  return [groups.join(""), frac];
}

/** A JSON number as an exact decimal string, from its shortest text form. */
export function numberText(value: number): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(String(value));
  if (!m) throw new PermanentError(`not a number: ${value}`);
  const [, sign = "", whole = "", fraction = "", exp = "0"] = m;
  const digits = whole + fraction;
  const point = whole.length + Number(exp);
  const padded = point <= 0 ? "0".repeat(1 - point) + digits : digits.padEnd(point, "0");
  const at = Math.max(point, 1);
  const int = padded.slice(0, at).replace(/^0+(?=\d)/, "");
  const frac = padded.slice(at).replace(/(?<!0)0+$/, "");
  const out = frac ? `${int}.${frac}` : int;
  return sign && /[1-9]/.test(out) ? `-${out}` : out;
}

/** Adds two exact decimal strings. */
export function addDecimal(a: string, b: string): string {
  const scale = Math.max(a.split(".")[1]?.length ?? 0, b.split(".")[1]?.length ?? 0);
  const scaled = (v: string) => {
    const [int = "0", frac = ""] = v.replace("-", "").split(".");
    const n = BigInt(int + frac.padEnd(scale, "0"));
    return v.startsWith("-") ? -n : n;
  };
  const sum = scaled(a) + scaled(b);
  const text = (sum < 0n ? -sum : sum).toString().padStart(scale + 1, "0");
  const intPart = text.slice(0, text.length - scale);
  const frac = text.slice(text.length - scale).replace(/(?<!0)0+$/, "");
  const out = frac ? `${intPart}.${frac}` : intPart;
  return sum < 0n ? `-${out}` : out;
}

export interface TableRead {
  rows: TableRow[];
  /** Rows left out because their date cell isn't a date. */
  undated: number;
  /** Measure cells read as blank because they hold something other than a number. */
  unreadable: number;
}

/**
 * The window's rows from a table whose first row is the header. Fully blank rows are skipped.
 * Two rows with the same date and dimension values are summed, as one row each would be.
 */
export function tableRows(
  values: readonly (readonly unknown[])[],
  options: TableOptions,
  window: DateWindow,
): TableRead {
  const [header = [], ...data] = values;
  const fields = [options.dateColumn, ...options.dimensions, ...options.measures];
  const { resolved, missing } = mapColumns(header, fields);
  if (missing.length > 0) {
    const found = header.map(cellText).filter(Boolean).join(", ");
    throw new PermanentError(`no column for ${missing.join(", ")}; the header row has ${found}`);
  }
  const col = (field: string) => resolved.get(field) ?? -1;

  const out = new Map<string, TableRow>();
  let undated = 0;
  let unreadable = 0;
  for (const row of data) {
    if (row.every((cell) => cellText(cell) === "")) continue;
    const date = parseDate(row[col(options.dateColumn)], options.dateOrder);
    if (date === null) {
      undated++;
      continue;
    }
    if (date < window.from || date > window.to) continue;

    const dimensions: Record<string, string | null> = {};
    for (const d of options.dimensions) dimensions[d] = cellText(row[col(d)]) || null;
    const measures: Record<string, string | null> = {};
    for (const m of options.measures) {
      const value = parseNumber(row[col(m)], options.decimalSeparator);
      if (value === undefined) unreadable++;
      measures[m] = value ?? null;
    }
    const key = JSON.stringify(options.dimensions.map((d) => dimensions[d] ?? null));
    const id = `${date}\u0000${key}`;
    const into = out.get(id);
    if (!into) {
      if (out.size >= MAX_TABLE_ROWS) {
        throw new TableTooLargeError(
          `the table has more than ${MAX_TABLE_ROWS.toLocaleString("en-US")} different rows between ${window.from} and ${window.to}. Mark fewer columns as text, or total the rows by day first`,
        );
      }
      out.set(id, { date, key, dimensions, measures });
      continue;
    }
    for (const m of options.measures) {
      const [a, b] = [into.measures[m] ?? null, measures[m] ?? null];
      into.measures[m] = a === null ? b : b === null ? a : addDecimal(a, b);
    }
  }
  return { rows: [...out.values()], undated, unreadable };
}

/**
 * Why the last 90 days of a table are too large to sync, or null: checked when connecting, so a
 * person hears it then and not from a failed sync.
 */
export function tooLarge(
  values: readonly (readonly unknown[])[],
  options: TableOptions,
  now = new Date(),
): string | null {
  const day = (back: number) =>
    new Date(now.getTime() - back * 86_400_000).toISOString().slice(0, 10);
  try {
    tableRows(values, options, { from: day(89), to: day(0) });
    return null;
  } catch (error) {
    if (error instanceof TableTooLargeError) return error.message;
    throw error;
  }
}
