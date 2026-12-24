// Omnisend's Reports API (POST /api/analytics/reports): daily totals per campaign or automation
// and channel, grouped by the day each message was sent, as Omnisend's own reports show them.
// https://api-docs.omnisend.com/reference/reports
import {
  addDays,
  addDecimals,
  dayIn,
  daysBetween,
  PermanentError,
  type DateWindow,
} from "@backcast/connectors-sdk";
import { z } from "zod";

/**
 * Totals only, never Omnisend's `…Unique` counts or rates, which can't be summed across days. The
 * exception is unsubscribes: Omnisend reports them only as `unsubscribedUnique`, people unique to
 * one message's send, which a person can only do once per message.
 */
export const METRICS = [
  "sent",
  "failed",
  "opened",
  "clicked",
  "unsubscribedUnique",
  "attributedOrders",
  "attributedRevenue",
] as const;
type Metric = (typeof METRICS)[number];

/** A day per query at most: Omnisend allows 60 at day granularity; fewer keeps clear of the edge. */
export const MAX_SPAN_DAYS = 30;
/** Queries per request, as Omnisend allows. */
export const QUERIES_PER_REQUEST = 4;

export type ActivityType = "Campaign" | "Automation";

/** One query's range: a run of days that share one UTC offset at their start. */
export interface Span {
  firstDay: string;
  lastDay: string;
  /** The first day's local midnight, with the zone's offset then. */
  from: string;
  /** The local midnight after the last day (or now, if sooner), with the same offset as `from`. */
  to: string;
}

/** The zone's offset at an instant, in minutes east of UTC. */
function offsetMinutes(zone: string, ms: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date(ms));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return Math.round((wall - Math.floor(ms / 1000) * 1000) / 60_000);
}

