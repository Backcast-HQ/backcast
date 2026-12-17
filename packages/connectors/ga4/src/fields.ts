// GA4's fields a team picks (ADR 0044): the property's catalog from the Data API's getMetadata
// (standard and custom fields), picks checked with checkCompatibility, and picked reads as long
// rows, within half of the hourly tokens left after the standard streams.
import {
  addDays,
  PermanentError,
  periodStart,
  QuotaExhaustedError,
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
import { googleJson, type GoogleCredentials } from "./google.ts";
import { DATA_API, readReport, type Period, type Report } from "./report.ts";

type Ctx = ConnectorContext<{ propertyId: string }, GoogleCredentials>;

/** A family's standard metric, with the catalog key the standard streams land it as. */
const metric = (
  id: string,
  type: FieldType,
  aggregation: FamilyMetric["aggregation"],
  key: string,
): FamilyMetric => ({ id, type, aggregation, key });

/**
 * GA4's report scopes as families. Event, session and user fields re-cut the sessions report;
 * item fields re-cut the items report. A dimension lands with its family's metrics, a metric by
 * its family's base dimensions.
 */
export const GA4_FAMILIES: readonly FieldFamily[] = [
  {
    id: "event",
    label: "Events",
    cutOf: "sessions_by_channel_daily",
    baseDimensions: ["eventName", "sessionDefaultChannelGroup"],
    standardMetrics: [
      metric("eventCount", "count", "sum", "event_count"),
      metric("keyEvents", "number", "sum", "key_events"),
      metric("eventValue", "amount", "sum", "event_value"),
    ],
    rankBy: "eventCount",
  },
  {
    id: "session",
    label: "Sessions",
    cutOf: "sessions_by_channel_daily",
    baseDimensions: ["sessionDefaultChannelGroup"],
    standardMetrics: [
      metric("sessions", "count", "sum", "sessions"),
      metric("engagedSessions", "count", "sum", "engaged_sessions"),
      metric("keyEvents", "number", "sum", "key_events"),
    ],
    rankBy: "sessions",
  },
  {
    id: "user",
    label: "Users",
    cutOf: "sessions_by_channel_daily",
    baseDimensions: ["sessionDefaultChannelGroup"],
    standardMetrics: [
      metric("activeUsers", "count", "distinct", "web_users"),
      metric("newUsers", "count", "sum", "new_users"),
    ],
    rankBy: "newUsers",
  },
  {
    id: "item",
    label: "Items",
    cutOf: "items_daily",
    baseDimensions: ["itemId"],
    standardMetrics: [
      metric("itemsViewed", "count", "sum", "items_viewed"),
      metric("itemsPurchased", "count", "sum", "items_purchased"),
      metric("itemRevenue", "amount", "sum", "item_revenue"),
    ],
    rankBy: "itemsViewed",
  },
];

/** GA4 fields Backcast already lands, with the key each lands as. */
const STANDARD: Record<string, string> = {
  sessionDefaultChannelGroup: "web.channel_group",
  sessionSource: "web.source",
  sessionMedium: "web.medium",
  sessionCampaignName: "web.campaign",
  deviceCategory: "web.device",
  newVsReturning: "web.new_vs_returning",
  landingPage: "web.landing_page",
  pagePath: "web.page",
  eventName: "web.event_name",
  itemName: "web.item_name",
  itemBrand: "web.item_brand",
  itemCategory: "web.item_category",
  countryId: "geo.country",
  region: "geo.region",
  sessions: "sessions",
  engagedSessions: "engaged_sessions",
  screenPageViews: "page_views",
  keyEvents: "key_events",
  totalRevenue: "web_total_revenue",
  userEngagementDuration: "engagement_seconds",
  newUsers: "new_users",
  eventCount: "event_count",
  addToCarts: "add_to_carts",
  checkouts: "checkouts",
  ecommercePurchases: "web_purchases",
  purchaseRevenue: "web_purchase_revenue",
  eventValue: "event_value",
  itemsViewed: "items_viewed",
  itemsAddedToCart: "items_added_to_cart",
  itemsCheckedOut: "items_checked_out",
  itemsPurchased: "items_purchased",
  itemRevenue: "item_revenue",
  activeUsers: "web_users",
  totalUsers: "web_total_users",
};

/** Metrics counting distinct people: per period, never summed across them. */
const DISTINCT = new Set([
  "activeUsers",
  "totalUsers",
  "active1DayUsers",
  "active7DayUsers",
  "active28DayUsers",
  "scrolledUsers",
  "firstTimePurchasers",
  "totalPurchasers",
]);

/** A rate or average GA4 computes, given without its parts' totals: never offered. */
function isRate(apiName: string): boolean {
  const per = apiName.lastIndexOf("Per");
  return (
    apiName.endsWith("Rate") ||
    apiName.startsWith("average") ||
    apiName === "returnOnAdSpend" ||
    (per > 0 && /^Per[A-Z][A-Za-z]*$/.test(apiName.slice(per)))
  );
}

/** Custom fields whose name says they identify a person (Decision 7). */
const PERSONAL =
  /e[-_]?mail|phone|first[-_]?name|last[-_]?name|full[-_]?name|user[-_]?id|customer[-_]?id|client[-_]?id|address/i;

const metadataResponse = z.object({
  dimensions: z
    .array(
      z.object({
        apiName: z.string(),
        uiName: z.string().optional(),
        description: z.string().optional(),
        category: z.string().optional(),
        customDefinition: z.boolean().optional(),
        deprecatedApiNames: z.array(z.string()).optional(),
      }),
    )
    .optional(),
  metrics: z
    .array(
      z.object({
        apiName: z.string(),
        uiName: z.string().optional(),
        description: z.string().optional(),
        category: z.string().optional(),
        type: z.string().optional(),
        expression: z.string().optional(),
        customDefinition: z.boolean().optional(),
        deprecatedApiNames: z.array(z.string()).optional(),
        blockedReasons: z.array(z.string()).optional(),
      }),
    )
    .optional(),
});
type Metadata = z.infer<typeof metadataResponse>;

const compatibilityResponse = z.object({
  dimensionCompatibilities: z
    .array(
      z.object({
        dimensionMetadata: z.object({ apiName: z.string() }).partial().optional(),
        compatibility: z.string().optional(),
      }),
    )
    .optional(),
  metricCompatibilities: z
    .array(
      z.object({
        metricMetadata: z.object({ apiName: z.string() }).partial().optional(),
        compatibility: z.string().optional(),
      }),
    )
    .optional(),
});

/** The family a GA4 field belongs to, by its scope: custom prefixes, then name and category. */
export function familyOf(apiName: string, category = ""): string {
  if (apiName.startsWith("customUser:")) return "user";
  if (apiName.startsWith("customItem:") || /^item/.test(apiName)) return "item";
  if (apiName.startsWith("customEvent:")) return "event";
  if (/^(session|landingPage)/.test(apiName)) return "session";
  if (/^(firstUser|newVsReturning|cohort)/.test(apiName) || /^user/i.test(category)) {
    return "user";
  }
  if (/Users$/.test(apiName) || apiName === "activeUsers") return "user";
  if (/^(sessions|engagedSessions|bounceRate|engagementRate)$/.test(apiName)) return "session";
  return "event";
}

/** What a GA4 metric type is, and its unit for durations and distances. */
function typeOf(type: string | undefined): { type: FieldType; unit?: string } {
  switch (type) {
    case "TYPE_INTEGER":
      return { type: "count" };
    case "TYPE_CURRENCY":
      return { type: "amount" };
    case "TYPE_SECONDS":
      return { type: "duration", unit: "second" };
    case "TYPE_MILLISECONDS":
      return { type: "duration", unit: "millisecond" };
    case "TYPE_MINUTES":
      return { type: "duration", unit: "minute" };
    case "TYPE_HOURS":
      return { type: "duration", unit: "hour" };
    case "TYPE_FEET":
      return { type: "distance", unit: "foot" };
    case "TYPE_MILES":
      return { type: "distance", unit: "mile" };
    case "TYPE_METERS":
      return { type: "distance", unit: "meter" };
    case "TYPE_KILOMETERS":
      return { type: "distance", unit: "kilometer" };
    default:
      return { type: "number" };
  }
}

/** How a GA4 metric adds up, or undefined when it isn't classified (lands as distinct). */
export function aggregationOf(m: {
  apiName: string;
  type?: string | undefined;
  expression?: string | undefined;
}): FieldAggregation | undefined {
  if (DISTINCT.has(m.apiName)) return "distinct";
  if (isRate(m.apiName) || m.apiName.startsWith("calcMetric:")) return "ratio";
  if (m.apiName.startsWith("customEvent:")) return "sum";
  if (
    m.type === "TYPE_INTEGER" ||
    m.type === "TYPE_CURRENCY" ||
    /^TYPE_(SECONDS|MILLISECONDS|MINUTES|HOURS)$/.test(m.type ?? "")
  ) {
    return "sum";
  }
  return undefined;
}

const BLOCKED: Record<string, string> = {
  NO_REVENUE_METRICS: "This login can't read revenue metrics on this property.",
  NO_COST_METRICS: "This login can't read cost metrics on this property.",
};

async function metadata(ctx: Ctx): Promise<Metadata> {
  return metadataResponse.parse(
    await googleJson(
      ctx,
      new Request(`${DATA_API}/properties/${ctx.config.propertyId}/metadata`),
      "GA4 metadata",
    ),
  );
}

/** The property's catalog as SDK entries. */
export function catalogOf(meta: Metadata): FieldEntry[] {
  const entries: FieldEntry[] = [];
  for (const d of meta.dimensions ?? []) {
    if (
      /^(date|dateHour|dateHourMinute|day|dayOfWeek|hour|minute|month|week|year|isoWeek|isoYear|isoYearIsoWeek|yearMonth|yearWeek|nthDay|nthHour|nthMinute|nthMonth|nthWeek|nthYear|dayOfWeekName)$/.test(
        d.apiName,
      )
    ) {
      continue; // Time is how every pick lands, not a pick.
    }
    entries.push({
      id: d.apiName,
      kind: "dimension",
      label: d.uiName ?? d.apiName,
      ...(d.description ? { description: d.description } : {}),
      ...(d.category ? { group: d.category } : {}),
      family: familyOf(d.apiName, d.category),
      origin: "metadata",
      ...(STANDARD[d.apiName] ? { standard: { key: STANDARD[d.apiName] as string } } : {}),
      ...(d.customDefinition && PERSONAL.test(d.apiName) ? { personal: true } : {}),
      ...(d.deprecatedApiNames?.length ? { replaces: d.deprecatedApiNames } : {}),
    });
  }
  for (const m of meta.metrics ?? []) {
    const aggregation = aggregationOf(m);
    const blocked = (m.blockedReasons ?? []).map((r) => BLOCKED[r] ?? r);
    entries.push({
      id: m.apiName,
      kind: "metric",
      label: m.uiName ?? m.apiName,
      ...(m.description ? { description: m.description } : {}),
      ...(m.category ? { group: m.category } : {}),
      family: familyOf(m.apiName, m.category),
      origin: "metadata",
      ...typeOf(m.type),
      ...(aggregation ? { aggregation } : {}),
      ...(STANDARD[m.apiName] ? { standard: { key: STANDARD[m.apiName] as string } } : {}),
      ...(blocked.length > 0 ? { blocked: blocked.join(" ") } : {}),
      ...(m.deprecatedApiNames?.length ? { replaces: m.deprecatedApiNames } : {}),
    });
  }
  return entries;
}

/** Each id the property knows, current or deprecated, to the name GA4 takes now. */
function currentNames(meta: Metadata): Map<string, string> {
  const names = new Map<string, string>();
  for (const f of [...(meta.dimensions ?? []), ...(meta.metrics ?? [])]) {
    names.set(f.apiName, f.apiName);
    for (const old of f.deprecatedApiNames ?? []) names.set(old, f.apiName);
  }
  return names;
}

/** What a pick lands with, as `readUnits` plans it: the fields to check together. */
function pickPair(fields: readonly PickedField[]): { dimensions: string[]; metrics: string[] } {
  const first = fields[0];
  const family = GA4_FAMILIES.find((f) => f.id === first?.family);
  if (!first || !family) throw new PermanentError("a GA4 pick names no family GA4 has");
  return first.kind === "metric"
    ? { dimensions: [...family.baseDimensions], metrics: [first.id] }
    : { dimensions: fields.map((f) => f.id), metrics: family.standardMetrics.map((m) => m.id) };
}

/** Asks GA4 whether a pick can be reported, and which of its metrics overlap across values. */
export async function checkPick(
  ctx: Ctx,
  pick: { fields: readonly PickedField[] },
): Promise<PickCheck> {
  const { dimensions, metrics } = pickPair(pick.fields);
  const body = compatibilityResponse.parse(
    await googleJson(
      ctx,
      new Request(`${DATA_API}/properties/${ctx.config.propertyId}:checkCompatibility`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dimensions: dimensions.map((name) => ({ name })),
          metrics: metrics.map((name) => ({ name })),
        }),
      }),
      "GA4 checkCompatibility",
    ),
  );
  const refused = [
    ...(body.dimensionCompatibilities ?? [])
      .filter((c) => c.compatibility === "INCOMPATIBLE")
      .map((c) => c.dimensionMetadata?.apiName ?? "a dimension"),
    ...(body.metricCompatibilities ?? [])
      .filter((c) => c.compatibility === "INCOMPATIBLE")
      .map((c) => c.metricMetadata?.apiName ?? "a metric"),
  ];
  if (refused.length > 0) {
    return {
      ok: false,
      reason: `GA4 can't report ${refused.join(", ")} together with ${[...dimensions, ...metrics]
        .filter((f) => !refused.includes(f))
        .join(", ")}.`,
    };
  }
  // A person is counted once under each value they had, so distinct counts have no total.
  const family = GA4_FAMILIES.find((f) => f.id === pick.fields[0]?.family);
  const distinct =
    pick.fields[0]?.kind === "metric"
      ? pick.fields.filter((f) => f.aggregation !== "sum").map((f) => f.id)
      : (family?.standardMetrics ?? [])
          .filter((m) => m.aggregation === "distinct")
          .map((m) => m.id);
  return distinct.length > 0 ? { ok: true, overlaps: distinct } : { ok: true };
}

