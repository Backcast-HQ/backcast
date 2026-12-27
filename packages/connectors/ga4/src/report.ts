// Reading a GA4 Data API report: metrics split into requests GA4 accepts, every page read, the
// parts joined back into one row per day and dimension values, and the response's sampling and
// thresholding flags surfaced instead of ignored.
import { PermanentError, type ConnectorContext, type DateWindow } from "@backcast/connectors-sdk";
import { z } from "zod";
import { googleJson, type GoogleCredentials } from "./google.ts";

export const DATA_API = "https://analyticsdata.googleapis.com/v1beta";

/**
 * GA4 rejects the whole request when it names more than ten metrics. It's a hard limit, not a
 * quota, so a report with more metrics is split into groups and the groups joined on their
 * dimensions.
 */
export const MAX_METRICS_PER_REQUEST = 10;

/** Rows per page. The API allows up to 250,000. */
export const PAGE_SIZE = 100_000;

/** Splits metrics into groups GA4 accepts, in order. */
export function chunkMetrics(metrics: readonly string[], size = MAX_METRICS_PER_REQUEST) {
  const chunks: string[][] = [];
  for (let i = 0; i < metrics.length; i += size) chunks.push(metrics.slice(i, i + size));
  return chunks;
}

const runReportResponse = z.object({
  dimensionHeaders: z.array(z.object({ name: z.string() })).optional(),
  metricHeaders: z.array(z.object({ name: z.string() })).optional(),
  rows: z
    .array(
      z.object({
        dimensionValues: z.array(z.object({ value: z.string().optional() })),
        metricValues: z.array(z.object({ value: z.string().optional() })),
      }),
    )
    .optional(),
  rowCount: z.number().int().optional(),
  metadata: z
    .object({
      currencyCode: z.string().optional(),
      timeZone: z.string().optional(),
      subjectToThresholding: z.boolean().optional(),
      dataLossFromOtherRow: z.boolean().optional(),
      samplingMetadatas: z.array(z.unknown()).optional(),
    })
    .optional(),
  propertyQuota: z
    .object({
      tokensPerDay: z
        .object({ consumed: z.number().optional(), remaining: z.number().optional() })
        .optional(),
      tokensPerHour: z
        .object({ consumed: z.number().optional(), remaining: z.number().optional() })
        .optional(),
    })
    .optional(),
});
export type RunReportResponse = z.infer<typeof runReportResponse>;

/** One joined row: the date, each dimension's value, each metric as an exact decimal string. */
export interface ReportRow {
  date: string;
  dimensions: Record<string, string>;
  metrics: Record<string, string>;
}

export interface Report {
  rows: ReportRow[];
  /** The property's currency and zone, from the response. */
  currencyCode: string | null;
  timeZone: string | null;
  /** GA4 estimated the numbers from a sample of events. */
  sampled: boolean;
  /** GA4 withheld rows to protect user privacy, so totals may run low. */
  thresholded: boolean;
  /** Rows past GA4's cardinality limit were folded into an "(other)" row. */
  otherRow: boolean;
  /** The property's hourly tokens after the last request, as GA4 reported them. */
  tokensPerHour: { consumed: number; remaining: number } | null;
}

/**
 * The time dimension a report is keyed by: the day, or GA4's own ISO week or calendar month, for
 * measures (distinct users) that can't be summed from days (ADR 0033).
 */
export type Period = "date" | "isoYearIsoWeek" | "yearMonth";

export interface ReportSpec {
  dimensions: readonly string[];
  metrics: readonly string[];
  /** Default `date`. A week or month row is dated on its first day (Monday, or the 1st). */
  period?: Period;
  /** A Data API `dimensionFilter`, as GA4 takes it. */
  filter?: Record<string, unknown>;
  /**
   * The metrics count distinct people (users): two rows for one key ("" and "(not set)") keep
   * the larger count, never the sum.
   */
  distinct?: boolean;
}

type Ctx = Pick<
  ConnectorContext<unknown, GoogleCredentials>,
  "credentials" | "http" | "signal" | "log"
