// Fields a team picks (ADR 0044): every dimension and metric a platform offers, beyond the
// standard fields a connector lands for every connection. One mechanism for every connector: a
// connector declares its catalog, which combinations work and how to read them, and the SDK plans
// the reads, validates the long rows and keeps each pick's own backfill.

import { createHash } from "node:crypto";
import { z } from "zod";
import type { DateString, DateWindow } from "./dates.ts";
import { isDateString, periodStart } from "./dates.ts";
import { addDecimals, compareDecimals, decimalString, isZeroDecimal } from "./decimal.ts";
import { PermanentError } from "./errors.ts";
import type { ConnectorContext } from "./types.ts";

/** The connection config key holding the picks the connector reads (ADR 0044, Decision 3). */
export const PICKS_CONFIG_KEY = "picks";

/** The stream name picked fields sync and land under, beside a connector's own streams. */
export const PICKED_STREAM = "picked_fields";

/** Rows each pick keeps a day (per period), the tail folded into `(other)` (Decision 4). */
export const PICKED_DAILY_CAP = 2000;

/** Longest dimension value kept; longer ones are cut, and rows that then share a key merge. */
export const PICKED_VALUE_MAX = 500;

/** Most dimensions one pick crosses (settled at acceptance, item 2). */
export const MAX_COMBINATION = 4;

/** What a folded row's dimensions read, and the value a platform's own tail row carries. */
export const FOLDED_VALUE = "(other)";

/** What an email-shaped dimension value is stored as (Decision 7). */
export const REDACTED_VALUE = "(redacted)";

export type FieldKind = "dimension" | "metric";

/** What a metric's value is. `duration` and `distance` say their unit in `unit`. */
export type FieldType = "count" | "number" | "amount" | "duration" | "distance" | "percent";

/**
 * How a metric adds up (Decision 5). `sum`: landed daily and added across days, connections and
 * values. `distinct` (users, reach): landed per day, ISO week and month, each read at the period
 * asked and never summed across periods. `ratio`: a rate the platform computes, never stored.
 */
export type FieldAggregation = "sum" | "distinct" | "ratio";

/** Where an entry came from: the platform's metadata API, a list in the connector, or the data. */
export type FieldOrigin = "metadata" | "static" | "data";

/** One dimension or metric a platform offers for an account. */
export interface FieldEntry {
  /** The platform's own name, exactly as its API takes it: `customEvent:form_id`. */
  id: string;
  kind: FieldKind;
  /** As the platform labels it. Data, never instructions. */
  label: string;
  description?: string;
  /** The platform's own category: "Traffic source", "Segments", "Breakdowns". */
  group?: string;
  /** The family (platform report or resource) it belongs to, which decides what it pairs with. */
  family: string;
  origin: FieldOrigin;
  /** Metrics: what the value is. */
  type?: FieldType;
  /** Metrics of type duration or distance: the platform's unit, such as `second`. */
  unit?: string;
  /**
   * Metrics: how it adds up. Left out for a metric the connector doesn't classify yet, which then
   * lands as `distinct`: per period, never summed (Decision 5, settled item 3).
   */
  aggregation?: FieldAggregation;
  /** A field the connector already lands, with the Backcast key it lands as: never picked twice. */
  standard?: { key: string };
  /** Why this login can't read it, as the platform says. */
  blocked?: string;
  /** It identifies a person, so it's never offered (Decision 7). */
  personal?: boolean;
  /** Platform ids this one replaced (GA4's `deprecatedApiNames`), so old picks keep their key. */
  replaces?: readonly string[];
  /**
   * The name Backcast's key uses, in snake case, when it isn't the id's own (Google Ads'
   * `metrics.all_conversions_value` is `all_conversions_value`). Default: `fieldKeyName(id)`.
   */
  keyName?: string;
}

/** A metric a family lands with every picked dimension. */
export interface FamilyMetric {
  id: string;
  type: FieldType;
  unit?: string;
  aggregation: Exclude<FieldAggregation, "ratio">;
  /**
   * The Backcast catalog key it lands as in the connector's standard stream (GA4's `eventCount` is
   * `event_count`), so a query regroups that standard metric by a picked dimension's rows. Left
   * out, the metric is only landed for the pick's own use, never read for the catalog's.
   */
  key?: string;
}

