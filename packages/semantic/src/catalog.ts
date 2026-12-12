/**
 * The metric catalog: every metric is defined once, here (ADR 0004). Dashboards, targets, exports,
 * the API, MCP and the AI read these definitions through the semantic layer.
 *
 * Rules the definitions encode:
 * - Raw counts and amounts are inputs. Rates are derived from them and never stored.
 * - A rate over a period is a ratio of sums (sum of numerator / sum of denominator), never an
 *   average of daily rates.
 * - `clicks` and `impressions` are paid ad clicks and impressions only. Organic search has its own
 *   inputs, because adding Search Console clicks to ad clicks understates CPC by about half, and so
 *   do Merchant Center free listings (`listing_`).
 */

export type MetricUnit = "count" | "currency" | "percent" | "ratio";
/**
 * Which way is good news, by default: `up`, `down`, or `neutral` when it depends on the brand
 * (spend). It's only a default: views, reports and targets are to choose their own (ADR 0011),
 * so people can pick "up is good" or "down is good".
 */
export const METRIC_DIRECTIONS = ["up", "down", "neutral"] as const;
export type MetricDirection = (typeof METRIC_DIRECTIONS)[number];
/**
 * How a metric adds up over days:
 * - `sum`: add the days.
 * - `last`: the latest day's value (a level, such as keywords ranking in the top 10).
 * - `ratio`: recompute from the summed numerator and denominator.
 */
export type MetricAggregation = "sum" | "last" | "ratio";

interface BaseMetric {
  key: string;
  label: string;
  unit: MetricUnit;
  direction: MetricDirection;
}

export interface InputMetric extends BaseMetric {
  aggregation: "sum" | "last";
  /**
   * False when summing across days or sources overcounts (reach, users): the sum is still
   * returned, with an additivity warning.
   */
  additive: boolean;
  /**
   * An intermediate a rate is built from, never a number to show (ADR 0032): the API answers it,
   * but metric pickers, the MCP server's list and the assistant never offer it.
   */
  internal?: boolean;
}

export interface RateMetric extends BaseMetric {
  aggregation: "ratio";
  numerator: string;
  denominator: string;
  /** Applied after dividing: 100 for percentages, 1000 for CPM, otherwise 1. */
  multiplier: number;
  /**
   * Paired rows (ADR 0023): both parts read only the rows that report this input, so a source
   * that doesn't report it adds nothing to the other part. Cost per video view counts only the
   * spend of rows with video views, not Meta's spend over LinkedIn's views.
   */
  pairedOn?: string;
  /**
   * The platform estimates the denominator (ADR 0035: Google's eligible impressions), so the value
   * is approximate: people see it marked so, and the AI never states it as exact.
   */
  approximate?: true;
}

export type MetricDefinition = InputMetric | RateMetric;

const input = (
  key: string,
  label: string,
  opts: {
    unit?: MetricUnit;
    direction?: MetricDirection;
    aggregation?: "sum" | "last";
    additive?: boolean;
    internal?: boolean;
  } = {},
): InputMetric => ({
  key,
  label,
  unit: opts.unit ?? "count",
  direction: opts.direction ?? "up",
  aggregation: opts.aggregation ?? "sum",
  additive: opts.additive ?? true,
  ...(opts.internal ? { internal: true } : {}),
});

const rate = (
  key: string,
  label: string,
  numerator: string,
  denominator: string,
  opts: {
    unit?: MetricUnit;
    direction?: MetricDirection;
    multiplier?: number;
    pairedOn?: string;
    approximate?: true;
  } = {},
): RateMetric => {
  const unit = opts.unit ?? "percent";
  return {
    key,
    label,
    unit,
    direction: opts.direction ?? "up",
    aggregation: "ratio",
    numerator,
    denominator,
    multiplier: opts.multiplier ?? (unit === "percent" ? 100 : 1),
    ...(opts.pairedOn ? { pairedOn: opts.pairedOn } : {}),
    ...(opts.approximate ? { approximate: true as const } : {}),
  };
};

