// Campaign changes for Amazon Ads (ADR 0053): the Ads API has no change history the connector reads,
// so each Sponsored Products campaign's state and daily budget, and each ad group's state, are read
// every few hours from the v3 list operations (sp/campaigns/list, sp/adGroups/list) as today's
// settings, and Backcast compares a day's with the day before's ("changed on or before"). An ad
// group has a default bid (an amount) but no bid type of its own: its bidding is the campaign's.
import { z } from "zod";
import { adsHeaders, adsJson, type CallContext } from "./client.ts";
import type { ReportTarget } from "./reports.ts";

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

/** The states read: archived campaigns and ad groups can't serve again, and pile up. */
export const SETTINGS_STATES = ["ENABLED", "PAUSED"] as const;
/** Ids and budgets come as bare numbers: read as text, so none is rounded. */
const EXACT = ["campaignId", "adGroupId", "budget"] as const;
const CAMPAIGN_TYPE = "application/vnd.spCampaign.v3+json";
const AD_GROUP_TYPE = "application/vnd.spAdGroup.v3+json";

const id = z.string().regex(/^\d+$/);
const campaign = z.object({
  campaignId: id,
  state: z.string().nullish(),
  budget: z.object({ budget: z.string().nullish(), budgetType: z.string().nullish() }).nullish(),
});
const adGroup = z.object({ adGroupId: id, campaignId: id, state: z.string().nullish() });

/** A budget amount (kept as text) as an exact decimal; null for none or 0. */
export function budgetAmount(value: string | null | undefined): string | null {
  if (!value || !/^\d+(\.\d+)?$/.test(value)) return null;
  const exact = value.includes(".") ? value.replace(/\.?0+$/, "") : value;
  const trimmed = exact.replace(/^0+(?=\d)/, "");
  return /^0+$/.test(trimmed) ? null : trimmed;
}

/** A campaign from sp/campaigns/list as today's settings row: a budget only when it's DAILY. */
export function toCampaignSettings(
  raw: unknown,
  day: string,
  currency: string,
): SettingsRow | null {
  const parsed = campaign.safeParse(raw);
  if (!parsed.success) return null;
  const c = parsed.data;
  const budget = c.budget?.budgetType === "DAILY" ? budgetAmount(c.budget.budget) : null;
  return {
    date: day,
    level: "campaign",
    objectId: c.campaignId,
    campaignId: c.campaignId,
    status: c.state || null,
    dailyBudget: budget,
    currency: budget === null ? null : currency,
    bidStrategy: null,
  };
}

/** An ad group from sp/adGroups/list as today's settings row: its state only. */
export function toAdGroupSettings(raw: unknown, day: string): SettingsRow | null {
  const parsed = adGroup.safeParse(raw);
  if (!parsed.success) return null;
  const g = parsed.data;
  return {
    date: day,
    level: "ad_group",
    objectId: g.adGroupId,
    campaignId: g.campaignId,
    status: g.state || null,
    dailyBudget: null,
    currency: null,
    bidStrategy: null,
  };
}

/** Every item of a v3 list operation, following `nextToken`. */
async function list(
  ctx: CallContext,
  target: ReportTarget,
  path: string,
  type: string,
  key: string,
): Promise<unknown[]> {
  const page = z.object({
    [key]: z.array(z.unknown()).default([]),
    nextToken: z.string().nullish(),
  });
  const out: unknown[] = [];
  let next: string | undefined;
  do {
    const { body } = await adsJson(
      ctx,
      new Request(`${target.api}${path}`, {
        method: "POST",
        headers: { ...adsHeaders(ctx, target.profileId), "Content-Type": type, Accept: type },
        body: JSON.stringify({
          stateFilter: { include: SETTINGS_STATES },
          maxResults: 1000,
          ...(next ? { nextToken: next } : {}),
        }),
        signal: ctx.signal,
      }),
      EXACT,
    );
    const data = page.parse(body) as Record<string, unknown> & { nextToken?: string | null };
    out.push(...(data[key] as unknown[]));
    next = data.nextToken || undefined;
  } while (next);
  return out;
}

/** Today's settings of the profile's enabled and paused campaigns and ad groups. */
export async function readSettings(
  ctx: CallContext,
  target: ReportTarget,
  day: string,
  currency: string,
): Promise<{ rows: SettingsRow[]; campaigns: number; groups: number }> {
  const campaigns = await list(ctx, target, "/sp/campaigns/list", CAMPAIGN_TYPE, "campaigns");
  const groups = await list(ctx, target, "/sp/adGroups/list", AD_GROUP_TYPE, "adGroups");
  const rows = [
    ...campaigns.map((c) => toCampaignSettings(c, day, currency)),
    ...groups.map((g) => toAdGroupSettings(g, day)),
  ].filter((r) => r !== null);
  return { rows, campaigns: campaigns.length, groups: groups.length };
}