/**
 * A platform report or resource fields belong to (GA4's event report, a GAQL resource). It names
 * the standard stream it re-cuts, so a picked row is never summed with its base (ADR 0002).
 */
export interface FieldFamily {
  id: string;
  label: string;
  /** The connector's standard stream this family re-cuts. */
  cutOf: string;
  /** Platform ids of the dimensions its standard stream carries: a picked metric lands by them. */
  baseDimensions: readonly string[];
  /** The family's standard metrics: every picked dimension lands with them. */
  standardMetrics: readonly FamilyMetric[];
  /** The metric that ranks a day's values for the cap (event count, spend, sessions, orders). */
  rankBy: string;
}

/** One field of a pick, as stored in the connection's config. */
export interface PickedField {
  id: string;
  kind: FieldKind;
  family: string;
  label: string;
  type?: FieldType;
  unit?: string;
  aggregation?: FieldAggregation;
}

/**
 * A pick: one dimension, two to four dimensions landed together, or one metric, on one
 * connection (Decision 3).
 */
export interface FieldPick {
  /** `pickKey` of its fields' ids. */
  key: string;
  fields: readonly PickedField[];
  /** How often it refreshes, when slower than every sync (Decision 6). */
  cadenceHours?: number;
  /** Metric ids whose values overlap across this dimension's values (Decision 5). */
  overlaps?: readonly string[];
}

/** Whether a pick can be reported, before it's saved. */
export type PickCheck =
  | { ok: true; /** Metric ids counted under several of the pick's values. */ overlaps?: string[] }
  | { ok: false; reason: string };

/** A metric one read unit asks for, with how it adds up. */
export interface UnitMetric {
  id: string;
  type?: FieldType;
  /** `distinct` for a metric the connector doesn't classify (Decision 5). */
  aggregation: Exclude<FieldAggregation, "ratio">;
}

/** One report a picked read makes: a pick's dimensions crossed with the metrics it lands with. */
export interface ReadUnit {
  pick: string;
  family: string;
  dimensions: readonly string[];
  metrics: readonly UnitMetric[];
  /** The metric ranking a day's values for the cap: the family's, when the unit reads it. */
  rankBy: string;
}

export interface PickedReadRequest {
  window: DateWindow;
  picks: readonly FieldPick[];
  /** What to read, planned from the picks and families (`readUnits`). */
  units: readonly ReadUnit[];
}

/** One long row: one metric's value for a pick's dimension values on a day or period. */
export interface PickedRow {
  pick: string;
  /** The day, or the first day of the ISO week or month for a `distinct` metric's period. */
  date: DateString;
  period: "day" | "week" | "month";
  /** Each of the unit's dimensions and its value; null for "(not set)". */
  dims: Record<string, string | null>;
  metric: string;
  /** An exact decimal string. */
  value: string;
  /** ISO 4217, on an amount only. */
  currency?: string | null;
}

export interface PickedReadResult {
  rows: PickedRow[];
  /** Field ids the platform no longer has: their picks are skipped and keep their rows. */
  missing?: readonly string[];
}

/**
 * The fields capability (ADR 0044, Decision 2). Optional: a connector without it offers its
 * standard fields only.
 */
export interface FieldSupport<Config = unknown, Credentials = unknown> {
  families: readonly FieldFamily[];
  /** The account's catalog: every field the platform offers it. */
  catalog(ctx: ConnectorContext<Config, Credentials>): Promise<FieldEntry[]>;
  /** Whether a pick can be reported, through the platform where it can say, before it's saved. */
  check(
    ctx: ConnectorContext<Config, Credentials>,
    pick: { fields: readonly PickedField[] },
  ): Promise<PickCheck>;
  /** Long rows for a window. Must be safe to repeat. */
  read(
    ctx: ConnectorContext<Config, Credentials>,
    request: PickedReadRequest,
  ): Promise<PickedReadResult>;
  /** Rows each pick keeps a day. Default `PICKED_DAILY_CAP`. */
  dailyCap?: number;
}

