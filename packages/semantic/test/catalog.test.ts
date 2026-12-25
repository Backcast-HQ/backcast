import { describe, expect, it } from "vitest";
import {
  aggregate,
  baseInput,
  getMetric,
  inputsOf,
  isRate,
  isRevenueMetric,
  LISTED_METRICS,
  METRICS,
  POST_AGES,
  type DailyValues,
} from "../src/index.ts";

const day = (date: string, values: DailyValues["values"]): DailyValues => ({ date, values });

describe("catalog integrity", () => {
  it("defines each key once", () => {
    const keys = METRICS.map((m) => m.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("builds every rate from summed inputs that exist in the catalog", () => {
    for (const m of METRICS.filter(isRate)) {
      for (const part of [m.numerator, m.denominator]) {
        const def = getMetric(part);
        expect(def, `${m.key} uses ${part}`).toBeDefined();
        // A distinct part is the period's own count, never summed from days (ADR 0034); a level
        // part only the one read on the day before the period (ADR 0048); a running total's
        // (ADR 0022, 0047) is its total to the period's last day.
        const opening = def !== undefined && !isRate(def) && def.opening === true;
        expect(
          opening ? ["last"] : ["sum", "distinct", "cumulative"],
          `${m.key} uses ${part}`,
        ).toContain(def?.aggregation);
      }
    }
  });

  it("scales percentages by 100 and nothing else by accident", () => {
    for (const m of METRICS.filter(isRate)) {
      const expected =
        m.key === "cpm"
          ? 1000
          : m.key === "social_average_view_duration"
            ? 60 // watch minutes to seconds
            : m.key === "rank_visibility"
              ? 1 // the tracker's visibility is a percentage already
              : m.unit === "percent"
                ? 100
                : 1;
      expect(m.multiplier, m.key).toBe(expected);
    }
  });

  it("lists every metric but internal intermediates", () => {
    const listed = LISTED_METRICS.map((m) => m.key);
    expect(listed).not.toContain("search_position_impressions");
    expect(listed).not.toContain("engagement_seconds");
    expect(listed).toContain("search_average_position");
    expect(listed).toContain("average_engagement_time");
    expect(listed).not.toContain("typed_orders");
    expect(listed).not.toContain("keyed_orders");
    expect(listed).not.toContain("reach_impressions");
    expect(listed).not.toContain("search_eligible_impressions");
    expect(listed).toContain("search_impression_share");
    expect(listed).not.toContain("subscriptions_active_before");
    expect(listed).not.toContain("rank_position_sum");
    expect(listed).toContain("average_rank");
    expect(listed).not.toContain("rating_sum_total");
    expect(listed).toContain("review_rating");
    expect(listed).not.toContain("call_duration_seconds");
    expect(listed).toContain("average_call_duration");
    expect(METRICS.length - listed.length).toBe(20);
  });

  it("marks costs, bounces, unsubscribes, search position, lost deals, missed calls and subscription cancellations, refunds and churn down-is-good, spend, discounts, returns, closed deals, voicemails, talk time, ads launched and the position intermediate neutral, everything else up", () => {
    const down = METRICS.filter((m) => m.direction === "down").map((m) => m.key);
    expect(down.sort()).toEqual(
      [
        "affiliate_commission_rate",
        "cost_per_ad_conversion",
        "cost_per_ad_lead",
        "cost_per_click",
        "cost_per_lead",
        "cost_per_new_customer",
        "cost_per_order",
        "cost_per_paid_engagement",
        "cost_per_thruplay",
        "cost_per_video_view",
        "cpm",
        "deals_lost",
        "missed_calls",
        "email_bounce_rate",
        "email_bounces",
        "sms_failed",
        "sms_unsubscribe_rate",
        "sms_unsubscribes",
        "followers_lost",
        "bounced_sessions",
        "web_bounce_rate",
        "search_average_position",
        "average_rank",
        "search_lost_is_budget",
        "search_lost_is_rank",
        "subscription_churn_rate",
        "subscription_refunds",
        "subscriptions_canceled",
        "unsubscribe_rate",
        "unsubscribes",
      ].sort(),
    );
    expect(METRICS.filter((m) => m.direction === "neutral").map((m) => m.key)).toEqual([
      "spend",
      "discounts",
      "returns",
      "taxes",
      "shipping",
      "units_returned",
      "event_count",
      "engagement_seconds",
      "search_position_impressions",
      "keywords_tracked",
      "rank_position_sum",
      "ranked_keyword_days",
      "visibility_sum",
      "visibility_keyword_days",
      "reach_impressions",
      "followers_gained_paid",
      "ads_launched",
      "posts_measured_1d",
      "posts_measured_7d",
      "posts_measured_30d",
      "deals_closed",
      "voicemail_calls",
      "call_duration_seconds",
      "affiliate_commission",
      "search_share_impressions",
      "search_eligible_impressions",
      "search_lost_budget_impressions",
      "search_lost_rank_impressions",
      "events_per_session",
      "new_user_share",
      "frequency",
    ]);
  });

  it("never builds a rate from users or monthly SEO levels, which are stored per period and can't be summed", () => {
    const byPeriod = METRICS.filter((m) => !isRate(m) && m.byPeriod).map((m) => m.key);
    expect(byPeriod.sort()).toEqual([
      "authority_score",
      "backlinks",
      "organic_keywords",
      "organic_keywords_top_10",
      "organic_keywords_top_3",
      "organic_traffic_est",
      "organic_traffic_value",
      "referring_domains",
      "web_returning_users",
      "web_total_users",
      "web_users",
    ]);
    // The SEO figures are stored by month alone, and never added (ADR 0022).
    const monthly = METRICS.filter((m) => !isRate(m) && m.monthly);
    expect(monthly.every((m) => !isRate(m) && !m.additive)).toBe(true);
    expect(monthly).toHaveLength(8);
    for (const m of METRICS.filter(isRate)) {
      expect(byPeriod, m.key).not.toContain(m.numerator);
      expect(byPeriod, m.key).not.toContain(m.denominator);
    }
  });

  it("knows which metrics depend on revenue or orders", () => {
    expect(["revenue", "orders", "roas", "aov", "cost_per_order"].every(isRevenueMetric)).toBe(
      true,
    );
    expect(["ctr", "spend", "cpm", "nope"].some(isRevenueMetric)).toBe(false);
  });

  it("lists a rate's inputs", () => {
    const roas = getMetric("roas");
    expect(roas && inputsOf(roas)).toEqual(["revenue", "spend"]);
    // A paired rate reads its other part only on the rows that report the pairing input.
    const cpv = getMetric("cost_per_video_view");
    expect(cpv && inputsOf(cpv)).toEqual(["spend~video_views", "video_views"]);
    const rate = getMetric("paid_engagement_rate");
    expect(rate && inputsOf(rate)).toEqual(["paid_engagements", "impressions~paid_engagements"]);
    // A rate that never reads a source reads both parts without it (ADR 0058), under keys of
    // their own, so SMS delivered elsewhere still reads every source.
    const delivery = getMetric("sms_delivery_rate");
    expect(delivery && inputsOf(delivery)).toEqual([
      "sms_delivered!attentive",
      "sms_sent!attentive",
    ]);
    expect(baseInput("sms_delivered!attentive")).toBe("sms_delivered");
    const clicks = getMetric("sms_click_rate");
    expect(clicks && inputsOf(clicks)).toEqual(["sms_clicks", "sms_delivered"]);
  });
});

/**
 * One publish day's post parts at every age (ADR 0052): the 2026-11-01 posts got 100 engagements
 * on 1000 views over 2 posts, the 2026-11-02 posts 300 on 2000 over 1.
 */
const postDay = (engagements: number, views: number, posts: number) =>
  Object.fromEntries(
    POST_AGES.flatMap((age) => [
      [`post_engagements_${age}d~post_views_${age}d`, String(engagements)],
      [`post_views_${age}d~post_engagements_${age}d`, String(views)],
      [`post_views_${age}d~posts_measured_${age}d`, String(views)],
      [`posts_measured_${age}d~post_views_${age}d`, String(posts)],
      [`post_reach_${age}d~posts_measured_${age}d`, String(views / 2)],
      [`posts_measured_${age}d~post_reach_${age}d`, String(posts)],
      [`post_engagements_${age}d~posts_measured_${age}d`, String(engagements)],
      [`posts_measured_${age}d~post_engagements_${age}d`, String(posts)],
    ]),
  );

// Two days chosen so the average of daily rates differs from the ratio of sums.
const twoDays = [
  day("2026-11-01", {
    ...postDay(100, 1000, 2),
    impressions: "1000",
    clicks: "10",
    spend: "100.00",
    // The click rates' parts: impressions, spend and conversions only on rows that report clicks.
    "impressions~clicks": "1000",
    "spend~clicks": "100.00",
    "ad_conversions~clicks": "2",
    leads: "1",
    orders: "1",
    revenue: "50.00",
    delivered: "1000",
    opens: "400",
    email_clicks: "20",
    unsubscribes: "5",
    organic_sessions: "100",
    organic_conversions: "1",
    search_impressions: "2000",
    search_clicks: "20",
    listing_impressions: "500",
    listing_clicks: "5",
    listing_conversions: "1",
    reach: "500",
    reach_impressions: "1000",
    engagements: "50",
    // Paired rows: each part only on the rows that report the other.
    "social_watch_minutes~social_video_views": "100",
    "social_video_views~social_watch_minutes": "100",
    "social_engagements~social_impressions": "10",
    "social_impressions~social_engagements": "1000",
    "social_engagements~social_views": "20",
    "social_views~social_engagements": "1000",
    deals_won: "1",
    deals_closed: "4",
    calls: "10",
    answered_calls: "8",
    qualified_calls: "2",
    call_duration_seconds: "800",
    affiliate_actions: "2",
    affiliate_sales: "200",
    affiliate_commission: "10",
    affiliate_clicks: "100",
    won_revenue: "1000",
    won_deals_with_amount: "1",
    // A paired rate's parts: spend and impressions only on rows that report the count.
    video_views: "200",
    "spend~video_views": "40.00",
    paid_engagements: "10",
    "spend~paid_engagements": "50.00",
    "impressions~paid_engagements": "500",
    "impressions~video_views": "1000",
    video_completions: "50",
    "impressions~video_completions": "800",
    thruplays: "40",
    "spend~thruplays": "20.00",
    search_share_impressions: "300",
    search_eligible_impressions: "1000",
    search_lost_budget_impressions: "200",
    search_lost_rank_impressions: "500",
    // Paired by platform: spend and clicks of the platforms that report ad conversions or leads.
    ad_conversions: "2",
    ad_conversion_value: "100.00",
    "spend~ad_conversions": "80.00",
    "clicks~ad_conversions": "8",
    "ad_conversion_value~ad_conversions": "100.00",
    ad_leads: "1",
    "spend~ad_leads": "60.00",
    sessions: "200",
    engaged_sessions: "20",
    search_position_impressions: "2000",
    rank_position_sum: "30",
    ranked_keyword_days: "5",
    visibility_sum: "40",
    visibility_keyword_days: "8",
    email_recipients: "1000",
    email_bounces: "10",
    sms_sent: "500",
    sms_delivered: "490",
    "sms_sent!attentive": "500",
    "sms_delivered!attentive": "490",
    sms_clicks: "49",
    sms_unsubscribes: "1",
    units_sold: "5",
    page_views: "400",
    bounced_sessions: "180",
    engagement_seconds: "10000",
    event_count: "1000",
    add_to_carts: "20",
    checkouts: "10",
    web_purchases: "2",
    web_purchase_revenue: "100",
    new_users: "100",
    items_viewed: "100",
    items_purchased: "20",
    "sessions~event_count": "200",
    "sessions~add_to_carts": "200",
    "sessions~checkouts": "200",
    "sessions~web_purchases": "200",
    "sessions~web_purchase_revenue": "200",
    "sessions~new_users": "200",
    new_customer_orders: "1",
    returning_customer_orders: "1",
    typed_orders: "2",
    keyed_orders: "3",
    keyed_revenue: "300",
    subscriptions_canceled: "1",
    new_review_rating_sum: "9",
    new_rated_reviews: "2",
  }),
  day("2026-11-02", {
    ...postDay(300, 2000, 1),
    impressions: "9000",
    clicks: "990",
    spend: "300.00",
    "impressions~clicks": "9000",
    "spend~clicks": "300.00",
    "ad_conversions~clicks": "18",
    leads: "19",
    orders: "3",
    revenue: "1150.00",
    delivered: "3000",
    opens: "600",
    email_clicks: "180",
    unsubscribes: "3",
    organic_sessions: "300",
    organic_conversions: "15",
    search_impressions: "8000",
    search_clicks: "380",
    listing_impressions: "1500",
    listing_clicks: "95",
    listing_conversions: "3.5",
    reach: "1500",
    reach_impressions: "5000",
    engagements: "250",
    "social_watch_minutes~social_video_views": "900",
    "social_video_views~social_watch_minutes": "300",
    "social_engagements~social_impressions": "190",
    "social_impressions~social_engagements": "3000",
    "social_engagements~social_views": "80",
    "social_views~social_engagements": "3000",
    deals_won: "2",
    calls: "30",
    answered_calls: "22",
    qualified_calls: "4",
    call_duration_seconds: "2200",
    affiliate_actions: "3",
    affiliate_sales: "300",
    affiliate_commission: "40",
    affiliate_clicks: "150",
    deals_closed: "4",
    won_revenue: "500",
    won_deals_with_amount: "2",
    video_views: "600",
    "spend~video_views": "120.00",
    paid_engagements: "30",
    "spend~paid_engagements": "150.00",
    "impressions~paid_engagements": "1500",
    "impressions~video_views": "3000",
    video_completions: "150",
    "impressions~video_completions": "1200",
    thruplays: "60",
    "spend~thruplays": "80.00",
    search_share_impressions: "700",
    search_eligible_impressions: "3000",
    search_lost_budget_impressions: "400",
    search_lost_rank_impressions: "1100",
    ad_conversions: "18",
    ad_conversion_value: "700.00",
    "spend~ad_conversions": "120.00",
    "clicks~ad_conversions": "392",
    "ad_conversion_value~ad_conversions": "700.00",
    ad_leads: "9",
    "spend~ad_leads": "140.00",
    sessions: "800",
    engaged_sessions: "480",
    search_position_impressions: "40000",
    email_recipients: "3000",
    email_bounces: "90",
    sms_sent: "1500",
    sms_delivered: "1110",
    "sms_sent!attentive": "1500",
    "sms_delivered!attentive": "1110",
    sms_clicks: "51",
    sms_unsubscribes: "9",
    units_sold: "7",
    page_views: "2600",
    bounced_sessions: "320",
    engagement_seconds: "50000",
    event_count: "3000",
    add_to_carts: "60",
    checkouts: "30",
    web_purchases: "18",
    web_purchase_revenue: "1100",
    new_users: "300",
    items_viewed: "900",
    items_purchased: "30",
    "sessions~event_count": "800",
    "sessions~add_to_carts": "800",
    "sessions~checkouts": "800",
    "sessions~web_purchases": "800",
    "sessions~web_purchase_revenue": "800",
    "sessions~new_users": "800",
    new_customer_orders: "3",
    returning_customer_orders: "2",
    typed_orders: "3",
    // A distinct input arrives as the period's count on one day (queryMetrics), never per day.
    customers: "4",
    returning_customers: "1",
    keyed_orders: "3",
    keyed_revenue: "500",
    subscriptions_canceled: "2",
    new_review_rating_sum: "13",
    new_rated_reviews: "3",
    // A running total is passed once, on the period's last day, as queryMetrics does.
    rating_sum_total: "52",
    rated_reviews_total: "13",
    // The active count the day before the period, placed on one day as queryMetrics does.
    subscriptions_active_before: "50",
  }),
];

describe("derived rates are a ratio of sums", () => {
  const cases: [string, string][] = [
    ["ctr", "10"], // 1000 / 10000 * 100
    ["cost_per_click", "0.4"], // 400 / 1000
    ["cpm", "40"], // 400 / 10000 * 1000
    ["cost_per_lead", "20"], // 400 / 20
    ["cost_per_order", "100"], // 400 / 4
    ["roas", "3"], // 1200 / 400
    ["aov", "300"], // 1200 / 4
    ["units_per_order", "3"], // 12 / 4
    ["returning_customer_rate", "60"], // 3 / 5 * 100, not the days' mean of 58.3
    ["cost_per_new_customer", "100"], // 400 / 4
    ["open_rate", "25"], // 1000 / 4000 * 100
    ["click_rate", "5"], // 200 / 4000 * 100
    ["unsubscribe_rate", "0.2"], // 8 / 4000 * 100
    ["organic_conversion_rate", "4"], // 16 / 400 * 100
    ["search_ctr", "4"], // 400 / 10000 * 100
    ["listing_ctr", "5"], // 100 / 2000 * 100
    ["listing_conversion_rate", "4.5"], // 4.5 / 100 * 100
    ["engagement_rate", "15"], // 300 / 2000 * 100
    // Summed here only to test the rate; queries never sum reach across periods (ADR 0035).
    ["frequency", "3"], // 6000 / 2000
    ["average_rank", "6"], // 60 / 10
    ["rank_visibility", "5"], // 80 / 16, already a percentage
    ["deal_win_rate", "37.5"], // 3 / 8 * 100
    // Calls (ADR 0049): ratios of the days' sums.
    ["call_answer_rate", "75"], // 30 / 40 * 100, not the days' mean of 76.67
    ["call_qualified_rate", "15"], // 6 / 40 * 100
    ["average_call_duration", "100"], // 3000 seconds / 30 answered
    // Affiliate results (ADR 0056): ratios of the days' sums.
    ["affiliate_commission_rate", "10"], // 50 / 500 * 100, not the days' mean of 9.17
    ["affiliate_conversion_rate", "2"], // 5 / 250 * 100
    ["affiliate_return_on_commission", "10"], // 500 / 50
    ["average_deal_size", "500"], // 1500 / 3
    // Paired: spend and impressions of the rows reporting the count, not all of them.
    ["cost_per_video_view", "0.2"], // 160 / 800
    ["cost_per_paid_engagement", "5"], // 200 / 40
    ["paid_engagement_rate", "2"], // 40 / 2000 * 100
    ["video_view_rate", "20"], // 800 / 4000 * 100, impressions of rows with views only
    ["video_completion_rate", "10"], // 200 / 2000 * 100
    ["cost_per_thruplay", "1"], // 100 / 100
    ["search_impression_share", "25"], // 1000 / 4000 * 100
    ["search_lost_is_budget", "15"], // 600 / 4000 * 100
    ["search_lost_is_rank", "40"], // 1600 / 4000 * 100
    ["web_engagement_rate", "50"], // 500 / 1000 * 100, not the 35 the days' rates average
    ["search_average_position", "4.2"], // 42000 / 10000, not the days' mean of 3
    ["email_bounce_rate", "2.5"], // 100 / 4000 * 100
    // SMS (ADR 0058), over 1600 delivered of 2000 sent.
    ["sms_click_rate", "6.25"], // 100 / 1600 * 100, not the days' mean of 7.30
    ["sms_unsubscribe_rate", "0.625"], // 10 / 1600 * 100
    ["sms_delivery_rate", "80"], // 1600 / 2000 * 100, not the days' mean of 86
    ["cost_per_ad_conversion", "10"], // 200 / 20, not the days' mean of 23.33
    ["ad_conversion_rate", "5"], // 20 / 400 * 100
    ["ad_roas", "4"], // 800 / 200
    ["cost_per_ad_lead", "20"], // 200 / 10
    // GA4's wider data (ADR 0033), over 1000 sessions.
    ["web_bounce_rate", "50"], // 500 / 1000 * 100
    ["average_engagement_time", "60"], // 60000 seconds / 1000
    ["views_per_session", "3"], // 3000 / 1000
    ["events_per_session", "4"], // 4000 / 1000, not the days' mean of 4.375
    ["web_add_to_cart_rate", "8"], // 80 / 1000 * 100, not the days' mean of 8.75
    ["web_checkout_rate", "4"], // 40 / 1000 * 100
    ["web_purchase_rate", "2"], // 20 / 1000 * 100
    ["cart_to_purchase_rate", "25"], // 20 / 80 * 100
    ["web_aov", "60"], // 1200 / 20
    ["web_revenue_per_session", "1.2"], // 1200 / 1000
    ["new_user_share", "40"], // 400 / 1000 * 100
    ["item_purchase_rate", "5"], // 50 / 1000 * 100, not the days' mean of 11.67
    ["orders_per_customer", "1.5"], // 6 / 4
    ["revenue_per_customer", "200"], // 800 / 4
    ["returning_customer_share", "25"], // 1 / 4 * 100
    ["social_average_view_duration", "150"], // 1000 / 400 * 60 seconds, not the days' mean of 120
    ["social_engagement_rate", "5"], // 200 / 4000 * 100, not the days' mean of 3.67
    ["social_view_engagement_rate", "2.5"], // 100 / 4000 * 100, not the days' mean of 2.33
    ["subscription_churn_rate", "6"], // 3 canceled / 50 active the day before * 100
    ["new_review_rating", "4.4"], // 22 stars / 5 reviews, not the days' mean of 4.42
    ["review_rating", "4"], // 52 stars / 13 reviews to date
    // Posts (ADR 0052): 400 / 3000 * 100, not the days' mean of 12.5; per post, over 3 posts.
    ...POST_AGES.flatMap((age): [string, string][] => [
      [`post_engagement_rate_${age}d`, "13.33333333333333333333333333333333"],
      [`post_views_per_post_${age}d`, "1000"], // 3000 / 3, not the days' mean of 1250
      [`post_reach_per_post_${age}d`, "500"],
      [`post_engagements_per_post_${age}d`, "133.3333333333333333333333333333333"],
    ]),
  ];

  it("covers every rate in the catalog", () => {
    expect(cases.map(([k]) => k).sort()).toEqual(
      METRICS.filter(isRate)
        .map((m) => m.key)
        .sort(),
    );
  });

  it.each(cases)("%s", (key, expected) => {
    expect(aggregate(key, twoDays)).toBe(expected);
  });

  it("is not the average of daily rates", () => {
    // Daily CTRs are 1% and 11%: their average is 6%, the true CTR is 10%.
    expect(aggregate("ctr", [twoDays[0] as DailyValues])).toBe("1");
    expect(aggregate("ctr", [twoDays[1] as DailyValues])).toBe("11");
    expect(aggregate("ctr", twoDays)).toBe("10");
  });
});

describe("aggregation", () => {
  it("sums amounts exactly, with no float error", () => {
    const days = [day("2026-11-01", { spend: "0.1" }), day("2026-11-02", { spend: "0.2" })];
    expect(aggregate("spend", days)).toBe("0.3");
  });

  it("returns null, not zero, when there are no rows or no values", () => {
    expect(aggregate("spend", [])).toBeNull();
    expect(aggregate("spend", [day("2026-11-01", { clicks: "3" })])).toBeNull();
    expect(aggregate("ctr", [day("2026-11-01", { clicks: "3" })])).toBeNull();
  });

  it("keeps a real zero as zero", () => {
    expect(aggregate("spend", [day("2026-11-01", { spend: "0" })])).toBe("0");
  });

  it("returns null for a rate whose denominator sums to zero", () => {
    expect(aggregate("roas", [day("2026-11-01", { revenue: "10", spend: "0" })])).toBeNull();
  });

  it("takes the latest day's value for level metrics", () => {
    const days = [
      day("2026-11-03", { keywords_top_10: "12" }),
      day("2026-11-01", { keywords_top_10: "40" }),
      day("2026-11-04", { keywords_top_10: null }),
    ];
    expect(aggregate("keywords_top_10", days)).toBe("12");
  });

  it("marks reach as not additive", () => {
    expect(getMetric("reach")).toMatchObject({ additive: false });
  });

  it("rejects unknown metrics", () => {
    expect(() => aggregate("ctrr", twoDays)).toThrow(/Unknown metric/);
  });
});