/** The instant a day starts in a zone. */
function midnight(day: string, zone: string): number {
  const wall = Date.parse(`${day}T00:00:00Z`);
  let ms = wall - offsetMinutes(zone, wall) * 60_000;
  // Once more, for a midnight near a change of offset.
  ms = wall - offsetMinutes(zone, ms) * 60_000;
  return ms;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** An instant as wall time at a fixed offset: `2026-12-01T00:00:00-07:00`. */
function atOffset(ms: number, offset: number): string {
  const local = new Date(Math.floor(ms / 1000) * 1000 + offset * 60_000).toISOString().slice(0, 19);
  const abs = Math.abs(offset);
  return `${local}${offset < 0 ? "-" : "+"}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/**
 * The window as query ranges in the brand's zone. Omnisend buckets days by the offset a range is
 * written in, and a range must keep one offset, so the window splits where the zone's offset
 * changes. The day the offset changes ends its range, whose end is that day's real end written in
 * the range's offset: a 23-hour day ends at 23:00, and a 25-hour day runs to 01:00, a bucket
 * Omnisend dates the next day that `mapReport` folds back. So every brand day is exact.
 */
export function spans(window: DateWindow, zone: string, now: Date = new Date()): Span[] {
  const out: Span[] = [];
  // Nothing after the brand's today: Omnisend has nothing sent there yet.
  const today = dayIn(now.toISOString(), zone);
  const until = window.to < today ? window.to : today;
  let first = window.from;
  while (first <= until) {
    const start = midnight(first, zone);
    const offset = offsetMinutes(zone, start);
    let last = first;
    while (
      last < until &&
      daysBetween(first, last) + 1 < MAX_SPAN_DAYS &&
      offsetMinutes(zone, midnight(addDays(last, 1), zone)) === offset
    ) {
      last = addDays(last, 1);
    }
    const end = Math.min(midnight(addDays(last, 1), zone), Math.floor(now.getTime() / 1000) * 1000);
    if (end > start) {
      out.push({
        firstDay: first,
        lastDay: last,
        from: atOffset(start, offset),
        to: atOffset(end, offset),
      });
    }
    first = addDays(last, 1);
  }
  return out;
}

/** One request body per four ranges: each range a query, narrowed to one activity type. */
export function requestBodies(ranges: readonly Span[], type: ActivityType): unknown[] {
  const bodies: unknown[] = [];
  for (let i = 0; i < ranges.length; i += QUERIES_PER_REQUEST) {
    bodies.push({
      queries: ranges.slice(i, i + QUERIES_PER_REQUEST).map((r) => ({
        alias: `${type.toLowerCase()}-${r.firstDay}`,
        metrics: METRICS.map((name) => ({ name })),
        dimensions: [
          { name: "timestamp", granularity: "day" },
          { name: "marketingActivityID" },
          { name: "messageChannel" },
        ],
        dateRange: { interval: "custom", from: r.from, to: r.to },
        filters: [{ name: "marketingActivityType", operator: "in", values: [type] }],
      })),
    });
  }
  return bodies;
}

export const reportResponse = z.object({
  reports: z.array(
    z
      .object({
        alias: z.string(),
        rows: z.array(z.record(z.string(), z.unknown())),
      })
      .loose(),
  ),
});

export type SendChannel = "email" | "sms" | "mobile_push";

export interface Totals {
  date: string;
  activityId: string;
  sendChannel: SendChannel;
  recipients: number;
  delivered: number;
  bounced: number;
  opens: number;
  clicks: number;
  unsubscribes: number;
  conversions: number;
  conversionValue: string;
}

/** Omnisend's channel as the warehouse names it, as Klaviyo's are: `email`, `sms`, `mobile_push`. */
export function channelOf(value: unknown): SendChannel {
  const lower = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (lower === "email" || lower === "sms") return lower;
  if (lower === "push") return "mobile_push";
  throw new PermanentError(`Omnisend sent channel "${String(value).slice(0, 40)}"`);
}

function count(row: Record<string, unknown>, metric: Metric): number {
  const v = row[metric];
  if (v === undefined || v === null) return 0;
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) {
    throw new PermanentError(`Omnisend ${metric} is not a whole count: ${String(v).slice(0, 40)}`);
  }
  return v;
}

/**
 * A JSON number as an exact decimal string. Its shortest text form is the value Omnisend meant,
 * so this reads that text instead of doing float arithmetic.
 */
export function numberToDecimal(value: number): string {
  const match = Number.isFinite(value)
    ? /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(String(value))
    : null;
  if (!match) throw new PermanentError(`Omnisend sent ${value}`);
  const [, sign = "", whole = "", fraction = "", exp = "0"] = match;
  const digits = whole + fraction;
  const point = whole.length + Number(exp);
  const padded = point <= 0 ? "0".repeat(1 - point) + digits : digits.padEnd(point, "0");
  const at = Math.max(point, 1);
  const head = padded.slice(0, at);
  let start = 0;
  while (start < head.length - 1 && head[start] === "0") start += 1;
  const int = head.slice(start);
  const tail = padded.slice(at);
  let end = tail.length;
  while (end > 0 && tail[end - 1] === "0") end -= 1;
  const frac = tail.slice(0, end);
  const out = frac ? `${int}.${frac}` : int;
  return sign && /[1-9]/.test(out) ? `-${out}` : out;
}

function revenue(row: Record<string, unknown>): string {
  const v = row.attributedRevenue;
  if (v === undefined || v === null) return "0";
  if (typeof v !== "number") throw new PermanentError("Omnisend attributedRevenue is not a number");
  const out = numberToDecimal(v);
  if (out.startsWith("-")) throw new PermanentError(`Omnisend attributedRevenue is negative: ${v}`);
  return out;
}

const DAY = /^(\d{4}-\d{2}-\d{2})/;

/**
 * Daily totals per activity and channel from one response. `recipients` is Omnisend's `sent` and
 * `bounced` its `failed` (bounces and other failed deliveries); Omnisend has no delivered count,
 * so `delivered` is what was sent less what failed. A day dated past its range's last day is the
 * extra hour of a 25-hour day (`spans`), folded back into it. Rows of nothing are left out.
 */
export function mapReport(
  body: z.infer<typeof reportResponse>,
  ranges: readonly Span[],
  type: ActivityType,
): Totals[] {
  const byAlias = new Map(ranges.map((r) => [`${type.toLowerCase()}-${r.firstDay}`, r]));
  const totals = new Map<string, Totals>();
  for (const report of body.reports) {
    const range = byAlias.get(report.alias);
    if (!range) throw new PermanentError("Omnisend answered a report that wasn't asked for");
    for (const row of report.rows) {
      const stamp = typeof row.timestamp === "string" ? DAY.exec(row.timestamp)?.[1] : undefined;
      if (!stamp) throw new PermanentError("Omnisend sent a report row without its day");
      if (stamp < range.firstDay) {
        throw new PermanentError(`Omnisend sent a report row dated ${stamp}, before its range`);
      }
      const date = stamp > range.lastDay ? range.lastDay : stamp;
      const id = row.marketingActivityID;
      if (typeof id !== "string" || id === "" || id === "undefined" || id.length > 100) {
        throw new PermanentError("Omnisend sent a report row without its campaign or automation");
      }
      const sendChannel = channelOf(row.messageChannel);
      const sent = count(row, "sent");
      const failed = count(row, "failed");
      const add: Omit<Totals, "date" | "activityId" | "sendChannel"> = {
        recipients: sent,
        delivered: Math.max(0, sent - failed),
        bounced: failed,
        opens: count(row, "opened"),
        clicks: count(row, "clicked"),
        unsubscribes: count(row, "unsubscribedUnique"),
        conversions: count(row, "attributedOrders"),
        conversionValue: revenue(row),
      };
      const key = `${date}\u0000${id}\u0000${sendChannel}`;
      const into = totals.get(key);
      if (!into) {
        totals.set(key, { date, activityId: id, sendChannel, ...add });
        continue;
      }
      into.recipients += add.recipients;
      into.delivered += add.delivered;
      into.bounced += add.bounced;
      into.opens += add.opens;
      into.clicks += add.clicks;
      into.unsubscribes += add.unsubscribes;
      into.conversions += add.conversions;
      into.conversionValue = addDecimals(into.conversionValue, add.conversionValue);
    }
  }
  return [...totals.values()].filter(
    (t) =>
      t.recipients + t.bounced + t.opens + t.clicks + t.unsubscribes + t.conversions > 0 ||
      t.conversionValue !== "0",
  );
}