/** The first day of a `period` on or after `from`. */
function firstPeriodOnOrAfter(from: string, period: "week" | "month"): string {
  const start = periodStart(from, period);
  if (start === from) return from;
  return period === "week" ? addDays(start, 7) : periodStart(addDays(start, 32), "month");
}

const PERIODS: { period: PickedRow["period"]; ga4: Period }[] = [
  { period: "day", ga4: "date" },
  { period: "week", ga4: "isoYearIsoWeek" },
  { period: "month", ga4: "yearMonth" },
];

/** Hourly tokens a run's picked reads keep back: half of what was left when they started. */
const budgets = new WeakMap<object, { floor: number }>();

/** Stops picked reads once they've spent half the hourly tokens left after standard streams. */
function spend(ctx: Ctx, report: Report, now = new Date()): void {
  const tokens = report.tokensPerHour;
  if (!tokens) return;
  const total = tokens.consumed + tokens.remaining;
  if (total > 0) {
    ctx.reportUsage({
      scope: "account",
      usedPercent: Math.min(100, Math.round((tokens.consumed / total) * 100)),
    });
  }
  let budget = budgets.get(ctx);
  if (!budget) budgets.set(ctx, (budget = { floor: tokens.remaining / 2 }));
  if (tokens.remaining < budget.floor) {
    const next = new Date(now);
    next.setUTCMinutes(60, 0, 0);
    throw new QuotaExhaustedError(
      "GA4 picked fields used their share of this hour's property tokens",
      next.toISOString(),
      "account",
    );
  }
}