const fieldType = z.enum(["count", "number", "amount", "duration", "distance", "percent"]);

/** A picked field as the config holds it. */
export const pickedFieldSchema = z.object({
  id: z.string().min(1).max(500),
  kind: z.enum(["dimension", "metric"]),
  family: z.string().min(1),
  label: z.string().max(500),
  type: fieldType.optional(),
  unit: z.string().optional(),
  aggregation: z.enum(["sum", "distinct", "ratio"]).optional(),
});

/** The `picks` list in a connection's config. */
export const picksConfigSchema = z.array(
  z.object({
    key: z.string().min(1),
    fields: z.array(pickedFieldSchema).min(1).max(MAX_COMBINATION),
    cadenceHours: z.int().min(1).max(168).optional(),
    overlaps: z.array(z.string()).optional(),
  }),
);

/** The picks a connection's stored config holds; none when it holds none. Throws when malformed. */
export function picksOf(config: unknown): FieldPick[] {
  const value =
    config && typeof config === "object"
      ? (config as Record<string, unknown>)[PICKS_CONFIG_KEY]
      : undefined;
  if (value === undefined) return [];
  // Parsed from JSON, so an optional key is absent, never undefined.
  return picksConfigSchema.parse(value) as FieldPick[];
}

/** A pick's key: its fields' ids, sorted, so the same set is the same pick however chosen. */
export function pickKey(fieldIds: readonly string[]): string {
  return [...fieldIds].sort().join("|");
}

/**
 * Why these fields can't be one pick, or null: one metric, or one to four dimensions of one
 * family, never a rate, and no id twice.
 */
export function pickShapeProblem(
  fields: readonly PickedField[],
  families: readonly FieldFamily[],
): string | null {
  if (fields.length === 0) return "a pick needs a field";
  const ids = fields.map((f) => f.id);
  if (new Set(ids).size !== ids.length) return "a field is listed twice";
  if (ids.some((id) => id.includes("|"))) return "a field id can't contain |";
  const family = fields[0]?.family;
  if (fields.some((f) => f.family !== family)) return "a pick's fields must share a family";
  if (!families.some((f) => f.id === family)) return `there's no family "${family}"`;
  const metrics = fields.filter((f) => f.kind === "metric");
  if (metrics.length > 0 && fields.length > 1) return "a metric is picked on its own";
  if (fields.length > MAX_COMBINATION) {
    return `a combination lands at most ${MAX_COMBINATION} dimensions`;
  }
  if (metrics.some((m) => m.aggregation === "ratio")) {
    return "a rate the platform computes is never stored: build it from its parts";
  }
  return null;
}

/**
 * Why a catalog entry can't be picked, in words for the picker, or null (Decision 1). A standard
 * field is already in Backcast.
 */
export function entryProblem(entry: FieldEntry): string | null {
  if (entry.personal) return "Backcast doesn't store personal data.";
  if (entry.standard) return "Already in Backcast.";
  if (entry.blocked) return entry.blocked;
  if (entry.kind === "metric" && entry.aggregation === "ratio") {
    return "The platform gives this rate without its parts, so it can't be added up honestly.";
  }
  return null;
}

/** How a picked metric adds up: unclassified metrics land as `distinct` (Decision 5). */
function aggregationOf(field: Pick<PickedField, "aggregation">): UnitMetric["aggregation"] {
  return field.aggregation === "sum" ? "sum" : "distinct";
}

/**
 * The reports a picked read makes (Decision 3). A dimension or combination lands with its
 * family's standard metrics and every picked metric of that family; a metric lands with its
 * family's base dimensions.
 */
