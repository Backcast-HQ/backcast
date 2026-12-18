// Turns AdRoll campaign-days into stream rows. Amounts come in the advertisable's currency as
// AdRoll's `Decimal`s; each is kept as an exact decimal string, never a float. Counts must be
// whole; a metric a day leaves out is 0.

import { decimalString, isZeroDecimal } from "@backcast/connectors-sdk";
import { z } from "zod";
import type { Cell, DayRecord } from "./report.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();
const id = z.string().min(1);

export const DELIVERY_MEASURES = ["impressions", "clicks", "spend"] as const;

/**
 * The conversions the actions stream reads, each its own action, never added together: AdRoll's
 * conversions after a click and after a view, each with its revenue, in AdRoll's own attribution.
 * Click-through is the one classed as purchases.
 */
export const ACTION_METRICS: Readonly<Record<string, { count: string; value: string }>> = {
  click_through: { count: "clickThroughs", value: "clickRevenue" },
  view_through: { count: "viewThroughs", value: "viewRevenue" },
};

export const campaignReportRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  campaignName: z.string().min(1),
  impressions: count,
  clicks: count,
  spend: decimalString,
  currency,
});
export type CampaignReportRow = z.infer<typeof campaignReportRow>;

export const campaignActionsRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});
export type CampaignActionsRow = z.infer<typeof campaignActionsRow>;

/** A cell's digits, never an exponent: a number that needs one isn't an amount we can trust. */
function cellText(value: Cell, field: string): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (typeof value === "number" && (!Number.isFinite(value) || /e/i.test(text))) {
    throw new Error(`AdRoll ${field} is out of range: ${text}`);
  }
  return text === "" ? null : text;
}

/** A whole count (AdRoll's `Decimal` may write it as "12.0"), or 0 for a missing one. */
export function wholeCount(value: Cell, field: string): number {
  const text = cellText(value, field);
  if (text === null) return 0;
  const whole = text.replace(/\.0+$/, "");
  const n = Number(whole);
  if (!/^\d+$/.test(whole) || !Number.isSafeInteger(n)) {
    throw new Error(`AdRoll ${field} is not a count: ${text}`);
  }
  return n;
}

/** An amount as an exact decimal string, or "0" for a missing one. */
export function exactAmount(value: Cell, field: string): string {
  const text = cellText(value, field);
  if (text === null) return "0";
  const parsed = decimalString.safeParse(text);
  if (!parsed.success) throw new Error(`AdRoll ${field} is not an amount: ${text}`);
  return parsed.data;
}

/** A conversion count as an exact decimal string, never negative. */
export function decimalCount(value: Cell, field: string): string {
  const amount = exactAmount(value, field);
  if (amount.startsWith("-")) throw new Error(`AdRoll ${field} is not a count: ${amount}`);
  return amount;
}

export function toCampaignReportRow(
  record: DayRecord,
  campaignName: string | null | undefined,
  rowCurrency: string,
): CampaignReportRow {
  const m = record.metrics;
  return campaignReportRow.parse({
    date: record.date,
    campaignId: record.campaignId,
    campaignName: campaignName?.trim() || `AdRoll campaign ${record.campaignId}`,
    impressions: wholeCount(m.impressions, "impressions"),
    clicks: wholeCount(m.clicks, "clicks"),
    spend: exactAmount(m.cost, "cost"),
    currency: rowCurrency,
  });
}

/** Each conversion a day has, with its count and value; one with neither is left out. */
export function toCampaignActionsRows(
  record: DayRecord,
  rowCurrency: string,
): CampaignActionsRow[] {
  const out: CampaignActionsRow[] = [];
  for (const [actionType, metric] of Object.entries(ACTION_METRICS)) {
    const conversions = decimalCount(record.metrics[metric.count], metric.count);
    const conversionsValue = exactAmount(record.metrics[metric.value], metric.value);
    if (isZeroDecimal(conversions) && isZeroDecimal(conversionsValue)) continue;
    out.push(
      campaignActionsRow.parse({
        date: record.date,
        campaignId: record.campaignId,
        actionType,
        conversions,
        conversionsValue,
        currency: rowCurrency,
      }),
    );
  }
  return out;
}
