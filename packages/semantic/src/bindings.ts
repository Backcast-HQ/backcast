/**
 * Bindings: which `wh` column feeds each catalog input (ADR 0009). An input binds to exactly one
 * totals table per provider and never to a re-cut summed with its totals (ADR 0002). Where an
 * input lists several bindings, their rows are disjoint and add up.
 */
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adDaily,
  adDetailActionDaily,
  adDeviceActionDaily,
  adDeviceDaily,
  adGroupDaily,
  adGroups,
  adKeywordDaily,
  adKeywords,
  ads,
  adSearchShareDaily,
  adSearchTermDaily,
  customDaily,
  crmContactDaily,
  crmDeals,
  emailCampaignDaily,
  emailFlowDaily,
  merchantPerformanceDaily,
  searchDeviceDaily,
  searchQueryDaily,
  shopifyOrders,
  shopifySales,
  webGeoDaily,
  webKeyEventDaily,
  webSessionsDaily,
} from "@backcast/db";
import { and, sql, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import type { ColumnDimension } from "@backcast/core";
import {
  baseInput,
  CUSTOM_METRIC_PREFIX,
  getMetric,
  inputsOf,
  isCustomMetricKey,
  METRICS,
  isRate,
  PAIRED,
  type RevenueBasis,
  type RevenueScope,
} from "./catalog.ts";

export interface Binding {
  table: PgTable;
  connectionId: PgColumn;
  /** The reporting day: the platform's own day, or Shopify's report_date. */
  date: PgColumn;
  /**
   * The platform campaign each row is for. Only a binding with one can be split or filtered by a
   * custom dimension (ADR 0014).
   */
  campaignId?: PgColumn;
  /** Set for amounts, which are converted to the brand's currency; absent for counts. */
  currency?: PgColumn;
  /** Summed per day. */
  measure: SQL;
  /**
   * Picks the rows the measure counts, from rows of the same table. A day the table has rows for
   * but none matching is 0, not missing: the source reported that day (ADR 0009).
   */
  filter?: SQL;
  /** Only these connections' rows, of the brand's in reports. Absent: all of them. */
  connectionIds?: readonly string[];
  /**
   * Picks the rows the binding reads at all: a day with none of them is no data. For a long table
   * holding many measures (custom data), where another measure's row says nothing of this one.
   */
  rows?: SQL;
  /**
   * The column each built-in dimension of its own family reads (ADR 0032): GA4's channel group,
   * source and medium, Search Console's device. A query by one the binding lacks can't split it.
   */
  columns?: Partial<Record<ColumnDimension, PgColumn | SQL>>;
  /**
   * Re-cuts of the same measure by more dimensions (ADR 0002, 0032), such as Search Console's
   * query table. When the binding lacks a dimension a query groups or filters by, the first re-cut
   * that has all of them is read instead, never with the totals. A re-cut is a whole binding: it
   * carries its own `filter` and `rows`, the same rows' worth as its totals binding.
   */
  recuts?: readonly Binding[];
  /**
   * Only the connections of these providers (ADR 0032), resolved when the query runs. A paired
   * part whose other input's bindings all name providers reads only theirs. On a re-cut (ADR
   * 0035), the platforms it covers: a connection of another is left out of the input when the
   * query reads the re-cut, with a warning naming its platform.
   */
  providers?: readonly string[];
  /** Fewer platforms for some of its dimensions: an ad's group isn't LinkedIn's (it has none). */
  dimensionProviders?: Partial<Record<ColumnDimension, readonly string[]>>;
}

/** The built-in dimensions a fact column holds. */
export const COLUMN_DIMENSIONS: ReadonlySet<string> = new Set<ColumnDimension>([
  "web.channel_group",
  "web.source",
  "web.medium",
  "search.query",
  "search.device",
  "geo.country",
  "geo.region",
  "ad.ad_group",
  "ad.ad",
  "ad.ad_type",
  "ad.landing_page",
  "ad.device",
  "ad.keyword",
  "ad.match_type",
  "ad.search_term",
  "ad.campaign_group",
]);

/**
 * The binding an input reads for a query by these dimensions (other than `platform`, which every
 * binding has): itself, or its re-cut, when it has every one; null when it can't be split.
 * `campaign_name` and custom dimensions need a campaign.
 */
export function bindingFor(b: Binding, dimensions: readonly string[]): Binding | null {
  const has = (x: Binding) =>
    dimensions.every((d) =>
      COLUMN_DIMENSIONS.has(d)
        ? x.columns?.[d as ColumnDimension] !== undefined
        : x.campaignId !== undefined,
    );
  if (has(b)) return b;
  return b.recuts?.find(has) ?? null;
}

/** The ad platforms, whose campaign facts the `ad.` re-cuts cut finer. */
export const AD_PROVIDERS: readonly string[] = [
  "google-ads",
  "meta-ads",
  "tiktok-ads",
  "linkedin-ads",
  "choozle",
];

/** LinkedIn's campaign group, read off the campaign (ADR 0035); other platforms have none. */
const campaignGroupOf = (t: { connectionId: PgColumn; campaignId: PgColumn }) =>
  sql`(select ${adCampaigns.campaignGroup} from ${adCampaigns} where ${adCampaigns.connectionId} = ${t.connectionId} and ${adCampaigns.campaignId} = ${t.campaignId})`;
const adGroupNameOf = (t: { connectionId: PgColumn; adGroupId: PgColumn }) =>
  sql`(select ${adGroups.name} from ${adGroups} where ${adGroups.connectionId} = ${t.connectionId} and ${adGroups.adGroupId} = ${t.adGroupId})`;
const adOf = (
  t: { connectionId: PgColumn; adId: PgColumn },
  column: "name" | "adType" | "finalUrl",
) =>
  sql`(select ${ads[column]} from ${ads} where ${ads.connectionId} = ${t.connectionId} and ${ads.adId} = ${t.adId})`;
const keywordOf = (
  t: { connectionId: PgColumn; adGroupId: PgColumn; criterionId: PgColumn },
  column: "text" | "matchType",
) =>
  sql`(select ${adKeywords[column]} from ${adKeywords} where ${adKeywords.connectionId} = ${t.connectionId} and ${adKeywords.adGroupId} = ${t.adGroupId} and ${adKeywords.criterionId} = ${t.criterionId})`;

/**
 * The `ad.` re-cuts of the campaign facts (ADR 0035), coarsest first, each with the dimensions it
 * answers and the platforms it covers. A dimension named by a names table (an ad group's or ad's
 * name, a keyword's text) groups by that name, so ids that share one are one row, as campaigns
 * of one name are. Search terms past Google's cap are folded into a row that is no term: left out.
 */
const AD_RECUTS = [
  {
    table: adGroupDaily,
    providers: ["google-ads", "meta-ads", "tiktok-ads", "choozle"],
    columns: { "ad.ad_group": adGroupNameOf(adGroupDaily) },
  },
  {
    table: adDaily,
    providers: ["google-ads", "meta-ads", "tiktok-ads", "linkedin-ads"],
    dimensionProviders: { "ad.ad_group": ["google-ads", "meta-ads", "tiktok-ads"] },
    columns: {
      "ad.ad_group": adGroupNameOf(adDaily),
      "ad.ad": adOf(adDaily, "name"),
      "ad.ad_type": adOf(adDaily, "adType"),
      "ad.landing_page": adOf(adDaily, "finalUrl"),
    },
  },
  {
    table: adDeviceDaily,
    providers: ["google-ads", "meta-ads"],
    columns: { "ad.device": adDeviceDaily.device },
  },
  {
    table: adKeywordDaily,
    providers: ["google-ads"],
    columns: {
      "ad.ad_group": adGroupNameOf(adKeywordDaily),
      "ad.keyword": keywordOf(adKeywordDaily, "text"),
      "ad.match_type": keywordOf(adKeywordDaily, "matchType"),
    },
  },
  {
    table: adSearchTermDaily,
    providers: ["google-ads"],
    columns: {
      "ad.ad_group": adGroupNameOf(adSearchTermDaily),
      "ad.search_term": adSearchTermDaily.searchTerm,
      "ad.match_type": adSearchTermDaily.matchType,
    },
    rows: sql`not ${adSearchTermDaily.folded}`,
  },
] as const;

type AdMeasure =
  | "impressions"
  | "clicks"
  | "spend"
  | "conversions"
  | "conversionsValue"
  | "videoViews"
  | "allConversions"
  | "allConversionsValue"
  | "videoViews2s"
  | "videoViews6s"
  | "videoThruplays"
  | "videoP25"
  | "videoP50"
  | "videoP75"
  | "videoP100";

/**
 * An ad input: the campaign facts, re-cut by the `ad.` dimensions where the re-cut has the
 * column. `reportedOnly` reads only rows that carry it (a count some platforms don't report).
 */
function adInput(
  measure: AdMeasure,
  opts: { currency?: boolean; reportedOnly?: boolean } = {},
): Binding[] {
  const bind = (
    t: typeof adCampaignDaily | (typeof AD_RECUTS)[number]["table"],
  ): Binding | null => {
    const column = (t as unknown as Record<string, PgColumn | undefined>)[measure];
    if (!column) return null;
    return {
      table: t,
      connectionId: t.connectionId,
      date: t.date,
      campaignId: t.campaignId,
      ...(opts.currency ? { currency: t.currency } : {}),
      measure: sql`${column}`,
      ...(opts.reportedOnly ? { rows: sql`${column} is not null` } : {}),
    };
  };
  const totals = bind(adCampaignDaily) as Binding;
  const recuts = AD_RECUTS.flatMap((r) => {
    const b = bind(r.table);
    if (!b) return [];
    const rows = "rows" in r ? and(b.rows, r.rows) : b.rows;
    return [
      {
        ...b,
        ...(rows ? { rows } : {}),
        providers: r.providers,
        ...("dimensionProviders" in r ? { dimensionProviders: r.dimensionProviders } : {}),
        columns: { ...r.columns, "ad.campaign_group": campaignGroupOf(r.table) },
      },
    ];
  });
  return [
    { ...totals, columns: { "ad.campaign_group": campaignGroupOf(adCampaignDaily) }, recuts },
  ];
}

const ads_ = { table: adCampaignDaily, connectionId: adCampaignDaily.connectionId };
const adDay = {
  ...ads_,
  date: adCampaignDaily.date,
  campaignId: adCampaignDaily.campaignId,
};
const web = {
  table: webSessionsDaily,
  connectionId: webSessionsDaily.connectionId,
  date: webSessionsDaily.date,
  columns: {
    "web.channel_group": webSessionsDaily.channelGroup,
    "web.source": webSessionsDaily.source,
    "web.medium": webSessionsDaily.medium,
  },
};
/**
 * GA4 sessions by place (ADR 0031): a re-cut of the web totals, read only for a query by
 * `geo.country` or `geo.region`, never with them. It keeps the channel group too, so sessions by
 * state can be narrowed to paid ones. The table carries every sessions measure, so a GA4 metric
 * bound to wh.web_sessions_daily later gets a re-cut here too, or it answers not_by_dimension.
 */
const webGeo = {
  table: webGeoDaily,
  connectionId: webGeoDaily.connectionId,
  date: webGeoDaily.date,
  columns: {
    "web.channel_group": webGeoDaily.channelGroup,
    "geo.country": webGeoDaily.countryCode,
    "geo.region": webGeoDaily.region,
  },
};
/**
 * A GA4 sessions measure: its totals, and the same measure by place as a re-cut. A revenue one
 * takes its currency on both.
 */
function webMeasure(
  key: "sessions" | "screenPageViews" | "engagedSessions" | "keyEvents" | "totalRevenue",
): Binding {
  const revenue = key === "totalRevenue";
  return {
    ...web,
    ...(revenue ? { currency: webSessionsDaily.currency } : {}),
    measure: sql`${webSessionsDaily[key]}`,
    recuts: [
      {
        ...webGeo,
        ...(revenue ? { currency: webGeoDaily.currency } : {}),
        measure: sql`${webGeoDaily[key]}`,
      },
    ],
  };
}
/**
 * Search Console: the device table for totals, and the query table, a capped re-cut, read only for
 * a query by `search.query`. Its folded tail past the cap is no query, so it's left out: a range's
 * queries add up to less than its total, as in Search Console's own report.
 */
const search = (column: "impressions" | "clicks" | "positionImpressions"): Binding => ({
  table: searchDeviceDaily,
  connectionId: searchDeviceDaily.connectionId,
  date: searchDeviceDaily.date,
  measure: sql`${searchDeviceDaily[column]}`,
  columns: { "search.device": searchDeviceDaily.device },
  recuts: [
    {
      table: searchQueryDaily,
      connectionId: searchQueryDaily.connectionId,
      date: searchQueryDaily.date,
      measure: sql`${searchQueryDaily[column]}`,
      rows: sql`not ${searchQueryDaily.folded}`,
      columns: { "search.query": searchQueryDaily.query },
    },
  ],
});
// Merchant Center free listings only (ADR 0022). ADS rows are the Shopping clicks Google Ads already
// reports, so binding them would count them twice; AFFILIATE rows aren't free listings either. A
// day with only those rows reads 0, not no data: the account reported it.
const listing = (
  column: "impressions" | "clicks" | "conversions" | "conversionValue",
): Binding => ({
  table: merchantPerformanceDaily,
  connectionId: merchantPerformanceDaily.connectionId,
  date: merchantPerformanceDaily.date,
  ...(column === "conversionValue" ? { currency: merchantPerformanceDaily.currency } : {}),
  measure: sql`${merchantPerformanceDaily[column]}`,
  filter: sql`${merchantPerformanceDaily.marketingMethod} = 'ORGANIC'`,
});

// Campaigns and flows are disjoint, so an email input is the sum of both tables.
const email = (
  column:
    | "delivered"
    | "opens"
    | "clicks"
    | "unsubscribes"
    | "recipients"
    | "bounced"
    | "conversions"
    | "conversionValue",
): Binding[] =>
  [emailCampaignDaily, emailFlowDaily].map((t) => ({
    table: t,
    connectionId: t.connectionId,
    date: t.date,
    ...(column === "conversionValue" ? { currency: t.currency } : {}),
    measure: sql`${t[column]}`,
    filter: sql`${t.sendChannel} = 'email'`,
  }));

// HubSpot's CRM (ADR 0022), on the brand's reporting days: contacts per day as counted, deals on
// the day they were created or closed, in the zone they were bucketed in.
const contacts = {
  table: crmContactDaily,
  connectionId: crmContactDaily.connectionId,
  date: crmContactDaily.date,
};
const dealsCreated = {
  table: crmDeals,
  connectionId: crmDeals.connectionId,
  date: crmDeals.reportDate,
};
const dealsClosed = { ...dealsCreated, date: crmDeals.closedReportDate };
const WON = sql`${crmDeals.isWon}`;
const WITH_AMOUNT = sql`${crmDeals.amount} is not null`;

// Shopify's sales lines (ADR 0009), in the shop's currency, on the day each happened in the
// brand's zone. Amounts are before tax. A return or cancellation is a negative sale on its own
// day. Shipping, fee, duty, gift card and tip lines count nowhere. The three parts add up to net
// sales exactly: gross + discounts + returns = net.
const sales = {
  table: shopifySales,
  connectionId: shopifySales.connectionId,
  date: shopifySales.reportDate,
  currency: shopifySales.currency,
  // Every sale line carries its order's place (ADR 0031).
  columns: { "geo.country": shopifySales.countryCode, "geo.region": shopifySales.region },
};
const NET = sql`${shopifySales.totalAmount} - ${shopifySales.totalTax}`;
// What the customer bought: an order, or an edit to one. Every other action (a return, a refund
// without a return, or one Shopify adds later) takes sales back, and counts under returns, so the
// three parts always add up to net.
const BOUGHT = sql`${shopifySales.actionType} in ('order', 'order_edit')`;
const SOLD = sql`${shopifySales.lineType} = 'product' and ${BOUGHT}`;
/** Shopify's gross sales: product lines sold, before discounts. Returns don't come off. */
const grossSales: Binding = {
  ...sales,
  measure: sql`${NET} + ${shopifySales.totalDiscountBeforeTaxes}`,
  filter: SOLD,
};
/**
 * Net sales: product lines after discounts, returns netted. An adjustment line is the part of a
 * return not refunded (a restocking fee, a goodwill payment), so it counts with the lines it
 * corrects.
 */
const netSales: Binding = {
  ...sales,
  measure: NET,
  filter: sql`${shopifySales.lineType} in ('product', 'adjustment')`,
};

/**
 * An ad engagement count (ADR 0023). Null where the platform doesn't report it, so only rows that
 * carry it are read: a day of Meta rows alone is no data, not zero.
 */
const engagement = (
  column: "videoViews" | "likes" | "comments" | "shares" | "follows" | "engagements",
): Binding[] => [
  {
    ...adDay,
    measure: sql`${adCampaignDaily[column]}`,
    rows: sql`${adCampaignDaily[column]} is not null`,
  },
];

/**
 * A count only some platforms report (ADR 0035), null elsewhere: only rows that carry it are
 * read, so a day of another platform's rows alone is no data, not zero.
 */
const reported = (
  column:
    | "allConversions"
    | "viewThroughConversions"
    | "videoViews2s"
    | "videoViews6s"
    | "videoThruplays"
    | "videoP25"
    | "videoP50"
    | "videoP75"
    | "videoP100",
): Binding[] => [
  {
    ...adDay,
    measure: sql`${adCampaignDaily[column]}`,
    rows: sql`${adCampaignDaily[column]} is not null`,
  },
];
const reportedAmount = (column: "allConversionsValue" | "cartRevenue"): Binding[] => [
  {
    ...adDay,
    currency: adCampaignDaily.currency,
    measure: sql`${adCampaignDaily[column]}`,
    rows: sql`${adCampaignDaily[column]} is not null`,
  },
];
/**
 * Google's search impression share counts (ADR 0035), from the campaigns' own rows: the ad group
 * rows are a re-cut of them, never summed with them.
 */
const searchShare = (
  column: "impressions" | "eligibleImpressions" | "lostBudgetImpressions" | "lostRankImpressions",
): Binding[] => {
  const t = adSearchShareDaily;
  const base = {
    table: t,
    connectionId: t.connectionId,
    date: t.date,
    campaignId: t.campaignId,
    measure: sql`${t[column]}`,
  };
  return [
    {
      ...base,
      rows: sql`${t.adGroupId} is null`,
      columns: { "ad.campaign_group": campaignGroupOf(t) },
      // The ad group rows, read only for a query by ad group: Google's only.
      recuts: [
        {
          ...base,
          rows: sql`${t.adGroupId} is not null`,
          providers: ["google-ads"],
          columns: { "ad.ad_group": adGroupNameOf(t), "ad.campaign_group": campaignGroupOf(t) },
        },
      ],
    },
  ];
};
/**
 * Rows of the conversion re-cut (ADR 0032), on the named platforms only: the actions Backcast
 * classifies the same way on each, or one action by its id, re-cut by the `ad.` dimensions where
 * the platform reports them (ADR 0035).
 */
function actions(
  providers: readonly string[],
  pick: ActionPick,
  measure: "conversions" | "conversionsValue" = "conversions",
): Binding[] {
  return actionBindings(pick, measure, { providers });
}
const CATEGORY =
  (category: string): ActionPick =>
  (t) =>
    sql`${t.actionCategory} = ${category}`;
const ACTION =
  (id: string): ActionPick =>
  (t) =>
    sql`${t.actionId} = ${id}`;

type ActionTable =
  typeof adConversionActionDaily | typeof adDetailActionDaily | typeof adDeviceActionDaily;
/** Picks an action's rows on any of the action tables. */
type ActionPick = (t: ActionTable) => SQL;
type MarkerTable = typeof adGroupDaily | typeof adDaily | typeof adDeviceDaily;

/**
 * The `ad.` re-cuts of the conversion actions (ADR 0035), coarsest first as the ad re-cuts are:
 * the platforms each covers, and the campaign facts re-cut whose rows, counted as 0, mark the days
 * each account reported each group, ad or device. The detail actions hold Google's and Choozle's
 * by ad group (no ad) and Meta's, TikTok's and LinkedIn's by ad (LinkedIn's with no group): the
 * ad group re-cut reads the rows with a group, the ad re-cut the rows with an ad.
 */
const ACTION_RECUTS: readonly {
  table: typeof adDetailActionDaily | typeof adDeviceActionDaily;
  rows?: SQL;
  marker: MarkerTable;
  providers: readonly string[];
  dimensionProviders?: Partial<Record<ColumnDimension, readonly string[]>>;
  columns: (t: ActionTable | MarkerTable) => Partial<Record<ColumnDimension, PgColumn | SQL>>;
}[] = [
  {
    table: adDetailActionDaily,
    rows: sql`${adDetailActionDaily.adGroupId} is not null`,
    marker: adGroupDaily,
    providers: ["google-ads", "meta-ads", "tiktok-ads", "choozle"],
    columns: (t) => ({ "ad.ad_group": adGroupNameOf(t as typeof adGroupDaily) }),
  },
  {
    table: adDetailActionDaily,
    rows: sql`${adDetailActionDaily.adId} is not null`,
    marker: adDaily,
    providers: ["meta-ads", "tiktok-ads", "linkedin-ads"],
    dimensionProviders: { "ad.ad_group": ["meta-ads", "tiktok-ads"] },
    columns: (t) => ({
      "ad.ad_group": adGroupNameOf(t as typeof adDaily),
      "ad.ad": adOf(t as typeof adDaily, "name"),
      "ad.ad_type": adOf(t as typeof adDaily, "adType"),
      "ad.landing_page": adOf(t as typeof adDaily, "finalUrl"),
    }),
  },
  {
    table: adDeviceActionDaily,
    marker: adDeviceDaily,
    providers: ["meta-ads"],
    columns: (t) => ({ "ad.device": (t as typeof adDeviceDaily).device }),
  },
];

/**
 * Conversion actions (ADR 0032) picked by `pick`, on the named platforms or connections only,
 * with their re-cuts by the `ad.` dimensions (ADR 0035). The campaign totals, counted as 0, mark
 * the days each account reported, and each re-cut's own campaign facts the days it reported each
 * group, ad or device: so a day, or a Meta ad with spend, with none of the action is 0, not no
 * data.
 */
function actionBindings(
  pick: ActionPick,
  measure: "conversions" | "conversionsValue",
  scope: { providers?: readonly string[]; connectionIds?: readonly string[] },
): Binding[] {
  const read = (t: ActionTable): Binding => ({
    table: t,
    connectionId: t.connectionId,
    date: t.date,
    campaignId: t.campaignId,
    ...(measure === "conversionsValue" ? { currency: t.currency } : {}),
    measure: sql`${t[measure]}`,
    filter: pick(t),
    ...scope,
  });
  const mark = (t: typeof adCampaignDaily | MarkerTable): Binding => ({
    table: t,
    connectionId: t.connectionId,
    date: t.date,
    campaignId: t.campaignId,
    measure: sql`0`,
    ...scope,
  });
  const recutsOf = (bind: (r: (typeof ACTION_RECUTS)[number]) => Binding): Binding[] =>
    ACTION_RECUTS.flatMap((r) => {
      const providers = r.providers.filter((p) => scope.providers?.includes(p) ?? true);
      if (providers.length === 0) return [];
      return [
        {
          ...bind(r),
          providers,
          ...(r.dimensionProviders ? { dimensionProviders: r.dimensionProviders } : {}),
        },
      ];
    });
  const a = adConversionActionDaily;
  return [
    {
      ...read(a),
      columns: { "ad.campaign_group": campaignGroupOf(a) },
      recuts: recutsOf((r) => ({
        ...read(r.table),
        ...(r.rows ? { rows: r.rows } : {}),
        columns: { ...r.columns(r.table), "ad.campaign_group": campaignGroupOf(r.table) },
      })),
    },
    {
      ...mark(adCampaignDaily),
      columns: { "ad.campaign_group": campaignGroupOf(adCampaignDaily) },
      recuts: recutsOf((r) => ({
        ...mark(r.marker),
        columns: { ...r.columns(r.marker), "ad.campaign_group": campaignGroupOf(r.marker) },
      })),
    },
  ];
}
/** Bindings narrowed to the named platforms, each re-cut to those of them it covers. */
const onlyOn = (providers: readonly string[], bindings: readonly Binding[]): Binding[] =>
  bindings.map((b) => ({
    ...b,
    providers,
    ...(b.recuts
      ? {
          recuts: b.recuts.flatMap((r) => {
            const covered = (r.providers ?? providers).filter((p) => providers.includes(p));
            return covered.length > 0 ? [{ ...r, providers: covered }] : [];
          }),
        }
      : {}),
  }));
/**
 * Ad conversions (ADR 0032): Google Ads' own conversions (its primary actions), plus Meta's and
 * TikTok's purchases, the actions Backcast classifies as PURCHASE (Meta's deduplicated
 * `omni_purchase`, TikTok's `complete_payment`). Google's action rows are never read: they're its
 * all-conversions, which would count its conversions again. Its own columns on each ad re-cut
 * split its conversions by ad group, ad, device, keyword and search term (ADR 0035).
 */
const adConversions = (measure: "conversions" | "conversionsValue"): Binding[] => [
  ...onlyOn(
    ["google-ads"],
    adInput(measure, { currency: measure === "conversionsValue", reportedOnly: true }),
  ),
  ...actions(["meta-ads", "tiktok-ads"], CATEGORY("PURCHASE"), measure),
];

/** Inputs whose meaning doesn't depend on a revenue scope. */
const BINDINGS: Readonly<Record<string, readonly Binding[]>> = {
  impressions: adInput("impressions"),
  clicks: adInput("clicks"),
  spend: adInput("spend", { currency: true }),
  paid_engagements: engagement("engagements"),
  video_views: adInput("videoViews", { reportedOnly: true }),
  likes: engagement("likes"),
  comments: engagement("comments"),
  shares: engagement("shares"),
  follows: engagement("follows"),
  all_conversions: adInput("allConversions", { reportedOnly: true }),
  all_conversion_value: adInput("allConversionsValue", { currency: true, reportedOnly: true }),
  view_through_conversions: reported("viewThroughConversions"),
  cart_revenue: reportedAmount("cartRevenue"),
  video_views_2s: adInput("videoViews2s", { reportedOnly: true }),
  video_views_6s: adInput("videoViews6s", { reportedOnly: true }),
  thruplays: adInput("videoThruplays", { reportedOnly: true }),
  video_p25: adInput("videoP25", { reportedOnly: true }),
  video_p50: adInput("videoP50", { reportedOnly: true }),
  video_p75: adInput("videoP75", { reportedOnly: true }),
  video_completions: adInput("videoP100", { reportedOnly: true }),
  search_share_impressions: searchShare("impressions"),
  search_eligible_impressions: searchShare("eligibleImpressions"),
  search_lost_budget_impressions: searchShare("lostBudgetImpressions"),
  search_lost_rank_impressions: searchShare("lostRankImpressions"),
  sessions: [webMeasure("sessions")],
  page_views: [webMeasure("screenPageViews")],
  engaged_sessions: [webMeasure("engagedSessions")],
  key_events: [webMeasure("keyEvents")],
  web_total_revenue: [webMeasure("totalRevenue")],
  organic_sessions: [
    {
      ...web,
      measure: sql`${webSessionsDaily.sessions}`,
      filter: sql`${webSessionsDaily.channelGroup} = 'Organic Search'`,
      recuts: [
        {
          ...webGeo,
          measure: sql`${webGeoDaily.sessions}`,
          filter: sql`${webGeoDaily.channelGroup} = 'Organic Search'`,
        },
      ],
    },
  ],
  search_impressions: [search("impressions")],
  search_clicks: [search("clicks")],
  search_position_impressions: [search("positionImpressions")],
  delivered: email("delivered"),
  opens: email("opens"),
  email_clicks: email("clicks"),
  unsubscribes: email("unsubscribes"),
  ad_conversions: adConversions("conversions"),
  ad_conversion_value: adConversions("conversionsValue"),
  // Lead form actions on the platforms whose actions Backcast classifies: Meta's `lead` and
  // LinkedIn's Lead Gen Form leads. Google's lead actions are the brand's to choose (ADR 0032).
  ad_leads: actions(["meta-ads", "linkedin-ads"], CATEGORY("SUBMIT_LEAD_FORM")),
  // Meta's `link_click` action, and LinkedIn's own column: the same act, a click through to the
  // advertiser's page (ADR 0035). A LinkedIn day without the column is no data, not 0.
  link_clicks: [
    ...actions(["meta-ads"], ACTION("link_click")),
    {
      ...adDay,
      measure: sql`${adCampaignDaily.linkClicks}`,
      rows: sql`${adCampaignDaily.linkClicks} is not null`,
      providers: ["linkedin-ads"],
    },
  ],
  post_engagements: actions(["meta-ads"], ACTION("post_engagement")),
  appointments: actions(["meta-ads"], ACTION("schedule_total")),
  email_recipients: email("recipients"),
  email_bounces: email("bounced"),
  email_conversions: email("conversions"),
  email_conversion_value: email("conversionValue"),
  listing_impressions: [listing("impressions")],
  listing_clicks: [listing("clicks")],
  listing_conversions: [listing("conversions")],
  listing_conversion_value: [listing("conversionValue")],
  crm_contacts: [{ ...contacts, measure: sql`${crmContactDaily.contacts}` }],
  deals_created: [{ ...dealsCreated, measure: sql`1` }],
  pipeline_created: [
    {
      ...dealsCreated,
      currency: crmDeals.currency,
      measure: sql`${crmDeals.amount}`,
      filter: WITH_AMOUNT,
    },
  ],
  deals_won: [{ ...dealsClosed, measure: sql`1`, filter: WON }],
  deals_lost: [
    { ...dealsClosed, measure: sql`1`, filter: sql`${crmDeals.isClosed} and not ${WON}` },
  ],
  deals_closed: [{ ...dealsClosed, measure: sql`1`, filter: sql`${crmDeals.isClosed}` }],
  won_revenue: [
    {
      ...dealsClosed,
      currency: crmDeals.currency,
      measure: sql`${crmDeals.amount}`,
      filter: sql`${WON} and ${WITH_AMOUNT}`,
    },
  ],
  won_deals_with_amount: [
    { ...dealsClosed, measure: sql`1`, filter: sql`${WON} and ${WITH_AMOUNT}` },
  ],
  gross_sales: [grossSales],
  // Negative, as Shopify reports it.
  discounts: [{ ...sales, measure: sql`-${shopifySales.totalDiscountBeforeTaxes}`, filter: SOLD }],
  // Product lines taken back by a return or a refund, and the adjustments on them (a restocking
  // fee kept, a goodwill payment), negative. Shopify only writes adjustment lines on returns and
  // refunds. A returned line counts at what was paid for it, after its discount: the discount it
  // carried isn't given back under discounts. That is our reading of Shopify's sales records, to
  // be checked against a live store's sales report (ADR 0009).
  returns: [
    {
      ...sales,
      measure: NET,
      filter: sql`${shopifySales.lineType} in ('product', 'adjustment') and not (${BOUGHT})`,
    },
  ],
};

/** Revenue and orders, per scope: the whole store (Shopify) or what ad platforms attribute. */
const SCOPED: Readonly<Record<string, Partial<Record<RevenueScope, readonly Binding[]>>>> = {
  orders: {
    whole_store: [
      {
        table: shopifyOrders,
        connectionId: shopifyOrders.connectionId,
        date: shopifyOrders.reportDate,
        // Every loaded order counts, canceled and refunded included (ADR 0002).
        measure: sql`1`,
        columns: { "geo.country": shopifyOrders.countryCode, "geo.region": shopifyOrders.region },
      },
    ],
  },
  revenue: { whole_store: [netSales] },
};

/**
 * Inputs with no binding yet, and why. A query for one answers null with a warning, never zero.
 */
export const UNBOUND: Readonly<Record<string, string>> = {
  leads: "no lead events chosen: pick which key events count as leads in the brand's settings",
  organic_conversions: "organic key event binding not built yet (ADR 0009)",
  keywords_top_10: "no warehouse table yet",
  keywords_top_3: "no warehouse table yet",
  // Read at the platform's own period (ADR 0035), never by day: see period.ts.
  reach: "stored per week or month, never by day",
  reach_impressions: "stored per week or month, never by day",
  engagements: "no warehouse table yet",
  followers_gained: "no warehouse table yet",
};
// Google's per-action conversions include secondary actions, so a rule by category alone would
// double (ADR 0009). Until the brand picks its purchase actions, attributed values have no source.
const NO_PURCHASES =
  "no purchase actions chosen: pick which conversion actions count as purchases on the brand's Conversions page (ADR 0016)";
const UNBOUND_SCOPED: Readonly<Record<string, Partial<Record<RevenueScope, string>>>> = {
  orders: { attributed: NO_PURCHASES },
  revenue: { attributed: NO_PURCHASES },
};

export type Resolved = { bindings: readonly Binding[] } | { unbound: string };

/** What a brand has chosen that changes how an input is bound. */
export interface BrandChoices {
  /** GA4 key event names that count as its leads. */
  leadEvents?: readonly string[];
  /** The ad platform conversion actions that count as its purchases, each by its connection. */
  purchaseActions?: readonly { connectionId: string; actionId: string }[];
}

/**
 * Attributed orders and revenue are the brand's chosen conversion actions (ADR 0016), from the
 * conversion re-cut, each action of each account once. The re-cut's own rows aren't enough to say
 * which days a platform reported, since an account may record no purchase on a day it spent: the
 * same accounts' campaign totals, counted as 0, mark those days (only theirs), so such a day is 0, not no data.
 * They split by ad group, ad and device through the action re-cuts (ADR 0035).
 */
function purchaseBindings(
  actions: readonly { connectionId: string; actionId: string }[],
  measure: "conversions" | "conversionsValue",
): Binding[] {
  // Only the accounts with a chosen action say which days were reported: another account's spend
  // on a day these haven't landed isn't a day of 0 purchases.
  const connectionIds = [...new Set(actions.map((p) => p.connectionId))];
  const pick: ActionPick = (t) =>
    sql`(${t.connectionId}, ${t.actionId}) in (${sql.join(
      actions.map((p) => sql`(${p.connectionId}::uuid, ${p.actionId})`),
      sql`, `,
    )})`;
  return actionBindings(pick, measure, { connectionIds });
}

/**
 * Leads are the brand's own choice of GA4 key events: a form fill of one type, a call, a sign-up.
 * The events are a re-cut by name, so only the chosen ones count and none count twice. GA4 writes
 * no key event rows for a day with none, so the same accounts' sessions, counted as 0, mark the
 * days it reported: such a day is 0 leads, and only a day with neither is no data.
 */
function leadBindings(events: readonly string[]): Binding[] {
  return [
    {
      table: webKeyEventDaily,
      connectionId: webKeyEventDaily.connectionId,
      date: webKeyEventDaily.date,
      measure: sql`${webKeyEventDaily.keyEvents}`,
      // Key events land by channel group only: leads by source or medium can't be split.
      columns: { "web.channel_group": webKeyEventDaily.channelGroup },
      filter: sql`${webKeyEventDaily.eventName} in (${sql.join(
        events.map((e) => sql`${e}`),
        sql`, `,
      )})`,
    },
    { ...web, measure: sql`0` },
  ];
}

/**
 * A custom metric (ADR 0015): its value in wh.custom_daily, over every kept table of the brand's
 * that has a column making its key. A blank cell has no row, so a day without one is no data.
 */
function customBinding(key: string): Binding {
  return {
    table: customDaily,
    connectionId: customDaily.connectionId,
    date: customDaily.date,
    measure: sql`${customDaily.value}`,
    rows: sql`${customDaily.metric} = ${key.slice(CUSTOM_METRIC_PREFIX.length)}`,
  };
}

export function resolveInput(
  input: string,
  scope: RevenueScope,
  basis: RevenueBasis = "net",
  brand: BrandChoices = {},
): Resolved {
  if (input.includes(PAIRED)) return resolvePaired(input, scope, basis, brand);
  if (isCustomMetricKey(input)) return { bindings: [customBinding(input)] };
  if (input === "leads" && brand.leadEvents && brand.leadEvents.length > 0) {
    return { bindings: leadBindings(brand.leadEvents) };
  }
  if (
    (input === "orders" || input === "revenue") &&
    scope === "attributed" &&
    brand.purchaseActions &&
    brand.purchaseActions.length > 0
  ) {
    return {
      bindings: purchaseBindings(
        brand.purchaseActions,
        input === "orders" ? "conversions" : "conversionsValue",
      ),
    };
  }
  if (input === "revenue" && scope === "whole_store" && basis === "gross") {
    return { bindings: [grossSales] };
  }
  if (SCOPED[input] || UNBOUND_SCOPED[input]) {
    const bindings = SCOPED[input]?.[scope];
    if (bindings) return { bindings };
    return { unbound: UNBOUND_SCOPED[input]?.[scope] ?? `no ${scope} binding` };
  }
  const bindings = BINDINGS[input];
  if (bindings) return { bindings };
  const reason = UNBOUND[input];
  if (reason !== undefined) return { unbound: reason };
  throw new Error(`Input ${input} is neither bound nor listed as unbound`);
}

/**
 * An input read only on the rows that report another (a paired rate's part, ADR 0023): the
 * input's own bindings, each narrowed to the rows its table's binding of the other reads. A binding
 * on a table the other isn't bound to reads nothing.
 */
function resolvePaired(
  key: string,
  scope: RevenueScope,
  basis: RevenueBasis,
  brand: BrandChoices,
): Resolved {
  const [input = "", on = ""] = key.split(PAIRED);
  const own = resolveInput(input, scope, basis, brand);
  const other = resolveInput(on, scope, basis, brand);
  if ("unbound" in own) return own;
  if ("unbound" in other) return other;
  // Paired by platform (ADR 0032): the other input names the platforms it reads, on whichever
  // tables, so this part, and each of its re-cuts, reads only those platforms' connections.
  const named = other.bindings.map((o) => o.providers);
  if (named.every((p) => p !== undefined)) {
    const union = [...new Set(named.flat())];
    const only = (b: Binding): Binding => ({
      ...b,
      providers: b.providers ? b.providers.filter((p) => union.includes(p)) : union,
      ...(b.recuts ? { recuts: b.recuts.map(only) } : {}),
    });
    return { bindings: own.bindings.map(only) };
  }
  // Each binding, and each of its re-cuts, narrowed to the rows of the same table the other reads
  // (ADR 0035: a paired rate splits by ad group, ad and device as its parts do).
  const pairOn = (b: Binding, others: readonly Binding[]): Binding | null => {
    const pair = others.find((o) => o.table === b.table);
    if (!pair) return null;
    const narrowed = and(...[b.rows, pair.rows, pair.filter].filter((r) => r !== undefined));
    const { recuts: _recuts, ...plain } = b;
    return narrowed ? { ...plain, rows: narrowed } : plain;
  };
  const bindings = own.bindings.flatMap((b) => {
    const paired = pairOn(b, other.bindings);
    if (!paired) return [];
    const partner = other.bindings.find((o) => o.table === b.table);
    const recuts = (b.recuts ?? []).flatMap((r) => {
      const p = pairOn(r, partner?.recuts ?? []);
      return p ? [p] : [];
    });
    return [recuts.length > 0 ? { ...paired, recuts } : paired];
  });
  if (bindings.length === 0) return { unbound: `${input} has no rows that report ${on}` };
  return { bindings };
}

/** Every input any catalog metric is built from. */
export function catalogInputs(): string[] {
  const inputs = new Set<string>();
  for (const metric of METRICS) {
    if (!isRate(metric)) inputs.add(metric.key);
    for (const key of inputsOf(metric)) inputs.add(key);
  }
  return [...inputs].filter((key) => getMetric(baseInput(key)) !== undefined);
}
