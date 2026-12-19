// Turns MNTN report rows into stream rows. A row's keys are column names; the spec's example keys
// them by the bare alias (`Day`, `Impressions`), so a cell is found by the alias the response's
// column metadata gives, then by `Table.Column`, then by the bare column name, all ignoring case.
// Amounts arrive as JSON numbers or strings and are read as the decimal they print as, never
// through a float.

import { addDecimals, decimalString } from "@backcast/connectors-sdk";
import { z } from "zod";
import type { ColumnMeta } from "./client.ts";

/** The columns every daily read needs: the sync fails if the advertiser's list lacks one. */
export const REQUIRED = {
  day: "graph.day",
  campaignId: "campaigninfo.id",
  campaignName: "campaigninfo.name",
  impressions: "graph.impressions",
  spend: "graph.spend",
} as const;

/**
 * The columns read when the advertiser's list offers them, and null when it doesn't. `kind` is how
 * a cell is read: a whole count or an exact decimal.
 */
export const OPTIONAL = {
  /** A TV screen has nothing to click: CTV-only advertisers may not be offered it (ADR 0051). */
  clicks: { column: "graph.clicks", kind: "count" },
  /** First Touch, MNTN's default attribution. */
  conversions: { column: "graph.conversions", kind: "decimal" },
  conversionsValue: { column: "graph.ordervalue", kind: "decimal" },
  viewThroughConversions: { column: "graph.viewconversions", kind: "count" },
  videoP25: { column: "graph.vast25completion", kind: "count" },
  videoP50: { column: "graph.vast50completion", kind: "count" },
  videoP75: { column: "graph.vast75completion", kind: "count" },
  videoP100: { column: "graph.vast100completion", kind: "count" },
  // Kept in raw only: no catalog input reads them yet (ADR 0051, Decision 6).
  visits: { column: "graph.visits", kind: "count" },
  lastTouchConversions: { column: "graph.lasttouchconversions", kind: "decimal" },
  lastTouchConversionsValue: { column: "graph.lasttouchordervalue", kind: "decimal" },
  lastTouchViewConversions: { column: "graph.lasttouchviewconversions", kind: "count" },
  lastTouchVisits: { column: "graph.lasttouchvisits", kind: "count" },
} as const satisfies Record<string, { column: string; kind: "count" | "decimal" }>;
export type OptionalField = keyof typeof OPTIONAL;
const OPTIONAL_FIELDS = Object.keys(OPTIONAL) as OptionalField[];

const count = z.int().nonnegative();
const nonNegative = decimalString.refine((v) => !v.startsWith("-"), "is negative");

export const campaignRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** Empty when MNTN sends none. */
  campaignName: z.string(),
  impressions: count,
  /** Null when the advertiser isn't offered clicks (ADR 0051): never 0 for "not reported". */
  clicks: count.nullable(),
  spend: nonNegative,
  currency: z.string().regex(/^[A-Z]{3}$/),
  conversions: nonNegative.nullable(),
  conversionsValue: nonNegative.nullable(),
  viewThroughConversions: count.nullable(),
  videoP25: count.nullable(),
  videoP50: count.nullable(),
  videoP75: count.nullable(),
  videoP100: count.nullable(),
  visits: count.nullable(),
  lastTouchConversions: nonNegative.nullable(),
  lastTouchConversionsValue: nonNegative.nullable(),
  lastTouchViewConversions: count.nullable(),
  lastTouchVisits: count.nullable(),
});
export type CampaignRow = z.infer<typeof campaignRow>;

/** The stream's measures, for its definition. */
export const MEASURES = ["impressions", "spend", ...OPTIONAL_FIELDS] as const;

/** `1e-7` -> `0.0000001`: a number's shortest form, which reads back as the same number, spelled out. */
function spelledOut(n: number): string {
  const text = String(n);
  const match = /^(-?)(\d+)(?:\.(\d+))?e([+-]\d+)$/i.exec(text);
  if (!match) return text;
  const [, sign = "", whole = "", fraction = "", exp = "0"] = match;
  const digits = whole + fraction;
  const point = whole.length + Number(exp);
  const body =
    point <= 0
      ? `0.${"0".repeat(-point)}${digits}`
      : point >= digits.length
        ? digits + "0".repeat(point - digits.length)
        : `${digits.slice(0, point)}.${digits.slice(point)}`;
  return sign + body;
}

const blank = (value: unknown) =>
  value === undefined || value === null || (typeof value === "string" && value.trim() === "");

/** A cell as an exact non-negative decimal string; null when MNTN sent none. */
export function amount(value: unknown, field: string): string | null {
  if (blank(value)) return null;
  const text =
    typeof value === "number" && Number.isFinite(value)
      ? spelledOut(value)
      : typeof value === "string"
        ? value.trim()
        : "";
  if (!/^\d+(\.\d+)?$/.test(text)) {
    throw new Error(`MNTN ${field} is not an amount: ${String(value).slice(0, 40)}`);
  }
  return text;
}