>;

export function runReportBody(
  spec: ReportSpec,
  metrics: readonly string[],
  window: DateWindow,
  offset: number,
) {
  const period = spec.period ?? "date";
  return {
    dateRanges: [{ startDate: window.from, endDate: window.to }],
    dimensions: [period, ...spec.dimensions].map((name) => ({ name })),
    metrics: metrics.map((name) => ({ name })),
    limit: String(PAGE_SIZE),
    offset: String(offset),
    // A fixed order, so offset pages neither repeat nor skip rows.
    orderBys: [period, ...spec.dimensions].map((dimensionName) => ({
      dimension: { dimensionName },
    })),
    ...(spec.filter ? { dimensionFilter: spec.filter } : {}),
    // A row whose metrics are all zero is left out; a missing row means zero.
    keepEmptyRows: false,
    // Free to ask for, and the only way to see what a report costs in property tokens.
    returnPropertyQuota: true,
  };
}

/** Reads a whole report for a window: every metric group, every page, joined. */
export async function readReport(
  ctx: Ctx,
  propertyId: string,
  spec: ReportSpec,
  window: DateWindow,
): Promise<Report> {
  const report: Report = {
    rows: [],
    currencyCode: null,
    timeZone: null,
    sampled: false,
    thresholded: false,
    otherRow: false,
    tokensPerHour: null,
  };
  const groups: ReportRow[][] = [];
  for (const metrics of chunkMetrics(spec.metrics)) {
    const group: ReportRow[] = [];
    for (let offset = 0; ;) {
      const body = runReportBody(spec, metrics, window, offset);
      const page = runReportResponse.parse(
        await googleJson(
          ctx,
          new Request(`${DATA_API}/properties/${propertyId}:runReport`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
          "GA4 runReport",
        ),
      );
      const meta = page.metadata;
      report.currencyCode ??= meta?.currencyCode ?? null;
      report.timeZone ??= meta?.timeZone ?? null;
      report.sampled ||= (meta?.samplingMetadatas?.length ?? 0) > 0;
      report.thresholded ||= meta?.subjectToThresholding === true;
      report.otherRow ||= meta?.dataLossFromOtherRow === true;
      const tokens = page.propertyQuota?.tokensPerDay;
      if (tokens)
        ctx.log("ga4 property tokens", { consumed: tokens.consumed, remaining: tokens.remaining });
      const hour = page.propertyQuota?.tokensPerHour;
      if (hour?.consumed !== undefined && hour.remaining !== undefined) {
        report.tokensPerHour = { consumed: hour.consumed, remaining: hour.remaining };
      }

      const rows = mapResponse(page, spec.period);
      group.push(...rows);
      offset += page.rows?.length ?? 0;
      if ((page.rows?.length ?? 0) === 0 || offset >= (page.rowCount ?? 0)) break;
    }
    groups.push(group);
  }
  report.rows = mergeGroups(groups, spec);
  return report;
}

/**
 * Turns one response page into rows, by header name. Dates come as YYYYMMDD, ISO weeks as YYYYWW
 * and months as YYYYMM; a week or month row is dated on its first day.
 */
export function mapResponse(page: RunReportResponse, period: Period = "date"): ReportRow[] {
  const dims = (page.dimensionHeaders ?? []).map((h) => h.name);
  const metrics = (page.metricHeaders ?? []).map((h) => h.name);
  const dateAt = dims.indexOf(period);
  if (dateAt < 0 && (page.rows?.length ?? 0) > 0)
    throw new PermanentError(`GA4 report has no ${period} dimension`);
  return (page.rows ?? []).map((row) => {
    const raw = row.dimensionValues[dateAt]?.value ?? "";
    const out: ReportRow = {
      date: periodDate(raw, period),
      dimensions: {},
      metrics: {},
    };
    dims.forEach((name, i) => {
      if (i === dateAt) return;
      const value = row.dimensionValues[i]?.value ?? "";
      out.dimensions[name] = value === "" ? "(not set)" : value;
    });
    metrics.forEach((name, i) => {
      out.metrics[name] = toDecimal(row.metricValues[i]?.value ?? "0");
    });
    return out;
  });
}

/** A GA4 period value as the first day of its period. */
export function periodDate(raw: string, period: Period): string {
  const shapes: Record<Period, RegExp> = {
    date: /^\d{8}$/,
    isoYearIsoWeek: /^\d{4}(0[1-9]|[1-4]\d|5[0-3])$/,
    yearMonth: /^\d{4}(0[1-9]|1[0-2])$/,
  };
  if (!shapes[period].test(raw)) throw new PermanentError(`GA4 returned ${period} "${raw}"`);
  const year = raw.slice(0, 4);
  if (period === "date") return `${year}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  if (period === "yearMonth") return `${year}-${raw.slice(4, 6)}-01`;
  // ISO week 1 is the week with January 4th in it; weeks start on Monday.
  const jan4 = Date.UTC(Number(year), 0, 4);
  const monday = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * 86_400_000;
  return new Date(monday + (Number(raw.slice(4, 6)) - 1) * 7 * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/**
 * Joins metric groups into one row per date and dimension values. A row can be missing from one
 * group and present in another, because GA4 leaves out rows whose metrics in that request are
 * all zero, so every metric not reported is zero. Two rows with the same key in one group (an
 * empty value and "(not set)") are summed.
 */
export function mergeGroups(groups: readonly ReportRow[][], spec: ReportSpec): ReportRow[] {
  const keyOf = (row: ReportRow) =>
    [row.date, ...spec.dimensions.map((d) => row.dimensions[d] ?? "")].join("\u0000");
  const merged = new Map<string, ReportRow>();
  for (const group of groups) {
    for (const row of group) {
      const key = keyOf(row);
      const into = merged.get(key);
      if (!into) {
        merged.set(key, {
          date: row.date,
          dimensions: { ...row.dimensions },
          metrics: { ...row.metrics },
        });
        continue;
      }
      for (const [name, value] of Object.entries(row.metrics)) {
        const had = into.metrics[name];
        if (had === undefined) into.metrics[name] = value;
        else if (spec.distinct) into.metrics[name] = Number(value) > Number(had) ? value : had;
        else into.metrics[name] = addDecimal(had, value);
      }
    }
  }
  for (const row of merged.values()) for (const m of spec.metrics) row.metrics[m] ??= "0";
  return [...merged.values()];
}

/**
 * A GA4 metric value as an exact decimal string. GA4 sends numbers as text, sometimes in
 * exponent form ("1.5E7"); this moves the point instead of going through a float.
 */
export function toDecimal(value: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(value.trim());
  if (!match)
    throw new PermanentError(`GA4 returned a metric value that isn't a number: "${value}"`);
  const [, sign = "", whole = "", fraction = "", exp = "0"] = match;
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
  const scale = Math.max(fractionDigits(a), fractionDigits(b));
  const sum = scaled(a, scale) + scaled(b, scale);
  const negative = sum < 0n;
  const text = (negative ? -sum : sum).toString().padStart(scale + 1, "0");
  const int = text.slice(0, text.length - scale);
  const frac = text.slice(text.length - scale).replace(/(?<!0)0+$/, "");
  const out = frac ? `${int}.${frac}` : int;
  return negative ? `-${out}` : out;
}

function fractionDigits(value: string): number {
  return value.split(".")[1]?.length ?? 0;
}

function scaled(value: string, scale: number): bigint {
  const negative = value.startsWith("-");
  const [int = "0", frac = ""] = value.replace("-", "").split(".");
  const n = BigInt(int + frac.padEnd(scale, "0"));
  return negative ? -n : n;
}

/** A count metric as a whole number, or an error if GA4 sent a fraction. */
export function toCount(value: string, metric: string): number {
  if (!/^\d+$/.test(value))
    throw new PermanentError(`GA4 ${metric} is not a whole count: "${value}"`);
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new PermanentError(`GA4 ${metric} is too large: "${value}"`);
  return n;
}
