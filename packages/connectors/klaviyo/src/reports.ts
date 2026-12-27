// Klaviyo's reporting responses turned into rows: flow series by day, campaign values on each
// campaign's send day, both summed back up from the per-message results Klaviyo insists on.
import { addDays, dayIn, PermanentError, type DateWindow } from "@backcast/connectors-sdk";
import { z } from "zod";

/** Totals, never Klaviyo's `_unique` counts or rates, which can't be summed across days. */
export const STATISTICS = [
  "recipients",
  "delivered",
  "bounced",
  "opens",
  "clicks",
  "unsubscribes",
  "conversions",
  "conversion_value",
] as const;
type Statistic = (typeof STATISTICS)[number];

export interface Measures {
  recipients: number;
  delivered: number;
  bounced: number;
  opens: number;
  clicks: number;
  unsubscribes: number;
  conversions: number;
  conversionValue: string;
}

/**
 * The window as Klaviyo's timeframe: from midnight on the first day to midnight after the last,
 * in the account's zone, so its daily buckets are the account's days. Sending UTC instead would
 * move every event between about midnight UTC and the account's midnight onto the wrong day.
 * The end is no later than now.
 */
export function timeframe(window: DateWindow, zone: string, now: Date = new Date()) {
  const end = zonedMidnight(addDays(window.to, 1), zone);
  return {
    start: zonedMidnight(window.from, zone),
    end: Date.parse(end) > now.getTime() ? isoWithOffset(now, zone) : end,
  };
}

function zonedMidnight(date: string, zone: string): string {
  const wall = Date.parse(`${date}T00:00:00Z`);
  let at = wall;
  for (let i = 0; i < 2; i++) at = wall - offsetMs(new Date(at), zone);
  return isoWithOffset(new Date(at), zone);
}

