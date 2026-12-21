// Google's settings snapshot (ADR 0053), the fallback for a connection that can't read its change
// log: each campaign's status and daily budget (only a DAILY one), and each ad group's status, read
// every few hours as today's settings. Backcast compares a day's with the day before's ("changed on
// or before"), only while `change_events` says it was refused, so a connection never gets both.
// Ad groups have no budget or bid type of their own (both are the campaign's), so no bid type is
// kept: the snapshot keeps an ad group's bid type only where the platform has one.
import { microsToDecimal } from "@backcast/connectors-sdk";
import { z } from "zod";
import { readField } from "./gaql.ts";

/** settings_snapshot: a campaign's or ad group's settings as read today, keyed [level, objectId]. */
export const settingsRow = z.object({
  date: z.iso.date(),
  level: z.enum(["campaign", "ad_group"]),
  objectId: z.string().min(1),
  campaignId: z.string().min(1),
  status: z.string().min(1).max(100).nullable(),
  dailyBudget: z
    .string()
    .regex(/^\d+(\.\d+)?$/)
    .nullable(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  bidStrategy: z.string().min(1).max(100).nullable(),
});
export type SettingsRow = z.infer<typeof settingsRow>;

/** Every campaign, removed ones too (a removal is a status change), with its budget. */
export const CAMPAIGN_SETTINGS_QUERY =
  "SELECT campaign.id, campaign.status, campaign_budget.amount_micros, campaign_budget.period, " +
  "customer.currency_code FROM campaign";
/** Every ad group's status. */
export const AD_GROUP_SETTINGS_QUERY =
  "SELECT ad_group.id, campaign.id, ad_group.status FROM ad_group";

const text = (row: unknown, field: string): string | null => {
  const value = readField(row, field);
  return typeof value === "string" && value !== "" ? value : null;
};

/** A budget is a daily one only with period DAILY; a custom-period (total) budget is none. */
function dailyBudget(row: unknown): string | null {
  if (text(row, "campaign_budget.period") !== "DAILY") return null;
  const micros = text(row, "campaign_budget.amount_micros");
  if (micros === null || !/^\d+$/.test(micros) || /^0+$/.test(micros)) return null;
  return microsToDecimal(micros);
}

/** A campaign or ad_group search result as today's settings row; null without its ids. */
export function toSettingsRow(
  row: unknown,
  level: SettingsRow["level"],
  day: string,
): SettingsRow | null {
  const objectId = text(row, level === "campaign" ? "campaign.id" : "ad_group.id");
  const campaignId = text(row, "campaign.id");
  if (!objectId || !campaignId || !/^\d+$/.test(objectId)) return null;
  const currency = text(row, "customer.currency_code");
  // A budget without its currency can't be compared or converted: none.
  const budget =
    level === "campaign" && currency && /^[A-Z]{3}$/.test(currency) ? dailyBudget(row) : null;
  return {
    date: day,
    level,
    objectId,
    campaignId,
    status: text(row, `${level}.status`),
    dailyBudget: budget,
    currency: budget === null ? null : currency,
    bidStrategy: null,
  };
}
