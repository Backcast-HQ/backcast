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
  affiliateActionDaily,
  affiliatePartners,
  callDaily,
  callTrackers,
  customDaily,
  formSubmissionDaily,
  pickedDaily,
  crmContactDaily,
  crmDeals,
  emailCampaignDaily,
  emailCampaigns,
  emailFlowDaily,
  emailFlows,
  merchantPerformanceDaily,
  socialAccountDaily,
  socialAccountSnapshot,
  socialPosts,
  socialPostSnapshot,
  socialTrafficDaily,
  brands,
  connections,
  searchDeviceDaily,
  subscriptionCharges,
  subscriptionProducts,
  subscriptions,
  subscriptionSnapshot,
  rankKeywordDaily,
  reviewDaily,
  reviewProductDaily,
  reviewProducts,
  seoBacklinksMonthly,
  seoDomainMonthly,
  searchQueryDaily,
  shopifyOrders,
  shopifySales,
  webCampaignDaily,
  webDeviceDaily,
  webEventDaily,
  webGeoDaily,
  webItemDaily,
  webKeyEventDaily,
  webLandingPageDaily,
  webPageDaily,
  webSessionsDaily,
  webUsersDaily,
  webUsersMonthly,
  webUsersWeekly,
  PURCHASE_ACTION_PROVIDERS,
  type EffortObjectType,
  type LeadCallRule,
  type LeadFormRule,
} from "@backcast/db";
import { and, sql, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { isPickedDimensionKey, type ColumnDimension } from "@backcast/core";
import { mappings } from "@backcast/warehouse";
import {
  baseInput,
  CUSTOM_METRIC_PREFIX,
  getMetric,
  inputsOf,
  isCustomMetricKey,
  isPickedMetricKey,
  METRICS,
  isRate,
  NOT_FROM,
  PAIRED,
  POST_AGES,
  type RevenueBasis,
  type RevenueScope,
} from "./catalog.ts";

export interface Binding {
  table: PgTable;
  connectionId: PgColumn;
  /**
   * The reporting day: the platform's own day, or Shopify's report_date; for a post, the day it
   * was published in the brand's zone (ADR 0052), an expression.
   */
  date: PgColumn | SQL;
  /**
   * The platform campaign each row is for. Only a binding with one can be split or filtered by a
   * custom dimension (ADR 0014).
   */
  campaignId?: PgColumn;
  /**
   * The effort object (ADR 0011) each row is for, when it isn't an ad campaign (`campaignId`): a
   * Klaviyo campaign or flow. A query scoped to efforts reads only their linked objects' rows.
   */
  effortObject?: { type: EffortObjectType; id: PgColumn };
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
   * An expression works too, for a dimension looked up rather than stored (a customer's cohort),
   * with the join it reads from in `joins`. A re-cut reading a picked dimension's rows (ADR 0044)
   * carries it by its key, `<provider>.<field>`.
   */
  columns?: Partial<Record<BindingColumn, PgColumn | SQL>>;
  /**
   * A join a column dimension needs, added only when the query uses it: given the brand's
   * connections in reports, so a lookup stays within the brand.
   */
  joins?: Partial<Record<ColumnDimension, (connectionIds: readonly string[]) => SQL>>;
  /**
   * For a `distinct` input (ADR 0034): what each row names, counted once per period and group
   * instead of summing `measure`. Rows the filter drops, or that name nothing, count toward which
   * days were reported only.
   */
  distinct?: PgColumn | SQL;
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
  /**
   * For a measure stored at its own period (ADR 0002, 0033): each row is the whole day, ISO week
   * or month dated on its first day, and a query reads it only for exactly that period.
   */
  period?: StoredPeriod;
  /** Fewer platforms for some of its dimensions: an ad's group isn't LinkedIn's (it has none). */
  dimensionProviders?: Partial<Record<ColumnDimension, readonly string[]>>;
  /**
   * For a `last` input (a level, ADR 0022): what besides the connection each row is the level of,
   * such as a channel. The latest day is taken per subject, then added across subjects, so two
   * channels read on different days both count.
   */
  subject?: PgColumn | SQL;
  /**
   * The providers whose rows carry the measure, when only some of those landing in the table do
   * (ADR 0035's columns some platforms leave null): the metric's sources (ADR 0042). Unlike
   * `providers`, it changes nothing a query reads.
   */
  sources?: readonly string[];
  /**
   * A re-cut by a picked dimension whose values overlap for this measure (ADR 0044, Decision 5):
   * one person or session counted under several values. Each value is right, but they have no
   * total, so the values are never added together.
   */
  overlaps?: true;
  /**
   * The connector writes no row for a day with nothing to count (ADR 0049's calls): a day its
   * stream has synced, from its backfill's first day through `complete_through`, reads 0 for each
   * connection, not no data. Never set on a binding whose rows can be missing for another reason
   * (a value no call had), which would turn no data into 0.
   */
  syncedDays?: true;
  /**
   * On a re-cut: rows of its totals it has no place for (ADR 0047's store reviews, which name no
   * product), as the value of a dimension the totals carry and the condition, over the totals'
   * table, that finds them with something counted. A query that reads the re-cut while such rows
   * are in range leaves them out with a `not_by_dimension` warning naming them.
   */
  leavesOut?: { dimension: ColumnDimension; value: string; rows: SQL };
}

/** A column a binding carries: a built-in column dimension, or a picked one's key (ADR 0044). */
export type BindingColumn = ColumnDimension | `${string}.${string}`;

/** The periods a distinct count is stored at. */
export type StoredPeriod = "day" | "week" | "month";

/** The built-in dimensions a fact column holds. */
export const COLUMN_DIMENSIONS: ReadonlySet<string> = new Set<ColumnDimension>([
  "web.channel_group",
  "web.source",
  "web.medium",
  "web.campaign",
  "web.device",
  "web.new_vs_returning",
  "web.landing_page",
  "web.page",
  "web.event_name",
  "web.item_name",
  "web.item_brand",
  "web.item_category",
  "search.query",
  "search.device",
  "geo.country",
  "geo.region",
  "product.title",
  "product.variant",
  "product.vendor",
  "product.type",
  "product.sku",
  "order.customer_type",
  "order.sales_channel",
  "order.discount_code",
  "order.landing_page",
  "order.referring_site",
  "order.visit_source",
  "order.utm_source",
  "order.utm_medium",
  "order.utm_campaign",
  "order.utm_content",
  "order.utm_term",
  "customer.cohort",
  "ad.ad_group",
  "ad.ad",
  "ad.ad_type",
  "ad.landing_page",
  "ad.device",
  "ad.keyword",
  "ad.match_type",
  "ad.search_term",
  "ad.campaign_group",
  "social.traffic_source",
  "social.content_type",
  "post.id",
  "post.caption",
  "post.format",
  "post.published_date",
  "post.weekday",
  "post.hour",
  "campaign_id",
  "email.campaign",
  "email.campaign_id",
  "email.flow",
  "email.flow_id",
  "product.id",
  "subscription.product",
  "subscription.variant",
  "subscription.interval",
  "subscription.is_prepaid",
  "subscription.cancellation_reason",
  "subscription.charge_type",
  "seo.domain",
  "seo.market",
  "rank.keyword",
  "review.rating",
  "review.subject",
  "review.product",
  "call.source",
  "call.medium",
  "call.campaign",
  "call.tracker",
  "call.tracker_type",
  "form.name",
  "affiliate.partner",
  "affiliate.state",
]);

/**
 * A dimension a binding's rows can carry in a column: a built-in column dimension, or a source's
 * picked dimension (ADR 0044), which only a re-cut reading the pick's rows carries.
 */
export const isColumnKey = (d: string): boolean =>
  COLUMN_DIMENSIONS.has(d) || isPickedDimensionKey(d);

/**
 * What a binding reads for a column dimension: its own column, or for `campaign_id` (ADR 0043)
 * the campaign every binding with a campaign carries.
 */
export function columnOf(b: Binding, d: string): PgColumn | SQL | undefined {
  return b.columns?.[d as BindingColumn] ?? (d === "campaign_id" ? b.campaignId : undefined);
}

/**
 * The binding an input reads for a query by these dimensions (other than `platform`, which every
 * binding has): itself, or its re-cut, when it has every one; null when it can't be split.
 * `campaign_name` and custom dimensions need a campaign.
 */
export function bindingFor(b: Binding, dimensions: readonly string[]): Binding | null {
  const has = (x: Binding) =>
    dimensions.every((d) =>
      isColumnKey(d) ? columnOf(x, d) !== undefined : x.campaignId !== undefined,
    );
  if (has(b)) return b;
  return b.recuts?.find(has) ?? null;
}

/** Whether a binding carries a dimension: its column, or a campaign for `campaign_name`. */
export const carries = (b: Binding, d: string): boolean =>
  isColumnKey(d)
    ? columnOf(b, d) !== undefined
    : d === "campaign_name"
      ? b.campaignId !== undefined
      : true;

/**
 * The effort object (ADR 0011) a binding's rows are each for: an ad campaign where it has a
 * campaign, a Klaviyo campaign or flow where it names one. Null for rows no one campaign, send or
 * flow owns (a store's orders, a site's sessions), which an effort can't be cut from.
 */
export function effortObjectOf(b: Binding): { type: EffortObjectType; id: PgColumn } | null {
  if (b.effortObject) return b.effortObject;
  return b.campaignId ? { type: "ad_campaign", id: b.campaignId } : null;
}

/**
 * The binding an input reads for a query by built-in dimensions it must carry (`strict`) and by
 * fields whose reads it may carry (`soft`, ADR 0043): itself or the re-cut with every strict one
 * that carries the most soft ones, itself first on a tie. Null when none has the strict ones. A
 * field's reads never make an input unsplittable: a row lacking them falls to the fallback.
 */
export function bindingCarrying(
  b: Binding,
  strict: readonly string[],
  soft: readonly string[],
): Binding | null {
  let best: Binding | null = null;
  let score = -1;
  for (const x of [b, ...(b.recuts ?? [])]) {
    if (!strict.every((d) => carries(x, d))) continue;
    const s = soft.filter((d) => carries(x, d)).length;
    if (s > score) [best, score] = [x, s];
  }
  return best;
}

/** The ad platforms, whose campaign facts the `ad.` re-cuts cut finer. */
export const AD_PROVIDERS: readonly string[] = [
  "google-ads",
  "meta-ads",
  "tiktok-ads",
  "linkedin-ads",
  "choozle",
  "microsoft-ads",
  "amazon-ads",
  "pinterest-ads",
  "snapchat-ads",
  "reddit-ads",
  "criteo",
  "adroll",
  "mntn",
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
    providers: [
      "google-ads",
      "meta-ads",
      "tiktok-ads",
      "choozle",
      "microsoft-ads",
      "amazon-ads",
      "pinterest-ads",
      "snapchat-ads",
      "reddit-ads",
      "criteo",
    ],
    columns: { "ad.ad_group": adGroupNameOf(adGroupDaily) },
  },
  {
    table: adDaily,
    providers: [
      "google-ads",
      "meta-ads",
      "tiktok-ads",
      "linkedin-ads",
      "pinterest-ads",
      "snapchat-ads",
      "reddit-ads",
    ],
    dimensionProviders: {
      "ad.ad_group": [
        "google-ads",
        "meta-ads",
        "tiktok-ads",
        "pinterest-ads",
        "snapchat-ads",
        "reddit-ads",
      ],
    },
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
    providers: ["google-ads", "microsoft-ads", "amazon-ads"],
    columns: {
      "ad.ad_group": adGroupNameOf(adKeywordDaily),
      "ad.keyword": keywordOf(adKeywordDaily, "text"),
      "ad.match_type": keywordOf(adKeywordDaily, "matchType"),
    },
  },
  {
    table: adSearchTermDaily,
    providers: ["google-ads", "microsoft-ads", "amazon-ads"],
    columns: {
      "ad.ad_group": adGroupNameOf(adSearchTermDaily),
      "ad.search_term": adSearchTermDaily.searchTerm,
      "ad.match_type": adSearchTermDaily.matchType,
    },
    rows: sql`not ${adSearchTermDaily.folded}`,
  },
] as const;

/**
 * The ad platforms whose campaign facts fill each column only some platforms report (ADR 0023,
 * 0035), null on every other platform's rows: those columns' only sources (ADR 0042), so
 * `thruplays@google-ads` is refused rather than always answering no data. A connector that starts
 * filling one of these columns is added here.
 */
const REPORTED_BY = {
  // Every ad platform but the click-less ones (streaming TV, ADR 0051), whose rows leave it null.
  // MNTN stays out until a real account's recording shows its clicks (ADR 0051, question 1).
  clicks: [
    "adroll",
    "amazon-ads",
    "choozle",
    "criteo",
    "google-ads",
    "linkedin-ads",
    "meta-ads",
    "microsoft-ads",
    "pinterest-ads",
    "reddit-ads",
    "snapchat-ads",
    "tiktok-ads",
  ],
  videoViews: ["google-ads", "linkedin-ads", "meta-ads", "tiktok-ads"],
  likes: ["linkedin-ads", "tiktok-ads"],
  comments: ["linkedin-ads", "tiktok-ads"],
  shares: ["linkedin-ads", "tiktok-ads"],
  follows: ["linkedin-ads", "tiktok-ads"],
  engagements: ["google-ads", "linkedin-ads", "pinterest-ads"],
  allConversions: ["google-ads", "microsoft-ads"],
  allConversionsValue: ["google-ads", "microsoft-ads"],
  viewThroughConversions: ["google-ads", "mntn"],
  cartRevenue: ["google-ads"],
  videoViews2s: ["meta-ads", "tiktok-ads", "snapchat-ads"],
  videoViews6s: ["tiktok-ads"],
  videoThruplays: ["meta-ads"],
  videoP25: ["google-ads", "linkedin-ads", "meta-ads", "mntn", "tiktok-ads"],
  videoP50: ["google-ads", "linkedin-ads", "meta-ads", "mntn", "tiktok-ads"],
  videoP75: ["google-ads", "linkedin-ads", "meta-ads", "mntn", "tiktok-ads"],
  videoP100: ["google-ads", "linkedin-ads", "meta-ads", "mntn", "tiktok-ads"],
} as const satisfies Record<string, readonly string[]>;
const reportedBy = (column: string): { sources?: readonly string[] } => {
  const sources = (REPORTED_BY as Record<string, readonly string[] | undefined>)[column];
  return sources ? { sources } : {};
};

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
    {
      ...totals,
      ...(opts.reportedOnly ? reportedBy(measure) : {}),
      columns: { "ad.campaign_group": campaignGroupOf(adCampaignDaily) },
      recuts,
    },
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

/** GA4's base report measures (ADR 0033), by their column names on the tables that carry them. */
type WebMeasure =
  | "sessions"
  | "engagedSessions"
  | "screenPageViews"
  | "keyEvents"
  | "totalRevenue"
  | "userEngagementSeconds"
  | "newUsers"
  | "eventCount"
  | "addToCarts"
  | "checkouts"
  | "purchases"
  | "purchaseRevenue"
  | "eventValue";

/** One GA4 table: the base report or a re-cut of it, with the measures and dimensions it has. */
interface WebCut {
  table: PgTable;
  connectionId: PgColumn;
  date: PgColumn;
  channelGroup: PgColumn;
  currency?: PgColumn;
  /** The folded tail past a per-day cap: no page, so left out of a query by one. */
  folded?: PgColumn;
  columns: Partial<Record<ColumnDimension, PgColumn>>;
  measures: Partial<Record<WebMeasure, PgColumn>>;
  /** Measures a row loaded before they were landed has none of (migration 0063): no data. */
  nullable?: ReadonlySet<WebMeasure>;
}

const FUNNEL = [
  "newUsers",
  "eventCount",
  "addToCarts",
  "checkouts",
  "purchases",
  "purchaseRevenue",
] as const;
const SESSION_MEASURES = [
  "sessions",
  "engagedSessions",
  "screenPageViews",
  "keyEvents",
  "totalRevenue",
  "userEngagementSeconds",
  ...FUNNEL,
] as const;
/** The base's session measures, which the base and its session re-cuts all carry. */
const sessionMeasures = (t: Record<(typeof SESSION_MEASURES)[number], PgColumn>) =>
  Object.fromEntries(SESSION_MEASURES.map((m) => [m, t[m]])) as Partial<
    Record<WebMeasure, PgColumn>
  >;

const WEB_BASE: WebCut = {
  ...web,
  channelGroup: webSessionsDaily.channelGroup,
  currency: webSessionsDaily.currency,
  measures: { ...sessionMeasures(webSessionsDaily), eventValue: webSessionsDaily.eventValue },
  nullable: new Set([...FUNNEL, "eventValue"]),
};

/**
 * GA4's re-cuts, in the order a query tries them (ADR 0032, 0033): each holds the base's sessions
 * (or part of its measures) split by more keys, and is read only for a query by one of them.
 */
const WEB_RECUTS: readonly WebCut[] = [
  {
    table: webCampaignDaily,
    connectionId: webCampaignDaily.connectionId,
    date: webCampaignDaily.date,
    channelGroup: webCampaignDaily.channelGroup,
    currency: webCampaignDaily.currency,
    columns: {
      "web.channel_group": webCampaignDaily.channelGroup,
      "web.source": webCampaignDaily.source,
      "web.medium": webCampaignDaily.medium,
      "web.campaign": webCampaignDaily.campaignName,
    },
    measures: sessionMeasures(webCampaignDaily),
  },
  {
    table: webDeviceDaily,
    connectionId: webDeviceDaily.connectionId,
    date: webDeviceDaily.date,
    channelGroup: webDeviceDaily.channelGroup,
    currency: webDeviceDaily.currency,
    columns: {
      "web.channel_group": webDeviceDaily.channelGroup,
      "web.device": webDeviceDaily.deviceCategory,
      "web.new_vs_returning": webDeviceDaily.newVsReturning,
    },
    measures: sessionMeasures(webDeviceDaily),
  },
  {
    table: webLandingPageDaily,
    connectionId: webLandingPageDaily.connectionId,
    date: webLandingPageDaily.date,
    channelGroup: webLandingPageDaily.channelGroup,
    currency: webLandingPageDaily.currency,
    folded: webLandingPageDaily.folded,
    columns: {
      "web.channel_group": webLandingPageDaily.channelGroup,
      "web.landing_page": webLandingPageDaily.landingPage,
    },
    measures: sessionMeasures(webLandingPageDaily),
  },
  {
    // By place (ADR 0031). Its funnel columns came in migration 0063: older rows have none.
    table: webGeoDaily,
    connectionId: webGeoDaily.connectionId,
    date: webGeoDaily.date,
    channelGroup: webGeoDaily.channelGroup,
    currency: webGeoDaily.currency,
    columns: {
      "web.channel_group": webGeoDaily.channelGroup,
      "geo.country": webGeoDaily.countryCode,
      "geo.region": webGeoDaily.region,
    },
    measures: sessionMeasures(webGeoDaily),
    nullable: new Set(FUNNEL),
  },
  {
    // Only what happens on a page: a session views many pages, so sessions don't split by one.
    table: webPageDaily,
    connectionId: webPageDaily.connectionId,
    date: webPageDaily.date,
    channelGroup: webPageDaily.channelGroup,
    folded: webPageDaily.folded,
    columns: {
      "web.channel_group": webPageDaily.channelGroup,
      "web.page": webPageDaily.pagePath,
    },
    measures: {
      screenPageViews: webPageDaily.screenPageViews,
      eventCount: webPageDaily.eventCount,
      keyEvents: webPageDaily.keyEvents,
      userEngagementSeconds: webPageDaily.userEngagementSeconds,
    },
  },
  {
    table: webEventDaily,
    connectionId: webEventDaily.connectionId,
    date: webEventDaily.date,
    channelGroup: webEventDaily.channelGroup,
    currency: webEventDaily.currency,
    columns: {
      "web.channel_group": webEventDaily.channelGroup,
      "web.event_name": webEventDaily.eventName,
    },
    measures: {
      eventCount: webEventDaily.eventCount,
      keyEvents: webEventDaily.keyEvents,
      eventValue: webEventDaily.eventValue,
    },
  },
];

/** An amount's currency column: every table with an amount has one, or the sum would be wrong. */
function currencyOf(cut: WebCut, names: readonly WebMeasure[]): PgColumn {
  if (!cut.currency) throw new Error(`a GA4 table with ${names.join(", ")} has no currency`);
  return cut.currency;
}

/**
 * A GA4 input: the base report for totals and its re-cuts for a query by their keys, on every
 * table that has each of the measure's columns. `combine` builds the measure from them (one
 * column, or bounced sessions' difference). Amounts carry the property's currency.
 */
function webInput(
  names: readonly WebMeasure[],
  opts: {
    combine?: (columns: PgColumn[]) => SQL;
    currency?: boolean;
    /** Counts only some rows of each table, from its channel group. */
    filter?: (channelGroup: PgColumn) => SQL;
  } = {},
): Binding[] {
  const combine = opts.combine ?? (([c]) => sql`${c}`);
  const bind = (cut: WebCut): Binding | null => {
    const columns = names.map((n) => cut.measures[n]);
    if (columns.some((c) => c === undefined)) return null;
    const present = columns as PgColumn[];
    const rows = and(
      ...names.flatMap((n, i) => (cut.nullable?.has(n) ? [sql`${present[i]} is not null`] : [])),
      ...(cut.folded ? [sql`not ${cut.folded}`] : []),
    );
    return {
      table: cut.table,
      connectionId: cut.connectionId,
      date: cut.date,
      measure: combine(present),
      columns: cut.columns,
      ...(opts.currency ? { currency: currencyOf(cut, names) } : {}),
      ...(opts.filter ? { filter: opts.filter(cut.channelGroup) } : {}),
      ...(rows ? { rows } : {}),
    };
  };
  const base = bind(WEB_BASE);
  if (!base) throw new Error(`GA4's base report has no ${names.join(", ")}`);
  const recuts = WEB_RECUTS.map(bind).filter((b): b is Binding => b !== null);
  return [{ ...base, recuts }];
}

/**
 * A GA4 item input (ADR 0033): every item's row for totals, the folded tail included, and the same
 * table without it for a query by item name, brand or category.
 */
function itemInput(column: PgColumn, currency = false): Binding[] {
  const base = {
    table: webItemDaily,
    connectionId: webItemDaily.connectionId,
    date: webItemDaily.date,
    measure: sql`${column}`,
    ...(currency ? { currency: webItemDaily.currency } : {}),
  };
  const recut: Binding = {
    ...base,
    rows: sql`not ${webItemDaily.folded}`,
    columns: {
      "web.item_name": webItemDaily.itemName,
      "web.item_brand": webItemDaily.itemBrand,
      "web.item_category": webItemDaily.itemCategory,
    },
  };
  return [{ ...base, recuts: [recut] }];
}

/**
 * A GA4 users input (ADR 0033): one binding per stored period, each reading the whole property's
 * row (a null channel group) for totals and the channel groups' rows for a query by channel group.
 */
function usersInput(measure: "activeUsers" | "totalUsers" | "returningUsers"): Binding[] {
  const tables = [
    ["day", webUsersDaily],
    ["week", webUsersWeekly],
    ["month", webUsersMonthly],
  ] as const;
  return tables.map(([period, t]) => {
    const base = {
      table: t,
      connectionId: t.connectionId,
      date: t.date,
      measure: sql`${t[measure]}`,
      period,
    };
    const byGroup: Binding = {
      ...base,
      rows: sql`${t.channelGroup} is not null`,
      columns: { "web.channel_group": t.channelGroup },
    };
    return { ...base, rows: sql`${t.channelGroup} is null`, recuts: [byGroup] };
  });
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

/**
 * Organic social (ADR 0022): each account's days. A platform leaves a measure it doesn't report
 * null, so each input reads only the rows that carry it: a day without one is no data, not 0.
 */
const socialDay = {
  table: socialAccountDaily,
  connectionId: socialAccountDaily.connectionId,
  date: socialAccountDaily.date,
} as const;
/**
 * The organic social providers that fill each column only some of them report (ADR 0046), null on
 * the others' rows: the column's only sources (ADR 0042), so `social_comments@facebook-pages` is
 * refused rather than always answering no data. A column every provider landing in the table
 * fills has no entry. A connector that starts filling one of these columns is added here.
 */
const SOCIAL_REPORTED_BY = {
  // LinkedIn Pages has impressions, post clicks and paid follower gains (ADR 0022), and Pinterest
  // impressions and Pin clicks (ADR 0050); LinkedIn reports no losses, only a net change.
  impressions: ["linkedin-pages", "pinterest"],
  clicks: ["linkedin-pages", "pinterest"],
  followersGainedPaid: ["linkedin-pages"],
  followersLost: ["facebook-pages", "instagram", "tiktok", "youtube"],
  // TikTok's include paid plays (ADR 0050). Pinterest's, where an account gives them by day, aren't
  // bound until a real profile shows it does.
  videoViews: ["facebook-pages", "tiktok", "youtube"],
  watchMinutes: ["youtube"],
  // Pinterest reports no reactions, comments or shares at the account level (ADR 0050).
  likes: ["facebook-pages", "instagram", "linkedin-pages", "tiktok", "youtube"],
  comments: ["instagram", "linkedin-pages", "tiktok", "youtube"],
  shares: ["instagram", "linkedin-pages", "tiktok", "youtube"],
  views: ["facebook-pages", "instagram"],
  saves: ["instagram", "pinterest"],
  platformEngagements: ["facebook-pages", "instagram", "pinterest"],
  // Clicks off the platform to a link the account set (ADR 0050): a Pin's destination, a TikTok
  // profile's bio link.
  outboundClicks: ["pinterest", "tiktok"],
} as const satisfies Record<string, readonly string[]>;
/**
 * The organic social providers with follower gains or a net change on their days: every one but
 * Pinterest, whose account analytics have no follows (ADR 0050).
 */
const FOLLOWER_CHANGE_SOURCES = [
  "facebook-pages",
  "instagram",
  "linkedin-pages",
  "tiktok",
  "youtube",
] as const;
type SocialColumn =
  | "impressions"
  | "videoViews"
  | "watchMinutes"
  | "clicks"
  | "likes"
  | "comments"
  | "shares"
  | "followersGainedPaid"
  | "followersLost"
  | "views"
  | "saves"
  | "platformEngagements"
  | "outboundClicks";
const social = (column: SocialColumn): Binding => {
  const sources = (SOCIAL_REPORTED_BY as Record<string, readonly string[] | undefined>)[column];
  return {
    ...socialDay,
    measure: sql`${socialAccountDaily[column]}`,
    rows: sql`${socialAccountDaily[column]} is not null`,
    ...(sources ? { sources } : {}),
  };
};
/**
 * Views and watch time, with their re-cut by traffic source and content type (YouTube's, which
 * lists every source and type of the day, so it adds up to the account's).
 */
const socialReach = (column: "videoViews" | "watchMinutes"): Binding => ({
  ...social(column),
  recuts: [
    {
      table: socialTrafficDaily,
      connectionId: socialTrafficDaily.connectionId,
      date: socialTrafficDaily.date,
      measure: sql`${socialTrafficDaily[column]}`,
      rows: sql`${socialTrafficDaily[column]} is not null`,
      columns: {
        "social.traffic_source": socialTrafficDaily.trafficSource,
        "social.content_type": socialTrafficDaily.contentType,
      },
      providers: ["youtube"],
    },
  ],
});
/**
 * Reactions, comments and shares, and saves where the platform reports them (ADR 0046), on the
 * rows that report all of likes, comments and shares: a Facebook Page, with no comments or shares
 * by day, has none rather than an undercount.
 */
const SOCIAL_ENGAGEMENTS = sql`${socialAccountDaily.likes} + ${socialAccountDaily.comments} + ${socialAccountDaily.shares} + coalesce(${socialAccountDaily.saves}, 0)`;
/** Gross gains, organic and paid, on the rows that report either. */
const FOLLOWERS_GAINED = sql`coalesce(${socialAccountDaily.followersGained}, 0) + coalesce(${socialAccountDaily.followersGainedPaid}, 0)`;
/**
 * A row's net follower change: gains less losses where it reports losses, or its own net change,
 * with paid gains on top; null on a row that reports neither (or losses without gains), so one
 * side alone adds nothing.
 */
const NET_FOLLOWERS = sql`(case
  when ${socialAccountDaily.followersLost} is not null
    then ${socialAccountDaily.followersGained} + coalesce(${socialAccountDaily.followersGainedPaid}, 0) - ${socialAccountDaily.followersLost}
  when ${socialAccountDaily.followersNetChange} is not null
    then ${socialAccountDaily.followersNetChange} + coalesce(${socialAccountDaily.followersGainedPaid}, 0)
  end)`;

/**
 * Ads launched (ADR 0053): each ad on its first day with impressions, the day it started serving,
 * read from the same ad rows as the `ad.` re-cut. A day an account reported ads but launched none is
 * 0. The account's first day of ad rows launches nothing: its ads may have started long before,
 * and that day is only where the history loaded starts. Splits by the ad dimensions, campaign and
 * custom dimensions as the ad rows do.
 */
const AD_DAILY_PROVIDERS = AD_RECUTS[1].providers;
const adsLaunched: Binding = {
  table: adDaily,
  connectionId: adDaily.connectionId,
  date: adDaily.date,
  campaignId: adDaily.campaignId,
  measure: sql`case when ${adDaily.impressions} > 0 and not exists (select 1 from ${adDaily} as earlier where earlier.workspace_id = ${adDaily.workspaceId} and earlier.connection_id = ${adDaily.connectionId} and earlier.ad_id = ${adDaily.adId} and earlier.impressions > 0 and earlier.date < ${adDaily.date}) and ${adDaily.date} > (select min(loaded.date) from ${adDaily} as loaded where loaded.workspace_id = ${adDaily.workspaceId} and loaded.connection_id = ${adDaily.connectionId}) then 1 else 0 end`,
  providers: AD_DAILY_PROVIDERS,
  dimensionProviders: AD_RECUTS[1].dimensionProviders,
  columns: AD_RECUTS[1].columns,
};

/**
 * Organic posts (ADR 0052). A post's day is the day it was published in the brand's zone, so
 * posts published and post metrics count the same posts on the same day; its weekday and hour are
 * in that zone too. The post's caption, format and publish time are read off wh.social_posts, the
 * names table every post lands in.
 */
const brandZoneOf = (connectionId: PgColumn) =>
  sql`(select ${brands.reportingTimeZone} from ${connections} join ${brands} on ${brands.workspaceId} = ${connections.workspaceId} and ${brands.id} = ${connections.brandId} where ${connections.id} = ${connectionId})`;
const inBrandZone = (instant: PgColumn | SQL, connectionId: PgColumn) =>
  sql`(${instant} at time zone ${brandZoneOf(connectionId)})`;
/** The post dimensions, given where a row's post id, publish time and caption and format are. */
const postColumns = (
  t: { connectionId: PgColumn; postId: PgColumn },
  of: (column: "title" | "format" | "publishedAt") => PgColumn | SQL,
): Partial<Record<BindingColumn, PgColumn | SQL>> => {
  const local = inBrandZone(of("publishedAt"), t.connectionId);
  return {
    "post.id": t.postId,
    "post.caption": of("title"),
    "post.format": of("format"),
    "post.published_date": sql`(${local})::date`,
    // English weekday names, as a rule compares them: Monday, Tuesday...
    "post.weekday": sql`to_char(${local}, 'FMDay')`,
    // The hour as two digits, so they sort: 00 to 23.
    "post.hour": sql`to_char(${local}, 'HH24')`,
  };
};
/** One of a snapshot's post's columns, from wh.social_posts. */
const snapshotPost = (column: "title" | "format" | "publishedAt") =>
  sql`(select ${socialPosts[column]} from ${socialPosts} where ${socialPosts.connectionId} = ${socialPostSnapshot.connectionId} and ${socialPosts.postId} = ${socialPostSnapshot.postId})`;
const snapshotColumns = postColumns(socialPostSnapshot, snapshotPost);
/** A post read at one age, by its publish day in the brand's zone. */
const postAt = (
  age: number,
  measure: SQL,
  reported: SQL,
  sources?: readonly string[],
): Binding => ({
  table: socialPostSnapshot,
  connectionId: socialPostSnapshot.connectionId,
  date: sql`(${inBrandZone(snapshotPost("publishedAt"), socialPostSnapshot.connectionId)})::date`,
  measure,
  rows: sql`${socialPostSnapshot.ageDays} = ${age} and ${reported}`,
  columns: snapshotColumns,
  ...(sources ? { sources } : {}),
});
/**
 * A post's views: Meta's views, or YouTube's video views, a platform's views of the post. LinkedIn
 * gives impressions, not views, so it's no source of post views (nor of their rates).
 */
const POST_VIEWS = sql`coalesce(${socialPostSnapshot.views}, ${socialPostSnapshot.videoViews})`;
const POST_VIEW_SOURCES = ["facebook-pages", "instagram", "youtube"] as const;
/** Reactions, comments and shares, and saves where reported, as social_engagements counts them. */
const POST_ENGAGEMENTS = sql`${socialPostSnapshot.likes} + ${socialPostSnapshot.comments} + ${socialPostSnapshot.shares} + coalesce(${socialPostSnapshot.saves}, 0)`;
const POST_BINDINGS: Record<string, readonly Binding[]> = Object.fromEntries(
  POST_AGES.flatMap((age) => [
    [
      `post_views_${age}d`,
      [postAt(age, POST_VIEWS, sql`${POST_VIEWS} is not null`, POST_VIEW_SOURCES)],
    ],
    [
      `post_reach_${age}d`,
      [
        postAt(
          age,
          sql`${socialPostSnapshot.reach}`,
          sql`${socialPostSnapshot.reach} is not null`,
          // LinkedIn's unique impressions: the members a post reached.
          ["facebook-pages", "instagram", "linkedin-pages"],
        ),
      ],
    ],
    [
      `post_engagements_${age}d`,
      [
        postAt(
          age,
          POST_ENGAGEMENTS,
          sql`(${socialPostSnapshot.likes} is not null and ${socialPostSnapshot.comments} is not null and ${socialPostSnapshot.shares} is not null)`,
        ),
      ],
    ],
    [`posts_measured_${age}d`, [postAt(age, sql`1`, sql`true`)]],
  ]),
);
/** Posts published, each on its publish day in the brand's zone. */
const postsPublished: Binding = {
  table: socialPosts,
  connectionId: socialPosts.connectionId,
  date: sql`(${inBrandZone(socialPosts.publishedAt, socialPosts.connectionId)})::date`,
  measure: sql`1`,
  rows: sql`${socialPosts.publishedAt} is not null`,
  columns: postColumns(socialPosts, (column) => socialPosts[column]),
};

/**
 * Klaviyo's sends by campaign and by flow (ADR 0043), HubSpot's marketing emails and Mailchimp's
 * campaigns as campaigns (ADR 0026), Omnisend's campaigns and automations as campaigns and flows,
 * and Attentive's one-time and automated messages as campaigns and flows (ADR 0055), each by its
 * name and its id. A campaign's
 * row has no flow and a flow's no campaign: by `email.campaign`, every flow send is "(not set)",
 * so the groups still add up to the whole. They split the SMS inputs too, from the same rows, and
 * keep their names (ADR 0058).
 */
const NONE = sql`null::text`;
const EMAIL_COLUMNS = {
  campaign: {
    "email.campaign": sql`(select ${emailCampaigns.name} from ${emailCampaigns} where ${emailCampaigns.connectionId} = ${emailCampaignDaily.connectionId} and ${emailCampaigns.campaignId} = ${emailCampaignDaily.campaignId})`,
    "email.campaign_id": emailCampaignDaily.campaignId,
    "email.flow": NONE,
    "email.flow_id": NONE,
  },
  flow: {
    "email.campaign": NONE,
    "email.campaign_id": NONE,
    "email.flow": sql`(select ${emailFlows.name} from ${emailFlows} where ${emailFlows.connectionId} = ${emailFlowDaily.connectionId} and ${emailFlows.flowId} = ${emailFlowDaily.flowId})`,
    "email.flow_id": emailFlowDaily.flowId,
  },
};

// Campaigns and flows are disjoint, so an email input is the sum of both tables. Klaviyo, HubSpot,
// Mailchimp, Omnisend and Attentive all land here, each its own source (ADR 0026, 0042, 0055).
// Klaviyo, Mailchimp (through a connected store), Omnisend and Attentive (its Conversions feed)
// attribute conversions to an email: HubSpot's are null, so conversions have no HubSpot source.
const CONVERSIONS_BY = ["klaviyo", "mailchimp", "omnisend", "attentive"] as const;
// SMS (ADR 0058) reads the same tables' `sms` rows, from the platforms whose connectors write them,
// and never adds into email. Klaviyo and Omnisend report failed texts, so delivered is real on each;
// Attentive's feed has none, so its delivered is its sends and the SMS delivery rate leaves it out
// (`notFrom`, ADR 0055). All three attribute orders to a text.
const SMS_BY = ["klaviyo", "omnisend", "attentive"] as const;
type MessageColumn =
  | "delivered"
  | "opens"
  | "clicks"
  | "unsubscribes"
  | "recipients"
  | "bounced"
  | "conversions"
  | "conversionValue";
const isConversion = (c: MessageColumn) => c === "conversions" || c === "conversionValue";
const email = (column: MessageColumn, channel: "email" | "sms" = "email"): Binding[] =>
  [
    {
      t: emailCampaignDaily,
      object: { type: "email_campaign", id: emailCampaignDaily.campaignId },
    },
    { t: emailFlowDaily, object: { type: "email_flow", id: emailFlowDaily.flowId } },
  ].map(({ t, object }) => ({
    table: t,
    connectionId: t.connectionId,
    date: t.date,
    effortObject: object as { type: EffortObjectType; id: PgColumn },
    ...(column === "conversionValue" ? { currency: t.currency } : {}),
    ...(channel === "sms"
      ? { sources: SMS_BY.filter((p) => !isConversion(column) || CONVERSIONS_BY.includes(p)) }
      : isConversion(column)
        ? { sources: CONVERSIONS_BY }
        : {}),
    measure: sql`${t[column]}`,
    filter: channel === "sms" ? sql`${t.sendChannel} = 'sms'` : sql`${t.sendChannel} = 'email'`,
    columns: t === emailCampaignDaily ? EMAIL_COLUMNS.campaign : EMAIL_COLUMNS.flow,
  }));

// Calls and form submissions (ADR 0049), each the call tracking provider's own source, counted per
// brand day by the connector. A day it has synced with no calls has no row and reads 0
// (`syncedDays`); a value no call that day had is no data, never 0. Source, medium and campaign are
// the provider's text, never matched to an ad platform's campaigns, and read from either table, so
// leads from calls and forms split by them together.
const unset = (c: PgColumn) => sql`nullif(${c}, '')`;
/** A tracker's name as the provider last listed it, or its id where it isn't listed. */
const trackerOf = (field: "name" | "type") =>
  sql`(select ${field === "name" ? sql`coalesce(nullif(max(${callTrackers.name}), ''), nullif(${callDaily.trackerId}, ''))` : sql`max(${callTrackers.type})`} from ${callTrackers} where ${callTrackers.connectionId} = ${callDaily.connectionId} and ${callTrackers.trackerId} = ${callDaily.trackerId})`;
const CALL_COLUMNS = {
  "call.source": unset(callDaily.source),
  "call.medium": unset(callDaily.medium),
  "call.campaign": unset(callDaily.campaign),
  "call.tracker": trackerOf("name"),
  "call.tracker_type": trackerOf("type"),
} as const;
const FORM_COLUMNS = {
  "call.source": unset(formSubmissionDaily.source),
  "call.medium": unset(formSubmissionDaily.medium),
  "call.campaign": unset(formSubmissionDaily.campaign),
  "form.name": unset(formSubmissionDaily.formName),
} as const;
const callDays = {
  table: callDaily,
  connectionId: callDaily.connectionId,
  date: callDaily.date,
  columns: CALL_COLUMNS,
};
const formDays = {
  table: formSubmissionDaily,
  connectionId: formSubmissionDaily.connectionId,
  date: formSubmissionDaily.date,
  columns: FORM_COLUMNS,
};
/** A count of calls: a synced day with none reads 0. */
const callCount = (measure: SQL): Binding => ({ ...callDays, measure, syncedDays: true });
const formCount = (measure: SQL): Binding => ({ ...formDays, measure, syncedDays: true });

// Affiliate results (ADR 0056), each network the connection's own source, counted per brand day by
// the connector. Pending and approved actions count; reversed ones never do, so a split by
// `affiliate.state` shows pending apart from approved. A day the stream synced with no actions has
// no row and reads 0 (`syncedDays`). Amounts are in each row's currency, converted to the brand's.
/** A partner's latest name, or its id where the network gave none. */
const affiliatePartnerName = sql`coalesce((select nullif(${affiliatePartners.name}, '') from ${affiliatePartners} where ${affiliatePartners.connectionId} = ${affiliateActionDaily.connectionId} and ${affiliatePartners.partnerId} = ${affiliateActionDaily.partnerId}), ${affiliateActionDaily.partnerId})`;
const affiliateActions = (measure: SQL, money: boolean): Binding => ({
  table: affiliateActionDaily,
  connectionId: affiliateActionDaily.connectionId,
  date: affiliateActionDaily.date,
  measure,
  ...(money ? { currency: affiliateActionDaily.currency } : {}),
  // Reversed rows aren't read at all, so a split by state has no reversed group.
  rows: sql`${affiliateActionDaily.state} in ('pending', 'approved')`,
  columns: {
    "affiliate.partner": affiliatePartnerName,
    "affiliate.state": affiliateActionDaily.state,
  },
  syncedDays: true,
});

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

// Recharge's subscriptions (ADR 0048), and Skio's lines as subscriptions (ADR 0057), each its own
// source: never store revenue or orders, which stay Shopify's. Skio writes no charges, so the
// charge metrics have only Recharge's. A paused subscription is neither canceled nor in the
// active snapshot. Subscriptions count on the brand's day they were created or canceled, charges on the
// day processed, each in its own currency, converted on its day. Active subscriptions are only the
// daily snapshot: never derived from the records, which lose undone cancellations and expiries.
const subscriptionsCreated = {
  table: subscriptions,
  connectionId: subscriptions.connectionId,
  date: subscriptions.reportDate,
};
const subscriptionsCanceled = { ...subscriptionsCreated, date: subscriptions.canceledReportDate };
const charges = {
  table: subscriptionCharges,
  connectionId: subscriptionCharges.connectionId,
  date: subscriptionCharges.reportDate,
  columns: { "subscription.charge_type": subscriptionCharges.chargeType },
};
/** A product's name as Recharge last listed it, by its store id; null where it has none. */
const subscriptionProductOf = (t: { connectionId: PgColumn; productId: PgColumn }) =>
  sql`(select nullif(max(${subscriptionProducts.title}), '') from ${subscriptionProducts} where ${subscriptionProducts.connectionId} = ${t.connectionId} and ${subscriptionProducts.productId} = ${t.productId} and ${t.productId} <> '')`;
/** "1 month", "2 weeks": the interval as people say it. */
const intervalOf = (t: { intervalUnit: PgColumn; intervalFrequency: PgColumn }) =>
  sql`(${t.intervalFrequency}::text || ' ' || ${t.intervalUnit} || case when ${t.intervalFrequency} = 1 then '' else 's' end)`;
/**
 * The reasons customers pick from the store's list are categories (ADR 0048). Where a store's
 * look like free text, the 50 most common over the connection's history keep their own value and
 * the rest are `(other)`.
 */
export const CANCELLATION_REASONS_KEPT = 50;
// The same table again, as `reasons`, for each connection's most common reasons.
const cancellationReasonOf = sql`(case when ${subscriptions.cancellationReason} is null then null when ${subscriptions.cancellationReason} in (select reasons.cancellation_reason from wh.subscriptions reasons where reasons.connection_id = ${subscriptions.connectionId} and reasons.cancellation_reason is not null group by reasons.cancellation_reason order by count(*) desc, reasons.cancellation_reason limit ${sql.raw(String(CANCELLATION_REASONS_KEPT))}) then ${subscriptions.cancellationReason} else '(other)' end)`;
const SUBSCRIPTION_COLUMNS = {
  "subscription.product": subscriptionProductOf(subscriptions),
  "subscription.variant": sql`(select nullif(${subscriptionProducts.variantTitle}, '') from ${subscriptionProducts} where ${subscriptionProducts.connectionId} = ${subscriptions.connectionId} and ${subscriptionProducts.productId} = ${subscriptions.productId} and ${subscriptionProducts.variantId} = ${subscriptions.variantId} and ${subscriptions.variantId} <> '')`,
  "subscription.interval": intervalOf(subscriptions),
  "subscription.is_prepaid": sql`(case when ${subscriptions.isPrepaid} then 'prepaid' else 'not prepaid' end)`,
} as const;
/** Net of discounts and refunds, before tax and shipping (ADR 0048). */
const SUBSCRIPTION_REVENUE = sql`${subscriptionCharges.subtotalPrice} - ${subscriptionCharges.totalRefunds}`;
const activeSubscriptions = {
  table: subscriptionSnapshot,
  connectionId: subscriptionSnapshot.connectionId,
  date: subscriptionSnapshot.date,
  measure: sql`${subscriptionSnapshot.activeSubscriptions}`,
  // A level per group read: each group's latest day, added across groups.
  subject: sql`(${subscriptionSnapshot.productId} || '|' || ${subscriptionSnapshot.intervalUnit} || '|' || ${subscriptionSnapshot.intervalFrequency}::text || '|' || ${subscriptionSnapshot.currency})`,
  columns: {
    "subscription.product": subscriptionProductOf(subscriptionSnapshot),
    "subscription.interval": intervalOf(subscriptionSnapshot),
  },
};

// SEO rank and domain facts (ADR 0022, as ADR 0036 shapes them). Rank tracking: each tracked
// keyword on each day the tracker checked it, its levels taken per tracking campaign and location.
// A day the tracker checked a keyword with no position counts as tracked, not ranked.
const rankDay = {
  table: rankKeywordDaily,
  connectionId: rankKeywordDaily.connectionId,
  date: rankKeywordDaily.date,
  columns: { "rank.keyword": rankKeywordDaily.keyword },
};
const rankLevel = (where: SQL): Binding => ({
  ...rankDay,
  measure: sql`case when ${where} then 1 else 0 end`,
  subject: sql`(${rankKeywordDaily.trackingId} || '|' || ${rankKeywordDaily.location})`,
});
const RANKED = sql`${rankKeywordDaily.position} is not null`;

// Product reviews (ADR 0047): each day's published reviews by subject and star rating, 0s written,
// one connection per review app, so two apps are never added together. By default every subject
// counts; `review.subject` splits product from store reviews. A query by `review.product` reads
// the uncapped product re-cut instead, never with the totals: store reviews have no product.
/** A product's name from its latest review, or its id where no review named it. */
const reviewProductName = sql`coalesce((select nullif(${reviewProducts.title}, '') from ${reviewProducts} where ${reviewProducts.connectionId} = ${reviewProductDaily.connectionId} and ${reviewProducts.productId} = ${reviewProductDaily.productId}), ${reviewProductDaily.productId})`;
function reviewBinding(
  measure: (t: typeof reviewDaily | typeof reviewProductDaily) => SQL,
  opts: { rows?: (t: typeof reviewDaily | typeof reviewProductDaily) => SQL } = {},
): Binding {
  const recut: Binding = {
    table: reviewProductDaily,
    connectionId: reviewProductDaily.connectionId,
    date: reviewProductDaily.date,
    measure: measure(reviewProductDaily),
    ...(opts.rows ? { rows: opts.rows(reviewProductDaily) } : {}),
    columns: {
      "review.product": reviewProductName,
      "review.rating": sql`${reviewProductDaily.rating}::text`,
      "review.subject": sql`'product'`,
    },
    leavesOut: {
      dimension: "review.subject",
      value: "store",
      rows: sql`${reviewDaily.subject} = 'store' and ${reviewDaily.reviews} > 0`,
    },
  };
  return {
    table: reviewDaily,
    connectionId: reviewDaily.connectionId,
    date: reviewDaily.date,
    measure: measure(reviewDaily),
    ...(opts.rows ? { rows: opts.rows(reviewDaily) } : {}),
    columns: {
      "review.rating": sql`${reviewDaily.rating}::text`,
      "review.subject": reviewDaily.subject,
    },
    recuts: [recut],
  };
}
const reviewCount = reviewBinding((t) => sql`${t.reviews}`);
const reviewStars = reviewBinding((t) => sql`${t.ratingSum}`);

/**
 * A domain's figure as of a month (ADR 0022): the brand's own domain, by market. A query by
 * `seo.domain` reads the competitors saved on the brand too, each its own row; nothing adds two
 * domains, markets or months together (`monthly`). A month without the figure is no data.
 */
function seoMonth(
  t: typeof seoDomainMonthly | typeof seoBacklinksMonthly,
  measure: PgColumn,
  opts: { currency?: PgColumn } = {},
): Binding {
  const market = t === seoDomainMonthly ? seoDomainMonthly.market : null;
  const base = {
    table: t,
    connectionId: t.connectionId,
    date: t.date,
    period: "month" as const,
    measure: sql`${measure}`,
    ...(opts.currency ? { currency: opts.currency } : {}),
    subject: market ? sql`(${t.domain} || '|' || ${market})` : sql`${t.domain}`,
  };
  const markets = market ? { "seo.market": market } : {};
  return {
    ...base,
    rows: sql`${t.role} = 'own' and ${measure} is not null`,
    columns: markets,
    recuts: [
      {
        ...base,
        rows: sql`${measure} is not null`,
        columns: { "seo.domain": t.domain, ...markets },
      },
    ],
  };
}

// Shopify's sales lines (ADR 0009), in the shop's currency, on the day each happened in the
// brand's zone. Amounts are before tax. A return or cancellation is a negative sale on its own
// day. Shipping, fee, duty, gift card and tip lines count nowhere. The three parts add up to net
// sales exactly: gross + discounts + returns = net.
/** What a sale line sold (ADR 0034): null on lines that aren't products. */
const PRODUCT_COLUMNS = {
  "product.title": shopifySales.productTitle,
  "product.variant": shopifySales.variantTitle,
  "product.vendor": shopifySales.vendor,
  "product.type": shopifySales.productType,
  "product.sku": shopifySales.sku,
  // The product's own id (ADR 0043), so a lookup can name it.
  "product.id": shopifySales.productId,
};
/**
 * The month of a customer's first order (ADR 0034), as `YYYY-MM` in the brand's zone: the report
 * date of their order with customer order index 1 in any of the brand's stores in reports. Looked
 * up once per query, not stored, so a first order restated or backfilled later moves the customer
 * with no rewrite; null when that order isn't loaded, or the row has no customer.
 */
const cohortJoin =
  (t: typeof shopifyOrders | typeof shopifySales) => (connectionIds: readonly string[]) =>
    sql`left join (
          select f.customer_key, to_char(min(f.report_date), 'YYYY-MM') as cohort
            from wh.shopify_orders f
           where f.customer_order_index = 1 and f.customer_key is not null
             and f.connection_id in (${sql.join(
               connectionIds.map((id) => sql`${id}::uuid`),
               sql`, `,
             )})
           group by 1) customer_cohorts on customer_cohorts.customer_key = ${t.customerKey}`;
const orderJoins = (t: typeof shopifyOrders | typeof shopifySales) => ({
  "customer.cohort": cohortJoin(t),
});

/** Where an order came from and whose it was (ADR 0034), on its row and each of its sale lines. */
const orderColumns = (t: typeof shopifyOrders | typeof shopifySales) => ({
  "order.customer_type": t.customerType,
  "order.sales_channel": t.salesChannel,
  "order.discount_code": t.discountCode,
  "order.landing_page": t.landingPath,
  "order.referring_site": t.referringHost,
  "order.visit_source": t.visitSource,
  "order.utm_source": t.utmSource,
  "order.utm_medium": t.utmMedium,
  "order.utm_campaign": t.utmCampaign,
  "order.utm_content": t.utmContent,
  "order.utm_term": t.utmTerm,
  // The order's place (ADR 0031), on every sale line too.
  "geo.country": t.countryCode,
  "geo.region": t.region,
  "customer.cohort": sql`customer_cohorts.cohort`,
});
const SALE_COLUMNS = { ...PRODUCT_COLUMNS, ...orderColumns(shopifySales) };
const sales = {
  table: shopifySales,
  connectionId: shopifySales.connectionId,
  date: shopifySales.reportDate,
  currency: shopifySales.currency,
  columns: SALE_COLUMNS,
  joins: orderJoins(shopifySales),
};
/** Shopify's orders, one row each: every loaded order counts, canceled and refunded included. */
const orderRows = {
  table: shopifyOrders,
  connectionId: shopifyOrders.connectionId,
  date: shopifyOrders.reportDate,
  measure: sql`1`,
  columns: orderColumns(shopifyOrders),
  joins: orderJoins(shopifyOrders),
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

/** Product lines taken back by a return (Sale.actionType RETURN). */
const RETURNED = sql`${shopifySales.lineType} = 'product' and ${shopifySales.actionType} = 'return'`;
/** Units on product lines (ADR 0034). Shopify signs a returned line's quantity negative. */
const units = (filter: SQL): Binding => ({
  table: shopifySales,
  connectionId: shopifySales.connectionId,
  date: shopifySales.reportDate,
  measure: sql`coalesce(${shopifySales.quantity}, 0)`,
  filter,
  columns: SALE_COLUMNS,
  joins: orderJoins(shopifySales),
});

/**
 * Customers by key (ADR 0034), each counted once per period and group, never summed: from their
 * orders, or, by a product, from the product lines they bought.
 */
const customersWhere = (orders: SQL, lines: SQL): Binding[] => [
  {
    ...orderRows,
    distinct: shopifyOrders.customerKey,
    filter: sql`${shopifyOrders.customerKey} is not null and ${orders}`,
    recuts: [
      {
        ...sales,
        measure: sql`1`,
        distinct: shopifySales.customerKey,
        filter: sql`${shopifySales.customerKey} is not null and ${SOLD} and ${lines}`,
      },
    ],
  },
];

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
    ...reportedBy(column),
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
    ...reportedBy(column),
  },
];
const reportedAmount = (column: "allConversionsValue" | "cartRevenue"): Binding[] => [
  {
    ...adDay,
    currency: adCampaignDaily.currency,
    measure: sql`${adCampaignDaily[column]}`,
    rows: sql`${adCampaignDaily[column]} is not null`,
    ...reportedBy(column),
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
    providers: [
      "google-ads",
      "meta-ads",
      "tiktok-ads",
      "choozle",
      "pinterest-ads",
      "snapchat-ads",
      "reddit-ads",
      "criteo",
    ],
    columns: (t) => ({ "ad.ad_group": adGroupNameOf(t as typeof adGroupDaily) }),
  },
  {
    table: adDetailActionDaily,
    rows: sql`${adDetailActionDaily.adId} is not null`,
    marker: adDaily,
    providers: [
      "meta-ads",
      "tiktok-ads",
      "linkedin-ads",
      "pinterest-ads",
      "snapchat-ads",
      "reddit-ads",
    ],
    dimensionProviders: {
      "ad.ad_group": ["meta-ads", "tiktok-ads", "pinterest-ads", "snapchat-ads", "reddit-ads"],
    },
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
  scope: {
    providers?: readonly string[];
    connectionIds?: readonly string[];
    sources?: readonly string[];
  },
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
 * Ad conversions (ADR 0032): Google Ads' own conversions (its primary actions), Microsoft
 * Advertising's (its goals counted in conversions), Amazon Ads' (its 7-day purchases, on its
 * campaign rows) and MNTN's (its First Touch conversions, on its campaign rows), plus Meta's,
 * TikTok's, Pinterest's, Snapchat's, Reddit's and Criteo's purchases, the actions Backcast
 * classifies as PURCHASE (Meta's deduplicated `omni_purchase`, TikTok's
 * `complete_payment`, Pinterest's `checkout`, Snapchat's and Reddit's `purchase`, Criteo's
 * post-click sales, never its post-view ones), each read as its own source.
 * Google's and Microsoft's action rows are never read: they're all-conversions, which would count
 * the conversions again, and Amazon's one action repeats its purchases. Each one's own columns on
 * the ad re-cuts split its conversions by ad group, ad, device, keyword and search term (ADR 0035).
 */
const adConversions = (measure: "conversions" | "conversionsValue"): Binding[] => [
  ...onlyOn(
    ["google-ads", "microsoft-ads", "amazon-ads", "mntn"],
    adInput(measure, { currency: measure === "conversionsValue", reportedOnly: true }),
  ),
  ...actions(
    ["meta-ads", "tiktok-ads", "pinterest-ads", "snapchat-ads", "reddit-ads", "criteo", "adroll"],
    CATEGORY("PURCHASE"),
    measure,
  ),
];

/** Inputs whose meaning doesn't depend on a revenue scope. */
const BINDINGS: Readonly<Record<string, readonly Binding[]>> = {
  impressions: adInput("impressions"),
  clicks: adInput("clicks", { reportedOnly: true }),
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
  sessions: webInput(["sessions"]),
  page_views: webInput(["screenPageViews"]),
  engaged_sessions: webInput(["engagedSessions"]),
  key_events: webInput(["keyEvents"]),
  web_total_revenue: webInput(["totalRevenue"], { currency: true }),
  organic_sessions: webInput(["sessions"], {
    filter: (channelGroup) => sql`${channelGroup} = 'Organic Search'`,
  }),
  // GA4's wider data (ADR 0033).
  new_users: webInput(["newUsers"]),
  event_count: webInput(["eventCount"]),
  add_to_carts: webInput(["addToCarts"]),
  checkouts: webInput(["checkouts"]),
  web_purchases: webInput(["purchases"]),
  web_purchase_revenue: webInput(["purchaseRevenue"], { currency: true }),
  engagement_seconds: webInput(["userEngagementSeconds"]),
  // Sessions that weren't engaged: GA4's own bounces, a count, so bounce rate is a ratio of sums.
  bounced_sessions: webInput(["sessions", "engagedSessions"], {
    combine: ([sessions, engaged]) => sql`${sessions} - ${engaged}`,
  }),
  event_value: webInput(["eventValue"], { currency: true }),
  items_viewed: itemInput(webItemDaily.itemsViewed),
  items_added_to_cart: itemInput(webItemDaily.itemsAddedToCart),
  items_checked_out: itemInput(webItemDaily.itemsCheckedOut),
  items_purchased: itemInput(webItemDaily.itemsPurchased),
  item_revenue: itemInput(webItemDaily.itemRevenue, true),
  web_users: usersInput("activeUsers"),
  web_total_users: usersInput("totalUsers"),
  web_returning_users: usersInput("returningUsers"),
  search_impressions: [search("impressions")],
  search_clicks: [search("clicks")],
  search_position_impressions: [search("positionImpressions")],
  delivered: email("delivered"),
  opens: email("opens"),
  email_clicks: email("clicks"),
  unsubscribes: email("unsubscribes"),
  ad_conversions: adConversions("conversions"),
  ad_conversion_value: adConversions("conversionsValue"),
  // Lead form actions on the platforms whose actions Backcast classifies: Meta's `lead`,
  // LinkedIn's Lead Gen Form leads and Pinterest's `lead`, each its own source. Google's lead
  // actions are the brand's to choose (ADR 0032).
  ad_leads: actions(["meta-ads", "linkedin-ads", "pinterest-ads"], CATEGORY("SUBMIT_LEAD_FORM")),
  // Meta's `link_click` action, and LinkedIn's own column: the same act, a click through to the
  // advertiser's page (ADR 0035). A LinkedIn day without the column is no data, not 0.
  link_clicks: [
    ...actions(["meta-ads"], ACTION("link_click")),
    {
      ...adDay,
      measure: sql`${adCampaignDaily.linkClicks}`,
      rows: sql`${adCampaignDaily.linkClicks} is not null`,
      providers: ["linkedin-ads", "pinterest-ads"],
    },
  ],
  post_engagements: actions(["meta-ads"], ACTION("post_engagement")),
  appointments: actions(["meta-ads"], ACTION("schedule_total")),
  email_recipients: email("recipients"),
  email_bounces: email("bounced"),
  email_conversions: email("conversions"),
  email_conversion_value: email("conversionValue"),
  sms_sent: email("recipients", "sms"),
  sms_delivered: email("delivered", "sms"),
  sms_failed: email("bounced", "sms"),
  sms_clicks: email("clicks", "sms"),
  sms_unsubscribes: email("unsubscribes", "sms"),
  sms_conversions: email("conversions", "sms"),
  sms_conversion_value: email("conversionValue", "sms"),
  social_impressions: [social("impressions")],
  social_video_views: [socialReach("videoViews")],
  social_watch_minutes: [socialReach("watchMinutes")],
  social_clicks: [social("clicks")],
  social_outbound_clicks: [social("outboundClicks")],
  social_likes: [social("likes")],
  social_comments: [social("comments")],
  social_shares: [social("shares")],
  social_engagements: [
    {
      ...socialDay,
      measure: SOCIAL_ENGAGEMENTS,
      rows: sql`(${socialAccountDaily.likes} is not null and ${socialAccountDaily.comments} is not null and ${socialAccountDaily.shares} is not null)`,
      sources: ["instagram", "linkedin-pages", "tiktok", "youtube"],
    },
  ],
  social_views: [social("views")],
  social_saves: [social("saves")],
  social_platform_engagements: [social("platformEngagements")],
  followers_gained: [
    {
      ...socialDay,
      measure: FOLLOWERS_GAINED,
      rows: sql`(${socialAccountDaily.followersGained} is not null or ${socialAccountDaily.followersGainedPaid} is not null)`,
      sources: FOLLOWER_CHANGE_SOURCES,
    },
  ],
  followers_gained_paid: [social("followersGainedPaid")],
  followers_lost: [social("followersLost")],
  net_followers: [
    {
      ...socialDay,
      measure: NET_FOLLOWERS,
      rows: sql`${NET_FOLLOWERS} is not null`,
      sources: FOLLOWER_CHANGE_SOURCES,
    },
  ],
  social_posts_published: [postsPublished],
  ads_launched: [adsLaunched],
  ...POST_BINDINGS,
  // A level: each account's latest snapshot in the period, added across accounts.
  followers: [
    {
      table: socialAccountSnapshot,
      connectionId: socialAccountSnapshot.connectionId,
      date: socialAccountSnapshot.date,
      measure: sql`${socialAccountSnapshot.followers}`,
      rows: sql`${socialAccountSnapshot.followers} is not null`,
      subject: socialAccountSnapshot.accountId,
    },
  ],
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
  subscriptions_new: [{ ...subscriptionsCreated, measure: sql`1`, columns: SUBSCRIPTION_COLUMNS }],
  subscriptions_canceled: [
    {
      ...subscriptionsCanceled,
      measure: sql`1`,
      columns: {
        ...SUBSCRIPTION_COLUMNS,
        "subscription.cancellation_reason": cancellationReasonOf,
      },
    },
  ],
  subscriptions_active: [activeSubscriptions],
  // The same snapshot, read on the day before each period starts: churn's denominator.
  subscriptions_active_before: [activeSubscriptions],
  subscription_charges: [{ ...charges, measure: sql`1` }],
  subscription_revenue: [
    { ...charges, currency: subscriptionCharges.currency, measure: SUBSCRIPTION_REVENUE },
  ],
  subscription_refunds: [
    {
      ...charges,
      currency: subscriptionCharges.currency,
      measure: sql`${subscriptionCharges.totalRefunds}`,
    },
  ],
  calls: [callCount(sql`${callDaily.calls}`)],
  answered_calls: [callCount(sql`${callDaily.answeredCalls}`)],
  // Computed, never stored (ADR 0049).
  missed_calls: [callCount(sql`${callDaily.calls} - ${callDaily.answeredCalls}`)],
  voicemail_calls: [callCount(sql`${callDaily.voicemailCalls}`)],
  first_time_calls: [callCount(sql`${callDaily.firstTimeCalls}`)],
  qualified_calls: [callCount(sql`${callDaily.goodLeadCalls}`)],
  call_duration_seconds: [callCount(sql`${callDaily.answeredDurationSeconds}`)],
  // Only the days some call had a value: one with none is no data, never 0.
  call_value: [
    {
      ...callDays,
      currency: callDaily.currency,
      measure: sql`${callDaily.callValue}`,
      rows: sql`${callDaily.callValue} is not null`,
    },
  ],
  form_submissions: [formCount(sql`${formSubmissionDaily.submissions}`)],
  first_time_form_submissions: [formCount(sql`${formSubmissionDaily.firstTimeSubmissions}`)],
  qualified_form_submissions: [formCount(sql`${formSubmissionDaily.goodLeadSubmissions}`)],
  form_submission_value: [
    {
      ...formDays,
      currency: formSubmissionDaily.currency,
      measure: sql`${formSubmissionDaily.submissionValue}`,
      rows: sql`${formSubmissionDaily.submissionValue} is not null`,
    },
  ],
  affiliate_actions: [affiliateActions(sql`${affiliateActionDaily.actions}`, false)],
  affiliate_sales: [affiliateActions(sql`${affiliateActionDaily.saleAmount}`, true)],
  affiliate_commission: [affiliateActions(sql`${affiliateActionDaily.commission}`, true)],
  keywords_tracked: [rankLevel(sql`true`)],
  keywords_ranked: [rankLevel(RANKED)],
  keywords_top_3: [rankLevel(sql`${rankKeywordDaily.position} <= 3`)],
  keywords_top_10: [rankLevel(sql`${rankKeywordDaily.position} <= 10`)],
  rank_position_sum: [{ ...rankDay, measure: sql`${rankKeywordDaily.position}`, rows: RANKED }],
  ranked_keyword_days: [{ ...rankDay, measure: sql`1`, rows: RANKED }],
  visibility_sum: [
    {
      ...rankDay,
      measure: sql`${rankKeywordDaily.visibility}`,
      rows: sql`${rankKeywordDaily.visibility} is not null`,
    },
  ],
  visibility_keyword_days: [
    { ...rankDay, measure: sql`1`, rows: sql`${rankKeywordDaily.visibility} is not null` },
  ],
  rank_est_traffic: [
    {
      ...rankDay,
      measure: sql`${rankKeywordDaily.estimatedTraffic}`,
      rows: sql`${rankKeywordDaily.estimatedTraffic} is not null`,
    },
  ],
  organic_keywords: [seoMonth(seoDomainMonthly, seoDomainMonthly.organicKeywords)],
  organic_traffic_est: [seoMonth(seoDomainMonthly, seoDomainMonthly.organicTraffic)],
  organic_traffic_value: [
    seoMonth(seoDomainMonthly, seoDomainMonthly.organicTrafficCost, {
      currency: seoDomainMonthly.currency,
    }),
  ],
  referring_domains: [seoMonth(seoBacklinksMonthly, seoBacklinksMonthly.referringDomains)],
  backlinks: [seoMonth(seoBacklinksMonthly, seoBacklinksMonthly.backlinks)],
  // Read only where it's Semrush's own score (ADR 0036): Ahrefs' rows hold none.
  authority_score: [seoMonth(seoBacklinksMonthly, seoBacklinksMonthly.authorityScore)],
  // Every product review here is rated, so the rated count is the review count (ADR 0047).
  new_reviews: [reviewCount],
  new_review_rating_sum: [reviewStars],
  new_rated_reviews: [reviewCount],
  // Running totals since the first review: `cumulative` reads every day up to the period's last.
  reviews_total: [reviewCount],
  rating_sum_total: [reviewStars],
  rated_reviews_total: [reviewCount],
  // A platform that doesn't say whether a review is verified has no data, never 0.
  new_verified_reviews: [
    reviewBinding((t) => sql`${t.verifiedReviews}`, {
      rows: (t) => sql`${t.verifiedReviews} is not null`,
    }),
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
  // The rest of Shopify's sales report (ADR 0034), our reading of its sales records, to be checked
  // against a live store's report like returns. Taxes on every line, returns netted.
  taxes: [{ ...sales, measure: sql`${shopifySales.totalTax}` }],
  // Shipping lines after their discounts and before tax, refunded shipping netted.
  shipping: [{ ...sales, measure: NET, filter: sql`${shopifySales.lineType} = 'shipping'` }],
  // What customers paid: every line but tips and gift cards (Shopify counts neither as a sale),
  // tax included. Net sales + shipping + duties + fees + taxes.
  total_sales: [
    {
      ...sales,
      measure: sql`${shopifySales.totalAmount}`,
      filter: sql`${shopifySales.lineType} not in ('tip', 'gift_card')`,
    },
  ],
  units_sold: [units(SOLD)],
  // Only a return takes units back: an update changes a price, tax or discount, not how many.
  units_returned: [units(RETURNED)],
  net_units: [units(sql`(${SOLD}) or (${RETURNED})`)],
  // New and returning customers (ADR 0034), by the customer's order index.
  new_customer_orders: [{ ...orderRows, filter: sql`${shopifyOrders.customerType} = 'new'` }],
  returning_customer_orders: [
    { ...orderRows, filter: sql`${shopifyOrders.customerType} = 'returning'` },
  ],
  typed_orders: [{ ...orderRows, filter: sql`${shopifyOrders.customerType} is not null` }],
  new_customer_revenue: [
    {
      ...netSales,
      filter: sql`${shopifySales.lineType} in ('product', 'adjustment') and ${shopifySales.customerType} = 'new'`,
    },
  ],
  customers: customersWhere(sql`true`, sql`true`),
  returning_customers: customersWhere(
    sql`${shopifyOrders.customerType} = 'returning'`,
    sql`${shopifySales.customerType} = 'returning'`,
  ),
  keyed_orders: [{ ...orderRows, filter: sql`${shopifyOrders.customerKey} is not null` }],
  keyed_revenue: [
    {
      ...netSales,
      filter: sql`${shopifySales.lineType} in ('product', 'adjustment') and ${shopifySales.customerKey} is not null`,
    },
  ],
  returning_customer_revenue: [
    {
      ...netSales,
      filter: sql`${shopifySales.lineType} in ('product', 'adjustment') and ${shopifySales.customerType} = 'returning'`,
    },
  ],
};

/** Revenue and orders, per scope: the whole store (Shopify) or what ad platforms attribute. */
const SCOPED: Readonly<Record<string, Partial<Record<RevenueScope, readonly Binding[]>>>> = {
  orders: {
    // Every loaded order counts, canceled and refunded included (ADR 0002).
    whole_store: [orderRows],
  },
  revenue: { whole_store: [netSales] },
};

/**
 * Inputs with no binding yet, and why. A query for one answers null with a warning, never zero.
 */
export const UNBOUND: Readonly<Record<string, string>> = {
  leads:
    "no leads chosen: pick which key events, or which CallRail calls and form submissions, count as leads on the brand's Conversions page",
  organic_conversions: "organic key event binding not built yet (ADR 0009)",
  // Every keyword a domain ranks for, by position (ADR 0036): no SEO provider reads them yet.
  organic_keywords_top_3: "no SEO provider reads a domain's keywords by position yet (ADR 0036)",
  organic_keywords_top_10: "no SEO provider reads a domain's keywords by position yet (ADR 0036)",
  // Read at the platform's own period (ADR 0035), never by day: see period.ts.
  reach: "stored per week or month, never by day",
  reach_impressions: "stored per week or month, never by day",
  social_reach: "stored at the platform's own periods, never added up",
  engagements: "no warehouse table yet",
  // Impact documents no clicks-by-partner-by-day report a build can check (ADR 0056, Amended 5).
  affiliate_clicks:
    "no affiliate network gives clicks by partner and day yet: Impact's click report waits for a real account to confirm it (ADR 0056)",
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
  /** The CallRail calls that count as its leads (ADR 0049); absent or `none`, none do. */
  leadCallRule?: LeadCallRule;
  /** The CallRail form submissions that count as its leads (ADR 0049); absent or `none`, none. */
  leadForms?: LeadFormRule;
  /** The ad platform conversion actions that count as its purchases, each by its connection. */
  purchaseActions?: readonly { connectionId: string; actionId: string }[];
  /** The Google Ads conversion actions that count as its ad leads, each by its connection. */
  leadActions?: readonly { connectionId: string; actionId: string }[];
  /** Picked metrics (ADR 0044) by their key without a source, as the brand's connections picked them. */
  pickedMetrics?: ReadonlyMap<string, PickedMetricRead>;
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
  // Only a platform with conversion actions to pick is a source: MNTN's campaign totals mark days
  // but hold no action, so its attributed values would always be no data.
  return actionBindings(pick, measure, { connectionIds, sources: PURCHASE_ACTION_PROVIDERS });
}

/**
 * Google Ads' ad leads are the brand's chosen lead actions (ADR 0032), from the conversion re-cut,
 * each action of each account once, as chosen purchases are read. The same accounts' campaign
 * totals, counted as 0, mark the days they reported.
 */
function googleLeads(actions: readonly { connectionId: string; actionId: string }[]): Binding[] {
  const a = adConversionActionDaily;
  const connectionIds = [...new Set(actions.map((p) => p.connectionId))];
  const providers = ["google-ads"];
  return [
    {
      table: a,
      connectionId: a.connectionId,
      date: a.date,
      campaignId: a.campaignId,
      measure: sql`${a.conversions}`,
      connectionIds,
      providers,
      filter: sql`(${a.connectionId}, ${a.actionId}) in (${sql.join(
        actions.map((p) => sql`(${p.connectionId}::uuid, ${p.actionId})`),
        sql`, `,
      )})`,
    },
    { ...adDay, measure: sql`0`, connectionIds, providers },
  ];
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

/** What each CallRail call rule counts (ADR 0049). */
const CALL_RULES: Readonly<Record<Exclude<LeadCallRule, "none">, SQL>> = {
  all_calls: sql`${callDaily.calls}`,
  first_time_calls: sql`${callDaily.firstTimeCalls}`,
  answered_first_time_calls: sql`${callDaily.answeredFirstTimeCalls}`,
  qualified_calls: sql`${callDaily.goodLeadCalls}`,
};
const FORM_RULES: Readonly<Record<Exclude<LeadFormRule, "none">, SQL>> = {
  all_submissions: sql`${formSubmissionDaily.submissions}`,
  first_time_submissions: sql`${formSubmissionDaily.firstTimeSubmissions}`,
  qualified_submissions: sql`${formSubmissionDaily.goodLeadSubmissions}`,
};

/** Why `leads@ga4` has nothing chosen, and why `leads@callrail` hasn't. */
export const NO_GA4_LEADS =
  "no lead events chosen: pick which key events count as leads on the brand's Conversions page";
export const NO_CALLRAIL_LEADS =
  "no CallRail outcomes chosen as leads: pick which calls and form submissions count on the brand's Conversions page";

/**
 * Leads from CallRail (ADR 0049): the chosen calls plus the chosen form submissions, two of
 * CallRail's own tables, one source, as `leads@ga4` adds several GA4 events. Never added to GA4's:
 * the bindings name CallRail, so a split CallRail can't make (`web.channel_group`) leaves its
 * connections out with a warning rather than making GA4's leads unsplittable. A day CallRail
 * synced with none of either reads 0.
 */
function callrailLeadBindings(calls: LeadCallRule, forms: LeadFormRule): Binding[] {
  const out: Binding[] = [];
  if (calls !== "none") out.push({ ...callCount(CALL_RULES[calls]), providers: ["callrail"] });
  if (forms !== "none") out.push({ ...formCount(FORM_RULES[forms]), providers: ["callrail"] });
  return out;
}

/** The lead sources (ADR 0013, 0049), each never added to another. */
const LEAD_SOURCES = ["ga4", "callrail"] as const;

/**
 * The lead bindings a query of these providers' connections reads (a sourced key, ADR 0042): GA4's
 * on GA4's, CallRail's on CallRail's, so `leads@callrail` splits by `call.source` though the brand
 * has GA4 events chosen too, and `leads@ga4` by `web.channel_group` as before.
 */
export function leadBindingsFor(
  bindings: readonly Binding[],
  providers: ReadonlySet<string>,
): Binding[] {
  return bindings.filter((b) =>
    // GA4's bindings name no provider: every query reads them but one of CallRail's alone.
    b.providers
      ? b.providers.some((p) => providers.has(p))
      : !(providers.size === 1 && providers.has("callrail")),
  );
}

/**
 * Why `leads` has no value for a query that reads only these providers' connections (a sourced
 * key, ADR 0042), given what the brand chose: `leads@callrail` with no CallRail outcomes chosen,
 * `leads@ga4` with no events, says so rather than answering no data. Null when it reads a source
 * with something chosen, or connections of another provider, which read nothing either way.
 */
export function leadsUnboundFor(
  providers: ReadonlySet<string>,
  brand: BrandChoices,
): string | null {
  if (providers.size === 0) return null;
  if (![...providers].every((p) => (LEAD_SOURCES as readonly string[]).includes(p))) return null;
  const ga4 = (brand.leadEvents?.length ?? 0) > 0;
  const callrail = callrailLeadBindings(brand.leadCallRule ?? "none", brand.leadForms ?? "none");
  if ((providers.has("ga4") && ga4) || (providers.has("callrail") && callrail.length > 0)) {
    return null;
  }
  return providers.has("callrail") ? NO_CALLRAIL_LEADS : NO_GA4_LEADS;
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

/** A picked metric as the brand's connections picked it (ADR 0044), for its binding. */
export interface PickedMetricRead {
  /** The platform's id for the metric, as wh.picked_daily keys it. */
  metric: string;
  /** Its family: it lands with every picked dimension of the same family (ADR 0044, Decision 3). */
  family: string;
  /** The brand's connections in reports that picked it. */
  connectionIds: readonly string[];
  providers: readonly string[];
  /** An amount, converted to the brand's currency. */
  amount: boolean;
  /** `sum` reads by day; anything else is counted per stored period. */
  aggregation: "sum" | "distinct";
}

/**
 * A picked metric (ADR 0044): its rows in wh.picked_daily under its own pick, by day, or for one
 * counting people at a stored period (`period`), read only for exactly that period. A metric
 * landed with a picked dimension is the same value split another way, so it's never read here.
 */
function pickedBinding(read: PickedMetricRead, period?: StoredPeriod): Binding {
  return {
    table: pickedDaily,
    connectionId: pickedDaily.connectionId,
    date: pickedDaily.date,
    measure: sql`${pickedDaily.amount}`,
    rows: sql`${pickedDaily.pickKey} = ${read.metric} and ${pickedDaily.metric} = ${read.metric} and ${pickedDaily.period} = ${period ?? "day"}`,
    connectionIds: read.connectionIds,
    providers: read.providers,
    ...(read.amount ? { currency: pickedDaily.currency } : {}),
    ...(period ? { period } : {}),
  };
}

export function resolveInput(
  input: string,
  scope: RevenueScope,
  basis: RevenueBasis = "net",
  brand: BrandChoices = {},
): Resolved {
  if (input.includes(NOT_FROM)) return resolveNotFrom(input, scope, basis, brand);
  if (input.includes(PAIRED)) return resolvePaired(input, scope, basis, brand);
  if (isCustomMetricKey(input)) return { bindings: [customBinding(input)] };
  if (isPickedMetricKey(input)) {
    const read = brand.pickedMetrics?.get(input);
    if (!read || read.connectionIds.length === 0) {
      return { unbound: "none of the brand's connections in reports picked it" };
    }
    // People, at each stored period (day, ISO week, month), never added across them.
    if (read.aggregation !== "sum") {
      return { bindings: (["day", "week", "month"] as const).map((p) => pickedBinding(read, p)) };
    }
    return { bindings: [pickedBinding(read)] };
  }
  if (input === "leads") {
    // GA4's chosen key events and CallRail's chosen outcomes, each its own source (ADR 0049).
    const ga4 =
      brand.leadEvents && brand.leadEvents.length > 0 ? leadBindings(brand.leadEvents) : [];
    const callrail = callrailLeadBindings(brand.leadCallRule ?? "none", brand.leadForms ?? "none");
    const bindings = [...ga4, ...callrail];
    if (bindings.length > 0) return { bindings };
    return { unbound: UNBOUND.leads ?? NO_GA4_LEADS };
  }
  if (input === "ad_leads" && brand.leadActions && brand.leadActions.length > 0) {
    return { bindings: [...(BINDINGS.ad_leads ?? []), ...googleLeads(brand.leadActions)] };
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
 * An input read only on the rows that report another (a paired rate's part, ADR 0023), or each of
 * several in turn (`ad_conversions~clicks`, ADR 0051): the input's own bindings, each narrowed to
 * the rows its table's binding of the other reads. A binding on a table the other isn't bound to
 * reads nothing, except a conversion action's rows, which read their campaign day's (below).
 */
function resolvePaired(
  key: string,
  scope: RevenueScope,
  basis: RevenueBasis,
  brand: BrandChoices,
): Resolved {
  const [input = "", ...ons] = key.split(PAIRED);
  let own = resolveInput(input, scope, basis, brand);
  for (const on of ons) {
    if ("unbound" in own) return own;
    const other = resolveInput(on, scope, basis, brand);
    if ("unbound" in other) return other;
    own = pairWith(own.bindings, other.bindings, input, on);
  }
  return own;
}

const ACTION_TABLES: readonly PgTable[] = [
  adConversionActionDaily,
  adDetailActionDaily,
  adDeviceActionDaily,
];

/**
 * Narrows `own` to the rows that report the input `other` is bound for (`on`).
 */
function pairWith(
  ownBindings: readonly Binding[],
  otherBindings: readonly Binding[],
  input: string,
  on: string,
): Resolved {
  // Paired by platform (ADR 0032): the other input names the platforms it reads, on whichever
  // tables, so this part, and each of its re-cuts, reads only those platforms' connections; and
  // where the other reads only some of a platform's connections (Google's chosen lead actions),
  // only those.
  const named = otherBindings.map((o) => o.providers);
  if (named.every((p) => p !== undefined)) {
    const limits = new Map<string, Set<string> | null>(); // provider -> connections, null: all
    for (const o of otherBindings) {
      for (const p of o.providers ?? []) {
        const seen = limits.get(p);
        if (seen === null) continue;
        limits.set(p, o.connectionIds ? new Set([...(seen ?? []), ...o.connectionIds]) : null);
      }
    }
    // A part on these platforms (and connections), its re-cuts narrowed the same way.
    const part = (b: Binding, providers: string[], ids?: string[]): Binding => {
      const { recuts, ...plain } = b;
      const narrowed: Binding = {
        ...plain,
        providers: b.providers ? b.providers.filter((p) => providers.includes(p)) : providers,
        ...(ids
          ? {
              connectionIds: b.connectionIds
                ? ids.filter((id) => b.connectionIds?.includes(id))
                : ids,
            }
          : {}),
      };
      return recuts
        ? { ...narrowed, recuts: recuts.map((r) => part(r, providers, ids)) }
        : narrowed;
    };
    return {
      bindings: ownBindings.flatMap((b) => {
        const reads = b.providers ? b.providers.filter((p) => limits.has(p)) : [...limits.keys()];
        const free = reads.filter((p) => limits.get(p) === null);
        const limited = reads.filter((p) => limits.get(p) !== null);
        const ids = limited.flatMap((p) => [...(limits.get(p) ?? [])]);
        const out: Binding[] = [];
        if (free.length > 0 || limited.length === 0) out.push(part(b, free));
        if (limited.length > 0) out.push(part(b, limited, ids));
        return out;
      }),
    };
  }
  // Each part, and each of its re-cuts, counts only the rows of its own table that report the
  // other input: a re-cut pairs with the other input's re-cut on the same table, or is dropped.
  const narrow = (b: Binding, pair: Binding): Binding => {
    const narrowed = and(...[b.rows, pair.rows, pair.filter].filter((r) => r !== undefined));
    // Only the platforms whose rows carry both parts are its sources (ADR 0042, 0046).
    const sources =
      b.sources && pair.sources
        ? b.sources.filter((p) => pair.sources?.includes(p))
        : (b.sources ?? pair.sources);
    return {
      ...b,
      ...(narrowed ? { rows: narrowed } : {}),
      ...(sources ? { sources } : {}),
    };
  };
  // A conversion action's rows have no clicks of their own, so they count only on the days their
  // campaign reports the other input (clicks, ADR 0051): a re-cut's clicks are null exactly when its
  // campaign total's are.
  const onCampaign = otherBindings.find((o) => o.table === adCampaignDaily && o.rows);
  const campaignDay = (b: Binding): Binding => {
    const reported = sql`exists (select 1 from ${adCampaignDaily} where ${adCampaignDaily.connectionId} = ${b.connectionId} and ${adCampaignDaily.campaignId} = ${b.campaignId} and ${adCampaignDaily.date} = ${b.date} and ${onCampaign?.rows})`;
    const { recuts, ...base } = b;
    return {
      ...base,
      rows: b.rows ? (and(b.rows, reported) ?? reported) : reported,
      ...(recuts ? { recuts: recuts.map(campaignDay) } : {}),
    };
  };
  const bindings = ownBindings.flatMap((b) => {
    const pair = otherBindings.find((o) => o.table === b.table);
    if (!pair && onCampaign && b.campaignId && ACTION_TABLES.includes(b.table)) {
      return [campaignDay(b)];
    }
    if (!pair) return [];
    const { recuts, ...base } = b;
    const paired = (recuts ?? []).flatMap((r) => {
      const match = pair.recuts?.find((o) => o.table === r.table);
      return match ? [narrow(r, match)] : [];
    });
    return [{ ...narrow(base, pair), ...(paired.length > 0 ? { recuts: paired } : {}) }];
  });
  if (bindings.length === 0) return { unbound: `${input} has no rows that report ${on}` };
  return { bindings };
}

/**
 * A rate's part read without some sources (`notFrom`, ADR 0058): the part's bindings, each
 * narrowed to the providers that land in its table but those, so a query leaves their connections
 * out of both parts. A Klaviyo and Attentive brand's SMS delivery rate is Klaviyo's alone.
 */
function resolveNotFrom(
  key: string,
  scope: RevenueScope,
  basis: RevenueBasis,
  brand: BrandChoices,
): Resolved {
  const [part = "", list = ""] = key.split(NOT_FROM);
  const not = list.split(",");
  const resolved = resolveInput(part, scope, basis, brand);
  if ("unbound" in resolved) return resolved;
  const without = (b: Binding): Binding => ({
    ...b,
    providers: (b.providers ?? landingProviders(b.table)).filter((p) => !not.includes(p)),
    ...(b.recuts ? { recuts: b.recuts.map(without) } : {}),
  });
  return { bindings: resolved.bindings.map(without) };
}

/** The providers whose streams land in a table, from the warehouse mappings. */
const landingProviders = (table: PgTable): string[] => [
  ...new Set(mappings.tableFeeds.filter((m) => m.table === table).map((m) => m.provider)),
];

/** Every input any catalog metric is built from. */
export function catalogInputs(): string[] {
  const inputs = new Set<string>();
  for (const metric of METRICS) {
    if (!isRate(metric)) inputs.add(metric.key);
    for (const key of inputsOf(metric)) inputs.add(key);
  }
  return [...inputs].filter((key) => getMetric(baseInput(key)) !== undefined);
}
