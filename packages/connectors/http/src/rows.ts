// Flattened records into the table connectors' daily rows: each mapped field renamed to its label,
// dates read as the table reader reads them (plus instants and Unix times, bucketed into the
// connection's zone), numbers kept exact. Records dated outside their request's own days are cut
// before anything is summed, so an API that pads its range can't count a day twice.
import { addDecimal, parseNumber, type TableRow } from "@backcast/connector-csv";
import { headerOf, type Config } from "./config.ts";
import { readDate } from "./dates.ts";
import { cellText, JsonNumber, type Cell } from "./records.ts";
import type { Range } from "./request.ts";

export interface RowsRead {
  rows: TableRow[];
  /** Records left out because their date field isn't a date. */
  undated: number;
  /** Records dated outside the request's days. */
  outside: number;
  /** Metric values that aren't numbers, read as blank. */
  unreadable: number;
  /** Metric values left out for holding a secret. */
  redacted: number;
}

type Mapping = Pick<
  Config,
  | "dateColumn"
  | "dateFromRequest"
  | "dimensions"
  | "measures"
  | "labels"
  | "decimalSeparator"
  | "dateOrder"
>;

/** An exact decimal from a JSON number's source text, exponent and all. */
export function jsonDecimal(source: string): string | undefined {
  let text = source;
  let negative = false;
  if (text.startsWith("-")) [negative, text] = [true, text.slice(1)];
  if (text.length === 0 || text.length > 400) return undefined;
  const e = Math.max(text.indexOf("e"), text.indexOf("E"));
  const exp = e >= 0 ? Number(text.slice(e + 1)) : 0;
  const mantissa = e >= 0 ? text.slice(0, e) : text;
  if (!Number.isInteger(exp) || Math.abs(exp) > 400) return undefined;
  const dot = mantissa.indexOf(".");
  const whole = dot >= 0 ? mantissa.slice(0, dot) : mantissa;
  const fraction = dot >= 0 ? mantissa.slice(dot + 1) : "";
  const digits = whole + fraction;
  const point = whole.length + exp;
  const padded = point <= 0 ? "0".repeat(1 - point) + digits : digits.padEnd(point, "0");
  const at = Math.max(point, 1);
  const int = trimZeros(padded.slice(0, at), "start");
  const frac = trimZeros(padded.slice(at), "end");
  const out = frac ? `${int}.${frac}` : int;
  return negative && out !== "0" ? `-${out}` : out;
}

/** Leading zeros (keeping one digit) or trailing zeros off, with a loop rather than a pattern. */
function trimZeros(text: string, side: "start" | "end"): string {
  if (side === "start") {
    let i = 0;
    while (i < text.length - 1 && text[i] === "0") i++;
    return text.slice(i);
  }
  let j = text.length;
  while (j > 0 && text[j - 1] === "0") j--;
  return text.slice(0, j);
}

/** Longer than this, a cell isn't a number or a date anyone sent on purpose. */
const MAX_CELL = 100;

/** A metric cell as an exact decimal; null for blank; undefined for something that isn't one. */
export function numberOf(cell: Cell | undefined, decimal: "." | ","): string | null | undefined {
  if (cell === undefined || cell === null) return null;
  if (cell instanceof JsonNumber) return jsonDecimal(cell.source);
  if (typeof cell === "boolean" || cell.length > MAX_CELL) return undefined;
  return parseNumber(cell, decimal);
}

/** Hunts a value for the login's secrets; absent where a caller has none. */
export interface SecretCheck {
  changed(value: string): boolean;
}

/**
 * One request's rows, summed by date and text values within the request's days, as pages arrive:
 * each page's records are folded in and let go, so a range never holds its records at once. A
 * metric value holding a secret is dropped (no data, never 0) and counted, before it's read as a
 * number, since reading it ("0012345" as 12345) would hide the secret from any later check.
 */
export class RowAccumulator {
  readonly #rows = new Map<string, TableRow>();
  readonly #dims: (readonly [string, string])[];
  readonly #metrics: (readonly [string, string])[];
  readonly #decimal: "." | ",";
  undated = 0;
  outside = 0;
  unreadable = 0;
  /** Metric values left out for holding a secret. */
  redacted = 0;

  constructor(
    readonly m: Mapping,
    readonly range: Range,
    readonly zone: string,
    readonly secrets: SecretCheck | null = null,
  ) {
    this.#decimal = m.decimalSeparator ?? ".";
    this.#dims = m.dimensions.map((f) => [f, headerOf(m, f)] as const);
    this.#metrics = m.measures.map((f) => [f, headerOf(m, f)] as const);
  }

  /** How many rows so far. */
  get size(): number {
    return this.#rows.size;
  }

  add(records: Iterable<Map<string, Cell>>): void {
    const { m, range, zone } = this;
    for (const record of records) {
      let date: string | null;
      if (m.dateFromRequest) date = range.from;
      else {
        const cell = record.get(m.dateColumn ?? "");
        const text = cellText(cell);
        date =
          text === null || text.length > MAX_CELL
            ? null
            : readDate(text, cell instanceof JsonNumber, zone, m.dateOrder ?? "mdy");
      }
      if (date === null) {
        this.undated++;
        continue;
      }
      if (date < range.from || date > range.to) {
        this.outside++;
        continue;
      }
      const dimensions: Record<string, string | null> = {};
      for (const [field, header] of this.#dims) {
        const text = cellText(record.get(field))?.trim() ?? "";
        dimensions[header] = text === "" ? null : text;
      }
      const measures: Record<string, string | null> = {};
      for (const [field, header] of this.#metrics) {
        const cell = record.get(field);
        const raw = cellText(cell);
        if (raw !== null && this.secrets?.changed(raw)) {
          this.redacted++;
          measures[header] = null;
          continue;
        }
        const value = numberOf(cell, this.#decimal);
        if (value === undefined) this.unreadable++;
        measures[header] = value ?? null;
      }
      const key = JSON.stringify(this.#dims.map(([, h]) => dimensions[h] ?? null));
      const id = `${date}\u0000${key}`;
      const into = this.#rows.get(id);
      if (!into) {
        this.#rows.set(id, { date, key, dimensions, measures });
        continue;
      }
      for (const [, h] of this.#metrics) {
        const [a, b] = [into.measures[h] ?? null, measures[h] ?? null];
        into.measures[h] = a === null ? b : b === null ? a : addDecimal(a, b);
      }
    }
  }

  read(): RowsRead {
    return {
      rows: [...this.#rows.values()],
      undated: this.undated,
      outside: this.outside,
      unreadable: this.unreadable,
      redacted: this.redacted,
    };
  }
}

/** One request's records as rows, all at once (the test request's first page). */
export function recordRows(
  records: readonly Map<string, Cell>[],
  m: Mapping,
  range: Range,
  zone: string,
  secrets: SecretCheck | null = null,
): RowsRead {
  const acc = new RowAccumulator(m, range, zone, secrets);
  acc.add(records);
  return acc.read();
}
