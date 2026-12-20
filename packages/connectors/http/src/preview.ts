// The wizard's test request (ADR 0027): the connector's own read code, through the same guard, for
// one request and its first page. It shows what the response holds and what a mapping makes of it,
// and never a secret: the request is shown as configured, response headers aren't shown, and every
// value passes the redactor before it leaves the server.
import { addDays, dayIn, PermanentError, type DateString } from "@backcast/connectors-sdk";
import type { Config, Credentials, RequestConfig } from "./config.ts";
import { readDate } from "./dates.ts";
import {
  firstPage,
  prepare,
  readPage,
  redactError,
  redactRows,
  sendPage,
  type ReadDeps,
} from "./read.ts";
import { cellText, flatten, JsonNumber, type Cell } from "./records.ts";
import type { Range } from "./request.ts";
import { numberOf, recordRows } from "./rows.ts";
import { statusError } from "./transport.ts";

/** Records shown, values cut to this many characters. */
export const SAMPLE_RECORDS = 20;
export const SAMPLE_CHARS = 200;
/** First-page records read for the wizard's columns. */
const COLUMN_RECORDS = 500;
const EXCERPT_CHARS = 500;

export interface FieldColumn {
  field: string;
  /** Records with a value in this field. */
  filled: number;
  /** Values that read as a date in the connection's zone. */
  dates: number;
  /** Values that read as a number. */
  numbers: number;
  /** Up to three values, as text, and as a day when they read as one. */
  samples: { text: string; date: string | null }[];
}

export interface MappedPreview {
  rows: {
    date: string;
    dimensions: Record<string, string | null>;
    measures: Record<string, string | null>;
  }[];
  undated: number;
  outside: number;
  unreadable: number;
}

export interface TestResult {
  status: number;
  contentType: string;
  size: number;
  /** Records at the records path on the first page, or null when it couldn't be read. */
  records: number | null;
  nextPage: boolean;
  /** Why the response can't be read as records, in words the person can act on. */
  problem: string | null;
  /** The start of a body that isn't records, redacted, so a person sees what came back. */
  excerpt: string | null;
  /** The first records, flattened to field paths, values cut and redacted. */
  sample: { field: string; value: string | null }[][];
  /** Every field path on the first page, in the order first seen. */
  columns: FieldColumn[];
  /** The rows a mapping makes of the first page, when one was given. */
  mapped: MappedPreview | null;
  /** Values that held a secret and were redacted. */
  redacted: number;
}

export type TestMapping = Pick<
  Config,
  | "dateColumn"
  | "dateFromRequest"
  | "dimensions"
  | "measures"
  | "labels"
  | "decimalSeparator"
  | "dateOrder"
>;

export interface TestOptions {
  /** The days to request; default the last 7 complete days in the zone. */
  range?: Range;
  /** A mapping, to show the rows it makes. */
  mapping?: TestMapping;
  now?: () => Date;
}

/** The last 7 complete days in a zone. */
export function lastWeek(zone: string, now: Date = new Date()): Range {
  const today = dayIn(now.toISOString(), zone) as DateString;
  return { from: addDays(today, -7), to: addDays(today, -1) };
}

const cut = (text: string, max = SAMPLE_CHARS) =>
  text.length > max ? `${Array.from(text).slice(0, max).join("")}…` : text;

/** One request over the range, first page only. A refused address or the like throws. */
export async function testRequest(
  c: RequestConfig,
  login: Credentials,
  zone: string,
  deps: ReadDeps,
  opts: TestOptions = {},
): Promise<TestResult> {
  const range = opts.range ?? lastWeek(zone, opts.now?.() ?? new Date());
  const prepared = await prepare(c, login, deps);
  const r = prepared.redact;
  let redacted = 0;
  const clean = (text: string) => {
    if (!r.changed(text)) return text;
    redacted++;
    return r.text(text);
  };
  try {
    const at = firstPage(c);
    const sent = await sendPage(c, range, at, prepared, zone, deps, { requests: 0, bytes: 0 });
    const { answer } = sent;
    const meta = {
      status: answer.status,
      contentType: answer.contentType.slice(0, 200),
      size: answer.size,
    };
    const unread = (problem: string) => ({
      ...meta,
      records: null,
      nextPage: false,
      problem: clean(problem),
      // Redacted whole, then cut: a cut first could keep the start of a secret that straddles it.
      excerpt: answer.text.trim() ? cut(clean(excerptOf(answer.text)), EXCERPT_CHARS) : null,
      sample: [],
      columns: [],
      mapped: null,
      redacted,
    });
    // A status that isn't success, or a body that isn't records, is shown, not thrown: seeing it
    // is the point. Every other read rule is the sync's own.
    const refused = statusError(answer, sent.built.sentSecret);
    if (refused) return unread(refused.message);
    let page;
    try {
      page = readPage(c, sent, at);
    } catch (error) {
      if (error instanceof PermanentError) return unread(error.message);
      throw error;
    }
    let flat: Map<string, Cell>[];
    try {
      flat = page.records.slice(0, COLUMN_RECORDS).map(flatten);
    } catch (error) {
      if (error instanceof PermanentError) return unread(error.message);
      throw error;
    }
    const sample = flat.slice(0, SAMPLE_RECORDS).map((rec) =>
      [...rec].map(([field, cell]) => {
        const text = cellText(cell);
        return { field: clean(field), value: text === null ? null : cut(clean(text)) };
      }),
    );
    const columns = fieldColumns(flat, zone, opts.mapping, clean);
    let mapped: MappedPreview | null = null;
    if (opts.mapping) {
      const read = recordRows(flat, opts.mapping, range, zone, r);
      redacted += redactRows(read.rows, r) + read.redacted;
      mapped = {
        rows: read.rows.slice(0, 50).map((row) => ({
          date: row.date,
          dimensions: row.dimensions,
          measures: row.measures,
        })),
        undated: read.undated,
        outside: read.outside,
        unreadable: read.unreadable,
      };
    }
    return {
      ...meta,
      records: page.records.length,
      nextPage: page.next !== null,
      problem: null,
      excerpt: null,
      sample,
      columns,
      mapped,
      redacted,
    };
  } catch (error) {
    throw redactError(error, r);
  }
}

/**
 * A body as the excerpt shows it: JSON parsed and written again, so every escape a server used
 * (`\/`, `\u0026`) is undone before the redactor looks; any other text as it came.
 */
function excerptOf(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text));
  } catch {
    return text;
  }
}

/** The first page's fields, each with counts and samples, in the order first seen. */
function fieldColumns(
  records: readonly Map<string, Cell>[],
  zone: string,
  m: TestMapping | undefined,
  clean: (t: string) => string,
): FieldColumn[] {
  const decimal = m?.decimalSeparator ?? ".";
  const order = m?.dateOrder ?? "mdy";
  const columns = new Map<string, FieldColumn>();
  for (const rec of records) {
    for (const [field, cell] of rec) {
      let col = columns.get(field);
      if (!col) {
        col = { field: clean(field), filled: 0, dates: 0, numbers: 0, samples: [] };
        columns.set(field, col);
      }
      const text = cellText(cell);
      if (text === null || text.trim() === "") continue;
      col.filled++;
      const date =
        text.length > 100 ? null : readDate(text, cell instanceof JsonNumber, zone, order);
      if (date !== null) col.dates++;
      if (numberOf(cell, decimal) !== undefined) col.numbers++;
      if (col.samples.length < 3) col.samples.push({ text: cut(clean(text)), date });
    }
  }
  return [...columns.values()];
}