/** An instant as local time with the zone's offset: `2026-12-01T00:00:00-05:00`. */
function isoWithOffset(at: Date, zone: string): string {
  const offset = offsetMs(at, zone);
  const local = new Date(Math.floor(at.getTime() / 1000) * 1000 + offset)
    .toISOString()
    .slice(0, 19);
  const minutes = Math.round(offset / 60_000);
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  return `${local}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

const pad = (n: number) => String(n).padStart(2, "0");

function offsetMs(at: Date, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(at);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return wall - Math.floor(at.getTime() / 1000) * 1000;
}

/** Klaviyo's push channel, however a report spells it, as the warehouse names it. */
const PUSH = new Set(["push", "push_notification", "mobile_push"]);

/** Klaviyo's send channel as the warehouse stores it: `email`, `sms`, `mobile_push`. */
export function channelOf(value: string | undefined): string {
  const lower = (value ?? "").toLowerCase().replace(/[^a-z_]/g, "_");
  const channel = PUSH.has(lower) ? "mobile_push" : lower;
  if (!/^[a-z][a-z_]{0,40}$/.test(channel)) {
    throw new PermanentError(`Klaviyo sent channel "${value ?? ""}"`);
  }
  return channel;
}

const statValue = z.number().nullable();

export const seriesResponse = z.object({
  data: z.object({
    attributes: z.object({
      date_times: z.array(z.string()),
      results: z.array(
        z.object({
          groupings: z.record(z.string(), z.string()),
          statistics: z.record(z.string(), z.array(statValue)),
        }),
      ),
    }),
  }),
});

export const valuesResponse = z.object({
  data: z.object({
    attributes: z.object({
      results: z.array(
        z.object({
          groupings: z.record(z.string(), z.string()),
          statistics: z.record(z.string(), statValue),
        }),
      ),
    }),
  }),
});

function empty(): Measures {
  return {
    recipients: 0,
    delivered: 0,
    bounced: 0,
    opens: 0,
    clicks: 0,
    unsubscribes: 0,
    conversions: 0,
    conversionValue: "0",
  };
}

/** Adds one result's statistic to running totals. Counts must be whole; value stays exact. */
function add(into: Measures, statistic: Statistic, value: number | null | undefined): void {
  if (value === null || value === undefined || value === 0) return;
  if (statistic === "conversion_value") {
    if (value < 0) throw new PermanentError(`Klaviyo conversion_value is negative: ${value}`);
    into.conversionValue = addDecimal(into.conversionValue, numberToDecimal(value));
    return;
  }
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new PermanentError(`Klaviyo ${statistic} is not a whole count: ${value}`);
  }
  into[statistic] += value;
}

const isZero = (m: Measures) =>
  STATISTICS.every((s) => (s === "conversion_value" ? m.conversionValue === "0" : m[s] === 0));

export interface FlowTotals extends Measures {
  date: string;
  flowId: string;
  sendChannel: string;
}

/**
 * Daily flow totals from a series report. Klaviyo groups by flow message as well as flow, so the
 * messages are summed back to their flow and channel. `_unique` counts would be unique per day
 * only, which is why only totals are read. A day with nothing at all is left out: Klaviyo sends
 * every flow for every day.
 */
export function mapFlowSeries(
  body: z.infer<typeof seriesResponse>,
  window: DateWindow,
  zone: string,
): FlowTotals[] {
  const { date_times: dateTimes, results } = body.data.attributes;
  // Klaviyo's buckets start at the account's midnight; read each as a day in that zone.
  const days = dateTimes.map((t) => dayIn(t, zone));
  const totals = new Map<string, FlowTotals>();
  for (const result of results) {
    const flowId = result.groupings.flow_id;
    if (!flowId) throw new PermanentError("Klaviyo flow series result has no flow_id");
    const sendChannel = channelOf(result.groupings.send_channel);
    days.forEach((date, i) => {
      if (date < window.from || date > window.to) return;
      const key = `${flowId}\u0000${sendChannel}\u0000${date}`;
      let row = totals.get(key);
      if (!row) totals.set(key, (row = { date, flowId, sendChannel, ...empty() }));
      for (const s of STATISTICS) add(row, s, result.statistics[s]?.[i]);
    });
  }
  return [...totals.values()].filter((r) => !isZero(r));
}

export interface CampaignTotals extends Measures {
  campaignId: string;
  sendChannel: string;
}

/**
 * Campaign totals from a values report, summed over each campaign's messages. Klaviyo reports a
 * campaign only as totals, attributed to its send, which is what its own reports show; the
 * caller dates each on its send day.
 */
export function mapCampaignValues(body: z.infer<typeof valuesResponse>): CampaignTotals[] {
  const totals = new Map<string, CampaignTotals>();
  for (const result of body.data.attributes.results) {
    const campaignId = result.groupings.campaign_id;
    if (!campaignId) throw new PermanentError("Klaviyo campaign values result has no campaign_id");
    const sendChannel = channelOf(result.groupings.send_channel);
    const key = `${campaignId}\u0000${sendChannel}`;
    let row = totals.get(key);
    if (!row) totals.set(key, (row = { campaignId, sendChannel, ...empty() }));
    for (const s of STATISTICS) add(row, s, result.statistics[s]);
  }
  return [...totals.values()];
}

/**
 * A JSON number as an exact decimal string. Its shortest text form is the value Klaviyo meant, so
 * this reads that text instead of doing float arithmetic.
 */
export function numberToDecimal(value: number): string {
  const match = Number.isFinite(value)
    ? /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(String(value))
    : null;
  if (!match) throw new PermanentError(`Klaviyo sent ${value}`);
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
  const scale = Math.max(a.split(".")[1]?.length ?? 0, b.split(".")[1]?.length ?? 0);
  const scaled = (v: string) => {
    const [int = "0", frac = ""] = v.replace("-", "").split(".");
    const n = BigInt(int + frac.padEnd(scale, "0"));
    return v.startsWith("-") ? -n : n;
  };
  const sum = scaled(a) + scaled(b);
  const text = (sum < 0n ? -sum : sum).toString().padStart(scale + 1, "0");
  const frac = text.slice(text.length - scale).replace(/(?<!0)0+$/, "");
  const out = frac
    ? `${text.slice(0, text.length - scale)}.${frac}`
    : text.slice(0, text.length - scale);
  return sum < 0n ? `-${out}` : out;
}
