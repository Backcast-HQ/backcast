// Campaign changes for Microsoft Advertising (ADR 0053): it has no change history the connector can
// read (the Bulk service's history isn't a change log), so each campaign's status and daily budget,
// and each ad group's status and bidding scheme, are read every few hours from Campaign Management
// (GetCampaignsByAccountId, GetAdGroupsByCampaignId), and Backcast compares a day's with the day
// before's ("changed on or before").
import { z } from "zod";
import { type CallContext, longId, postJson } from "./client.ts";
import { CAMPAIGN_API } from "./goals.ts";
import type { ReportAccount } from "./report.ts";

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

/**
 * Every campaign type, which GetCampaignsByAccountId requires. A flags value, sent comma-separated
 * as the REST service writes flags.
 */
export const CAMPAIGN_TYPES =
  "Search, Shopping, DynamicSearchAds, Audience, Hotel, PerformanceMax, App";

/** Microsoft's two daily budget types; there is no other kind of campaign budget. */
const DAILY_BUDGET_TYPES = new Set(["DailyBudgetStandard", "DailyBudgetAccelerated"]);

const campaign = z.object({
  Id: longId,
  Status: z.string().nullish(),
  CampaignType: z.string().nullish(),
  BudgetType: z.string().nullish(),
  DailyBudget: z.union([z.number(), z.string()]).nullish(),
});
const adGroup = z.object({
  Id: longId,
  Status: z.string().nullish(),
  BiddingScheme: z.object({ Type: z.string().nullish() }).nullish(),
});
const campaigns = z.object({ Campaigns: z.array(z.unknown().nullable()).nullish() });
const adGroups = z.object({ AdGroups: z.array(z.unknown().nullable()).nullish() });

/** A budget amount (a JSON number or string) as an exact decimal; null for none or 0. */
export function budgetAmount(value: unknown): string | null {
  const text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string" || !/^\d+(\.\d+)?$/.test(text)) return null;
  const exact = text.includes(".") ? text.replace(/\.?0+$/, "") : text;
  const trimmed = exact.replace(/^0+(?=\d)/, "");
  return /^0+$/.test(trimmed) ? null : trimmed;
}

/** A campaign from GetCampaignsByAccountId as today's settings row; null for one without an id. */
export function toCampaignSettings(
  raw: unknown,
  day: string,
  currency: string,
): SettingsRow | null {
  const parsed = campaign.safeParse(raw);
  if (!parsed.success) return null;
  const c = parsed.data;
  const budget = DAILY_BUDGET_TYPES.has(c.BudgetType ?? "") ? budgetAmount(c.DailyBudget) : null;
  return {
    date: day,
    level: "campaign",
    objectId: c.Id,
    campaignId: c.Id,
    status: c.Status || null,
    dailyBudget: budget,
    currency: budget === null ? null : currency,
    bidStrategy: null,
  };
}

/** An ad group from GetAdGroupsByCampaignId as today's settings row: no budget of its own. */
export function toAdGroupSettings(
  raw: unknown,
  campaignId: string,
  day: string,
): SettingsRow | null {
  const parsed = adGroup.safeParse(raw);
  if (!parsed.success) return null;
  const g = parsed.data;
  return {
    date: day,
    level: "ad_group",
    objectId: g.Id,
    campaignId,
    status: g.Status || null,
    dailyBudget: null,
    currency: null,
    bidStrategy: g.BiddingScheme?.Type || null,
  };
}

/**
 * Today's settings of every campaign in the account, and of the ad groups of each campaign that has
 * them: one call per campaign, as Microsoft lists ad groups only by campaign. Performance Max
 * campaigns have asset groups, not ad groups, and are skipped there.
 */
export async function readSettings(
  ctx: CallContext,
  account: ReportAccount,
  day: string,
  currency: string,
): Promise<{ rows: SettingsRow[]; campaigns: number; groups: number }> {
  const listed = campaigns.parse(
    await postJson(
      ctx,
      `${CAMPAIGN_API}/Campaigns/QueryByAccountId`,
      { AccountId: account.accountId, CampaignType: CAMPAIGN_TYPES, ReturnAdditionalFields: null },
      account,
    ),
  );
  const rows: SettingsRow[] = [];
  let groups = 0;
  for (const raw of listed.Campaigns ?? []) {
    const row = toCampaignSettings(raw, day, currency);
    if (!row) continue;
    rows.push(row);
    if ((raw as { CampaignType?: unknown }).CampaignType === "PerformanceMax") continue;
    const found = adGroups.parse(
      await postJson(
        ctx,
        `${CAMPAIGN_API}/AdGroups/QueryByCampaignId`,
        { CampaignId: row.objectId, ReturnAdditionalFields: null },
        account,
      ),
    );
    for (const g of found.AdGroups ?? []) {
      const group = toAdGroupSettings(g, row.objectId, day);
      if (group) {
        rows.push(group);
        groups++;
      }
    }
  }
  return { rows, campaigns: listed.Campaigns?.length ?? 0, groups };
}
