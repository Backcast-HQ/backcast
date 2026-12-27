// The Fields page's lookups (ADR 0043, Decision 7), what the browser and the server both read:
// the views the page shows, reading a pasted table or a CSV file into entries with a preview of
// what it would change, the list as a CSV file, and each change log row in words. Pure, no
// database code. Raw values and names are data: they're shown as text, never run.
import {
  matchKey,
  MAX_LOOKUP_ENTRIES,
  MAX_LOOKUP_KEY,
  MAX_LOOKUP_NAME,
  type LookupChangeDetail,
  type LookupEntry,
  type LookupFallback,
} from "@backcast/core/lookups";

/** One CSV cell, written as text where a spreadsheet would run it, as report files do. */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
const csvLine = (cells: readonly string[]) => cells.map(csvCell).join(",");

/** The days the list of values without a name reads, ending yesterday in the brand's zone. */
export const UNNAMED_DAYS = 90;

/** A lookup's values without a name, as the card shows them (`unnamedLookupValues`). */
export interface UnnamedView {
  metric: string;
  metricLabel: string;
  unit: "count" | "currency" | "percent" | "ratio" | "seconds";
  total: string;
  unnamedTotal: string;
  unnamedCount: number;
  values: { value: string; total: string; days: number }[];
}

/**
 * The share unnamed in words: "12% of Spend over the last 90 days has no name." Null when the
 * input's total is zero, so there's no share.
 */
export function unnamedShare(view: Pick<UnnamedView, "total" | "unnamedTotal">): string | null {
  const total = Number(view.total);
  if (!(total > 0)) return null;
  const share = (Number(view.unnamedTotal) / total) * 100;
  const shown = share > 0 && share < 1 ? "under 1" : String(Math.round(share));
  return `${shown}%`;
}

/** The values without a name as a CSV file to fill in offline and import: names left blank. */
export function unnamedCsv(values: readonly { value: string }[], dimensionLabel: string): string {
  return [csvLine([dimensionLabel, "Name"]), ...values.map((v) => csvLine([v.value, ""]))]
    .map((l) => `${l}\r\n`)
    .join("");
}

/** The largest pasted or imported file, in bytes. */
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

export interface LookupChangeView {
  id: string;
  at: string;
  atText: string;
  by: string | null;
  lines: string[];
  /** Whether Undo can put the lookup back as it was just before this change. */
  undoable: boolean;
}

/** One lookup as the page shows it. */
export interface LookupView {
  id: string;
  key: string;
  label: string;
  source: string;
  /** The source's name: its connector's, such as "Meta Ads". */
  sourceName: string;
  dimension: string;
  /** The dimension's label, such as "Campaign ID". */
  dimensionLabel: string;
  fallback: LookupFallback;
  entries: LookupEntry[];
  /**
   * Entries of a workspace lookup left out, for someone who can't see every brand (ADR 0060): they
   * name values this brand's data doesn't have, so another's. Only how many.
   */
  hiddenEntries: number;
  archived: boolean;
  madeBy: string | null;
  madeAt: string;
  madeAtText: string;
  changedBy: string | null;
  changedAt: string;
  changedAtText: string;
  /** What reads it, in words ("the field “Lead form”"): while anything does, it can't be deleted. */
  readers: string[];
  changes: LookupChangeView[];
  /** A workspace lookup the brand inherits (ADR 0043, Decision 6): read here, changed by a copy. */
  template: boolean;
  /** The brand's own lookup with a workspace lookup's key, which Reset removes. */
  overridesTemplate: boolean;
}

/** A source a new lookup can name values of, with the dimensions its bindings carry. */
export interface LookupSourceOption {
  source: string;
  name: string;
  dimensions: { key: string; label: string }[];
}

export const FALLBACK_LABELS: Record<LookupFallback["kind"], string> = {
  raw: "Keep the raw value",
  fixed: "A fixed name",
  none: "Not set",
};

/** Why a row of a paste or a file can't be used. */
export type Refusal = "blank" | "too_long" | "listed_twice";

