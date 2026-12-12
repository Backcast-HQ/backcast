// Turns adAnalytics elements into stream rows. Counts come as JSON numbers and must be whole;
// money comes as a decimal string ("19.91833") and stays one, never passing through a float.

import { decimalString } from "@backcast/connectors-sdk";
import { z } from "zod";
import { urnId } from "./client.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();

/**
 * The adAnalytics fields the campaign stream asks for, by the row field each fills. Ratios
 * LinkedIn could compute (CTR, CPC, CPM) are left out, as are reach (`approximateMemberReach`),
 * which isn't additive across days: Backcast derives ratios from the counts.
 */
export const REPORT_FIELDS = {
  spend: "costInLocalCurrency",
  impressions: "impressions",
  /** Chargeable clicks: Campaign Manager's "Clicks". */
  clicks: "clicks",
  /** Clicks through to the advertiser's site, what GA4 sessions compare against. */
  landingPageClicks: "landingPageClicks",
  likes: "likes",
  comments: "comments",
  shares: "shares",
  follows: "follows",
  videoViews: "videoViews",
  /** Campaign Manager's "Engagements": clicks, reactions, comments, shares and follows. */
  engagements: "totalEngagements",
  /** Plays to 25%, 50%, 75% and the end (ADR 0035). */
  videoP25: "videoFirstQuartileCompletions",
  videoP50: "videoMidpointCompletions",
  videoP75: "videoThirdQuartileCompletions",
  videoP100: "videoCompletions",
} as const;

/**
 * The conversion counts the actions stream reads, each with its value where LinkedIn has one.
 *
 * - `external_website_conversions`: every Insight Tag conversion the campaign tracks, summed
 *   across their kinds (a purchase, a sign-up, a download). Its value is
 *   `conversionValueInLocalCurrency`.
 * - `one_click_leads`: Lead Gen Form submissions, which happen on LinkedIn, not the site.
 */
export const ACTION_FIELDS: Readonly<Record<string, { count: string; value?: string }>> = {
  external_website_conversions: {
    count: "externalWebsiteConversions",
    value: "conversionValueInLocalCurrency",
  },
  one_click_leads: { count: "oneClickLeads" },
};

export const campaignReportRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** Empty when the campaign isn't in the account's campaign list. */
  campaignName: z.string(),
  /** BRAND_AWARENESS, WEBSITE_VISIT, LEAD_GENERATION and so on. */
  objective: z.string().optional(),
  /** The campaign group's name, LinkedIn's level above the campaign. */
  campaignGroup: z.string().optional(),
  impressions: count,
  clicks: count,
  landingPageClicks: count,
  spend: decimalString,
  currency,
  likes: count,
  comments: count,
  shares: count,
  follows: count,
  videoViews: count,
  engagements: count,
  videoP25: count,
  videoP50: count,
  videoP75: count,
  videoP100: count,
});
export type CampaignReportRow = z.infer<typeof campaignReportRow>;

export const campaignActionsRow = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});
export type CampaignActionsRow = z.infer<typeof campaignActionsRow>;

const restliDate = z.object({
  year: z.int().min(2000),
  month: z.int().min(1).max(12),
  day: z.int().min(1).max(31),
});

export const analyticsElement = z
  .object({
    /** [`urn:li:sponsoredCampaign:<id>`] for the CAMPAIGN pivot. */
    pivotValues: z.array(z.string()).min(1),
    /** One day for DAILY granularity: start and end are the same day, in UTC. */
    dateRange: z.object({ start: restliDate }),
  })
  .catchall(z.unknown());
export type AnalyticsElement = z.infer<typeof analyticsElement>;

/** What the connector knows of a campaign beyond its id. */
export interface CampaignInfo {
  name: string;
  objective?: string;
  group?: string;
  /** STANDARD_UPDATE, SINGLE_VIDEO, CAROUSEL, TEXT_AD and so on: its creatives' format. */
  format?: string;
}

export const pad = (n: number) => String(n).padStart(2, "0");

function keyOf(element: AnalyticsElement): { date: string; campaignId: string } {
  const { year, month, day } = element.dateRange.start;
  const campaignId = urnId(element.pivotValues[0]);
  if (!campaignId) throw new Error(`LinkedIn pivot is not a campaign URN`);
  return { date: `${year}-${pad(month)}-${pad(day)}`, campaignId };
}

export function amount(value: unknown, field: string): string {
  if (value === undefined || value === null) return "0";
  const text = typeof value === "number" ? String(value) : value;
  const parsed = decimalString.safeParse(text);
  if (!parsed.success) throw new Error(`LinkedIn ${field} is not a decimal: ${String(text)}`);
  return parsed.data;
}

export function wholeCount(value: unknown, field: string): number {
  if (value === undefined || value === null) return 0;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`LinkedIn ${field} is not a count: ${String(value)}`);
  }
  return value;
}

export function toCampaignReportRow(
  raw: unknown,
  campaigns: ReadonlyMap<string, CampaignInfo>,
  rowCurrency: string,
): CampaignReportRow {
  const element = analyticsElement.parse(raw);
  const { date, campaignId } = keyOf(element);
  const info = campaigns.get(campaignId);
  const counts = {
    impressions: 0,
    clicks: 0,
    landingPageClicks: 0,
    likes: 0,
    comments: 0,
    shares: 0,
    follows: 0,
    videoViews: 0,
    engagements: 0,
    videoP25: 0,
    videoP50: 0,
    videoP75: 0,
    videoP100: 0,
  };
  for (const key of Object.keys(counts) as (keyof typeof counts)[]) {
    counts[key] = wholeCount(element[REPORT_FIELDS[key]], REPORT_FIELDS[key]);
  }
  return campaignReportRow.parse({
    date,
    campaignId,
    campaignName: info?.name ?? "",
    ...(info?.objective ? { objective: info.objective } : {}),
    ...(info?.group ? { campaignGroup: info.group } : {}),
    ...counts,
    spend: amount(element[REPORT_FIELDS.spend], REPORT_FIELDS.spend),
    currency: rowCurrency,
  });
}

/**
 * One row per conversion type a campaign-day has. A type with neither a count nor a value is left
 * out: no row is no conversions, as every ad platform's actions stream does.
 */
export function toCampaignActionsRows(raw: unknown, rowCurrency: string): CampaignActionsRow[] {
  const element = analyticsElement.parse(raw);
  const { date, campaignId } = keyOf(element);
  const rows: CampaignActionsRow[] = [];
  for (const [actionType, fields] of Object.entries(ACTION_FIELDS)) {
    const conversions = String(wholeCount(element[fields.count], fields.count));
    const value = fields.value ? amount(element[fields.value], fields.value) : "0";
    if (Number(conversions) === 0 && Number(value) === 0) continue;
    rows.push(
      campaignActionsRow.parse({
        date,
        campaignId,
        actionType,
        conversions,
        conversionsValue: value,
        currency: rowCurrency,
      }),
    );
  }
  return rows;
}