export const METRICS: readonly MetricDefinition[] = [
  // Inputs: raw counts and amounts, as connectors land them.
  input("impressions", "Impressions"),
  input("clicks", "Clicks"),
  // More spend is good news for one brand and bad for another.
  input("spend", "Spend", { unit: "currency", direction: "neutral" }),
  input("leads", "Leads"),
  input("orders", "Orders"),
  input("revenue", "Revenue", { unit: "currency" }),
  // Shopify's own sales lines, signed as its reports sign them: gross sales, plus discounts and
  // returns (both negative), is net sales.
  input("gross_sales", "Gross sales", { unit: "currency" }),
  // Neutral: both are negative, and more of either isn't simply good or bad news.
  input("discounts", "Discounts", { unit: "currency", direction: "neutral" }),
  input("returns", "Returns", { unit: "currency", direction: "neutral" }),
  input("delivered", "Delivered"),
  input("opens", "Opens"),
  input("email_clicks", "Email clicks"),
  input("unsubscribes", "Unsubscribes"),
  // Klaviyo (ADR 0032). Each account counts conversions of the one metric it names, usually Placed
  // Order; their value never adds into `revenue`, since Klaviyo credits itself.
  input("email_recipients", "Email recipients"),
  input("email_bounces", "Email bounces", { direction: "down" }),
  input("email_conversions", "Email conversions"),
  input("email_conversion_value", "Email conversion value", { unit: "currency" }),
  input("sessions", "Sessions"),
  input("page_views", "Page views"),
  // GA4's own totals (ADR 0032). Key events are every key event, of every name: GA4's headline
  // count, not leads, which are the brand's chosen ones (ADR 0013). Total revenue is GA4's
  // (purchases, subscriptions and ad revenue) and never adds into `revenue`: Shopify is the ground
  // truth for sales.
  input("engaged_sessions", "Engaged sessions"),
  input("key_events", "Key events"),
  input("web_total_revenue", "Site revenue (GA4)", { unit: "currency" }),
  input("organic_sessions", "Organic sessions"),
  input("organic_conversions", "Organic conversions"),
  input("search_impressions", "Search impressions"),
  input("search_clicks", "Search clicks"),
  // Search Console's position times impressions, so average position is a ratio of sums.
  input("search_position_impressions", "Search position × impressions", {
    direction: "neutral",
    internal: true,
  }),
  input("keywords_top_10", "Keywords in top 10", { aggregation: "last" }),
  input("keywords_top_3", "Keywords in top 3", { aggregation: "last" }),
  input("reach", "Reach", { additive: false }),
  // The impressions of the same stored week or month as reach (ADR 0035), so frequency divides
  // within one row; never the daily impressions, which cover other campaigns and days.
  input("reach_impressions", "Impressions in the reach period", {
    direction: "neutral",
    additive: false,
    internal: true,
  }),
  input("engagements", "Engagements"),
  input("followers_gained", "New followers"),
  // Merchant Center free listings (ADR 0022): neither paid clicks nor organic search clicks, so
  // they have names of their own and never add into either.
  input("listing_impressions", "Free listing impressions"),
  input("listing_clicks", "Free listing clicks"),
  input("listing_conversions", "Free listing conversions"),
  input("listing_conversion_value", "Free listing conversion value", { unit: "currency" }),
  // HubSpot's CRM (ADR 0022). Deals are outcomes in the CRM, never store revenue: Shopify stays
  // the ground truth for that, so won revenue never adds into `revenue`.
  input("crm_contacts", "New contacts"),
  input("deals_created", "Deals created"),
  input("pipeline_created", "Pipeline created", { unit: "currency" }),
  input("deals_won", "Deals won"),
  input("deals_lost", "Deals lost", { direction: "down" }),
  input("deals_closed", "Deals closed", { direction: "neutral" }),
  input("won_revenue", "Won revenue", { unit: "currency" }),
  // Won deals that have an amount, so deals with none don't pull the average down.
  input("won_deals_with_amount", "Won deals with an amount"),
  // Engagement on ads (ADR 0023), apart from organic `social_engagements` (ADR 0022) so the two never sum.
  input("paid_engagements", "Paid engagements"),
  // The platforms' own conversions, with no setup (ADR 0032): Google Ads' primary actions plus
  // Meta's and TikTok's purchases. Not attributed `orders`, which are the brand's chosen purchase
  // actions (ADR 0016), and never GA4's key events, which count an ad-driven purchase again.
  input("ad_conversions", "Ad conversions"),
  input("ad_conversion_value", "Ad conversion value", { unit: "currency" }),
  // Lead form actions on ad platforms: not `leads`, the brand's chosen GA4 key events (ADR 0013).
  input("ad_leads", "Ad leads"),
  // Meta's actions: link clicks, post engagement (not `paid_engagements`, the platforms' own
  // totals, ADR 0023) and appointments scheduled, kept apart from leads.
  input("link_clicks", "Link clicks"),
  input("post_engagements", "Post engagements"),
  input("appointments", "Appointments scheduled"),
  input("video_views", "Video views"),
  input("likes", "Likes"),
  input("comments", "Comments"),
  input("shares", "Shares"),
  input("follows", "Follows"),
  // Below the campaign (ADR 0035). Google's own conversion columns: all conversions count
  // secondary actions, so they never add into `ad_conversions` or the brand's purchases.
  input("all_conversions", "All conversions"),
  input("all_conversion_value", "All conversion value", { unit: "currency" }),
  input("view_through_conversions", "View-through conversions"),
  input("cart_revenue", "Cart revenue (Google Ads)", { unit: "currency" }),
  // Video watch depth. Each platform counts a view its own way; the docs say how.
  input("video_views_2s", "2-second video views"),
  input("video_views_6s", "6-second video views"),
  input("thruplays", "ThruPlays"),
  input("video_p25", "Video watched to 25%"),
  input("video_p50", "Video watched to 50%"),
  input("video_p75", "Video watched to 75%"),
  input("video_completions", "Video completions"),
  // Google's search impression share, as the counts behind it (ADR 0035): Search network
  // impressions, and the eligible impressions Google estimates, lost to budget and to rank.
  input("search_share_impressions", "Search network impressions", {
    direction: "neutral",
    internal: true,
  }),
  input("search_eligible_impressions", "Eligible search impressions", {
    direction: "neutral",
    internal: true,
  }),
  input("search_lost_budget_impressions", "Search impressions lost to budget", {
    direction: "neutral",
    internal: true,
  }),
  input("search_lost_rank_impressions", "Search impressions lost to rank", {
    direction: "neutral",
    internal: true,
  }),

  // Rates: derived from the inputs above, never stored, never averaged.
  rate("ctr", "Click-through rate", "clicks", "impressions"),
  rate("cost_per_click", "Cost per click", "spend", "clicks", {
    unit: "currency",
    direction: "down",
  }),
  rate("cpm", "Cost per thousand impressions", "spend", "impressions", {
    unit: "currency",
    direction: "down",
    multiplier: 1000,
  }),
  rate("cost_per_lead", "Cost per lead", "spend", "leads", { unit: "currency", direction: "down" }),
  rate("cost_per_order", "Cost per order", "spend", "orders", {
    unit: "currency",
    direction: "down",
  }),
  rate("roas", "Return on ad spend", "revenue", "spend", { unit: "ratio" }),
  rate("aov", "Average order value", "revenue", "orders", { unit: "currency" }),
  rate("open_rate", "Open rate", "opens", "delivered"),
  rate("click_rate", "Click rate", "email_clicks", "delivered"),
  rate("unsubscribe_rate", "Unsubscribe rate", "unsubscribes", "delivered", { direction: "down" }),
  rate("email_bounce_rate", "Email bounce rate", "email_bounces", "email_recipients", {
    direction: "down",
  }),
  // GA4's engagement rate, apart from the social `engagement_rate` (engagements over reach).
  rate("web_engagement_rate", "Site engagement rate", "engaged_sessions", "sessions"),
  rate(
    "organic_conversion_rate",
    "Organic conversion rate",
    "organic_conversions",
    "organic_sessions",
  ),
  rate("search_ctr", "Search click-through rate", "search_clicks", "search_impressions"),
  // Impression-weighted, as Search Console weights it. Position 1 is the top, so down is good.
  rate(
    "search_average_position",
    "Average search position",
    "search_position_impressions",
    "search_impressions",
    { unit: "ratio", direction: "down" },
  ),
  rate("engagement_rate", "Engagement rate", "engagements", "reach"),
  // Impressions per person reached, within one stored week or month (ADR 0035).
  rate("frequency", "Frequency", "reach_impressions", "reach", {
    unit: "ratio",
    direction: "neutral",
  }),
  rate("listing_ctr", "Free listing click-through rate", "listing_clicks", "listing_impressions"),
  rate(
    "listing_conversion_rate",
    "Free listing conversion rate",
    "listing_conversions",
    "listing_clicks",
  ),
  rate("deal_win_rate", "Deal win rate", "deals_won", "deals_closed"),
  rate("average_deal_size", "Average deal size", "won_revenue", "won_deals_with_amount", {
    unit: "currency",
  }),
  rate("cost_per_video_view", "Cost per video view", "spend", "video_views", {
    unit: "currency",
    direction: "down",
    pairedOn: "video_views",
  }),
  rate("video_view_rate", "Video view rate", "video_views", "impressions", {
    pairedOn: "video_views",
  }),
  rate("video_completion_rate", "Video completion rate", "video_completions", "impressions", {
    pairedOn: "video_completions",
  }),
  rate("cost_per_thruplay", "Cost per ThruPlay", "spend", "thruplays", {
    unit: "currency",
    direction: "down",
    pairedOn: "thruplays",
  }),
  rate(
    "search_impression_share",
    "Search impression share",
    "search_share_impressions",
    "search_eligible_impressions",
    { approximate: true },
  ),
  rate(
    "search_lost_is_budget",
    "Search lost IS (budget)",
    "search_lost_budget_impressions",
    "search_eligible_impressions",
    { direction: "down", approximate: true },
  ),
  rate(
    "search_lost_is_rank",
    "Search lost IS (rank)",
    "search_lost_rank_impressions",
    "search_eligible_impressions",
    { direction: "down", approximate: true },
  ),
  rate("cost_per_paid_engagement", "Cost per paid engagement", "spend", "paid_engagements", {
    unit: "currency",
    direction: "down",
    pairedOn: "paid_engagements",
  }),
  rate("paid_engagement_rate", "Paid engagement rate", "paid_engagements", "impressions", {
    pairedOn: "paid_engagements",
  }),
  // Paired by platform (ADR 0032): only the spend and clicks of the platforms that report them.
  rate("cost_per_ad_conversion", "Cost per ad conversion", "spend", "ad_conversions", {
    unit: "currency",
    direction: "down",
    pairedOn: "ad_conversions",
  }),
  rate("ad_conversion_rate", "Ad conversion rate", "ad_conversions", "clicks", {
    pairedOn: "ad_conversions",
  }),
  rate("ad_roas", "Ad conversion ROAS", "ad_conversion_value", "spend", {
    unit: "ratio",
    pairedOn: "ad_conversions",
  }),
  rate("cost_per_ad_lead", "Cost per ad lead", "spend", "ad_leads", {
    unit: "currency",
    direction: "down",
    pairedOn: "ad_leads",
  }),
];