export const REFUSAL_TEXT: Record<Refusal, string> = {
  blank: "A value or a name is blank",
  too_long: `A value is over ${MAX_LOOKUP_KEY} characters or a name over ${MAX_LOOKUP_NAME}`,
  listed_twice: "Listed twice: pick which name it gets",
};

export interface ImportPreview {
  added: LookupEntry[];
  renamed: { key: string; from: string; to: string }[];
  unchanged: number;
  refused: { line: number; key: string; reason: Refusal }[];
  /** With "replace": the entries the file doesn't list, which would go. */
  removed: LookupEntry[];
  /** The list as it would be. */
  entries: LookupEntry[];
  /** Why nothing can be applied, if so: too many entries, or nothing usable. */
  problem: string | null;
}

/** Splits a table's text into rows of cells: tab separated when it has tabs, else CSV. */
export function tableRows(text: string): string[][] {
  const body = text.replace(/^\uFEFF/, "");
  const firstLine = body.split(/\r?\n/, 1)[0] ?? "";
  if (firstLine.includes("\t")) {
    return body
      .split(/\r?\n/)
      .filter((l) => l.trim() !== "")
      .map((l) => l.split("\t"));
  }
  return csvRows(body).filter((r) => r.some((c) => c.trim() !== ""));
}

/** RFC 4180 CSV: quoted cells may hold commas, quotes (doubled) and line breaks. */
function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** A cell a spreadsheet export guarded with an apostrophe (`'=x`), as it was. */
const unguard = (cell: string) => (/^'[=+\-@]/.test(cell) ? cell.slice(1) : cell);

const HEADERS = new Set(["key", "id", "value", "raw value", "name", "label"]);

/**
 * Whether a first row is a header: its second cell is "Name" or "Label", as an exported list's
 * is, or both cells are header words, or its first is the dimension's label.
 */
function isHeader(row: readonly string[], dimensionLabel: string): boolean {
  const [a = "", b = ""] = row.map((c) => c.trim().toLowerCase());
  return (
    b === "name" ||
    b === "label" ||
    (HEADERS.has(a) && HEADERS.has(b)) ||
    (a === dimensionLabel.toLowerCase() && HEADERS.has(b))
  );
}

/**
 * What a paste or a file would do to the list: rows added, renamed, unchanged and refused, merged
 * into the list or replacing it. Nothing is changed until the person confirms.
 */
export function previewImport(
  current: readonly LookupEntry[],
  text: string,
  mode: "merge" | "replace",
  dimensionLabel: string,
): ImportPreview {
  const rows = tableRows(text);
  const start = rows[0] && isHeader(rows[0], dimensionLabel) ? 1 : 0;
  const was = new Map(current.map((e) => [matchKey(e.key), e]));
  const seen = new Map<string, number>();
  const refused: ImportPreview["refused"] = [];
  const read: LookupEntry[] = [];
  rows.slice(start).forEach((cells, i) => {
    const line = i + start + 1;
    const key = unguard(cells[0] ?? "").trim();
    const value = unguard(cells[1] ?? "").trim();
    if (key === "" || value === "") return refused.push({ line, key, reason: "blank" });
    if (key.length > MAX_LOOKUP_KEY || value.length > MAX_LOOKUP_NAME) {
      return refused.push({ line, key: key.slice(0, 80), reason: "too_long" });
    }
    if (seen.has(matchKey(key))) return refused.push({ line, key, reason: "listed_twice" });
    seen.set(matchKey(key), line);
    read.push({ key, value });
  });
  const added: LookupEntry[] = [];
  const renamed: ImportPreview["renamed"] = [];
  let unchanged = 0;
  for (const e of read) {
    const old = was.get(matchKey(e.key));
    if (!old) added.push(e);
    else if (old.value !== e.value) renamed.push({ key: old.key, from: old.value, to: e.value });
    else unchanged++;
  }
  const imported = new Map(read.map((e) => [matchKey(e.key), e]));
  const removed = mode === "replace" ? current.filter((e) => !imported.has(matchKey(e.key))) : [];
  const entries =
    mode === "replace"
      ? read
      : [
          ...current.map((e) => imported.get(matchKey(e.key)) ?? e),
          ...read.filter((e) => !was.has(matchKey(e.key))),
        ];
  const problem =
    entries.length > MAX_LOOKUP_ENTRIES
      ? `That would make ${entries.length.toLocaleString("en-US")} entries; a lookup holds ${MAX_LOOKUP_ENTRIES.toLocaleString("en-US")}.`
      : read.length === 0
        ? "Nothing in it can be used: each row needs a value, then a name."
        : null;
  return { added, renamed, unchanged, refused, removed, entries, problem };
}

/** The list as a CSV file, sorted by value: a header row, then a value and a name a row. */
export function entriesCsv(entries: readonly LookupEntry[], dimensionLabel: string): string {
  const sorted = [...entries].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return [csvLine([dimensionLabel, "Name"]), ...sorted.map((e) => csvLine([e.key, e.value]))]
    .map((l) => `${l}\r\n`)
    .join("");
}

/** A file name for the list: the lookup's key, then `.csv`. */
export const csvName = (key: string) => `${key}.csv`;

const fallbackText = (f: LookupFallback) =>
  f.kind === "fixed" ? `“${f.value}”` : FALLBACK_LABELS[f.kind].toLowerCase();

/** "1 entry", "3 entries". */
export const entryCount = (n: number) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? "entry" : "entries"}`;

/** One change log row in words, a line each. */
export function changeLines(detail: LookupChangeDetail): string[] {
  switch (detail.action) {
    case "created":
      return [`Made with ${entryCount(detail.counts.added)}.`];
    case "archived":
      return ["Archived."];
    case "restored":
      return ["Restored."];
    case "edited":
    case "imported": {
      const lines: string[] = [];
      if (detail.action === "imported") lines.push("Imported from a paste or a file.");
      if (detail.label) lines.push(`Renamed from “${detail.label.from}” to “${detail.label.to}”.`);
      if (detail.fallback) {
        lines.push(
          `Values with no name: ${fallbackText(detail.fallback.from)} became ${fallbackText(detail.fallback.to)}.`,
        );
      }
      const { added, renamed, removed } = detail.counts;
      if (added > 0) lines.push(`Added ${entryCount(added)}${listed(detail.added, added)}.`);
      if (renamed > 0) {
        const shown = (detail.renamed ?? [])
          .slice(0, 3)
          .map((r) => `${r.key}: ${r.from} → ${r.to}`);
        lines.push(
          `Renamed ${entryCount(renamed)}${shown.length ? ` (${shown.join("; ")}${renamed > shown.length ? "; …" : ""})` : ""}.`,
        );
      }
      if (removed > 0)
        lines.push(`Removed ${entryCount(removed)}${listed(detail.removed, removed)}.`);
      return lines;
    }
  }
}

/** A few of the entries a change listed, as ` (a → A; b → B; …)`. */
function listed(entries: readonly LookupEntry[] | undefined, count: number): string {
  const shown = (entries ?? []).slice(0, 3).map((e) => `${e.key} → ${e.value}`);
  if (shown.length === 0) return "";
  return ` (${shown.join("; ")}${count > shown.length ? "; …" : ""})`;
}

/** Whether a draft differs from the saved lookup: its label, fallback or entries. */
export function draftChanged(
  saved: Pick<LookupView, "label" | "fallback" | "entries">,
  draft: Pick<LookupView, "label" | "fallback" | "entries">,
): boolean {
  if (saved.label !== draft.label) return true;
  if (JSON.stringify(saved.fallback) !== JSON.stringify(draft.fallback)) return true;
  if (saved.entries.length !== draft.entries.length) return true;
  return saved.entries.some(
    (e, i) => e.key !== draft.entries[i]?.key || e.value !== draft.entries[i]?.value,
  );
}

/** The draft's problems by row index: blank, too long, or a key listed twice. */
export function entryProblems(entries: readonly LookupEntry[]): Map<number, string> {
  const out = new Map<number, string>();
  const seen = new Map<string, number>();
  entries.forEach((e, i) => {
    const key = e.key.trim();
    if (key === "" || e.value.trim() === "") out.set(i, "Fill in the value and its name.");
    else if (key.length > MAX_LOOKUP_KEY) out.set(i, `Values can be ${MAX_LOOKUP_KEY} characters.`);
    else if (e.value.trim().length > MAX_LOOKUP_NAME) {
      out.set(i, `Names can be ${MAX_LOOKUP_NAME} characters.`);
    } else if (seen.has(matchKey(key)))
      out.set(i, `${key} is listed twice: pick which name it gets.`);
    else seen.set(matchKey(key), i);
  });
  return out;
}

/** A lookup's settings and entries, as a save writes them. */
export interface LookupState {
  label: string;
  fallback: LookupFallback;
  entries: LookupEntry[];
}

/** Whether a change log row lists every entry it changed, so it can be reversed exactly. */
const reversible = (d: LookupChangeDetail): boolean => {
  if (d.action === "archived" || d.action === "restored") return true;
  if (d.action === "created") return false;
  const { added, renamed, removed } = d.counts;
  return (
    (d.added?.length ?? 0) === added &&
    (d.renamed?.length ?? 0) === renamed &&
    (d.removed?.length ?? 0) === removed
  );
};

/**
 * A lookup as it was just before one change (ADR 0043, Decision 6: "a change can be undone from
 * the log, which saves the entries as they were before it as a new change"): the lookup as it is
 * now, with that change and every later one reversed, newest first. Null when it can't be: the
 * change made the lookup, or it or a later one changed more entries than the log lists.
 */
export function stateBefore(
  now: LookupState,
  changes: readonly { id: string; detail: LookupChangeDetail }[],
  changeId: string,
): LookupState | null {
  const at = changes.findIndex((c) => c.id === changeId);
  const target = changes[at];
  if (!target || (target.detail.action !== "edited" && target.detail.action !== "imported")) {
    return null;
  }
  const undone = changes.slice(0, at + 1);
  if (!undone.every((c) => reversible(c.detail))) return null;
  let label = now.label;
  let fallback = now.fallback;
  const entries = new Map(now.entries.map((e) => [matchKey(e.key), e]));
  for (const { detail: d } of undone) {
    if (d.action !== "edited" && d.action !== "imported") continue;
    if (d.label) label = d.label.from;
    if (d.fallback) fallback = d.fallback.from;
    for (const e of d.added ?? []) entries.delete(matchKey(e.key));
    for (const r of d.renamed ?? []) entries.set(matchKey(r.key), { key: r.key, value: r.from });
    for (const e of d.removed ?? []) entries.set(matchKey(e.key), e);
  }
  return { label, fallback, entries: [...entries.values()] };
}

/** A number in an AI draft's text that the check couldn't trace (ADR 0024, 0037). */
export interface DraftFlagView {
  start: number;
  end: number;
  reason?: "adds_sources";
}

/**
 * An AI draft of a lookup (ADR 0037) as its card opens it: a new lookup, shown as a card of its
 * own, or names for one of the brand's lookups, added after its entries.
 */
export interface LookupDraftProps {
  id: string;
  mode: "new" | "names";
  /** For a new lookup, the card's lookup as drafted; for names, the lookup they're for. */
  lookup: LookupView;
  /** What the card opens with: the drafted entries, or the lookup's with the names added. */
  entries: LookupEntry[];
  /** Who made it: "AI draft by" the model. */
  by: string;
  /** The model's words, shown as text. */
  summary: string;
  summaryFlags: DraftFlagView[];
  /** How many numbers the check flagged, in all. */
  flagged: number;
  /** The values the draft names, by match key: marked in the list. */
  added: string[];
  /** Drafted names with a flagged number, as [value's match key, name as drafted]. */
  flaggedNames: [string, string][];
  /** A new lookup's name has a flagged number. */
  labelFlagged: boolean;
  /** Drafted values someone has named since: they keep that name. */
  namedSince: number;
}
