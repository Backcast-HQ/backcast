// What each column of a kept table (a spreadsheet tab) holds, as a person maps it before
// connecting: one date column, text columns that break rows down, number columns that add up.
// Pure, so the wizard checks a mapping as it's made and the server checks it again on save.

export type ColumnRole = "skip" | "text" | "number";

/** One sampled cell: as the sheet shows it, and as a date when it reads as one. */
export interface SampleCell {
  text: string;
  date: string | null;
}

export interface PreviewColumn {
  /** Where the column is, from 0. */
  index: number;
  /** The header as typed, trimmed. */
  header: string;
  /** Up to three filled cells from the top. */
  samples: SampleCell[];
  /** Filled cells among the rows read. */
  filled: number;
  /** Cells that read as a date. */
  dates: number;
  /** Cells that read as a number. */
  numbers: number;
  /** Why the column can't be mapped (no header, or a header another column already has). */
  problem: string | null;
  /** The role it most looks like, for a starting point. */
  suggested: ColumnRole;
}

export interface TablePreview {
  /** Rows read under the header that aren't blank. */
  rows: number;
  columns: PreviewColumn[];
  /** The header of the column that most looks like dates, if any does. */
  suggestedDate: string | null;
}

/** A kept table read for the wizard: a spreadsheet's tab, or a file. */
export interface SourceRead {
  /** The spreadsheet's ID or the file's URL: a new one starts a new mapping. */
  id: string;
  /** The spreadsheet's title or the file's name. */
  title: string;
  /** A spreadsheet's tabs and the one read; none for a file. */
  tabs: string[];
  tab: string | null;
  preview: TablePreview;
}

export interface Mapping {
  dateColumn: string;
  /** By header. A column left out is skipped. */
  roles: Readonly<Record<string, ColumnRole>>;
}

export interface MappingProblem {
  /** The column it's about; null for the mapping as a whole. */
  column: string | null;
  message: string;
  /** Blocking problems stop the connection being saved; the rest are warnings. */
  blocking: boolean;
}

/** The connector's limits (tableColumns in @backcast/connector-csv). */
export const MAX_TEXT = 20;
export const MAX_NUMBERS = 50;

/**
 * A column's role in a mapping, read as the mapping's own: a header such as `constructor` or
 * `__proto__` is a column like any other, never something an object inherits.
 */
export function roleOf(mapping: Mapping, header: string): ColumnRole | undefined {
  return Object.hasOwn(mapping.roles, header) ? mapping.roles[header] : undefined;
}

/** "A" for the first column, "AA" for the 27th, as the sheet labels them. */
export function columnLetter(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** The starting mapping: the suggested date column, and each other column as it looks. */
export function suggestedMapping(preview: TablePreview): Mapping {
  const roles = Object.create(null) as Record<string, ColumnRole>;
  for (const c of preview.columns) {
    if (c.problem === null && c.header !== preview.suggestedDate) roles[c.header] = c.suggested;
  }
  return { dateColumn: preview.suggestedDate ?? "", roles };
}

/** What's wrong with a mapping, blocking problems first, in column order. */
export function checkMapping(preview: TablePreview, mapping: Mapping): MappingProblem[] {
  const blocking: MappingProblem[] = [];
  const warnings: MappingProblem[] = [];
  const byHeader = new Map<string, PreviewColumn>();
  for (const c of preview.columns) if (!byHeader.has(c.header)) byHeader.set(c.header, c);
  const n = preview.rows;

  const date = byHeader.get(mapping.dateColumn);
  if (!mapping.dateColumn) {
    blocking.push({
      column: null,
      message: "Choose the column that dates each row.",
      blocking: true,
    });
  } else if (!date || date.problem !== null) {
    blocking.push({
      column: mapping.dateColumn,
      message: "That date column isn't in the sheet. Read the columns again.",
      blocking: true,
    });
  } else if (date.dates === 0) {
    blocking.push({
      column: date.header,
      message:
        date.filled === 0
          ? `${date.header} is empty in the rows read.`
          : `None of ${date.header}'s cells reads as a date, so no row would load.`,
      blocking: true,
    });
  } else if (date.dates < n) {
    warnings.push({
      column: date.header,
      message: `${n - date.dates} of the ${n} rows read ${n - date.dates === 1 ? "has" : "have"} no date here and would be left out.`,
      blocking: false,
    });
  }

  let text = 0;
  let numbers = 0;
  for (const c of preview.columns) {
    const role = roleOf(mapping, c.header);
    if (byHeader.get(c.header) !== c) continue; // a repeat of an earlier header: never read
    if (c.header === mapping.dateColumn || role === undefined || role === "skip") continue;
    if (c.problem !== null) {
      blocking.push({ column: c.header, message: c.problem, blocking: true });
      continue;
    }
    if (role === "text") text++;
    if (role === "number") {
      numbers++;
      if (c.numbers < c.filled) {
        warnings.push({
          column: c.header,
          message: `${c.filled - c.numbers} of the ${c.filled} filled cells ${c.filled - c.numbers === 1 ? "isn't a number and would read" : "aren't numbers and would read"} as blank.`,
          blocking: false,
        });
      }
    }
  }
  for (const header of Object.keys(mapping.roles)) {
    if (!byHeader.has(header) && roleOf(mapping, header) !== "skip") {
      blocking.push({
        column: header,
        message: `${header} isn't in the sheet any more. Read the columns again.`,
        blocking: true,
      });
    }
  }
  if (numbers === 0) {
    blocking.push({
      column: null,
      message: "Mark at least one column as a number: numbers are what reports add up.",
      blocking: true,
    });
  }
  if (numbers > MAX_NUMBERS) {
    blocking.push({
      column: null,
      message: `Mark at most ${MAX_NUMBERS} columns as numbers.`,
      blocking: true,
    });
  }
  if (text > MAX_TEXT) {
    blocking.push({
      column: null,
      message: `Mark at most ${MAX_TEXT} columns as text.`,
      blocking: true,
    });
  }
  return [...blocking, ...warnings];
}

const ROLES = new Set<string>(["skip", "text", "number"]);

/**
 * The mapping a wizard form posts: `header-<i>` and `role-<i>` for each column from 0, and
 * `dateColumn`. The headers come back too, so the server can tell the sheet changed meanwhile.
 */
export function postedMapping(form: FormData): { headers: string[]; mapping: Mapping } {
  const headers: string[] = [];
  const roles = Object.create(null) as Record<string, ColumnRole>;
  for (let i = 0; form.has(`header-${i}`) && i < 1000; i++) {
    const header = String(form.get(`header-${i}`));
    headers.push(header);
    const role = String(form.get(`role-${i}`) ?? "skip");
    // A repeated header is the first column's: the connector reads that one.
    if (ROLES.has(role) && !Object.hasOwn(roles, header)) roles[header] = role as ColumnRole;
  }
  return { headers, mapping: { dateColumn: String(form.get("dateColumn") ?? ""), roles } };
}

/** The connector config's columns for a mapping, in the sheet's column order. */
export function mappingColumns(preview: TablePreview, mapping: Mapping) {
  const pick = (role: ColumnRole) => [
    ...new Set(
      preview.columns
        .filter(
          (c) =>
            c.problem === null &&
            c.header !== mapping.dateColumn &&
            roleOf(mapping, c.header) === role,
        )
        .map((c) => c.header),
    ),
  ];
  return { dateColumn: mapping.dateColumn, dimensions: pick("text"), measures: pick("number") };
}
