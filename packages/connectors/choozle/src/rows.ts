// Turns Choozle report rows into stream rows. Choozle reports one row per ad group per day; the
// streams are per campaign, so each campaign-day sums its ad groups. Every summed field is a count
// or an amount, so the sum is exact. Amounts arrive as JSON numbers (12.5) and counts now and then
// as strings ("2"): each is read as the decimal it prints as and summed as a whole number of its
// smallest digit, never through a float.

import { decimalString } from "@backcast/connectors-sdk";
import { z } from "zod";

/** Choozle plans, buys and reports every account in US dollars; the API names no currency. */
export const CURRENCY = "USD";

const count = z.int().nonnegative();

export const campaignReportRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** Empty when Choozle sends none. */
  campaignName: z.string(),
  /** impressions_won: impressions served. */
  impressions: count,
  clicks: count,
  /** advertiser_cost: what the advertiser is billed, Choozle's "Spend". */
  spend: decimalString,
  currency: z.literal(CURRENCY),
  /** impressions_bid_on: auctions entered. Impressions over this is the win rate. */
  impressionsBidOn: count,
});
export type CampaignReportRow = z.infer<typeof campaignReportRow>;

export const campaignActionsRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** `pixel_<1-5>_post_click` or `pixel_<1-5>_post_view`. */
  actionType: z.string().regex(/^pixel_[1-5]_post_(click|view)$/),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency: z.literal(CURRENCY),
});
export type CampaignActionsRow = z.infer<typeof campaignActionsRow>;

/** Choozle's five conversion slots, one per conversion pixel on the account. */
export const PIXELS = [1, 2, 3, 4, 5] as const;
/** `pc` is post-click, `pv` post-view (an impression with no click). */
export const ATTRIBUTIONS = { pc: "post_click", pv: "post_view" } as const;

/**
 * A report row: one ad group on one day. Ratios Choozle sends beside the counts (cpm, cpc, ctr,
 * cpa, win) are never read: they can't be summed, and Backcast derives ratios from the counts.
 */
export const reportRow = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
    account_id: z.union([z.string(), z.number()]).transform(String).optional(),
    campaign_id: z.union([z.string().min(1), z.number()]).transform(String),
    campaign_name: z.string().nullish(),
    /** The line item. Null or blank reads as none: the campaign streams don't need it. */
    ad_group_id: z
      .union([z.string(), z.number()])
      .nullish()
      .transform((v) =>
        v === null || v === undefined || String(v).trim() === "" ? undefined : String(v),
      )
      .optional(),
    ad_group_name: z.string().nullish(),
  })
  .catchall(z.unknown());
export type ReportRow = z.infer<typeof reportRow>;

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

/** A field as an exact non-negative decimal string; absent is zero. */
export function amount(value: unknown, field: string): string {
  if (value === undefined || value === null || value === "") return "0";
  const text =
    typeof value === "number" && Number.isFinite(value)
      ? spelledOut(value)
      : typeof value === "string"
        ? value.trim()
        : "";
  if (!/^\d+(\.\d+)?$/.test(text)) {
    throw new Error(`Choozle ${field} is not an amount: ${String(value).slice(0, 40)}`);
  }
  return text;
}

/** A field as a whole non-negative count; absent is zero. */
export function wholeCount(value: unknown, field: string): number {
  if (value === undefined || value === null || value === "") return 0;
  const n = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) {
    throw new Error(`Choozle ${field} is not a count: ${String(value).slice(0, 40)}`);
  }
  return n;
}

/** The exact sum of decimal strings. */
export function addDecimals(values: readonly string[]): string {
  const scale = Math.max(0, ...values.map((v) => v.split(".")[1]?.length ?? 0));
  let sum = 0n;
  for (const v of values) {
    const negative = v.startsWith("-");
    const [whole = "0", fraction = ""] = (negative ? v.slice(1) : v).split(".");
    const n = BigInt(whole + fraction.padEnd(scale, "0"));
    sum += negative ? -n : n;
  }
  const negative = sum < 0n;
  const digits = (negative ? -sum : sum).toString().padStart(scale + 1, "0");
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale).replace(/0+$/, "");
  const text = fraction ? `${whole}.${fraction}` : whole;
  return negative && text !== "0" ? `-${text}` : text;
}

/** Report rows grouped by campaign and day, in the order each group first appears. */
function byCampaignDay(rows: readonly ReportRow[]): ReportRow[][] {
  return grouped(rows, (row) => `${row.date.slice(0, 10)}|${row.campaign_id}`);
}

/**
 * Report rows grouped by campaign, ad group and day: one each, unless Choozle repeats one. A row
 * with no ad group is left out (see `withoutAdGroup`): the re-cut holds a little less than the
 * totals rather than failing the window (ADR 0035).
 */