/** A cell as a whole non-negative count; null when MNTN sent none. `12.0` reads as 12. */
export function wholeCount(value: unknown, field: string): number | null {
  if (blank(value)) return null;
  const text = typeof value === "string" ? value.trim().replace(/\.0+$/, "") : value;
  const n = typeof text === "string" && /^\d+$/.test(text) ? Number(text) : text;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) {
    throw new Error(`MNTN ${field} is not a count: ${String(value).slice(0, 40)}`);
  }
  return n;
}

/**
 * Finds cells in a response's rows. For each column asked for, the keys tried are the alias and
 * friendly name its metadata gives, `table.column`, then the bare column name, all lowercase.
 */
export function cellReader(
  meta: readonly ColumnMeta[],
): (row: Record<string, unknown>, column: string) => unknown {
  const candidates = new Map<string, string[]>();
  const keysOf = (column: string): string[] => {
    const known = candidates.get(column);
    if (known) return known;
    const [table = "", name = ""] = column.toLowerCase().split(".");
    const own = meta.find(
      (m) => m.table?.toLowerCase() === table && m.name?.toLowerCase() === name,
    );
    const keys = [own?.alias, own?.friendly, `${table}.${name}`, name]
      .filter((k): k is string => typeof k === "string" && k !== "")
      .map((k) => k.toLowerCase());
    candidates.set(column, keys);
    return keys;
  };
  return (row, column) => {
    const lower = new Map<string, unknown>();
    for (const [k, v] of Object.entries(row)) lower.set(k.toLowerCase(), v);
    for (const key of keysOf(column)) if (lower.has(key)) return lower.get(key);
    return undefined;
  };
}

/** The columns a daily read asks for, given what the advertiser's list offers. */
export function columnsFor(offered: ReadonlySet<string>): string[] {
  return [
    ...Object.values(REQUIRED),
    ...OPTIONAL_FIELDS.map((f) => OPTIONAL[f].column).filter((c) => offered.has(c)),
  ];
}

/** The required columns the advertiser's list doesn't offer. */
export function missingRequired(offered: ReadonlySet<string>): string[] {
  return Object.values(REQUIRED).filter((c) => !offered.has(c));
}

/** One report row, read: its day, campaign and every measure, a missing one null. */
export interface ReadRow {
  date: string;
  campaignId: string;
  campaignName: string;
  impressions: number;
  spend: string;
  values: Record<OptionalField, string | number | null>;
}

/** Reads one response row. A column not asked for is null, as is a cell MNTN left empty. */
export function readRow(
  row: Record<string, unknown>,
  cell: (row: Record<string, unknown>, column: string) => unknown,
  asked: ReadonlySet<string>,
): ReadRow {
  const day = cell(row, REQUIRED.day);
  const date = typeof day === "string" ? day.trim().slice(0, 10) : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`MNTN sent a row whose day isn't a date: ${String(day).slice(0, 40)}`);
  }
  const id = cell(row, REQUIRED.campaignId);
  const campaignId =
    typeof id === "number" && Number.isSafeInteger(id)
      ? String(id)
      : typeof id === "string"
        ? id.trim()
        : "";
  if (campaignId === "") throw new Error(`MNTN sent a row on ${date} with no campaign`);
  const name = cell(row, REQUIRED.campaignName);
  const values = {} as Record<OptionalField, string | number | null>;
  for (const field of OPTIONAL_FIELDS) {
    const { column, kind } = OPTIONAL[field];
    const raw = asked.has(column) ? cell(row, column) : undefined;
    values[field] = kind === "count" ? wholeCount(raw, column) : amount(raw, column);
  }
  return {
    date,
    campaignId,
    campaignName: typeof name === "string" ? name.trim() : "",
    // A row with no impressions or spend cell had none.
    impressions: wholeCount(cell(row, REQUIRED.impressions), REQUIRED.impressions) ?? 0,
    spend: amount(cell(row, REQUIRED.spend), REQUIRED.spend) ?? "0",
    values,
  };
}

function plus(a: string | number | null, b: string | number | null): string | number | null {
  if (a === null) return b;
  if (b === null) return a;
  if (typeof a === "number" && typeof b === "number") return a + b;
  return addDecimals(String(a), String(b));
}

/**
 * One row per campaign and day. MNTN should send one already; should it split a campaign-day
 * (a finer grouping it adds), the parts are summed, as every measure is a count or an amount. A
 * measure no part has stays null.
 */
export function toCampaignRows(rows: readonly ReadRow[], currency: string): CampaignRow[] {
  const groups = new Map<string, ReadRow>();
  for (const row of rows) {
    const key = `${row.date}|${row.campaignId}`;
    const seen = groups.get(key);
    if (!seen) {
      groups.set(key, { ...row, values: { ...row.values } });
      continue;
    }
    seen.campaignName ||= row.campaignName;
    seen.impressions += row.impressions;
    seen.spend = addDecimals(seen.spend, row.spend);
    for (const field of OPTIONAL_FIELDS) {
      seen.values[field] = plus(seen.values[field], row.values[field]);
    }
  }
  return [...groups.values()].map((r) =>
    campaignRow.parse({
      date: r.date,
      campaignId: r.campaignId,
      campaignName: r.campaignName,
      impressions: r.impressions,
      spend: r.spend,
      currency,
      ...r.values,
    }),
  );
}
