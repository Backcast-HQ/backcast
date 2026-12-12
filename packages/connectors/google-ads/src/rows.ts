// Turns Google Ads result rows into stream rows. int64 fields arrive as JSON strings, doubles as
// JSON numbers, and a field at its default is left out, so every reader has a default.

import { z } from "zod";
import { decimalString } from "@backcast/connectors-sdk";
import { readField } from "./gaql.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();

export const campaignRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  campaignName: z.string(),
  campaignStatus: z.string().optional(),
  channelType: z.string().optional(),
  impressions: count,
  clicks: count,
  /** metrics.cost_micros as a whole-number string; the warehouse moves the point exactly. */
  costMicros: z.string().regex(/^\d+$/),
  /** Primary conversion actions only, fractional (data-driven attribution splits them). */
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});
export type CampaignRow = z.infer<typeof campaignRow>;

export const conversionActionRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** The action's resource name, customers/<id>/conversionActions/<id>. */
  conversionActionId: z.string().min(1),
  conversionActionName: z.string(),
  conversionActionCategory: z.string().regex(/^[A-Z][A-Z_]{0,60}$/),
  /** metrics.all_conversions and its value: primary and secondary actions. */
  conversions: decimalString,
  conversionsValue: decimalString,
  /**
   * metrics.conversions and its value for this action: zero for a secondary action, so these sum
   * to the campaign's own conversions. Landed in raw now so the warehouse can replay them once
   * it has a column for them.
   */
  primaryConversions: decimalString,
  primaryConversionsValue: decimalString,
  currency,
});
export type ConversionActionRow = z.infer<typeof conversionActionRow>;

export function text(row: unknown, field: string): string {
  const value = readField(row, field);
  if (value === undefined || value === null) return "";
  if (typeof value === "string" || typeof value === "number") return String(value);
  throw new Error(`Google Ads field ${field} is not a scalar`);
}

/** An int64 count: a whole-number string, or absent for zero. */
export function countOf(row: unknown, field: string): number {
  const value = text(row, field) || "0";
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`Google Ads field ${field} is not a count: ${value}`);
  }
  return Number(value);
}

/** An int64 micros amount, kept as its digits so it never passes through a float. */
export function microsOf(row: unknown, field: string): string {
  const value = text(row, field) || "0";
  if (!/^\d+$/.test(value)) throw new Error(`Google Ads field ${field} is not micros: ${value}`);
  return value.replace(/^0+(?=\d)/, "");
}

/**
 * A double (conversions, conversion value) as a decimal string. Google computes these as doubles,
 * so the JSON number is already the exact value; this writes its shortest form without an
 * exponent, and never rounds through arithmetic.
 */
export function doubleOf(row: unknown, field: string): string {
  const value = readField(row, field);
  if (value === undefined || value === null) return "0";
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) throw new Error(`Google Ads field ${field} is not a number`);
  return toDecimal(n);
}

export function toDecimal(n: number): string {
  const shortest = String(n);
  if (!/e/i.test(shortest)) return shortest;
  // Only tiny or huge values print with an exponent. A huge double is a whole number; for a tiny
  // one, twelve places is beyond the warehouse's six.
  if (Math.abs(n) >= 1e21) return BigInt(n).toString();
  const fixed = n.toFixed(12).replace(/\.?0+$/, "");
  return fixed === "-0" ? "0" : fixed;
}

export function toCampaignRow(result: unknown): CampaignRow {
  const status = text(result, "campaign.status");
  const channel = text(result, "campaign.advertising_channel_type");
  return campaignRow.parse({
    date: text(result, "segments.date"),
    campaignId: text(result, "campaign.id"),
    campaignName: text(result, "campaign.name"),
    ...(status ? { campaignStatus: status } : {}),
    ...(channel ? { channelType: channel } : {}),
    impressions: countOf(result, "metrics.impressions"),
    clicks: countOf(result, "metrics.clicks"),
    costMicros: microsOf(result, "metrics.cost_micros"),
    conversions: doubleOf(result, "metrics.conversions"),
    conversionsValue: doubleOf(result, "metrics.conversions_value"),
    currency: text(result, "customer.currency_code"),
  });
}

export function toConversionActionRow(result: unknown): ConversionActionRow {
  return conversionActionRow.parse({
    date: text(result, "segments.date"),
    campaignId: text(result, "campaign.id"),
    conversionActionId: text(result, "segments.conversion_action"),
    conversionActionName: text(result, "segments.conversion_action_name"),
    // Google's own ConversionActionCategory name, kept verbatim: what counts as a lead is decided
    // when reading, and a flattened category couldn't be recovered later.
    conversionActionCategory: text(result, "segments.conversion_action_category") || "DEFAULT",
    conversions: doubleOf(result, "metrics.all_conversions"),
    conversionsValue: doubleOf(result, "metrics.all_conversions_value"),
    primaryConversions: doubleOf(result, "metrics.conversions"),
    primaryConversionsValue: doubleOf(result, "metrics.conversions_value"),
    currency: text(result, "customer.currency_code"),
  });
}