/** One unit's long rows for a window: each metric at the periods its aggregation lands by. */
async function readUnit(
  ctx: Ctx,
  unit: ReadUnit,
  window: DateWindow,
  names: ReadonlyMap<string, string>,
): Promise<PickedRow[]> {
  const asked = (id: string) => names.get(id) ?? id;
  const back = new Map(
    [...unit.dimensions, ...unit.metrics.map((m) => m.id)].map((id) => [asked(id), id]),
  );
  const rows: PickedRow[] = [];
  for (const { period, ga4 } of PERIODS) {
    const metrics = unit.metrics.filter((m) => (period === "day" ? true : m.aggregation !== "sum"));
    if (metrics.length === 0) continue;
    const from = period === "day" ? window.from : firstPeriodOnOrAfter(window.from, period);
    if (from > window.to) continue;
    const report = await readReport(
      ctx,
      ctx.config.propertyId,
      {
        dimensions: unit.dimensions.map(asked),
        metrics: metrics.map((m) => asked(m.id)),
        period: ga4,
        distinct: metrics.every((m) => m.aggregation !== "sum"),
      },
      { from, to: window.to },
    );
    spend(ctx, report);
    if (report.sampled || report.thresholded) {
      ctx.log("ga4 picked report is estimated", {
        pick: unit.pick,
        sampled: report.sampled,
        thresholded: report.thresholded,
      });
    }
    for (const r of report.rows) {
      const dims = Object.fromEntries(
        Object.entries(r.dimensions).map(([name, value]) => [back.get(name) ?? name, value]),
      );
      for (const m of metrics) {
        const value = r.metrics[asked(m.id)] ?? "0";
        rows.push({
          pick: unit.pick,
          date: r.date,
          period,
          dims,
          metric: m.id,
          value,
          ...(m.type === "amount" ? { currency: report.currencyCode } : {}),
        });
      }
    }
  }
  return rows;
}

/** GA4's fields capability. */
export const ga4Fields: FieldSupport<{ propertyId: string }, GoogleCredentials> = {
  families: GA4_FAMILIES,

  async catalog(ctx) {
    return catalogOf(await metadata(ctx));
  },

  check: checkPick,

  async read(ctx, { window, units }) {
    // The catalog first: a field GA4 no longer has is skipped, never a failed report.
    const names = currentNames(await metadata(ctx));
    const missing = new Set<string>();
    for (const unit of units) {
      for (const id of [...unit.dimensions, ...unit.metrics.map((m) => m.id)]) {
        if (!names.has(id)) missing.add(id);
      }
    }
    const rows: PickedRow[] = [];
    for (const unit of units) {
      if ([...unit.dimensions, ...unit.metrics.map((m) => m.id)].some((id) => missing.has(id))) {
        continue;
      }
      rows.push(...(await readUnit(ctx, unit, window, names)));
    }
    return { rows, missing: [...missing] };
  },
};