function byAdGroupDay(rows: readonly ReportRow[]): ReportRow[][] {
  return grouped(
    rows.filter((row) => row.ad_group_id !== undefined),
    (row) => `${row.date.slice(0, 10)}|${row.campaign_id}|${row.ad_group_id}`,
  );
}

/** How many report rows name no ad group, for the ad group streams to log. */
export function withoutAdGroup(rows: readonly ReportRow[]): number {
  return rows.filter((row) => row.ad_group_id === undefined).length;
}

function grouped(rows: readonly ReportRow[], keyOf: (row: ReportRow) => string): ReportRow[][] {
  const groups = new Map<string, ReportRow[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()];
}

/** One row per campaign and day: its ad groups summed. */
export function toCampaignReportRows(rows: readonly ReportRow[]): CampaignReportRow[] {
  return byCampaignDay(rows).map((group) => {
    const first = group[0] as ReportRow;
    const sum = (field: string) => group.reduce((n, r) => n + wholeCount(r[field], field), 0);
    return campaignReportRow.parse({
      date: first.date.slice(0, 10),
      campaignId: first.campaign_id,
      campaignName: group.find((r) => r.campaign_name)?.campaign_name ?? "",
      impressions: sum("impressions_won"),
      clicks: sum("clicks"),
      spend: addDecimals(group.map((r) => amount(r.advertiser_cost, "advertiser_cost"))),
      currency: CURRENCY,
      impressionsBidOn: sum("impressions_bid_on"),
    });
  });
}

/**
 * One row per campaign, day, pixel and attribution: `conversions<n>_<pc|pv>` with its revenue,
 * `conversions<n>_<pc|pv>_rev`. A pixel with neither a count nor revenue that day is left out: no
 * row is no conversions. Choozle's own `conversions` is the sum of the ten counts, so it isn't
 * stored twice.
 */
export function toCampaignActionsRows(rows: readonly ReportRow[]): CampaignActionsRow[] {
  const out: CampaignActionsRow[] = [];
  for (const group of byCampaignDay(rows)) {
    const first = group[0] as ReportRow;
    for (const pixel of PIXELS) {
      for (const [code, attribution] of Object.entries(ATTRIBUTIONS)) {
        const field = `conversions${pixel}_${code}`;
        const conversions = group.reduce((n, r) => n + wholeCount(r[field], field), 0);
        const value = addDecimals(group.map((r) => amount(r[`${field}_rev`], `${field}_rev`)));
        if (conversions === 0 && value === "0") continue;
        out.push(
          campaignActionsRow.parse({
            date: first.date.slice(0, 10),
            campaignId: first.campaign_id,
            actionType: `pixel_${pixel}_${attribution}`,
            conversions: String(conversions),
            conversionsValue: value,
            currency: CURRENCY,
          }),
        );
      }
    }
  }
  return out;
}

export const adGroupReportRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  adGroupId: z.string().min(1),
  /** Empty when Choozle sends none. */
  adGroupName: z.string(),
  impressions: count,
  clicks: count,
  spend: decimalString,
  currency: z.literal(CURRENCY),
});
export type AdGroupReportRow = z.infer<typeof adGroupReportRow>;

/** One row per ad group (line item) and day, as the report sends it (ADR 0035). */
export function toAdGroupReportRows(rows: readonly ReportRow[]): AdGroupReportRow[] {
  return byAdGroupDay(rows).map((group) => {
    const first = group[0] as ReportRow;
    const sum = (field: string) => group.reduce((n, r) => n + wholeCount(r[field], field), 0);
    return adGroupReportRow.parse({
      date: first.date.slice(0, 10),
      campaignId: first.campaign_id,
      adGroupId: first.ad_group_id,
      adGroupName: group.find((r) => r.ad_group_name)?.ad_group_name?.trim() ?? "",
      impressions: sum("impressions_won"),
      clicks: sum("clicks"),
      spend: addDecimals(group.map((r) => amount(r.advertiser_cost, "advertiser_cost"))),
      currency: CURRENCY,
    });
  });
}

export const adGroupActionsRow = campaignActionsRow.extend({ adGroupId: z.string().min(1) });
export type AdGroupActionsRow = z.infer<typeof adGroupActionsRow>;

/** Each ad group's pixel conversions per day, as the campaign's are read. */
export function toAdGroupActionsRows(rows: readonly ReportRow[]): AdGroupActionsRow[] {
  return byAdGroupDay(rows).flatMap((group) => {
    const adGroupId = (group[0] as ReportRow).ad_group_id;
    return toCampaignActionsRows(group).map((row) =>
      adGroupActionsRow.parse({ ...row, adGroupId }),
    );
  });
}