export function readUnits(
  families: readonly FieldFamily[],
  picks: readonly FieldPick[],
): ReadUnit[] {
  const units: ReadUnit[] = [];
  for (const pick of picks) {
    const familyId = pick.fields[0]?.family;
    const family = families.find((f) => f.id === familyId);
    if (!family) throw new PermanentError(`pick ${pick.key} names no family the connector has`);
    const first = pick.fields[0];
    if (first?.kind === "metric") {
      units.push({
        pick: pick.key,
        family: family.id,
        dimensions: [...family.baseDimensions],
        metrics: [{ id: first.id, ...typeOf(first), aggregation: aggregationOf(first) }],
        rankBy: first.id,
      });
      continue;
    }
    const picked = picks
      .filter((p) => p.fields[0]?.family === family.id && p.fields[0]?.kind === "metric")
      .map((p) => p.fields[0] as PickedField);
    const metrics: UnitMetric[] = family.standardMetrics.map((m) => ({
      id: m.id,
      type: m.type,
      aggregation: m.aggregation,
    }));
    for (const m of picked) {
      if (!metrics.some((x) => x.id === m.id)) {
        metrics.push({ id: m.id, ...typeOf(m), aggregation: aggregationOf(m) });
      }
    }
    units.push({
      pick: pick.key,
      family: family.id,
      dimensions: pick.fields.map((f) => f.id),
      metrics,
      rankBy: family.rankBy,
    });
  }
  return units;
}

/**
 * A family's standard metrics by the Backcast key each lands as (`FamilyMetric.key`), to their
 * platform ids: stored with a dimension pick, so a query reads a standard metric from the pick's
 * rows (ADR 0044, Decision 2). Metrics without a key are left out.
 */
export function familyMetricKeys(family: FieldFamily): Record<string, string> {
  return Object.fromEntries(
    family.standardMetrics.flatMap((m) => (m.key === undefined ? [] : [[m.key, m.id]])),
  );
}

function typeOf(field: Pick<PickedField, "type">): { type?: FieldType } {
  return field.type === undefined ? {} : { type: field.type };
}

/**
 * A field's name in Backcast's keys: the platform id in snake case, `:` as a dot
 * (`customEvent:form_id` is `custom_event.form_id`), cut past 64 characters with a short hash so
 * two long ids never meet (Decision 8).
 */
export function fieldKeyName(entry: Pick<FieldEntry, "id" | "keyName">): string {
  const name = (entry.keyName ?? entry.id)
    .replace(/:/g, ".")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9_.]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/\._|_\./g, ".")
    .replace(/^[._]+|[._]+$/g, "");
  if (name.length <= 64) return name;
  const hash = createHash("sha256").update(entry.id).digest("hex").slice(0, 8);
  return `${name.slice(0, 55).replace(/[._]+$/, "")}_${hash}`;
}

/** A stable hash of a row's dimension values, the long table's key for them. */
export function dimsKey(dims: Readonly<Record<string, string | null>>): string {
  const sorted = Object.keys(dims)
    .sort()
    .map((k) => [k, dims[k] ?? null]);
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex").slice(0, 32);
}

/** A long row as it lands: validated, cut, redacted, capped and keyed. */
export interface LandedPickedRow {
  pick: string;
  date: DateString;
  period: "day" | "week" | "month";
  dims: Record<string, string | null>;
  dimsKey: string;
  /** The row folds the tail past the daily cap, or the platform's own `(other)` row. */
  folded: boolean;
  metric: string;
  amount: string;
  currency: string | null;
}

/** What landing changed, for the pick's status and the run's log. */
export interface LandingNotes {
  /** Email-shaped values stored as `(redacted)`. */
  redacted: number;
  /** Values cut at `PICKED_VALUE_MAX` characters. */
  cut: number;
  /** Picks and days that had more values than the cap kept. */
  capped: { pick: string; date: DateString; period: PickedRow["period"] }[];
}

