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

/** `seconds` is a duration (ADR 0033), shown as minutes and seconds. */
export type MetricUnit = "count" | "currency" | "percent" | "ratio" | "seconds";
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
 * - `distinct`: count what the period's rows name, each once (customers, ADR 0034): never summed
 *   across days, connections or groups.
 * - `cumulative`: add every day up to the period's last, not only the period's (ADR 0022, built
 *   with ADR 0047's reviews): a running total such as every review ever written.
 * - `ratio`: recompute from the summed numerator and denominator.
 */
export type MetricAggregation = "sum" | "last" | "distinct" | "cumulative" | "ratio";

interface BaseMetric {
  key: string;
  label: string;
  unit: MetricUnit;
  direction: MetricDirection;
}

export interface InputMetric extends BaseMetric {
  aggregation: "sum" | "last" | "distinct" | "cumulative";
  /**
   * False when summing across days or sources overcounts (reach, users): the sum is still
   * returned, with an additivity warning.
   */
  additive: boolean;
  /**
   * Distinct people (GA4's users), stored for each whole day, ISO week and month (ADR 0033): a
   * period is answered only where it is exactly one of those, never summed from others.
   */
  byPeriod?: boolean;
  /**
   * Stored per calendar month as a level (ADR 0022's SEO figures, ADR 0002): a result row answers
   * only where it is exactly one whole month and one stored row, never a sum of months, domains or
   * markets; any other row is null, with `not_by_period`. Implies `byPeriod`.
   */
  monthly?: boolean;
  /**
   * An intermediate a rate is built from, never a number to show (ADR 0032): the API answers it,
   * but metric pickers, the MCP server's list and the assistant never offer it.
   */
  internal?: boolean;
  /**
   * For a level (`last`): read on the day before each period starts, not its latest day in the
   * period (ADR 0048: churn's denominator is the active count the day before). A period whose day
   * before has no value has none, with `no_snapshot`.
   */
  opening?: boolean;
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
   * spend of rows with video views, not Meta's spend over LinkedIn's views. Several inputs pair on
   * all of them (ADR 0051: ad conversion rate counts only rows with both conversions and clicks).
   */
  pairedOn?: string | readonly string[];
  /**
   * Paired rows (ADR 0022): each part reads only the rows that report the other, so only the rows
   * (subject-days) where both are reported count. For a rate whose parts share a table, where
   * platforms report different measures on it: YouTube's engagements with no impressions beside
   * them never inflate another platform's engagement rate.
   */
  pairedRows?: true;
  /**
   * The platform estimates the denominator (ADR 0035: Google's eligible impressions), so the value
   * is approximate: people see it marked so, and the AI never states it as exact.
   */
  approximate?: true;
  /**
   * Sources this rate never reads, though both its parts do (ADR 0058, item 2): a platform that
   * stores the denominator as a copy of the numerator, so the rate would always be 100%. Attentive
   * stores a text's delivered as its sends (ADR 0055), so it's no source of the SMS delivery rate,
   * while its click and unsubscribe rates still read delivered. Asking for the rate there is
   * refused as a source the metric doesn't have.
   */
  notFrom?: readonly string[];
}

export type MetricDefinition = InputMetric | RateMetric;

const input = (
  key: string,
  label: string,
  opts: {
    unit?: MetricUnit;
    direction?: MetricDirection;
    aggregation?: "sum" | "last" | "distinct" | "cumulative";
    additive?: boolean;
    internal?: boolean;
    byPeriod?: boolean;
    monthly?: boolean;
    opening?: boolean;
  } = {},
): InputMetric => ({
  key,
  label,
  unit: opts.unit ?? "count",
  direction: opts.direction ?? "up",
  aggregation: opts.aggregation ?? "sum",
  // A distinct count over a period isn't the sum of its days', nor a running total its periods'.
  additive: opts.monthly
    ? false
    : (opts.additive ?? (opts.aggregation !== "distinct" && opts.aggregation !== "cumulative")),
  ...(opts.internal ? { internal: true } : {}),
  ...(opts.byPeriod || opts.monthly ? { byPeriod: true } : {}),
  ...(opts.monthly ? { monthly: true } : {}),
  ...(opts.opening ? { opening: true } : {}),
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
    pairedOn?: string | readonly string[];
    pairedRows?: true;
    approximate?: true;
    notFrom?: readonly string[];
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
    ...(opts.pairedRows ? { pairedRows: true as const } : {}),
    ...(opts.approximate ? { approximate: true as const } : {}),
    ...(opts.notFrom ? { notFrom: opts.notFrom } : {}),
  };
};

/** The ages organic posts are compared at, in days (ADR 0052): 7 by default, 1 and 30 beside it. */
export const POST_AGES = [1, 7, 30] as const;
export type PostAge = (typeof POST_AGES)[number];
const ageLabel = (age: number) => (age === 1 ? "1 day" : `${age} days`);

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
  // The rest of Shopify's sales report (ADR 0034): taxes and shipping, each with returns netted,
  // and total sales, what customers paid: net sales, shipping, duties, fees and taxes.
  input("taxes", "Taxes", { unit: "currency", direction: "neutral" }),
  input("shipping", "Shipping", { unit: "currency", direction: "neutral" }),
  input("total_sales", "Total sales", { unit: "currency" }),
  // Units on product lines: sold (orders and edits), taken back (negative), and the two netted.
  input("units_sold", "Units sold"),
  input("units_returned", "Units returned", { direction: "neutral" }),
  input("net_units", "Net units sold"),
  // New and returning customers, by Shopify's customer order index (ADR 0034): a customer's first
  // order is new, each later one returning. Each new customer has exactly one first order, so new
  // customer orders count new customers, and add up across days.
  input("new_customer_orders", "New customer orders"),
  input("returning_customer_orders", "Returning customer orders"),
  // Orders whose customer type Shopify knows: the returning rate's denominator, so orders with
  // no online visit (most point of sale) don't read as new.
  input("typed_orders", "Orders with a customer type", { internal: true }),
  input("new_customer_revenue", "New customer revenue", { unit: "currency" }),
  input("returning_customer_revenue", "Returning customer revenue", { unit: "currency" }),
  // Customers by their pseudonymous key (ADR 0034), each counted once in a period.
  input("customers", "Customers", { aggregation: "distinct" }),
  input("returning_customers", "Returning customers", { aggregation: "distinct" }),
  // Orders and net sales with a customer key: per-customer rates' numerators, so guest checkouts
  // and shops without read_customers count on neither side.
  input("keyed_orders", "Orders with a customer key", { internal: true }),
  input("keyed_revenue", "Net sales with a customer key", { unit: "currency", internal: true }),
  input("delivered", "Delivered"),
  input("opens", "Opens"),
  input("email_clicks", "Email clicks"),
  input("unsubscribes", "Unsubscribes", { direction: "down" }),
  // Klaviyo (ADR 0032). Each account counts conversions of the one metric it names, usually Placed
  // Order; their value never adds into `revenue`, since Klaviyo credits itself.
  input("email_recipients", "Email recipients"),
  input("email_bounces", "Email bounces", { direction: "down" }),
  input("email_conversions", "Email conversions"),
  input("email_conversion_value", "Email conversion value", { unit: "currency" }),
  // SMS (ADR 0058): the email tables' `sms` rows, never added into email. A text has no open.
  input("sms_sent", "SMS sent"),
  input("sms_delivered", "SMS delivered"),
  input("sms_failed", "SMS failed", { direction: "down" }),
  input("sms_clicks", "SMS clicks"),
  input("sms_unsubscribes", "SMS unsubscribes", { direction: "down" }),
  input("sms_conversions", "SMS conversions"),
  input("sms_conversion_value", "SMS conversion value", { unit: "currency" }),
  input("sessions", "Sessions"),
  input("page_views", "Page views"),
  // GA4's own totals (ADR 0032). Key events are every key event, of every name: GA4's headline
  // count, not leads, which are the brand's chosen ones (ADR 0013). Total revenue is GA4's
  // (purchases, subscriptions and ad revenue) and never adds into `revenue`: Shopify is the ground
  // truth for sales.
  input("engaged_sessions", "Engaged sessions"),
  input("key_events", "Key events"),
  input("web_total_revenue", "Site revenue (GA4)", { unit: "currency" }),
  // GA4's wider data (ADR 0033): the funnel, new users and events. Its purchases and revenue never
  // add into `orders` or `revenue`, which are Shopify's: GA4 misses ad-blocked and server-side orders.
  input("new_users", "New users"),
  input("event_count", "Events", { direction: "neutral" }),
  input("add_to_carts", "Add to carts"),
  input("checkouts", "Checkouts"),
  input("web_purchases", "Site purchases (GA4)"),
  input("web_purchase_revenue", "Purchase revenue (GA4)", { unit: "currency" }),
  input("bounced_sessions", "Bounced sessions", { direction: "down" }),
  // The sum of every event's `value` parameter, in the property's currency.
  input("event_value", "Event value (GA4)", { unit: "currency" }),
  // GA4's engagement time in seconds: average engagement time's numerator.
  input("engagement_seconds", "Engagement time", {
    unit: "seconds",
    direction: "neutral",
    internal: true,
  }),
  // GA4's items (ADR 0033): item-scoped counts, by product, never added into the site's funnel.
  input("items_viewed", "Items viewed"),
  input("items_added_to_cart", "Items added to cart"),
  input("items_checked_out", "Items checked out"),
  input("items_purchased", "Items purchased"),
  input("item_revenue", "Item revenue (GA4)", { unit: "currency" }),
  // GA4's distinct users for a whole day, week or month, never summed across them (ADR 0033).
  input("web_users", "Users", { additive: false, byPeriod: true }),
  input("web_total_users", "Total users", { additive: false, byPeriod: true }),
  input("web_returning_users", "Returning users", { additive: false, byPeriod: true }),
  input("organic_sessions", "Organic sessions"),
  input("organic_conversions", "Organic conversions"),
  input("search_impressions", "Search impressions"),
  input("search_clicks", "Search clicks"),
  // Search Console's position times impressions, so average position is a ratio of sums.
  input("search_position_impressions", "Search position × impressions", {
    direction: "neutral",
    internal: true,
  }),
  // Rank tracking (ADR 0022): the keywords a rank tracker follows, each day it checked them. The
  // counts are levels, each tracking campaign's latest checked day in the period: summed across
  // days they'd be keyword-days, not keywords.
  input("keywords_tracked", "Keywords tracked", { aggregation: "last", direction: "neutral" }),
  input("keywords_ranked", "Keywords ranked", { aggregation: "last" }),
  input("keywords_top_10", "Keywords in top 10", { aggregation: "last" }),
  input("keywords_top_3", "Keywords in top 3", { aggregation: "last" }),
  // Average rank's and visibility's parts, sums over tracked keyword-days (ADR 0022, 0036): only
  // the days with a position count toward average rank, and only those with a visibility toward it.
  input("rank_position_sum", "Rank position sum", { direction: "neutral", internal: true }),
  input("ranked_keyword_days", "Ranked keyword-days", { direction: "neutral", internal: true }),
  input("visibility_sum", "Visibility sum", { direction: "neutral", internal: true }),
  input("visibility_keyword_days", "Keyword-days with a visibility", {
    direction: "neutral",
    internal: true,
  }),
  input("rank_est_traffic", "Estimated traffic from tracked keywords"),
  // A domain's SEO figures (ADR 0022, 0036), as of a month: each provider's estimate from its own
  // crawl, never another provider's, and never summed across months, domains or markets. The
  // brand's own domain only; competitors are read by `seo.domain`.
  input("organic_keywords", "Organic keywords", { monthly: true }),
  input("organic_traffic_est", "Estimated organic traffic", { monthly: true }),
  input("organic_traffic_value", "Organic traffic value", { unit: "currency", monthly: true }),
  // Every keyword the domain ranks for in the top 3 or 10, not only tracked ones (ADR 0036).
  input("organic_keywords_top_3", "Organic keywords in top 3", { monthly: true }),
  input("organic_keywords_top_10", "Organic keywords in top 10", { monthly: true }),
  input("referring_domains", "Referring domains", { monthly: true }),
  input("backlinks", "Backlinks", { monthly: true }),
  // Semrush's own score, 0 to 100: never compared with another provider's (ADR 0036).
  input("authority_score", "Authority Score", { monthly: true }),
  // Reviews (ADR 0022, bound to product reviews by ADR 0047): published reviews created in the
  // period, their stars, and running totals since the first. Every review here is rated, but the
  // rating inputs stay apart so a source with unrated reviews (Business Profile) divides by rated
  // ones only.
  input("new_reviews", "New reviews"),
  input("new_review_rating_sum", "New review stars", { internal: true }),
  input("new_rated_reviews", "New rated reviews", { internal: true }),
  input("reviews_total", "Reviews", { aggregation: "cumulative" }),
  input("rating_sum_total", "Review stars to date", { aggregation: "cumulative", internal: true }),
  input("rated_reviews_total", "Rated reviews to date", {
    aggregation: "cumulative",
    internal: true,
  }),
  // Each platform's own verified definition (ADR 0047): Okendo's verified reviewer, Judge.me's
  // and Yotpo's verified buyer.
  input("new_verified_reviews", "New verified reviews"),
  input("reach", "Reach", { additive: false }),
  // The impressions of the same stored week or month as reach (ADR 0035), so frequency divides
  // within one row; never the daily impressions, which cover other campaigns and days.
  input("reach_impressions", "Impressions in the reach period", {
    direction: "neutral",
    additive: false,
    internal: true,
  }),
  input("engagements", "Engagements"),
  // Organic social (ADR 0022): one set for every platform, named social_ so organic engagement
  // never adds into paid (`likes`, `video_views` and the like are the ad platforms', ADR 0023).
  input("social_impressions", "Social impressions"),
  input("social_video_views", "Social video views"),
  input("social_watch_minutes", "Watch time (minutes)"),
  input("social_clicks", "Social clicks"),
  // Clicks off the platform to a link the account set (ADR 0050): a Pin's destination, a TikTok
  // profile's bio link. Apart from social_clicks, which stay on the platform.
  input("social_outbound_clicks", "Social outbound clicks"),
  input("social_likes", "Social likes"),
  input("social_comments", "Social comments"),
  input("social_shares", "Social shares"),
  // Reactions, comments and shares on every platform, and saves where a platform reports them:
  // clicks stay apart, so it compares across platforms (ADR 0022, settled answer 7; ADR 0046).
  input("social_engagements", "Social engagements"),
  // Meta's views (ADR 0046): times content was played or displayed, counted differently from
  // impressions, so never added to them; nor video views, which are plays of video only.
  input("social_views", "Social views"),
  input("social_saves", "Social saves"),
  // A platform's own engagement figure (Meta's total interactions and post engagements), kept
  // beside social_engagements, never in it: each platform counts it its own way.
  input("social_platform_engagements", "Platform's own engagements"),
  // People reached, at the platform's own periods (ADR 0046): never added up (ADR 0002).
  input("social_reach", "Social reach", { additive: false }),
  // Followers, which only organic social has: gross gains (organic and paid), paid gains, losses,
  // the net change, and the follower count, a level read as each account's last day.
  input("followers_gained", "New followers"),
  input("followers_gained_paid", "Paid followers gained", { direction: "neutral" }),
  input("followers_lost", "Followers lost", { direction: "down" }),
  input("net_followers", "Net followers"),
  input("followers", "Followers", { aggregation: "last" }),
  // Creative launches (ADR 0053): ads counted on their first day with impressions, so how often a
  // team refreshes creative is a chart. Neither more nor fewer is simply good news.
  input("ads_launched", "Ads launched", { direction: "neutral" }),
  // Posting activity (ADR 0052): posts by the day they were published, in the brand's zone.
  input("social_posts_published", "Posts published"),
  // Organic posts measured at the same age (ADR 0052): each post's lifetime counters 1, 7 or 30
  // days after it was published, read from that day's snapshot, by the day it was published. A post
  // younger than the age, or without that day's snapshot, has no value. Over many posts they add
  // up; reach counts people, who can be reached by more than one post.
  ...POST_AGES.flatMap((age) => [
    input(`post_views_${age}d`, `Post views (${ageLabel(age)})`),
    input(`post_reach_${age}d`, `Post reach (${ageLabel(age)})`, { additive: false }),
    input(`post_engagements_${age}d`, `Post engagements (${ageLabel(age)})`),
    input(`posts_measured_${age}d`, `Posts measured (${ageLabel(age)})`, { direction: "neutral" }),
  ]),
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
  // Recharge (ADR 0048), its own source beside Shopify's: subscription revenue is never store
  // revenue. New and canceled count subscriptions on the day each was created or canceled; active
  // is the daily snapshot alone, from the day the store was connected.
  input("subscriptions_new", "New subscriptions"),
  input("subscriptions_canceled", "Canceled subscriptions", { direction: "down" }),
  input("subscriptions_active", "Active subscriptions", { aggregation: "last" }),
  input("subscriptions_active_before", "Active subscriptions the day before", {
    aggregation: "last",
    internal: true,
    opening: true,
  }),
  input("subscription_charges", "Subscription charges"),
  // Net of discounts and refunds, before tax and shipping: the closest match to net sales.
  input("subscription_revenue", "Subscription revenue", { unit: "currency" }),
  input("subscription_refunds", "Subscription refunds", { unit: "currency", direction: "down" }),
  // Calls and form submissions (ADR 0049), each its call tracking provider's own source. Inbound
  // calls only; qualified is what the team marked a good lead, never the provider's own "leads".
  // Values are what a team typed on a call or submission: never revenue.
  input("calls", "Calls"),
  input("answered_calls", "Answered calls"),
  input("missed_calls", "Missed calls", { direction: "down" }),
  input("voicemail_calls", "Voicemails", { direction: "neutral" }),
  input("first_time_calls", "First-time calls"),
  input("qualified_calls", "Qualified calls"),
  // Talk time of answered calls: average call duration's numerator.
  input("call_duration_seconds", "Talk time", {
    unit: "seconds",
    direction: "neutral",
    internal: true,
  }),
  input("call_value", "Call value", { unit: "currency" }),
  input("form_submissions", "Form submissions"),
  input("first_time_form_submissions", "First-time form submissions"),
  input("qualified_form_submissions", "Qualified form submissions"),
  input("form_submission_value", "Form submission value", { unit: "currency" }),
  // Affiliate results (ADR 0056), each network its own source: pending and approved actions, never
  // reversed ones. Affiliate sales are never revenue, and commission is never spend (ADR 0042).
  input("affiliate_actions", "Affiliate actions"),
  input("affiliate_sales", "Affiliate sales", { unit: "currency" }),
  input("affiliate_commission", "Affiliate commission", {
    unit: "currency",
    direction: "neutral",
  }),
  input("affiliate_clicks", "Affiliate clicks"),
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
  // Paired on clicks (ADR 0051): a platform that doesn't report clicks adds no impressions or spend.
  rate("ctr", "Click-through rate", "clicks", "impressions", { pairedOn: "clicks" }),
  rate("cost_per_click", "Cost per click", "spend", "clicks", {
    unit: "currency",
    direction: "down",
    pairedOn: "clicks",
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
  rate("units_per_order", "Units per order", "units_sold", "orders", { unit: "ratio" }),
  rate(
    "returning_customer_rate",
    "Returning customer rate",
    "returning_customer_orders",
    "typed_orders",
  ),
  rate("cost_per_new_customer", "Cost per new customer", "spend", "new_customer_orders", {
    unit: "currency",
    direction: "down",
  }),
  rate("orders_per_customer", "Orders per customer", "keyed_orders", "customers", {
    unit: "ratio",
  }),
  rate("revenue_per_customer", "Revenue per customer", "keyed_revenue", "customers", {
    unit: "currency",
  }),
  rate("returning_customer_share", "Returning customer share", "returning_customers", "customers"),
  rate("open_rate", "Open rate", "opens", "delivered"),
  rate("click_rate", "Click rate", "email_clicks", "delivered"),
  rate("unsubscribe_rate", "Unsubscribe rate", "unsubscribes", "delivered", { direction: "down" }),
  rate("email_bounce_rate", "Email bounce rate", "email_bounces", "email_recipients", {
    direction: "down",
  }),
  rate("sms_click_rate", "SMS click rate", "sms_clicks", "sms_delivered"),
  rate("sms_unsubscribe_rate", "SMS unsubscribe rate", "sms_unsubscribes", "sms_delivered", {
    direction: "down",
  }),
  // Attentive's feed has no text delivery event, so its delivered is its sends (ADR 0055).
  rate("sms_delivery_rate", "SMS delivery rate", "sms_delivered", "sms_sent", {
    notFrom: ["attentive"],
  }),
  // GA4's engagement rate, apart from the social `engagement_rate` (engagements over reach).
  rate("web_engagement_rate", "Site engagement rate", "engaged_sessions", "sessions"),
  // GA4's own bounce rate: the sessions that weren't engaged, over sessions.
  rate("web_bounce_rate", "Bounce rate", "bounced_sessions", "sessions", { direction: "down" }),
  // Per session, a ratio of sums over any range; GA4's own is per active user, which can't be summed.
  rate(
    "average_engagement_time",
    "Average engagement time per session",
    "engagement_seconds",
    "sessions",
    { unit: "seconds" },
  ),
  rate("views_per_session", "Views per session", "page_views", "sessions", { unit: "ratio" }),
  rate("events_per_session", "Events per session", "event_count", "sessions", {
    unit: "ratio",
    direction: "neutral",
    pairedOn: "event_count",
  }),
  // Paired on the funnel: a day loaded before it (migration 0063) has sessions but no funnel, and
  // its sessions would otherwise pull every funnel rate down.
  rate("web_add_to_cart_rate", "Add-to-cart rate", "add_to_carts", "sessions", {
    pairedOn: "add_to_carts",
  }),
  rate("web_checkout_rate", "Checkout rate", "checkouts", "sessions", { pairedOn: "checkouts" }),
  rate("web_purchase_rate", "Site conversion rate (GA4)", "web_purchases", "sessions", {
    pairedOn: "web_purchases",
  }),
  rate("cart_to_purchase_rate", "Cart-to-purchase rate", "web_purchases", "add_to_carts"),
  rate("web_aov", "Average purchase value (GA4)", "web_purchase_revenue", "web_purchases", {
    unit: "currency",
  }),
  rate("web_revenue_per_session", "Revenue per session (GA4)", "web_purchase_revenue", "sessions", {
    unit: "currency",
    pairedOn: "web_purchase_revenue",
  }),
  rate("new_user_share", "New user share of sessions", "new_users", "sessions", {
    direction: "neutral",
    pairedOn: "new_users",
  }),
  rate("item_purchase_rate", "Item view-to-purchase rate", "items_purchased", "items_viewed"),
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
  // Over tracked keyword-days with a position (ADR 0022). Position 1 is the top, so down is good.
  rate("average_rank", "Average rank", "rank_position_sum", "ranked_keyword_days", {
    unit: "ratio",
    direction: "down",
  }),
  // The mean of the tracker's own visibility, already a percentage, over the keyword-days that
  // report one (ADR 0036), so a provider without it doesn't dilute it.
  rate("rank_visibility", "Visibility", "visibility_sum", "visibility_keyword_days", {
    multiplier: 1,
  }),
  // Stars over rated reviews (ADR 0022, 0047): the period's, and every review's to date. Ratios of
  // sums, never an average of daily averages.
  rate("new_review_rating", "New review rating", "new_review_rating_sum", "new_rated_reviews", {
    unit: "ratio",
  }),
  rate("review_rating", "Review rating", "rating_sum_total", "rated_reviews_total", {
    unit: "ratio",
  }),
  rate("engagement_rate", "Engagement rate", "engagements", "reach"),
  // Paired rows (ADR 0022): only the days an account reports both parts.
  rate(
    "social_average_view_duration",
    "Average view duration",
    "social_watch_minutes",
    "social_video_views",
    { unit: "seconds", multiplier: 60, pairedRows: true },
  ),
  rate(
    "social_engagement_rate",
    "Social engagement rate",
    "social_engagements",
    "social_impressions",
    { pairedRows: true },
  ),
  // For platforms with views but no impressions (ADR 0046, settled answer 1): a separate rate,
  // never mixed with the impressions-based one. Paired rows: only the days reporting both.
  rate(
    "social_view_engagement_rate",
    "Social engagement rate (views)",
    "social_engagements",
    "social_views",
    { pairedRows: true },
  ),
  // Per post (ADR 0052, settled answer 3): a total over the posts measured at the age, the posts
  // with a value, as a ratio of sums. Paired rows: each part reads only the posts reporting both.
  ...POST_AGES.flatMap((age) => [
    rate(
      `post_engagement_rate_${age}d`,
      `Post engagement rate (${ageLabel(age)})`,
      `post_engagements_${age}d`,
      `post_views_${age}d`,
      { pairedRows: true },
    ),
    rate(
      `post_views_per_post_${age}d`,
      `Views per post (${ageLabel(age)})`,
      `post_views_${age}d`,
      `posts_measured_${age}d`,
      { unit: "ratio", pairedRows: true },
    ),
    rate(
      `post_reach_per_post_${age}d`,
      `Reach per post (${ageLabel(age)})`,
      `post_reach_${age}d`,
      `posts_measured_${age}d`,
      { unit: "ratio", pairedRows: true },
    ),
    rate(
      `post_engagements_per_post_${age}d`,
      `Engagements per post (${ageLabel(age)})`,
      `post_engagements_${age}d`,
      `posts_measured_${age}d`,
      { unit: "ratio", pairedRows: true },
    ),
  ]),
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
  // Calls (ADR 0049): ratios of the day's counts, never stored.
  rate("call_answer_rate", "Call answer rate", "answered_calls", "calls"),
  rate("call_qualified_rate", "Call qualified rate", "qualified_calls", "calls"),
  rate(
    "average_call_duration",
    "Average call duration",
    "call_duration_seconds",
    "answered_calls",
    { unit: "seconds" },
  ),
  // Affiliate results (ADR 0056): ratios of the period's sums, never stored.
  rate(
    "affiliate_commission_rate",
    "Affiliate commission rate",
    "affiliate_commission",
    "affiliate_sales",
    { direction: "down" },
  ),
  rate(
    "affiliate_conversion_rate",
    "Affiliate conversion rate",
    "affiliate_actions",
    "affiliate_clicks",
  ),
  rate(
    "affiliate_return_on_commission",
    "Affiliate return on commission",
    "affiliate_sales",
    "affiliate_commission",
    { unit: "ratio" },
  ),
  // Cancellations in the period over the active count the day before it starts (ADR 0048).
  rate(
    "subscription_churn_rate",
    "Subscription churn rate",
    "subscriptions_canceled",
    "subscriptions_active_before",
    { direction: "down" },
  ),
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
    pairedOn: ["ad_conversions", "clicks"],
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
 * What a metric is from one source, where the source counts it its own way (ADR 0050): TikTok's
 * account video views include paid plays, and its outbound clicks are bio link clicks. Shown beside
 * the metric's label wherever its sourced key is (`social_video_views@tiktok`).
 */
export const SOURCE_LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  social_video_views: { tiktok: "organic and paid" },
  social_outbound_clicks: { tiktok: "bio link clicks" },
};

/** A catalog metric's label for one source, or undefined where it's the catalog's own. */
export function sourceLabel(metric: string, source: string): string | undefined {
  return SOURCE_LABELS[metric]?.[source];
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

/**
 * A picked field's metric (ADR 0044) as a query reads it, without its source: `field.` and the
 * field's name in snake case, such as `field.all_conversions_value`. It's asked for as
 * `field.<name>@<source>`, and each source's picks say what it is.
 */
export const PICKED_FIELD_PREFIX = "field.";
const PICKED_KEY = /^field\.[a-z0-9_][a-z0-9_.]{0,63}$/;

export function isPickedMetricKey(key: string): boolean {
  return PICKED_KEY.test(key);
}

/** A catalog metric, or the definition of a custom one; undefined for anything else. */
export function metricDefinition(key: string): MetricDefinition | undefined {
  const metric = getMetric(key);
  if (metric) return metric;
  if (isPickedMetricKey(key)) {
    // A sum over days and connections of its one source; its unit is the pick's (`meta.picked_fields`).
    return {
      key,
      label: key.slice(PICKED_FIELD_PREFIX.length),
      unit: "count",
      direction: "neutral",
      aggregation: "sum",
      additive: true,
    };
  }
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
  const key = pairedKey(metric, part);
  // A rate that never reads some sources reads both parts without them (ADR 0058), under a key
  // of its own, so another metric reading the same input still reads every source.
  return metric.notFrom?.length ? `${key}${NOT_FROM}${metric.notFrom.join(",")}` : key;
}

function pairedKey(metric: RateMetric, part: "numerator" | "denominator"): string {
  const input = metric[part];
  if (metric.pairedRows) {
    return `${input}${PAIRED}${metric[part === "numerator" ? "denominator" : "numerator"]}`;
  }
  const on = pairsOf(metric).filter((p) => p !== input);
  return on.length > 0 ? [input, ...on].join(PAIRED) : input;
}

/**
 * Joins a rate's part key to the sources it's never read from (`notFrom`, ADR 0058):
 * `sms_delivered!attentive` is SMS delivered from every source but Attentive.
 */
export const NOT_FROM = "!";

/** The inputs a rate's parts are read on (ADR 0023, 0051): none unless it's paired on some. */
export function pairsOf(metric: RateMetric): readonly string[] {
  const on = metric.pairedOn;
  return on === undefined ? [] : typeof on === "string" ? [on] : on;
}

/** The catalog input a part key reads: `spend~video_views` reads `spend`, as does `spend~a~b`. */
export function baseInput(key: string): string {
  const part = key.split(NOT_FROM)[0] ?? key;
  return part.split(PAIRED)[0] ?? part;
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
