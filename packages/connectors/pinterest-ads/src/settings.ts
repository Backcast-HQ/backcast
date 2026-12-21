// Campaign changes for Pinterest (ADR 0053): API v5 has no change history the connector can read,
// so each campaign's and ad group's status and daily budget, and each ad group's bid strategy, are
// read every few hours as today's settings (the active and paused ones, as Pinterest lists them by
// default), and Backcast compares a day's with the day before's ("changed on or before").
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

const id = z.string().regex(/^\d+$/);
const micros = z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)]).nullish();
const campaign = z.object({
  id,
  status: z.string().nullish(),
  is_campaign_budget_optimization: z.boolean().nullish(),
  daily_spend_cap: micros,
});
const adGroup = z.object({
  id,
  campaign_id: id,
  status: z.string().nullish(),
  budget_type: z.string().nullish(),
  budget_in_micro_currency: micros,
  bid_strategy_type: z.string().nullish(),
});

/** An amount in micro-units of the account's currency as an exact decimal; null for none or 0. */
function amount(value: number | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value);
  return /^0+$/.test(text) ? null : microsToDecimal(text);
}

/**
 * A campaign from /campaigns as today's settings row. Its `daily_spend_cap` is its daily budget only
 * under campaign budget optimization; otherwise it's a cap on its ad groups' budgets, not a budget.
 */
export function toCampaignSettings(
  raw: unknown,
  day: string,
  currency: string,
): SettingsRow | null {
  const parsed = campaign.safeParse(raw);
  if (!parsed.success) return null;
  const c = parsed.data;
  const budget = c.is_campaign_budget_optimization === true ? amount(c.daily_spend_cap) : null;
  return {
    date: day,
    level: "campaign",
    objectId: c.id,
    campaignId: c.id,
    status: c.status || null,
    dailyBudget: budget,
    currency: budget === null ? null : currency,
    bidStrategy: null,
  };
}

/** An ad group from /ad_groups as today's settings row: a budget only when it's a DAILY one. */
export function toAdGroupSettings(raw: unknown, day: string, currency: string): SettingsRow | null {
  const parsed = adGroup.safeParse(raw);
  if (!parsed.success) return null;
  const g = parsed.data;
  const budget = g.budget_type === "DAILY" ? amount(g.budget_in_micro_currency) : null;
  return {
    date: day,
    level: "ad_group",
    objectId: g.id,
    campaignId: g.campaign_id,
    status: g.status || null,
    dailyBudget: budget,
    currency: budget === null ? null : currency,
    bidStrategy: g.bid_strategy_type || null,
  };
}
