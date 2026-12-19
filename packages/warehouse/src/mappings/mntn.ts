// MNTN streams into wh (ADR 0002), into the same ad tables as Google, Meta and Choozle. Field names
// follow the connector's rows: campaign-days in the advertiser's zone and currency. Clicks are
// null when the advertiser isn't offered them, never 0 (ADR 0051); a 0 MNTN reports stays 0.
// Conversions are First Touch, MNTN's default, on the campaign rows as Google's are. Video depth
// is MNTN's VAST quartile counts. Verified visits and the Last Touch columns stay in raw: no
// catalog input reads them yet (ADR 0051, Decision 6).
import { decimalString } from "@backcast/connectors-sdk";
import { adCampaignDaily, adCampaigns } from "@backcast/db";
import { z } from "zod";
import { defineWhMapping } from "../wh.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();

/** campaign_performance_daily: one campaign per day, in the advertiser's zone, keyed [campaignId]. */
export const mntnCampaignPerformanceDaily = z.object({
  date: z.iso.date(),
  campaignId: z.string().min(1),
  /** Empty when MNTN sends none. */
  campaignName: z.string(),
  impressions: count,
  /** Null when the advertiser's column list doesn't offer clicks. */
  clicks: count.nullable(),
  /** Graph.Spend: what the advertiser is billed. */
  spend: decimalString,
  currency,
  conversions: decimalString.nullable(),
  conversionsValue: decimalString.nullable(),
  viewThroughConversions: count.nullable(),
  videoP25: count.nullable(),
  videoP50: count.nullable(),
  videoP75: count.nullable(),
  videoP100: count.nullable(),
});

const depth = (n: number | null) => (n === null ? null : String(n));

export const mntnCampaignPerformance = defineWhMapping({
  provider: "mntn",
  stream: "campaign_performance_daily",
  table: adCampaignDaily,
  payload: mntnCampaignPerformanceDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      campaignId: row.campaignId,
      sourceTz: ctx.sourceTz,
      currency: row.currency,
      impressions: row.impressions,
      clicks: row.clicks,
      spend: row.spend,
      conversions: row.conversions,
      conversionsValue: row.conversionsValue,
      viewThroughConversions: row.viewThroughConversions,
      videoP25: depth(row.videoP25),
      videoP50: depth(row.videoP50),
      videoP75: depth(row.videoP75),
      videoP100: depth(row.videoP100),
      runId: ctx.runId,
    },
  ],
  dimension: {
    table: adCampaigns,
    key: [adCampaigns.workspaceId, adCampaigns.connectionId, adCampaigns.campaignId],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        campaignId: row.campaignId,
        name: row.campaignName || `MNTN campaign ${row.campaignId}`,
        campaignType: null,
      },
    ],
  },
});
