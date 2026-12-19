// Campaign changes for TikTok (ADR 0053): the Business API has no change log the connector can read,
// so each campaign's and ad group's status, daily budget and bid type are read every few hours as
// today's settings, and Backcast compares a day's with the day before's ("changed on or before").
import { z } from "zod";
import { attribute } from "./rows.ts";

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

export const CAMPAIGN_SETTINGS_FIELDS = [
  "campaign_id",
  "operation_status",
  "budget",
  "budget_mode",
];
export const AD_GROUP_SETTINGS_FIELDS = [
  "adgroup_id",
  "campaign_id",
  "operation_status",
  "budget",
  "budget_mode",
  "bid_type",
];

/** A budget is a daily one only in BUDGET_MODE_DAY; a lifetime or no budget is no daily budget. */
function dailyBudget(raw: Record<string, unknown>): string | null {
  if (
    raw.budget_mode !== "BUDGET_MODE_DAY" &&
    raw.budget_mode !== "BUDGET_MODE_DYNAMIC_DAILY_BUDGET"
  )
    return null;
  const text = attribute(raw.budget);
  if (text === null || !/^\d+(\.\d+)?$/.test(text)) return null;
  const exact = text.includes(".") ? text.replace(/\.?0+$/, "") : text;
  return /^0*(\.0*)?$/.test(exact) ? null : exact;
}

/** A campaign or ad group from campaign/get or adgroup/get as today's settings row. */
export function toSettingsRow(
  raw: unknown,
  level: SettingsRow["level"],
  day: string,
  currency: string,
): SettingsRow | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const objectId = attribute(level === "campaign" ? r.campaign_id : r.adgroup_id);
  const campaignId = attribute(r.campaign_id);
  if (!objectId || !campaignId || !/^\d+$/.test(objectId)) return null;
  const budget = dailyBudget(r);
  return {
    date: day,
    level,
    objectId,
    campaignId,
    status: attribute(r.operation_status),
    dailyBudget: budget,
    currency: budget === null ? null : currency,
    bidStrategy: level === "ad_group" ? attribute(r.bid_type) : null,
  };
}
