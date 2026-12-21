// Campaign changes for LinkedIn (ADR 0053): the Marketing API has no change history the connector
// can read, so each campaign's status and daily budget are read every few hours as today's
// settings, and Backcast compares a day's with the day before's ("changed on or before"). LinkedIn
// has no ad group level (a campaign holds its creatives), so there are only campaign rows, and no
// bid type: the snapshot keeps an ad group's bid type only where the platform has ad groups.
import { z } from "zod";

/** settings_snapshot: a campaign's settings as read today, keyed [level, objectId]. */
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

const money = z.object({
  amount: z.union([z.string(), z.number()]).optional(),
  currencyCode: z.string().optional(),
});
const campaignSettings = z.object({
  id: z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative()]).transform(String),
  status: z.string().optional(),
  /** A daily budget; a campaign with only a total budget (`totalBudget`) has none. */
  dailyBudget: money.nullish(),
});

/** A Money amount as an exact decimal; null for none or 0. */
export function budgetAmount(value: unknown): string | null {
  const text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string" || !/^\d+(\.\d+)?$/.test(text)) return null;
  const exact = text.includes(".") ? text.replace(/\.?0+$/, "") : text;
  const trimmed = exact.replace(/^0+(?=\d)/, "");
  return /^0+$/.test(trimmed) ? null : trimmed;
}

/**
 * A campaign from the adCampaigns search as today's settings row, its budget in the currency the
 * budget names (the account's), else the account's; null for one without an id.
 */
export function toSettingsRow(raw: unknown, day: string, currency: string): SettingsRow | null {
  const parsed = campaignSettings.safeParse(raw);
  if (!parsed.success) return null;
  const c = parsed.data;
  const budget = budgetAmount(c.dailyBudget?.amount);
  const code = c.dailyBudget?.currencyCode;
  return {
    date: day,
    level: "campaign",
    objectId: c.id,
    campaignId: c.id,
    status: c.status || null,
    dailyBudget: budget,
    currency: budget === null ? null : code && /^[A-Z]{3}$/.test(code) ? code : currency,
    bidStrategy: null,
  };
}
