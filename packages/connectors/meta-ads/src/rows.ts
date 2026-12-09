// Turns Insights rows into stream rows. Insights sends every number as a string; counts must be
// whole, and spend and values stay exact decimal strings.

import { decimalString } from "@backcast/connectors-sdk";
import { z } from "zod";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();

export const campaignInsightsRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  campaignName: z.string(),
  objective: z.string().optional(),
  impressions: count,
  clicks: count,
  spend: decimalString,
  currency,
});
export type CampaignInsightsRow = z.infer<typeof campaignInsightsRow>;

export const campaignActionsRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});
export type CampaignActionsRow = z.infer<typeof campaignActionsRow>;

const actionStat = z.object({ action_type: z.string().min(1), value: z.string() });
const insight = z.object({
  date_start: z.string(),
  date_stop: z.string().optional(),
  campaign_id: z.string(),
  campaign_name: z.string().optional(),
  objective: z.string().optional(),
  impressions: z.string().optional(),
  clicks: z.string().optional(),
  spend: z.string().optional(),
  account_currency: z.string(),
  actions: z.array(actionStat).optional(),
  action_values: z.array(actionStat).optional(),
  conversions: z.array(actionStat).optional(),
  conversion_values: z.array(actionStat).optional(),
});

function parseInsight(record: unknown) {
  const row = insight.parse(record);
  // With time_increment=1 each row is one day; anything else would be a request bug.
  if (row.date_stop !== undefined && row.date_stop !== row.date_start) {
    throw new Error(`Meta insight spans ${row.date_start}..${row.date_stop}, not one day`);
  }
  return row;
}

function wholeCount(value: string | undefined, field: string): number {
  const text = value ?? "0";
  if (!/^\d+$/.test(text)) throw new Error(`Meta ${field} is not a count: ${text}`);
  return Number(text);
}

export function toCampaignInsightsRow(record: unknown): CampaignInsightsRow {
  const row = parseInsight(record);
  return campaignInsightsRow.parse({
    date: row.date_start,
    campaignId: row.campaign_id,
    campaignName: row.campaign_name ?? "",
    ...(row.objective ? { objective: row.objective } : {}),
    impressions: wholeCount(row.impressions, "impressions"),
    clicks: wholeCount(row.clicks, "clicks"),
    spend: row.spend ?? "0",
    currency: row.account_currency,
  });
}

/**
 * One row per action type a campaign-day reports, with its count and value. Every type is kept as
 * Meta names it: the warehouse decides which ones count as a purchase or a lead, because Meta
 * reports one conversion under several overlapping types and only one of them may be counted.
 *
 * Types come from `actions` and, for standard events only it carries (`schedule_total`,
 * `contact_total`), from `conversions`. The two arrays never share a type; if they ever do, the
 * `actions` entry is kept so nothing is counted twice.
 */
export function toCampaignActionsRows(record: unknown): CampaignActionsRow[] {
  const row = parseInsight(record);
  const byType = new Map<string, { conversions: string; conversionsValue: string }>();
  const fill = (
    counts: readonly z.infer<typeof actionStat>[],
    values: readonly z.infer<typeof actionStat>[],
    taken: ReadonlySet<string>,
  ) => {
    const seen = new Set<string>();
    for (const [stats, field] of [
      [counts, "conversions"],
      [values, "conversionsValue"],
    ] as const) {
      for (const stat of stats) {
        if (taken.has(stat.action_type)) continue;
        const key = `${field}\u0000${stat.action_type}`;
        if (seen.has(key)) throw new Error(`Meta reported ${stat.action_type} twice in one row`);
        seen.add(key);
        const entry = byType.get(stat.action_type) ?? { conversions: "0", conversionsValue: "0" };
        entry[field] = stat.value;
        byType.set(stat.action_type, entry);
      }
    }
  };
  fill(row.actions ?? [], row.action_values ?? [], new Set());
  fill(row.conversions ?? [], row.conversion_values ?? [], new Set(byType.keys()));
  return [...byType].map(([actionType, measures]) =>
    campaignActionsRow.parse({
      date: row.date_start,
      campaignId: row.campaign_id,
      actionType,
      ...measures,
      currency: row.account_currency,
    }),
  );
}
