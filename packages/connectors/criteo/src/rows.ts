// Turns Criteo report rows into stream rows. A record is one campaign's or ad set's day. Amounts
// come in the currency the report asked for, as decimals Criteo writes out; each is kept as an
// exact decimal string, never a float. Counts must be whole; a metric a day leaves out is 0.

import { decimalString, isZeroDecimal } from "@backcast/connectors-sdk";
import { z } from "zod";
import type { StatsRecord } from "./stats.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();
const id = z.string().min(1);

/** The delivery metrics every level reads. Ratios Criteo also offers are derived, never read. */
export const DELIVERY_METRICS = ["Displays", "Clicks", "AdvertiserCost"] as const;
export const DELIVERY_MEASURES = ["impressions", "clicks", "spend"] as const;

/**
 * The conversions the actions streams read, each its own action, never added together: Criteo's
 * sales within 30 days of a click and within 24 hours of a display, each with its revenue, in
 * Criteo's own attribution. Post-click is the one classed as purchases.
 */
export const ACTION_METRICS: Readonly<Record<string, { count: string; value: string }>> = {
  sales_post_click_30d: { count: "SalesPc30d", value: "RevenueGeneratedPc30d" },
  sales_post_view_24h: { count: "SalesPv24h", value: "RevenueGeneratedPv24h" },
};
export const ACTION_STATS = Object.values(ACTION_METRICS).flatMap((a) => [a.count, a.value]);

const delivery = { impressions: count, clicks: count, spend: decimalString };

export const campaignReportRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  campaignName: z.string().min(1),
  ...delivery,
  currency,
});
export type CampaignReportRow = z.infer<typeof campaignReportRow>;

export const adGroupReportRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  adGroupId: id,
  adGroupName: z.string().min(1),
  ...delivery,
  currency,
});
export type AdGroupReportRow = z.infer<typeof adGroupReportRow>;

export const campaignActionsRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});
export type CampaignActionsRow = z.infer<typeof campaignActionsRow>;

export const adGroupActionsRow = campaignActionsRow.extend({ adGroupId: id });
export type AdGroupActionsRow = z.infer<typeof adGroupActionsRow>;

type Cell = string | number | null | undefined;

/** A cell's digits, never an exponent: a number that needs one isn't an amount we can trust. */
function cellText(value: Cell, field: string): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (typeof value === "number" && (!Number.isFinite(value) || /e/i.test(text))) {
    throw new Error(`Criteo ${field} is out of range: ${text}`);
  }
  return text === "" ? null : text;
}

/** A whole count, or 0 for a missing one. */
export function wholeCount(value: Cell, field: string): number {
  const text = cellText(value, field);
  if (text === null) return 0;
  const n = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(n)) {
    throw new Error(`Criteo ${field} is not a count: ${text}`);
  }
  return n;
}

/** An amount as an exact decimal string, or "0" for a missing one. */
export function exactAmount(value: Cell, field: string): string {
  const text = cellText(value, field);
  if (text === null) return "0";
  const parsed = decimalString.safeParse(text);
  if (!parsed.success) throw new Error(`Criteo ${field} is not an amount: ${text}`);
  return parsed.data;
}

/** A conversion count as an exact decimal string, never negative. */
export function decimalCount(value: Cell, field: string): string {
  const amount = exactAmount(value, field);
  if (amount.startsWith("-")) throw new Error(`Criteo ${field} is not a count: ${amount}`);
  return amount;
}

function deliveryOf(stats: StatsRecord["stats"]) {
  return {
    impressions: wholeCount(stats.Displays, "Displays"),
    clicks: wholeCount(stats.Clicks, "Clicks"),
    spend: exactAmount(stats.AdvertiserCost, "AdvertiserCost"),
  };
}

/** Each conversion a day has, with its count and value; one with neither is left out. */
function actionsOf(stats: StatsRecord["stats"]) {
  const out: { actionType: string; conversions: string; conversionsValue: string }[] = [];
  for (const [actionType, metric] of Object.entries(ACTION_METRICS)) {
    const conversions = decimalCount(stats[metric.count], metric.count);
    const conversionsValue = exactAmount(stats[metric.value], metric.value);
    if (isZeroDecimal(conversions) && isZeroDecimal(conversionsValue)) continue;
    out.push({ actionType, conversions, conversionsValue });
  }
  return out;
}

const campaignName = (r: StatsRecord) => r.campaignName ?? `Criteo campaign ${r.campaignId}`;

export function toCampaignReportRow(record: StatsRecord, rowCurrency: string): CampaignReportRow {
  return campaignReportRow.parse({
    date: record.date,
    campaignId: record.campaignId,
    campaignName: campaignName(record),
    ...deliveryOf(record.stats),
    currency: rowCurrency,
  });
}

export function toCampaignActionsRows(
  record: StatsRecord,
  rowCurrency: string,
): CampaignActionsRow[] {
  return actionsOf(record.stats).map((a) =>
    campaignActionsRow.parse({
      date: record.date,
      campaignId: record.campaignId,
      ...a,
      currency: rowCurrency,
    }),
  );
}

export function toAdGroupReportRow(record: StatsRecord, rowCurrency: string): AdGroupReportRow {
  return adGroupReportRow.parse({
    date: record.date,
    campaignId: record.campaignId,
    adGroupId: record.adSetId,
    adGroupName: record.adSetName ?? `Criteo ad set ${record.adSetId}`,
    ...deliveryOf(record.stats),
    currency: rowCurrency,
  });
}

export function toAdGroupActionsRows(
  record: StatsRecord,
  rowCurrency: string,
): AdGroupActionsRow[] {
  return actionsOf(record.stats).map((a) =>
    adGroupActionsRow.parse({
      date: record.date,
      campaignId: record.campaignId,
      adGroupId: record.adSetId,
      ...a,
      currency: rowCurrency,
    }),
  );
}