const BY_KEY = new Map(METRICS.map((m) => [m.key, m]));

/** The metrics people pick from: every catalog metric but internal intermediates (ADR 0032). */
export const LISTED_METRICS: readonly MetricDefinition[] = METRICS.filter(
  (m) => !("internal" in m && m.internal),
);

export function getMetric(key: string): MetricDefinition | undefined {
  return BY_KEY.get(key);
}

/**
 * Custom metrics (ADR 0015): `custom.` and the key a sheet column's header makes, such as
 * `custom.offline_leads`. They aren't in the catalog, because people name them: each is a sum over
 * days and connections, with no currency and no direction of its own.
 */
export const CUSTOM_METRIC_PREFIX = "custom.";
const CUSTOM_KEY =
  /^custom\.[\p{Ll}\p{Lo}\p{Lm}\p{N}](?:[\p{Ll}\p{Lo}\p{Lm}\p{M}\p{N}_]{0,62}[\p{Ll}\p{Lo}\p{Lm}\p{M}\p{N}])?$/u;

export function isCustomMetricKey(key: string): boolean {
  return CUSTOM_KEY.test(key);
}

/** A catalog metric, or the definition of a custom one; undefined for anything else. */
export function metricDefinition(key: string): MetricDefinition | undefined {
  const metric = getMetric(key);
  if (metric) return metric;
  if (!isCustomMetricKey(key)) return undefined;
  return {
    key,
    label: key.slice(CUSTOM_METRIC_PREFIX.length),
    unit: "count",
    direction: "neutral",
    aggregation: "sum",
    additive: true,
  };
}

