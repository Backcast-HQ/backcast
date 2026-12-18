// Google Ads fields a team picks (ADR 0044): the catalog from GoogleAdsFieldService, picks checked
// against each field's `selectable_with`, and picked fields read with GAQL by resource.
import {
  addDays,
  microsToDecimal,
  periodStart,
  type ConnectorContext,
  type DateWindow,
  type FamilyMetric,
  type FieldAggregation,
  type FieldEntry,
  type FieldFamily,
  type FieldSupport,
  type FieldType,
  type PickCheck,
  type PickedField,
  type PickedRow,
  type ReadUnit,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import { asAccount, searchFields, searchStream, type Credentials } from "./client.ts";
import { readField } from "./gaql.ts";
import { periodSpans } from "./reach.ts";
import { toDecimal } from "./rows.ts";

type Ctx = ConnectorContext<
  { customerId: string; loginCustomerId?: string | undefined },
  Credentials
>;

/** A core measure, with the catalog key the campaign stream lands it as. */
const metric = (id: string, type: FieldType, key: string): FamilyMetric => ({
  id,
  type,
  aggregation: "sum",
  key,
});

/** The core measures every picked dimension of a resource lands with. */
const CORE: FamilyMetric[] = [
  metric("metrics.impressions", "count", "impressions"),
  metric("metrics.clicks", "count", "clicks"),
  metric("metrics.cost_micros", "amount", "spend"),
  metric("metrics.conversions", "number", "ad_conversions"),
  metric("metrics.conversions_value", "amount", "ad_conversion_value"),
  metric("metrics.all_conversions", "number", "all_conversions"),
  metric("metrics.all_conversions_value", "amount", "all_conversion_value"),
];

/**
 * GAQL resources as families. Both re-cut the campaign stream; a picked metric lands by the
 * resource's ids, and segments and metrics are offered on `campaign`, the widest.
 */
export const GOOGLE_ADS_FAMILIES: readonly FieldFamily[] = [
  {
    id: "campaign",
    label: "Campaigns",
    cutOf: "campaign_performance_daily",
    baseDimensions: ["campaign.id"],
    standardMetrics: CORE,
    rankBy: "metrics.cost_micros",
  },
  {
    id: "ad_group",
    label: "Ad groups",
    cutOf: "campaign_performance_daily",
    baseDimensions: ["campaign.id", "ad_group.id"],
    standardMetrics: CORE,
    rankBy: "metrics.cost_micros",
  },
];

/** Fields Backcast already lands, with the key each lands as. */
const STANDARD: Record<string, string> = {
  "campaign.id": "campaign_id",
  "campaign.name": "campaign_name",
  "ad_group.name": "ad.ad_group",
  "segments.device": "ad.device",
  "metrics.impressions": "impressions",
  "metrics.clicks": "clicks",
  "metrics.cost_micros": "spend",
  "metrics.all_conversions": "all_conversions",
  "metrics.all_conversions_value": "all_conversion_value",
  "metrics.view_through_conversions": "view_through_conversions",
  "metrics.engagements": "engagements",
  "metrics.video_trueview_views": "video_views",
  "metrics.unique_users": "reach",
};

/** Time segments every pick lands by, never a pick. */
const TIME = new Set([
  "segments.date",
  "segments.week",
  "segments.month",
  "segments.quarter",
  "segments.year",
  "segments.day_of_week",
  "segments.hour",
]);

const PERSONAL = /e[-_]?mail|phone|first[-_]?name|last[-_]?name|address|user_list/i;

/** How a Google Ads metric adds up, or undefined when it isn't classified. */
export function aggregationOf(name: string, dataType = ""): FieldAggregation | undefined {
  // People: per week and month, never summed.
  if (name === "metrics.unique_users") return "distinct";
  const last = name.split(".").pop() ?? "";
  if (
    last === "ctr" ||
    last.startsWith("average_") ||
    last.startsWith("cost_per_") ||
    last.startsWith("value_per_") ||
    last.endsWith("_rate") ||
    last.endsWith("_share") ||
    last.includes("_per_") ||
    last.includes("_percentage")
  ) {
    return "ratio";
  }
  if (dataType === "INT64" || last.endsWith("_micros")) return "sum";
  if (/(^|_)(conversions|conversions_value|value|clicks|views|interactions)$/.test(last)) {
    return "sum";
  }
  return undefined;
}

function typeOf(name: string, dataType: string): FieldType {
  if (name.endsWith("_micros") || name.endsWith("conversions_value") || name.endsWith("_value")) {
    return "amount";
  }
  return dataType === "INT64" ? "count" : "number";
}

const field = z.object({
  name: z.string(),
  category: z.string().optional(),
  dataType: z.string().optional(),
  selectable: z.boolean().optional(),
  isRepeated: z.boolean().optional(),
  selectableWith: z.array(z.string()).optional(),
  segments: z.array(z.string()).optional(),
  metrics: z.array(z.string()).optional(),
});
export type AdsField = z.infer<typeof field>;

const RESOURCE_QUERY = `SELECT name, category, selectable_with, segments, metrics WHERE name IN (${GOOGLE_ADS_FAMILIES.map((f) => `'${f.id}'`).join(", ")})`;
const SEGMENT_METRIC_QUERY =
  "SELECT name, category, data_type, selectable, is_repeated, selectable_with WHERE category IN ('SEGMENT', 'METRIC') AND selectable = true";
const attributeQuery = (resource: string) =>
  `SELECT name, category, data_type, selectable, is_repeated WHERE category = 'ATTRIBUTE' AND selectable = true AND name LIKE '${resource}.%'`;

/** The fields Google Ads offers the families' resources, by name. */
export async function readFields(ctx: Ctx): Promise<Map<string, AdsField>> {
  const all = [
    ...(await searchFields(ctx, RESOURCE_QUERY)),
    ...(await searchFields(ctx, SEGMENT_METRIC_QUERY)),
  ];
  for (const family of GOOGLE_ADS_FAMILIES) {
    all.push(...(await searchFields(ctx, attributeQuery(family.id))));
  }
  return new Map(all.map((f) => field.parse(f)).map((f) => [f.name, f]));
}

/** The catalog: each family's own attributes, and the campaign resource's segments and metrics. */
export function catalogOf(fields: ReadonlyMap<string, AdsField>): FieldEntry[] {
  const entries: FieldEntry[] = [];
  const offered = (f: AdsField | undefined): f is AdsField =>
    !!f && f.selectable !== false && !f.isRepeated && f.dataType !== "MESSAGE" && !TIME.has(f.name);
  for (const family of GOOGLE_ADS_FAMILIES) {
    for (const f of fields.values()) {
      if (f.category !== "ATTRIBUTE" || !f.name.startsWith(`${family.id}.`) || !offered(f))
        continue;
      if (f.name.endsWith(".resource_name")) continue;
      entries.push(entryOf(f, family.id, "Attributes"));
    }
  }
  const campaign = fields.get("campaign");
  for (const name of campaign?.segments ?? []) {
    const f = fields.get(name);
    if (offered(f)) entries.push(entryOf(f, "campaign", "Segments"));
  }
  for (const name of campaign?.metrics ?? []) {
    const f = fields.get(name);
    if (offered(f)) entries.push(entryOf(f, "campaign", "Metrics"));
  }
  return entries;
}

function entryOf(f: AdsField, family: string, group: string): FieldEntry {
  const kind = f.category === "METRIC" ? "metric" : "dimension";
  const aggregation = kind === "metric" ? aggregationOf(f.name, f.dataType) : undefined;
  return {
    id: f.name,
    kind,
    label: labelOf(f.name),
    group,
    family,
    origin: "metadata",
    ...(kind === "metric" ? { type: typeOf(f.name, f.dataType ?? "") } : {}),
    ...(aggregation ? { aggregation } : {}),
    ...(STANDARD[f.name] ? { standard: { key: STANDARD[f.name] as string } } : {}),
    ...(PERSONAL.test(f.name) ? { personal: true } : {}),
    // Backcast's metric keys drop `metrics.` and the micros: `field.all_conversions_value@google-ads`.
    ...(kind === "metric"
      ? { keyName: f.name.replace(/^metrics\./, "").replace(/_micros$/, "") }
      : {}),
  };
}

/** A field's name as words: `segments.ad_network_type` is "Ad network type". */
function labelOf(name: string): string {
  const words = (name.split(".").pop() ?? name).replace(/_micros$/, "").replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Whether two fields can be selected together, by Google's own `selectable_with`. */
function pairs(fields: ReadonlyMap<string, AdsField>, a: string, b: string): boolean {
  const fa = fields.get(a);
  const fb = fields.get(b);
  if (!fa || !fb) return false;
  // Attributes of the queried resource pair with everything it's selectable with.
  if (fa.category === "ATTRIBUTE" || fb.category === "ATTRIBUTE") return true;
  return (fa.selectableWith ?? []).includes(b) || (fb.selectableWith ?? []).includes(a);
}

/** Whether a field can be selected from a family's resource. */
function onResource(fields: ReadonlyMap<string, AdsField>, family: string, name: string): boolean {
  if (name.startsWith(`${family}.`)) return true;
  const resource = fields.get(family);
  return (
    (resource?.selectableWith ?? []).includes(name) ||
    (resource?.segments ?? []).includes(name) ||
    (resource?.metrics ?? []).includes(name) ||
    name.startsWith("campaign.") ||
    name.startsWith("customer.")
  );
}

/** The metrics of a unit Google Ads can report by its dimensions: the rest have no rows. */
function pairedMetrics(
  fields: ReadonlyMap<string, AdsField>,
  dimensions: readonly string[],
  metrics: readonly string[],
): string[] {
  return metrics.filter((m) => dimensions.every((d) => pairs(fields, d, m)));
}

/** Checks a pick against `selectable_with`, before it's saved. */
export function checkWith(
  fields: ReadonlyMap<string, AdsField>,
  picked: readonly PickedField[],
): PickCheck {
  const first = picked[0];
  const family = GOOGLE_ADS_FAMILIES.find((f) => f.id === first?.family);
  if (!first || !family) return { ok: false, reason: "Google Ads has no such resource." };
  const missing = picked.filter((f) => !fields.has(f.id)).map((f) => f.id);
  if (missing.length > 0)
    return { ok: false, reason: `Google Ads doesn't list ${missing.join(", ")}.` };
  const off = picked.filter((f) => !onResource(fields, family.id, f.id)).map((f) => f.id);
  if (off.length > 0) {
    return {
      ok: false,
      reason: `Google Ads can't report ${off.join(", ")} by ${family.label.toLowerCase()}.`,
    };
  }
  if (first.kind === "metric") {
    const dims = [...family.baseDimensions, "segments.date"];
    const refused = dims.filter(
      (d) => !pairs(fields, d, first.id) && first.aggregation !== "distinct",
    );
    if (refused.length > 0) {
      return { ok: false, reason: `Google Ads can't report ${first.id} by ${refused.join(", ")}.` };
    }
    return first.aggregation === "sum" ? { ok: true } : { ok: true, overlaps: [first.id] };
  }
  const ids = picked.map((f) => f.id);
  for (const a of ids) {
    for (const b of ids) {
      if (a < b && !pairs(fields, a, b)) {
        return { ok: false, reason: `Google Ads can't report ${a} together with ${b}.` };
      }
    }
  }
  const paired = pairedMetrics(
    fields,
    ids,
    family.standardMetrics.map((m) => m.id),
  );
  if (paired.length === 0) {
    return {
      ok: false,
      reason: `Google Ads reports none of ${family.label.toLowerCase()}' core metrics by ${ids.join(", ")}: pick a metric it pairs with instead.`,
    };
  }
  return { ok: true };
}

const FIELD = /^[a-z_]+(\.[a-z][a-z0-9_]*)+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** One picked query: the unit's fields over a span, by day or over the whole span. */
export function pickedGaql(opts: {
  resource: string;
  fields: readonly string[];
  span: DateWindow;
  byDay: boolean;
}): string {
  for (const f of opts.fields) if (!FIELD.test(f)) throw new Error(`Not a GAQL field: ${f}`);
  if (!/^[a-z_]+$/.test(opts.resource)) throw new Error(`Not a GAQL resource: ${opts.resource}`);
  if (!DATE.test(opts.span.from) || !DATE.test(opts.span.to)) throw new Error("Not a date window");
  const selected = [
    ...new Set([
      ...(opts.byDay ? ["segments.date"] : []),
      ...opts.fields,
      "customer.currency_code",
    ]),
  ];
  return `SELECT ${selected.join(", ")} FROM ${opts.resource} WHERE segments.date BETWEEN '${opts.span.from}' AND '${opts.span.to}'`;
}

/** A dimension's value as text: enums and ids as Google sends them, null when it left it out. */
function dimValue(result: unknown, name: string): string | null {
  const value = readField(result, name);
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

/** A metric's value as an exact decimal: micros moved to the currency's unit. */
function metricValue(result: unknown, name: string): string {
  const value = readField(result, name);
  if (value === undefined || value === null) return "0";
  if (name.endsWith("_micros")) return microsToDecimal(String(value));
  if (typeof value === "number") return toDecimal(value);
  if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value)) return value;
  return "0";
}

/** The first day of a period on or after `from`. */
function firstPeriodOnOrAfter(from: string, period: "week" | "month"): string {
  const start = periodStart(from, period);
  if (start === from) return from;
  return period === "week" ? addDays(start, 7) : periodStart(addDays(start, 32), "month");
}

async function readUnit(
  ctx: Ctx,
  fields: ReadonlyMap<string, AdsField>,
  unit: ReadUnit,
  window: DateWindow,
): Promise<PickedRow[]> {
  const { customerId: id, loginCustomerId } = ctx.config;
  const run = (gaql: string) =>
    asAccount(ctx, id, loginCustomerId, (login) => searchStream(ctx, id, gaql, login));
  const paired = new Set(
    pairedMetrics(
      fields,
      unit.dimensions,
      unit.metrics.map((m) => m.id),
    ),
  );
  const rows: PickedRow[] = [];
  const emit = (
    result: unknown,
    date: string,
    period: PickedRow["period"],
    metrics: typeof unit.metrics,
  ) => {
    const dims = Object.fromEntries(unit.dimensions.map((d) => [d, dimValue(result, d)]));
    const currency = dimValue(result, "customer.currency_code");
    for (const m of metrics) {
      rows.push({
        pick: unit.pick,
        date,
        period,
        dims,
        metric: m.id,
        value: metricValue(result, m.id),
        ...(m.type === "amount" ? { currency } : {}),
      });
    }
  };
  const daily = unit.metrics.filter((m) => m.aggregation === "sum" && paired.has(m.id));
  if (daily.length > 0) {
    const gaql = pickedGaql({
      resource: unit.family,
      fields: [...unit.dimensions, ...daily.map((m) => m.id)],
      span: window,
      byDay: true,
    });
    for (const result of await run(gaql)) {
      emit(result, String(readField(result, "segments.date")), "day", daily);
    }
  }
  // People: one query a week and a month, with no date segment, so each is counted once.
  const people = unit.metrics.filter((m) => m.aggregation !== "sum");
  if (people.length > 0) {
    for (const period of ["week", "month"] as const) {
      const from = firstPeriodOnOrAfter(window.from, period);
      if (from > window.to) continue;
      for (const span of periodSpans({ from, to: window.to }, period)) {
        const gaql = pickedGaql({
          resource: unit.family,
          fields: [...unit.dimensions, ...people.map((m) => m.id)],
          span,
          byDay: false,
        });
        for (const result of await run(gaql)) emit(result, span.from, period, people);
      }
    }
  }
  return rows;
}

/** Google Ads' fields capability. */
export const googleAdsFields: FieldSupport<
  { customerId: string; loginCustomerId?: string | undefined },
  Credentials
> = {
  families: GOOGLE_ADS_FAMILIES,

  async catalog(ctx) {
    return catalogOf(await readFields(ctx));
  },

  async check(ctx, pick) {
    return checkWith(await readFields(ctx), pick.fields);
  },

  async read(ctx, { window, units }) {
    // The catalog first: a field Google Ads no longer has is skipped, never a failed query.
    const fields = await readFields(ctx);
    const missing = new Set<string>();
    for (const unit of units) {
      for (const f of [...unit.dimensions, ...unit.metrics.map((m) => m.id)]) {
        if (!fields.has(f)) missing.add(f);
      }
    }
    const rows: PickedRow[] = [];
    for (const unit of units) {
      if ([...unit.dimensions, ...unit.metrics.map((m) => m.id)].some((f) => missing.has(f))) {
        continue;
      }
      rows.push(...(await readUnit(ctx, fields, unit, window)));
    }
    return { rows, missing: [...missing] };
  },
};
