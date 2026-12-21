// Campaign changes for Reddit (ADR 0053): Ads API v3 has no change history the connector can read,
// so each campaign's and ad group's configured status and daily budget, and each ad group's bid
// strategy, are read every few hours as today's settings, and Backcast compares a day's with the
// day before's ("changed on or before"). A budget is a daily one only with `goal_type`
// DAILY_SPEND; a campaign has one only under campaign budget optimization.
import { microsToDecimal } from "@backcast/connectors-sdk";
import { z } from "zod";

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

const id = z.coerce.string().min(1);
const micros = z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)]).nullish();
const budgeted = z.object({
  id,
  configured_status: z.string().nullish(),
  goal_type: z.string().nullish(),
  goal_value: micros,
});
const adGroup = budgeted.extend({ campaign_id: id, bid_strategy: z.string().nullish() });

/** A goal in micro-units of the account's currency as a daily budget; null unless DAILY_SPEND. */
function dailyBudget(
  goalType: string | null | undefined,
  value: number | string | null | undefined,
) {
  if (goalType !== "DAILY_SPEND" || value === null || value === undefined) return null;
  const text = String(value);
  return /^0+$/.test(text) ? null : microsToDecimal(text);
}

/** A campaign from /campaigns as today's settings row. */
export function toCampaignSettings(
  raw: unknown,
  day: string,
  currency: string,
): SettingsRow | null {
  const parsed = budgeted.safeParse(raw);
  if (!parsed.success) return null;
  const c = parsed.data;
  const budget = dailyBudget(c.goal_type, c.goal_value);
  return {
    date: day,
    level: "campaign",
    objectId: c.id,
    campaignId: c.id,
    status: c.configured_status || null,
    dailyBudget: budget,
    currency: budget === null ? null : currency,
    bidStrategy: null,
  };
}

/** An ad group from /ad_groups as today's settings row, with its bid strategy. */
export function toAdGroupSettings(raw: unknown, day: string, currency: string): SettingsRow | null {
  const parsed = adGroup.safeParse(raw);
  if (!parsed.success) return null;
  const g = parsed.data;
  const budget = dailyBudget(g.goal_type, g.goal_value);
  return {
    date: day,
    level: "ad_group",
    objectId: g.id,
    campaignId: g.campaign_id,
    status: g.configured_status || null,
    dailyBudget: budget,
    currency: budget === null ? null : currency,
    bidStrategy: g.bid_strategy || null,
  };
}