/** A character an email address's local part or domain can hold, as platforms see them. */
const EMAIL_CHAR = /[^\s@<>()"',;:]/;
const TOP_LEVEL = /\.[a-z]{2,}/i;

/**
 * Whether a value holds something shaped like an email address: a character, `@`, and a domain
 * with a dot and two letters after it. One pass per `@`, never backtracking, since values come
 * from the platform (a single regular expression here would be slow on long runs of characters).
 */
export function looksLikeEmail(value: string): boolean {
  for (let at = value.indexOf("@"); at !== -1; at = value.indexOf("@", at + 1)) {
    if (at === 0 || !EMAIL_CHAR.test(value.charAt(at - 1))) continue;
    let end = at + 1;
    while (end < value.length && EMAIL_CHAR.test(value.charAt(end))) end++;
    if (TOP_LEVEL.test(value.slice(at + 1, end))) return true;
  }
  return false;
}
const CURRENCY = /^[A-Z]{3}$/;

const rowSchema = z.object({
  pick: z.string().min(1),
  date: z.string().refine(isDateString, "YYYY-MM-DD"),
  period: z.enum(["day", "week", "month"]),
  dims: z.record(z.string(), z.string().nullable()),
  metric: z.string().min(1),
  value: decimalString,
  currency: z.string().nullable().optional(),
});

/** A connector broke the picked-read contract. Permanent: the same read returns the same rows. */
export class PickedContractError extends PermanentError {
  override readonly name: string = "PickedContractError";
}

/**
 * Checks a picked read's rows against the units asked for and lands them (Decisions 4, 5 and 7):
 * "(not set)" kept as null, long values cut, email-shaped values redacted, zeros dropped, each
 * pick's day capped with the tail folded into `(other)`. Rows that come to share a key are merged:
 * a `sum` metric's values are added; any other metric is never added, so the largest stands, a
 * lower bound rather than an overcount. Throws `PickedContractError` on a row that breaks the
 * contract.
 */
export function landPickedRows(
  units: readonly ReadUnit[],
  window: DateWindow,
  rows: readonly unknown[],
  opts: { cap?: number } = {},
): { rows: LandedPickedRow[]; notes: LandingNotes } {
  const cap = opts.cap ?? PICKED_DAILY_CAP;
  const byPick = new Map(units.map((u) => [u.pick, u]));
  const notes: LandingNotes = { redacted: 0, cut: 0, capped: [] };
  const seen = new Set<string>();
  // pick, date, period -> dimsKey -> the row's dims, folded, and metric values
  const days = new Map<string, Map<string, Landing>>();

  for (const raw of rows) {
    const parsed = rowSchema.safeParse(raw);
    if (!parsed.success) {
      throw new PickedContractError(
        `Picked row failed its schema: ${z.prettifyError(parsed.error)}`,
      );
    }
    const row = parsed.data;
    const unit = byPick.get(row.pick);
    if (!unit) throw new PickedContractError(`Picked row for ${row.pick}, which wasn't asked for`);
    const metric = unit.metrics.find((m) => m.id === row.metric);
    if (!metric) {
      throw new PickedContractError(
        `Picked row for ${row.pick} has metric ${row.metric}, not asked`,
      );
    }
    const names = Object.keys(row.dims).sort();
    const wanted = [...unit.dimensions].sort();
    if (names.length !== wanted.length || names.some((n, i) => n !== wanted[i])) {
      throw new PickedContractError(
        `Picked row for ${row.pick} has dimensions ${names.join(", ")}, not ${wanted.join(", ")}`,
      );
    }
    if (row.period !== "day" && metric.aggregation === "sum") {
      throw new PickedContractError(
        `${row.metric} adds up by day, so it has no ${row.period} rows`,
      );
    }
    if (periodStart(row.date, row.period) !== row.date) {
      throw new PickedContractError(`A ${row.period} row must be dated on its period's first day`);
    }
    if (row.date < window.from || row.date > window.to) {
      throw new PickedContractError(
        `Picked row dated ${row.date} is outside ${window.from}..${window.to}`,
      );
    }
    const currency = row.currency ?? null;
    if (metric.type === "amount") {
      if (currency === null || !CURRENCY.test(currency)) {
        throw new PickedContractError(`${row.metric} is an amount: its rows need an ISO currency`);
      }
    } else if (currency !== null) {
      throw new PickedContractError(`${row.metric} isn't an amount, so it has no currency`);
    }
    const id = JSON.stringify([
      row.pick,
      row.date,
      row.period,
      row.metric,
      currency,
      sortedDims(row.dims),
    ]);
    if (seen.has(id)) throw new PickedContractError(`Duplicate picked row ${id}`);
    seen.add(id);
    if (isZeroDecimal(row.value)) continue; // No rows is no data; a zero isn't written.

    let platformOther = false;
    const dims: Record<string, string | null> = {};
    for (const name of names) {
      let value = row.dims[name] ?? null;
      if (value === "(not set)" || value === "") value = null;
      if (value === FOLDED_VALUE) platformOther = true;
      if (value !== null && looksLikeEmail(value)) {
        value = REDACTED_VALUE;
        notes.redacted++;
      }
      if (value !== null && value.length > PICKED_VALUE_MAX) {
        value = value.slice(0, PICKED_VALUE_MAX);
        notes.cut++;
      }
      dims[name] = value;
    }
    const dayKey = JSON.stringify([row.pick, row.date, row.period]);
    let day = days.get(dayKey);
    if (!day) days.set(dayKey, (day = new Map()));
    const folded = platformOther;
    const landing = folded ? foldedDims(unit) : dims;
    const key = `${folded ? "1" : "0"}${dimsKey(landing)}`;
    let entry = day.get(key);
    if (!entry) day.set(key, (entry = { dims: landing, folded, values: new Map() }));
    merge(entry, metric, row.metric, currency, row.value);
  }

  const out: LandedPickedRow[] = [];
  for (const [dayKey, day] of days) {
    const [pick, date, period] = JSON.parse(dayKey) as [string, DateString, PickedRow["period"]];
    const unit = byPick.get(pick) as ReadUnit;
    const real = [...day.values()].filter((e) => !e.folded);
    const rank = (e: Landing) => rankValue(e, unit.rankBy);
    real.sort(
      (a, b) => compareDecimals(rank(b), rank(a)) || dimsKey(a.dims).localeCompare(dimsKey(b.dims)),
    );
    const kept = real.slice(0, cap);
    const tail = [...real.slice(cap), ...[...day.values()].filter((e) => e.folded)];
    if (real.length > cap) notes.capped.push({ pick, date, period });
    const landed: Landing[] = [...kept];
    if (tail.length > 0) {
      const into: Landing = { dims: foldedDims(unit), folded: true, values: new Map() };
      for (const e of tail) {
        for (const v of e.values.values()) {
          const metric = unit.metrics.find((m) => m.id === v.metric) as UnitMetric;
          merge(into, metric, v.metric, v.currency, v.amount);
        }
      }
      landed.push(into);
    }
    for (const e of landed) {
      const key = dimsKey(e.dims);
      for (const v of e.values.values()) {
        out.push({
          pick,
          date,
          period,
          dims: e.dims,
          dimsKey: key,
          folded: e.folded,
          metric: v.metric,
          amount: v.amount,
          currency: v.currency,
        });
      }
    }
  }
  return { rows: out, notes };
}

interface Landing {
  dims: Record<string, string | null>;
  folded: boolean;
  values: Map<string, { metric: string; currency: string | null; amount: string }>;
}

function sortedDims(dims: Record<string, string | null>): [string, string | null][] {
  return Object.keys(dims)
    .sort()
    .map((k) => [k, dims[k] ?? null]);
}

function foldedDims(unit: ReadUnit): Record<string, string | null> {
  return Object.fromEntries([...unit.dimensions].sort().map((d) => [d, FOLDED_VALUE]));
}

function merge(
  into: Landing,
  metric: UnitMetric,
  id: string,
  currency: string | null,
  amount: string,
): void {
  const key = JSON.stringify([id, currency]);
  const before = into.values.get(key);
  if (!before) {
    into.values.set(key, { metric: id, currency, amount });
    return;
  }
  before.amount =
    metric.aggregation === "sum"
      ? addDecimals(before.amount, amount)
      : compareDecimals(amount, before.amount) > 0
        ? amount
        : before.amount;
}

function rankValue(entry: Landing, rankBy: string): string {
  let total = "0";
  for (const v of entry.values.values()) {
    if (v.metric === rankBy) total = addDecimals(total, v.amount);
  }
  return total;
}
