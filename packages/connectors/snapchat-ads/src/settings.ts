// Campaign changes for Snapchat (ADR 0053): the Marketing API has no change history the connector
// can read, so each campaign's status, and each ad squad's status, daily budget and bid strategy,
// are read every few hours as today's settings (live entities only), and Backcast compares a day's
// with the day before's ("changed on or before"). A campaign's `daily_budget_micro` is a spend cap
// over its ad squads, not a budget, so campaigns keep no budget.
import { microsToDecimal } from "@backcast/connectors-sdk";
import { z } from "zod";

/** settings_snapshot: a campaign's or ad squad's settings as read today, keyed [level, objectId]. */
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

const micros = z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)]).nullish();
const campaign = z.object({ id: z.string().min(1), status: z.string().nullish() });
const adSquad = z.object({
  id: z.string().min(1),
  campaign_id: z.string().min(1),
  status: z.string().nullish(),
  /** An ad squad has a daily or a lifetime budget (`lifetime_budget_micro`), not both. */
  daily_budget_micro: micros,
  bid_strategy: z.string().nullish(),
});

/** An amount in micro-units of the account's currency as an exact decimal; null for none or 0. */
function amount(value: number | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value);
  return /^0+$/.test(text) ? null : microsToDecimal(text);
}

/** A campaign as today's settings row: its status only. */
export function toCampaignSettings(raw: unknown, day: string): SettingsRow | null {
  const parsed = campaign.safeParse(raw);
  if (!parsed.success) return null;
  const c = parsed.data;
  return {
    date: day,
    level: "campaign",
    objectId: c.id,
    campaignId: c.id,
    status: c.status || null,
    dailyBudget: null,
    currency: null,
    bidStrategy: null,
  };
}

/** An ad squad as today's settings row, with its daily budget and bid strategy. */
export function toAdSquadSettings(raw: unknown, day: string, currency: string): SettingsRow | null {
  const parsed = adSquad.safeParse(raw);
  if (!parsed.success) return null;
  const s = parsed.data;
  const budget = amount(s.daily_budget_micro);
  return {
    date: day,
    level: "ad_group",
    objectId: s.id,
    campaignId: s.campaign_id,
    status: s.status || null,
    dailyBudget: budget,
    currency: budget === null ? null : currency,
    bidStrategy: s.bid_strategy || null,
  };
}