export function isRate(metric: MetricDefinition): metric is RateMetric {
  return metric.aggregation === "ratio";
}

/** Joins an input to the one whose rows it's read on: `spend~video_views`. */
export const PAIRED = "~";

/**
 * The key a rate's part is read under: the input itself, or, for a paired rate, the input read
 * only on the rows that report the pairing input.
 */
export function partKey(metric: RateMetric, part: "numerator" | "denominator"): string {
  const input = metric[part];
  return metric.pairedOn && metric.pairedOn !== input
    ? `${input}${PAIRED}${metric.pairedOn}`
    : input;
}

/** The catalog input a part key reads: `spend~video_views` reads `spend`. */
export function baseInput(key: string): string {
  return key.split(PAIRED)[0] ?? key;
}

/** The inputs a metric is built from: itself for an input, numerator and denominator for a rate. */
export function inputsOf(metric: MetricDefinition): string[] {
  return isRate(metric)
    ? [partKey(metric, "numerator"), partKey(metric, "denominator")]
    : [metric.key];
}

/**
 * Metrics built from revenue or orders. These differ by where they're read: whole-store sales in
 * Shopify, or what an ad platform attributes to itself.
 */
export function isRevenueMetric(key: string): boolean {
  const metric = getMetric(key);
  return metric
    ? inputsOf(metric).some((k) => ["revenue", "orders"].includes(baseInput(k)))
    : false;
}

export const REVENUE_SCOPES = ["whole_store", "attributed"] as const;
export type RevenueScope = (typeof REVENUE_SCOPES)[number];

/**
 * What whole-store revenue counts: `net` sales (after discounts, returns netted) or Shopify's
 * `gross` sales (before discounts and returns). Marketers who don't own returns report gross;
 * internal teams report net. Attributed revenue is the ad platform's value either way.
 */
export const REVENUE_BASES = ["net", "gross"] as const;
export type RevenueBasis = (typeof REVENUE_BASES)[number];
