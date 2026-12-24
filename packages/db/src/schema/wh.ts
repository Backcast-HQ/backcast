import {
  boolean,
  bigint,
  char,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
  unique,
  type PgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { connections } from "./connections.ts";

// Mirrors the wh migrations (0006 ads, 0008 Shopify, 0009 web, search and email). Fact tables
// are partitioned by month on `date`, and the Shopify tables on `report_date`: call
// ensure_month_partitions in its own short transaction before writing a window. Amounts are exact
// decimal strings.

export const whSchema = pgSchema("wh");

const money = (name: string) => numeric(name, { precision: 20, scale: 6 });
const count = (name: string) => bigint(name, { mode: "number" });

/** Reference data shared by every workspace; written only by the FX job. */
export const fxRates = whSchema.table(
  "fx_rates",
  {
    date: date("date").notNull(),
    base: char("base", { length: 3 }).notNull(),
    quote: char("quote", { length: 3 }).notNull(),
    rate: numeric("rate", { precision: 20, scale: 10 }).notNull(),
    source: text("source").notNull(),
  },
  (t) => [primaryKey({ columns: [t.date, t.base, t.quote] })],
);

export const adCampaigns = whSchema.table(
  "ad_campaigns",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    campaignId: text("campaign_id").notNull(),
    name: text("name").notNull(),
    status: text("status"),
    campaignType: text("campaign_type"),
    /** LinkedIn's campaign group, by name (ADR 0035). */
    campaignGroup: text("campaign_group"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.campaignId] }),
    foreignKey({
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [connections.workspaceId, connections.id],
    }).onDelete("cascade"),
  ],
);

/**
 * Video watch depth (ADR 0035). Google's quartiles are its shares of impressions times the row's
 * impressions, so they're decimals; every other platform's are whole counts.
 */
const videoDepth = () => ({
  videoViews2s: count("video_views_2s"),
  videoViews6s: count("video_views_6s"),
  videoThruplays: count("video_thruplays"),
  videoP25: money("video_p25"),
  videoP50: money("video_p50"),
  videoP75: money("video_p75"),
  videoP100: money("video_p100"),
});

export const adCampaignDaily = whSchema.table(
  "ad_campaign_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    campaignId: text("campaign_id").notNull(),
    sourceTz: text("source_tz").notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    impressions: count("impressions").notNull(),
    /** Null when the platform doesn't report clicks (a TV screen has none, ADR 0051), never 0. */
    clicks: count("clicks"),
    spend: money("spend").notNull(),
    /** Google's metrics.conversions; null where the platform has no single field (Meta). */
    conversions: money("conversions"),
    conversionsValue: money("conversions_value"),
    /**
     * Engagement on the ads (ADR 0023): null where the platform doesn't report the count, never
     * zero. `engagements` is the platform's own total (LinkedIn's), never one Backcast adds up.
     */
    videoViews: count("video_views"),
    likes: count("likes"),
    comments: count("comments"),
    shares: count("shares"),
    follows: count("follows"),
    engagements: count("engagements"),
    /**
     * More of the platforms' own counts (ADR 0035), null where a platform doesn't report them:
     * Google's all and view-through conversions and cart data revenue, LinkedIn's landing page
     * clicks, and video watch depth.
     */
    allConversions: money("all_conversions"),
    allConversionsValue: money("all_conversions_value"),
    viewThroughConversions: count("view_through_conversions"),
    cartRevenue: money("cart_revenue"),
    linkClicks: count("link_clicks"),
    ...videoDepth(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.date, t.campaignId] }),
    foreignKey({
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [connections.workspaceId, connections.id],
    }).onDelete("cascade"),
  ],
);

/** Conversion action names, keyed by the platform's stable id. Join to facts with a left join. */
export const adConversionActions = whSchema.table(
  "ad_conversion_actions",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    actionId: text("action_id").notNull(),
    name: text("name").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.actionId] }),
    foreignKey({
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [connections.workspaceId, connections.id],
    }).onDelete("cascade"),
  ],
);

/** A re-cut of ad_campaign_daily by conversion action: never summed with it (ADR 0002). */
export const adConversionActionDaily = whSchema.table(
  "ad_conversion_action_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    campaignId: text("campaign_id").notNull(),
    actionId: text("action_id").notNull(),
    /** Google's ConversionActionCategory name; Meta events are classified into the same names. */
    actionCategory: text("action_category").notNull(),
    sourceTz: text("source_tz").notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    conversions: money("conversions").notNull(),
    conversionsValue: money("conversions_value").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.date, t.campaignId, t.actionId],
    }),
    foreignKey({
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [connections.workspaceId, connections.id],
    }).onDelete("cascade"),
  ],
);

/**
 * Where a Shopify order came from and whose it was (ADR 0034), on the order and each of its sale
 * lines: the customer's order index and type, the sales channel, the discount code, and the last
 * visit's landing path, referring host, source and UTM tags. Null when unknown.
 */
const shopifyAttribution = () => ({
  customerOrderIndex: integer("customer_order_index"),
  customerType: text("customer_type").$type<"new" | "returning">(),
  salesChannel: text("sales_channel"),
  discountCode: text("discount_code"),
  landingPath: text("landing_path"),
  referringHost: text("referring_host"),
  visitSource: text("visit_source"),
  utmSource: text("utm_source"),
  utmMedium: text("utm_medium"),
  utmCampaign: text("utm_campaign"),
  utmContent: text("utm_content"),
  utmTerm: text("utm_term"),
});

/**
 * One row per Shopify sale line (ADR 0002). Each measure is one field of Shopify's Sale; the
 * semantic layer composes gross sales, returns and net sales from them with line and action type.
 */
export const shopifySales = whSchema.table(
  "shopify_sales",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    reportDate: date("report_date").notNull(),
    saleId: text("sale_id").notNull(),
    orderId: text("order_id").notNull(),
    happenedAt: timestamp("happened_at", { withTimezone: true }).notNull(),
    reportTz: text("report_tz").notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    actionType: text("action_type").notNull(),
    /** Lowercased SaleLineType, open: Shopify adds values in new API versions. */
    lineType: text("line_type").notNull(),
    quantity: integer("quantity"),
    totalAmount: money("total_amount").notNull(),
    totalDiscountBeforeTaxes: money("total_discount_before_taxes").notNull(),
    totalTax: money("total_tax").notNull(),
    /** The order's place (ADR 0031): shipping address, else billing. Null when unknown. */
    countryCode: char("country_code", { length: 2 }),
    regionCode: text("region_code"),
    region: text("region"),
    /** A product line's product (ADR 0034); null on other lines and when unknown. */
    productId: text("product_id"),
    productTitle: text("product_title"),
    variantTitle: text("variant_title"),
    vendor: text("vendor"),
    sku: text("sku"),
    productType: text("product_type"),
    ...shopifyAttribution(),
    /** The order's customer as the workspace's keyed hash (ADR 0034), or null. */
    customerKey: text("customer_key"),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.reportDate, t.saleId] }),
    foreignKey({
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [connections.workspaceId, connections.id],
    }).onDelete("cascade"),
  ],
);

/** One row per Shopify order, for counts and customer mix. Test orders are never loaded. */
export const shopifyOrders = whSchema.table(
  "shopify_orders",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    reportDate: date("report_date").notNull(),
    orderId: text("order_id").notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }).notNull(),
    reportTz: text("report_tz").notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    sourceName: text("source_name"),
    /** A keyed SHA-256 of the customer id; never the id or contact details. */
    customerKey: text("customer_key"),
    /** The order's place (ADR 0031): shipping address, else billing. Null when unknown. */
    countryCode: char("country_code", { length: 2 }),
    regionCode: text("region_code"),
    region: text("region"),
    ...shopifyAttribution(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.reportDate, t.orderId] }),
    foreignKey({
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [connections.workspaceId, connections.id],
    }).onDelete("cascade"),
  ],
);

// Mirrors migrations/0009_wh_web_search_email/up.sql.

const sourceTz = () => text("source_tz").notNull();
const factKeys = (t: { workspaceId: PgColumn; connectionId: PgColumn }) =>
  foreignKey({
    columns: [t.workspaceId, t.connectionId],
    foreignColumns: [connections.workspaceId, connections.id],
  }).onDelete("cascade");

/**
 * The funnel, new users and events GA4's base report gained (ADR 0033). Nullable on the tables
 * that predate them, where a row loaded before migration 0063 has none: no data, never 0.
 */
const webFunnel = () => ({
  newUsers: count("new_users"),
  eventCount: count("event_count"),
  addToCarts: count("add_to_carts"),
  checkouts: count("checkouts"),
  purchases: count("purchases"),
  purchaseRevenue: money("purchase_revenue"),
});

/** Every measure of GA4's base report, as its re-cuts since migration 0063 carry them. */
const webMeasures = () => ({
  currency: char("currency", { length: 3 }).notNull(),
  sessions: count("sessions").notNull(),
  engagedSessions: count("engaged_sessions").notNull(),
  screenPageViews: count("screen_page_views").notNull(),
  keyEvents: money("key_events").notNull(),
  totalRevenue: money("total_revenue").notNull(),
  userEngagementSeconds: count("user_engagement_seconds").notNull(),
  newUsers: count("new_users").notNull(),
  eventCount: count("event_count").notNull(),
  addToCarts: count("add_to_carts").notNull(),
  checkouts: count("checkouts").notNull(),
  purchases: count("purchases").notNull(),
  purchaseRevenue: money("purchase_revenue").notNull(),
});

/** GA4 sessions per property day by channel, source and medium: the web totals table. */
export const webSessionsDaily = whSchema.table(
  "web_sessions_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    channelGroup: text("channel_group").notNull(),
    source: text("source").notNull(),
    medium: text("medium").notNull(),
    sourceTz: sourceTz(),
    currency: char("currency", { length: 3 }).notNull(),
    sessions: count("sessions").notNull(),
    engagedSessions: count("engaged_sessions").notNull(),
    screenPageViews: count("screen_page_views").notNull(),
    keyEvents: money("key_events").notNull(),
    totalRevenue: money("total_revenue").notNull(),
    userEngagementSeconds: count("user_engagement_seconds").notNull(),
    ...webFunnel(),
    /** The sum of every event's `value` parameter (ADR 0033); null on rows before 0063. */
    eventValue: money("event_value"),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.date, t.channelGroup, t.source, t.medium],
    }),
    factKeys(t),
  ],
);

/** GA4 key events by event name and channel group: a re-cut, so conversions filter by type. */
export const webKeyEventDaily = whSchema.table(
  "web_key_event_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    channelGroup: text("channel_group").notNull(),
    eventName: text("event_name").notNull(),
    sourceTz: sourceTz(),
    keyEvents: money("key_events").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.date, t.channelGroup, t.eventName],
    }),
    factKeys(t),
  ],
);

/**
 * GA4 sessions by country, region and channel group (ADR 0031): a re-cut of web_sessions_daily,
 * read only for a place query. An unknown place is null, so the key is a unique constraint with
 * nulls equal, not a primary key.
 */
export const webGeoDaily = whSchema.table(
  "web_geo_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    countryCode: char("country_code", { length: 2 }),
    region: text("region"),
    channelGroup: text("channel_group").notNull(),
    sourceTz: sourceTz(),
    currency: char("currency", { length: 3 }).notNull(),
    sessions: count("sessions").notNull(),
    engagedSessions: count("engaged_sessions").notNull(),
    screenPageViews: count("screen_page_views").notNull(),
    keyEvents: money("key_events").notNull(),
    totalRevenue: money("total_revenue").notNull(),
    userEngagementSeconds: count("user_engagement_seconds").notNull(),
    ...webFunnel(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    unique("web_geo_daily_key")
      .on(t.workspaceId, t.connectionId, t.date, t.countryCode, t.region, t.channelGroup)
      .nullsNotDistinct(),
    factKeys(t),
  ],
);

/**
 * GA4 sessions by the session's campaign, source, medium and channel group (ADR 0033): a re-cut
 * of web_sessions_daily with its measures, read only for a query by `web.campaign`.
 */
export const webCampaignDaily = whSchema.table(
  "web_campaign_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    campaignName: text("campaign_name").notNull(),
    campaignId: text("campaign_id").notNull(),
    source: text("source").notNull(),
    medium: text("medium").notNull(),
    channelGroup: text("channel_group").notNull(),
    sourceTz: sourceTz(),
    ...webMeasures(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [
        t.workspaceId,
        t.connectionId,
        t.date,
        t.campaignName,
        t.campaignId,
        t.source,
        t.medium,
        t.channelGroup,
      ],
    }),
    factKeys(t),
  ],
);

/** GA4 sessions by device category, new versus returning and channel group (ADR 0033): a re-cut. */
export const webDeviceDaily = whSchema.table(
  "web_device_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    deviceCategory: text("device_category").notNull(),
    newVsReturning: text("new_vs_returning").notNull(),
    channelGroup: text("channel_group").notNull(),
    sourceTz: sourceTz(),
    ...webMeasures(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [
        t.workspaceId,
        t.connectionId,
        t.date,
        t.deviceCategory,
        t.newVsReturning,
        t.channelGroup,
      ],
    }),
    factKeys(t),
  ],
);

/**
 * GA4 sessions by landing page and channel group (ADR 0033): a re-cut, capped per day. The tail
 * past the cap is one row per channel group with `folded` and landing page '(other)'.
 */
export const webLandingPageDaily = whSchema.table(
  "web_landing_page_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    landingPage: text("landing_page").notNull(),
    folded: boolean("folded").notNull().default(false),
    channelGroup: text("channel_group").notNull(),
    sourceTz: sourceTz(),
    ...webMeasures(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.date, t.landingPage, t.channelGroup],
    }),
    factKeys(t),
  ],
);

/**
 * GA4 page views and the events on each page, by page path and channel group (ADR 0033), capped
 * per day like landing pages. No sessions: a session views many pages.
 */
export const webPageDaily = whSchema.table(
  "web_page_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    pagePath: text("page_path").notNull(),
    folded: boolean("folded").notNull().default(false),
    channelGroup: text("channel_group").notNull(),
    sourceTz: sourceTz(),
    screenPageViews: count("screen_page_views").notNull(),
    eventCount: count("event_count").notNull(),
    keyEvents: money("key_events").notNull(),
    userEngagementSeconds: count("user_engagement_seconds").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.date, t.pagePath, t.channelGroup],
    }),
    factKeys(t),
  ],
);

/** Every GA4 event by name and channel group (ADR 0033): count, key event count and value. */
export const webEventDaily = whSchema.table(
  "web_event_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    eventName: text("event_name").notNull(),
    channelGroup: text("channel_group").notNull(),
    sourceTz: sourceTz(),
    currency: char("currency", { length: 3 }).notNull(),
    eventCount: count("event_count").notNull(),
    keyEvents: money("key_events").notNull(),
    /** The sum of the events' `value` parameter, in the property's currency. */
    eventValue: money("event_value").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.date, t.eventName, t.channelGroup],
    }),
    factKeys(t),
  ],
);

/**
 * GA4's item-scoped ecommerce per day, by item (migration 0066, ADR 0033): its own grain, never a
 * re-cut of the sessions tables. The folded tail past the per-day cap has every key '(other)'.
 */
export const webItemDaily = whSchema.table(
  "web_item_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    itemId: text("item_id").notNull(),
    itemName: text("item_name").notNull(),
    itemBrand: text("item_brand").notNull(),
    itemCategory: text("item_category").notNull(),
    folded: boolean("folded").notNull().default(false),
    sourceTz: sourceTz(),
    currency: char("currency", { length: 3 }).notNull(),
    itemsViewed: count("items_viewed").notNull(),
    itemsAddedToCart: count("items_added_to_cart").notNull(),
    itemsCheckedOut: count("items_checked_out").notNull(),
    itemsPurchased: count("items_purchased").notNull(),
    itemRevenue: money("item_revenue").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [
        t.workspaceId,
        t.connectionId,
        t.date,
        t.itemId,
        t.itemName,
        t.itemBrand,
        t.itemCategory,
      ],
    }),
    factKeys(t),
  ],
);

/**
 * GA4's distinct users for a whole period (migration 0066, ADR 0033): a day, an ISO week dated its
 * Monday, or a month dated the 1st. Never summed across periods or channel groups; the row with a
 * null channel group is the whole property's.
 */
const webUsers = (name: string) =>
  whSchema.table(
    name,
    {
      workspaceId: uuid("workspace_id").notNull(),
      connectionId: uuid("connection_id").notNull(),
      date: date("date").notNull(),
      channelGroup: text("channel_group"),
      sourceTz: sourceTz(),
      activeUsers: count("active_users").notNull(),
      totalUsers: count("total_users").notNull(),
      returningUsers: count("returning_users").notNull(),
      runId: uuid("run_id").notNull(),
    },
    (t) => [
      unique(`${name}_key`)
        .on(t.workspaceId, t.connectionId, t.date, t.channelGroup)
        .nullsNotDistinct(),
      factKeys(t),
    ],
  );
export const webUsersDaily = webUsers("web_users_daily");
export const webUsersWeekly = webUsers("web_users_weekly");
export const webUsersMonthly = webUsers("web_users_monthly");

const searchMeasures = () => ({
  clicks: count("clicks").notNull(),
  impressions: count("impressions").notNull(),
  /** Position times impressions: average position is a ratio of sums. */
  positionImpressions: money("position_impressions").notNull(),
});

/** Search Console per day and device: the organic search totals table. */
export const searchDeviceDaily = whSchema.table(
  "search_device_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    device: text("device", { enum: ["DESKTOP", "MOBILE", "TABLET"] }).notNull(),
    sourceTz: sourceTz(),
    ...searchMeasures(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.connectionId, t.date, t.device] }), factKeys(t)],
);

/** Search Console by query: a capped re-cut, never used for totals. */
export const searchQueryDaily = whSchema.table(
  "search_query_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    query: text("query").notNull(),
    /** The folded tail beyond the per-day cap (query '(other)'), apart from a real "(other)". */
    folded: boolean("folded").notNull().default(false),
    sourceTz: sourceTz(),
    ...searchMeasures(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.date, t.query, t.folded] }),
    factKeys(t),
  ],
);

export const emailCampaigns = whSchema.table(
  "email_campaigns",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    campaignId: text("campaign_id").notNull(),
    name: text("name").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.connectionId, t.campaignId] }), factKeys(t)],
);

export const emailFlows = whSchema.table(
  "email_flows",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    flowId: text("flow_id").notNull(),
    name: text("name").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.connectionId, t.flowId] }), factKeys(t)],
);

const emailMeasures = () => ({
  /** Klaviyo's send_channel, lowercased and open: email, sms, mobile_push. HubSpot's is email. */
  sendChannel: text("send_channel").notNull(),
  currency: char("currency", { length: 3 }).notNull(),
  recipients: count("recipients").notNull(),
  delivered: count("delivered").notNull(),
  bounced: count("bounced").notNull(),
  /** Total counts, not uniques: uniques can't be summed across days. */
  opens: count("opens").notNull(),
  clicks: count("clicks").notNull(),
  unsubscribes: count("unsubscribes").notNull(),
  /**
   * The Klaviyo metric the conversions count, so reports filter conversions by type. The three
   * are all null where the source attributes no conversions to an email (HubSpot, ADR 0026).
   */
  conversionMetricId: text("conversion_metric_id"),
  conversions: count("conversions"),
  conversionValue: money("conversion_value"),
});

/**
 * Klaviyo campaign sends per day and channel, and HubSpot marketing emails on the day each was
 * published (ADR 0026). Disjoint from flows, so the two add up.
 */
export const emailCampaignDaily = whSchema.table(
  "email_campaign_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    campaignId: text("campaign_id").notNull(),
    sourceTz: sourceTz(),
    ...emailMeasures(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.date, t.campaignId, t.sendChannel],
    }),
    factKeys(t),
  ],
);

/** Klaviyo flow sends per day and channel. */
export const emailFlowDaily = whSchema.table(
  "email_flow_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    flowId: text("flow_id").notNull(),
    sourceTz: sourceTz(),
    ...emailMeasures(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.date, t.flowId, t.sendChannel] }),
    factKeys(t),
  ],
);

/**
 * Custom data (migration 0032, ADR 0015): one mapped number column of a kept table (a sheet) per
 * day and set of text values. `metric` is the key after `custom.`; `value` is exact, any scale.
 */
export const customDaily = whSchema.table(
  "custom_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    dimsKey: text("dims_key").notNull(),
    metric: text("metric").notNull(),
    label: text("label").notNull(),
    dimensions: jsonb("dimensions").$type<Record<string, string | null>>().notNull().default({}),
    sourceTz: sourceTz(),
    value: numeric("value").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.date, t.dimsKey, t.metric] }),
    factKeys(t),
  ],
);

// Mirrors migrations/0041_wh_merchant/up.sql (ADR 0022).

/** Merchant Center offers as the catalog describes them now. Facts carry only the offer id. */
export const merchantProducts = whSchema.table(
  "merchant_products",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    offerId: text("offer_id").notNull(),
    title: text("title"),
    brand: text("brand"),
    categoryL1: text("category_l1"),
    categoryL2: text("category_l2"),
    categoryL3: text("category_l3"),
    categoryL4: text("category_l4"),
    categoryL5: text("category_l5"),
    productTypeL1: text("product_type_l1"),
    productTypeL2: text("product_type_l2"),
    productTypeL3: text("product_type_l3"),
    productTypeL4: text("product_type_l4"),
    productTypeL5: text("product_type_l5"),
    customLabel0: text("custom_label_0"),
    customLabel1: text("custom_label_1"),
    customLabel2: text("custom_label_2"),
    customLabel3: text("custom_label_3"),
    customLabel4: text("custom_label_4"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.connectionId, t.offerId] }), factKeys(t)],
);

const merchantMeasures = () => ({
  /** MarketingMethodEnum as Google sends it: ORGANIC (free listings), ADS, AFFILIATE. */
  marketingMethod: text("marketing_method").notNull(),
  /** ISO 3166-1 alpha-2, or ZZ where Google can't tell. */
  customerCountry: char("customer_country", { length: 2 }).notNull(),
  sourceTz: sourceTz(),
  clicks: count("clicks").notNull(),
  impressions: count("impressions").notNull(),
  /** Free listings only: null on ADS and AFFILIATE rows, which Google gives none for. */
  conversions: numeric("conversions"),
  conversionValue: money("conversion_value"),
  /** The conversion value's currency; null when there's no value, or a zero one without it. */
  currency: char("currency", { length: 3 }),
  /** The currency as a key column (a primary key can't hold a null): two currencies, two rows. */
  currencyKey: text("currency_key").notNull(),
});

/** Merchant Center totals per account day, marketing method and customer country. */
export const merchantPerformanceDaily = whSchema.table(
  "merchant_performance_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    ...merchantMeasures(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [
        t.workspaceId,
        t.connectionId,
        t.date,
        t.marketingMethod,
        t.customerCountry,
        t.currencyKey,
      ],
    }),
    factKeys(t),
  ],
);

/** A re-cut of merchantPerformanceDaily by offer: never summed with it, never totals. */
export const merchantProductDaily = whSchema.table(
  "merchant_product_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    offerId: text("offer_id").notNull(),
    ...merchantMeasures(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [
        t.workspaceId,
        t.connectionId,
        t.date,
        t.marketingMethod,
        t.customerCountry,
        t.offerId,
        t.currencyKey,
      ],
    }),
    factKeys(t),
  ],
);

// Mirrors migrations/0042_wh_crm/up.sql.

/**
 * HubSpot contacts created per day in the brand's reporting zone, by lifecycle stage and original
 * source as they stand when read ('' where unset). Counts only: no contact data lands.
 */
export const crmContactDaily = whSchema.table(
  "crm_contact_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    lifecycleStage: text("lifecycle_stage").notNull(),
    originalSource: text("original_source").notNull(),
    sourceTz: sourceTz(),
    contacts: count("contacts").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.date, t.lifecycleStage, t.originalSource],
    }),
    factKeys(t),
  ],
);

/**
 * One row per HubSpot deal, replaced whole when it changes and removed when it's deleted. Days are
 * the brand's reporting zone: `reportDate` is the day it was created, `closedReportDate` the day
 * it closed.
 */
export const crmDeals = whSchema.table(
  "crm_deals",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    dealId: text("deal_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    reportDate: date("created_report_date").notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedReportDate: date("closed_report_date"),
    reportTz: text("report_tz").notNull(),
    pipelineId: text("pipeline_id").notNull(),
    stageId: text("stage_id").notNull(),
    isClosed: boolean("is_closed").notNull(),
    isWon: boolean("is_won").notNull(),
    /** amount_in_home_currency, in the portal's company currency; null with no amount. */
    amount: money("amount"),
    currency: char("currency", { length: 3 }),
    originalSource: text("original_source").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.dealId, t.reportDate] }),
    factKeys(t),
  ],
);

/** Each HubSpot deal pipeline stage's names, so a renamed stage shows its new name everywhere. */
export const crmPipelines = whSchema.table(
  "crm_pipelines",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    pipelineId: text("pipeline_id").notNull(),
    stageId: text("stage_id").notNull(),
    pipelineLabel: text("pipeline_label").notNull(),
    stageLabel: text("stage_label").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.pipelineId, t.stageId] }),
    factKeys(t),
  ],
);

// Subscriptions from Recharge (ADR 0048, migration 0106): subscriptions and charges as records
// with no customer data, the products they name, and a daily snapshot of the active ones.

/** One row per subscription, replaced whole when it changes; kept whole under retention. */
export const subscriptions = whSchema.table(
  "subscriptions",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    subscriptionId: text("subscription_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    reportDate: date("created_report_date").notNull(),
    canceledAt: timestamp("canceled_at", { withTimezone: true }),
    canceledReportDate: date("canceled_report_date"),
    /** Recharge's own status value, or `paused` (Skio's, ADR 0057). */
    status: text("status").notNull(),
    cancellationReason: text("cancellation_reason"),
    /** The store platform's ids, '' where Recharge has none. */
    productId: text("product_id").notNull(),
    variantId: text("variant_id").notNull(),
    intervalUnit: text("interval_unit").notNull(),
    intervalFrequency: integer("interval_frequency").notNull(),
    isPrepaid: boolean("is_prepaid").notNull(),
    price: money("price").notNull(),
    quantity: integer("quantity").notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    sourceTz: text("source_tz").notNull(),
    reportTz: text("report_tz").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.subscriptionId, t.reportDate] }),
    factKeys(t),
  ],
);

/** Each subscribed product and variant's names, so a rename applies to all history. */
export const subscriptionProducts = whSchema.table(
  "subscription_products",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    productId: text("product_id").notNull(),
    variantId: text("variant_id").notNull(),
    title: text("title").notNull(),
    variantTitle: text("variant_title").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.productId, t.variantId] }),
    factKeys(t),
  ],
);

/** One row per charge that took money, replaced whole when it changes (a refund). */
export const subscriptionCharges = whSchema.table(
  "subscription_charges",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    chargeId: text("charge_id").notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }).notNull(),
    reportDate: date("report_date").notNull(),
    /** checkout (a first order) or recurring (a renewal). */
    chargeType: text("charge_type").notNull(),
    status: text("status").notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    subtotalPrice: money("subtotal_price").notNull(),
    totalDiscounts: money("total_discounts").notNull(),
    totalTax: money("total_tax").notNull(),
    shipping: money("shipping").notNull(),
    totalRefunds: money("total_refunds").notNull(),
    totalPrice: money("total_price").notNull(),
    subscriptionLines: money("subscription_lines").notNull(),
    onetimeLines: money("onetime_lines").notNull(),
    sourceTz: text("source_tz").notNull(),
    reportTz: text("report_tz").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.chargeId, t.reportDate] }),
    factKeys(t),
  ],
);

/** Active subscriptions as a run read them, by product, interval and currency (a snapshot). */
export const subscriptionSnapshot = whSchema.table(
  "subscription_snapshot",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    productId: text("product_id").notNull(),
    intervalUnit: text("interval_unit").notNull(),
    intervalFrequency: integer("interval_frequency").notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    activeSubscriptions: count("active_subscriptions").notNull(),
    activeQuantity: count("active_quantity").notNull(),
    activePrice: money("active_price").notNull(),
    sourceTz: text("source_tz").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [
        t.workspaceId,
        t.connectionId,
        t.date,
        t.productId,
        t.intervalUnit,
        t.intervalFrequency,
        t.currency,
      ],
    }),
    factKeys(t),
  ],
);

// Ad platform detail below the campaign (ADR 0035, migration 0065). Facts carry ids; names live in
// the dimension tables. Each daily table is a re-cut of ad_campaign_daily, never summed with it.

/** Ad groups, ad sets and Performance Max asset groups (`adGroupType` ASSET_GROUP). */
export const adGroups = whSchema.table(
  "ad_groups",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    adGroupId: text("ad_group_id").notNull(),
    campaignId: text("campaign_id").notNull(),
    name: text("name").notNull(),
    status: text("status"),
    adGroupType: text("ad_group_type"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.connectionId, t.adGroupId] }), factKeys(t)],
);

/** Ads and creatives, with their format and final URL (no query string or fragment). */
export const ads = whSchema.table(
  "ads",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    adId: text("ad_id").notNull(),
    campaignId: text("campaign_id").notNull(),
    adGroupId: text("ad_group_id"),
    name: text("name").notNull(),
    status: text("status"),
    adType: text("ad_type"),
    finalUrl: text("final_url"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.connectionId, t.adId] }), factKeys(t)],
);

/** Google's keyword criteria; a criterion id is unique only within its ad group. */
export const adKeywords = whSchema.table(
  "ad_keywords",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    adGroupId: text("ad_group_id").notNull(),
    criterionId: text("criterion_id").notNull(),
    campaignId: text("campaign_id").notNull(),
    text: text("text").notNull(),
    matchType: text("match_type").notNull(),
    status: text("status"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.adGroupId, t.criterionId] }),
    factKeys(t),
  ],
);

const adFact = () => ({
  workspaceId: uuid("workspace_id").notNull(),
  connectionId: uuid("connection_id").notNull(),
  date: date("date").notNull(),
  campaignId: text("campaign_id").notNull(),
});
/** Every ad re-cut's measures; a count the platform doesn't report on that level is null. */
const adMeasures = () => ({
  sourceTz: sourceTz(),
  currency: char("currency", { length: 3 }).notNull(),
  impressions: count("impressions").notNull(),
  // Null exactly when the campaign total's is (ADR 0051).
  clicks: count("clicks"),
  spend: money("spend").notNull(),
  conversions: money("conversions"),
  conversionsValue: money("conversions_value"),
  allConversions: money("all_conversions"),
  allConversionsValue: money("all_conversions_value"),
});
const actionMeasures = () => ({
  actionId: text("action_id").notNull(),
  actionCategory: text("action_category").notNull(),
  sourceTz: sourceTz(),
  currency: char("currency", { length: 3 }).notNull(),
  conversions: money("conversions").notNull(),
  conversionsValue: money("conversions_value").notNull(),
  runId: uuid("run_id").notNull(),
});

export const adGroupDaily = whSchema.table(
  "ad_group_daily",
  {
    ...adFact(),
    adGroupId: text("ad_group_id").notNull(),
    ...adMeasures(),
    videoViews: count("video_views"),
    ...videoDepth(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.date, t.campaignId, t.adGroupId],
    }),
    factKeys(t),
  ],
);

/** Per ad and day. LinkedIn's creatives have no ad group, so the key allows a null one. */
export const adDaily = whSchema.table(
  "ad_daily",
  {
    ...adFact(),
    adGroupId: text("ad_group_id"),
    adId: text("ad_id").notNull(),
    ...adMeasures(),
    videoViews: count("video_views"),
    ...videoDepth(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    unique("ad_daily_key")
      .on(t.workspaceId, t.connectionId, t.date, t.campaignId, t.adGroupId, t.adId)
      .nullsNotDistinct(),
    // An ad's days with impressions (ADR 0053): its first and last, for creative flags.
    index("ad_daily_served")
      .on(t.workspaceId, t.connectionId, t.adId, t.date)
      .where(sql`impressions > 0`),
    factKeys(t),
  ],
);

/** Device is MOBILE, DESKTOP, TABLET, CONNECTED_TV or OTHER. */
export const adDeviceDaily = whSchema.table(
  "ad_device_daily",
  {
    ...adFact(),
    device: text("device").notNull(),
    ...adMeasures(),
    videoViews: count("video_views"),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.date, t.campaignId, t.device] }),
    factKeys(t),
  ],
);

export const adKeywordDaily = whSchema.table(
  "ad_keyword_daily",
  {
    ...adFact(),
    adGroupId: text("ad_group_id").notNull(),
    criterionId: text("criterion_id").notNull(),
    ...adMeasures(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.date, t.campaignId, t.adGroupId, t.criterionId],
    }),
    factKeys(t),
  ],
);

/** Capped per ad group and day; the folded tail is `(other)`, never a search term. */
export const adSearchTermDaily = whSchema.table(
  "ad_search_term_daily",
  {
    ...adFact(),
    adGroupId: text("ad_group_id"),
    searchTerm: text("search_term").notNull(),
    matchType: text("match_type"),
    folded: boolean("folded").notNull().default(false),
    ...adMeasures(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    unique("ad_search_term_daily_key")
      .on(
        t.workspaceId,
        t.connectionId,
        t.date,
        t.campaignId,
        t.adGroupId,
        t.searchTerm,
        t.matchType,
        t.folded,
      )
      .nullsNotDistinct(),
    factKeys(t),
  ],
);

/** Conversion actions by ad, or by ad group with no ad (Google, Choozle). */
export const adDetailActionDaily = whSchema.table(
  "ad_detail_action_daily",
  {
    ...adFact(),
    adGroupId: text("ad_group_id"),
    adId: text("ad_id"),
    ...actionMeasures(),
  },
  (t) => [
    unique("ad_detail_action_daily_key")
      .on(t.workspaceId, t.connectionId, t.date, t.campaignId, t.adGroupId, t.adId, t.actionId)
      .nullsNotDistinct(),
    factKeys(t),
  ],
);

/** Meta's conversion actions by campaign and device. */
export const adDeviceActionDaily = whSchema.table(
  "ad_device_action_daily",
  {
    ...adFact(),
    device: text("device").notNull(),
    ...actionMeasures(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.date, t.campaignId, t.device, t.actionId],
    }),
    factKeys(t),
  ],
);

/**
 * Google's search impression share as its counts: the share over any range is impressions over
 * eligible impressions, a ratio of sums. `capped` marks a day Google sent a bound, not a share.
 */
export const adSearchShareDaily = whSchema.table(
  "ad_search_share_daily",
  {
    ...adFact(),
    adGroupId: text("ad_group_id"),
    sourceTz: sourceTz(),
    impressions: count("impressions").notNull(),
    eligibleImpressions: money("eligible_impressions").notNull(),
    lostBudgetImpressions: money("lost_budget_impressions").notNull(),
    lostRankImpressions: money("lost_rank_impressions").notNull(),
    capped: boolean("capped").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    unique("ad_search_share_daily_key")
      .on(t.workspaceId, t.connectionId, t.date, t.campaignId, t.adGroupId)
      .nullsNotDistinct(),
    factKeys(t),
  ],
);

/**
 * Reach at the platform's own period (migration 0068, ADR 0035): one row per connection, period
 * kind, period start and campaign (null for the whole account). `date` is the period's first day,
 * column `period_start`, named so the window load restates it as it does a daily fact; a period
 * row is never summed with another. Partitioned by month on period_start, as the facts are.
 */
export const adReach = whSchema.table(
  "ad_reach",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    period: text("period").$type<"week" | "month">().notNull(),
    date: date("period_start").notNull(),
    campaignId: text("campaign_id"),
    sourceTz: text("source_tz").notNull(),
    reach: count("reach").notNull(),
    impressions: count("impressions").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    unique("ad_reach_key")
      .on(t.workspaceId, t.connectionId, t.period, t.date, t.campaignId)
      .nullsNotDistinct(),
    factKeys(t),
  ],
);

// Mirrors migrations/0071_wh_social/up.sql (ADR 0022): organic social, one set of tables for every
// provider. A figure a provider doesn't report is null, never 0.

/** A channel or page as the platform names it now. */
export const socialAccounts = whSchema.table(
  "social_accounts",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    /** YouTube's UC... channel id, LinkedIn's organization id. */
    accountId: text("account_id").notNull(),
    name: text("name"),
    handle: text("handle"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.connectionId, t.accountId] }), factKeys(t)],
);

/** A video or post as the platform describes it now. Titles are data, never instructions. */
export const socialPosts = whSchema.table(
  "social_posts",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    postId: text("post_id").notNull(),
    accountId: text("account_id").notNull(),
    title: text("title"),
    publishedAt: timestamp("published_at", { withTimezone: true, mode: "string" }),
    /** `video`, `short` or `live` for YouTube. */
    format: text("format"),
    durationSeconds: integer("duration_seconds"),
    /**
     * The post's address as its platform gives it (ADR 0054): Instagram's and TikTok's, else null.
     * Data: never a place to send someone without checking its host.
     */
    permalink: text("permalink"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.connectionId, t.postId] }), factKeys(t)],
);

const socialMeasures = () => ({
  impressions: count("impressions"),
  videoViews: count("video_views"),
  watchMinutes: numeric("watch_minutes"),
  clicks: count("clicks"),
  likes: count("likes"),
  comments: count("comments"),
  shares: count("shares"),
  followersGained: count("followers_gained"),
  followersLost: count("followers_lost"),
});

/** The account's totals per day: what the organic social metrics bind to. */
export const socialAccountDaily = whSchema.table(
  "social_account_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    accountId: text("account_id").notNull(),
    sourceTz: text("source_tz").notNull(),
    ...socialMeasures(),
    /** LinkedIn's paid follower gain; null where the platform doesn't split it. */
    followersGainedPaid: count("followers_gained_paid"),
    /** A platform's net change where it reports only that; may be negative. */
    followersNetChange: count("followers_net_change"),
    runId: uuid("run_id").notNull(),
    /** Meta's views (ADR 0046): times content was played or displayed, never impressions. */
    views: count("views"),
    saves: count("saves"),
    /** A platform's own engagement figure, beside the cross-platform social_engagements. */
    platformEngagements: count("platform_engagements"),
    /**
     * Clicks off the platform to a link the account set (ADR 0050): Pinterest's outbound clicks, a
     * TikTok profile's bio link clicks. Apart from `clicks`, on-platform clicks on content.
     */
    outboundClicks: count("outbound_clicks"),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.date, t.accountId] }),
    factKeys(t),
  ],
);

/**
 * A capped re-cut of socialAccountDaily by post, with one folded `(other)` row a day holding the
 * rest: never summed with it, never totals. `(other)` may be negative.
 */
export const socialPostDaily = whSchema.table(
  "social_post_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    accountId: text("account_id").notNull(),
    postId: text("post_id").notNull(),
    folded: boolean("folded").notNull(),
    sourceTz: text("source_tz").notNull(),
    ...socialMeasures(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.date, t.accountId, t.postId, t.folded],
    }),
    factKeys(t),
  ],
);

/**
 * A re-cut of socialAccountDaily by traffic source and content type: every source and type of the
 * day, so it adds up to the account's views and watch time. Never summed with it, never totals.
 */
export const socialTrafficDaily = whSchema.table(
  "social_traffic_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    accountId: text("account_id").notNull(),
    /** The platform's own source, lowercased: YouTube's `yt_search`, `related_video` and so on. */
    trafficSource: text("traffic_source").notNull(),
    /** `video`, `short` or `live`; `story`, or `unspecified` where the platform doesn't say. */
    contentType: text("content_type").notNull(),
    sourceTz: text("source_tz").notNull(),
    videoViews: count("video_views"),
    watchMinutes: numeric("watch_minutes"),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.date, t.accountId, t.trafficSource, t.contentType],
    }),
    factKeys(t),
  ],
);

/** The account's levels on the day read; never backfilled. */
export const socialAccountSnapshot = whSchema.table(
  "social_account_snapshot",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    accountId: text("account_id").notNull(),
    sourceTz: text("source_tz").notNull(),
    followers: count("followers"),
    posts: count("posts"),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.date, t.accountId] }),
    factKeys(t),
  ],
);

/**
 * A post's lifetime counters as read on one day (ADR 0052), keyed by post and the day read
 * (`date` is the `snapshot_date` column), with its publish day and whole days of age then, in the
 * source's zone. Append-only: never summed with socialAccountDaily, nor across snapshot dates.
 */
export const socialPostSnapshot = whSchema.table(
  "social_post_snapshot",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    accountId: text("account_id").notNull(),
    postId: text("post_id").notNull(),
    date: date("snapshot_date").notNull(),
    publishedDate: date("published_date").notNull(),
    ageDays: integer("age_days").notNull(),
    sourceTz: text("source_tz").notNull(),
    impressions: count("impressions"),
    views: count("views"),
    reach: count("reach"),
    videoViews: count("video_views"),
    watchMinutes: numeric("watch_minutes"),
    clicks: count("clicks"),
    likes: count("likes"),
    comments: count("comments"),
    shares: count("shares"),
    saves: count("saves"),
    platformEngagements: count("platform_engagements"),
    followersGained: count("followers_gained"),
    followersLost: count("followers_lost"),
    runId: uuid("run_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.connectionId, t.postId, t.date] }), factKeys(t)],
);

/** A social reach period: one day, the 7 or 28 days ending on a day, or a calendar month. */
export const SOCIAL_REACH_PERIODS = ["day", "week", "days_28", "month"] as const;
export type SocialReachPeriod = (typeof SOCIAL_REACH_PERIODS)[number];

/**
 * Organic reach at the platform's own period (ADR 0046), each row dated on its period's last day
 * (`period_end`): never summed with another row, across periods, days or accounts (ADR 0002).
 */
export const socialReach = whSchema.table(
  "social_reach",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    accountId: text("account_id").notNull(),
    period: text("period").$type<SocialReachPeriod>().notNull(),
    date: date("period_end").notNull(),
    sourceTz: text("source_tz").notNull(),
    reach: count("reach").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.accountId, t.period, t.date] }),
    factKeys(t),
  ],
);

/** Every change a platform made to a campaign, ad set or ad, as `ad_change_events` keeps them. */
export const AD_CHANGE_KINDS = [
  "status",
  "budget",
  "bid",
  "targeting",
  "creative",
  "schedule",
  "name",
  "other",
] as const;
export type AdChangeKind = (typeof AD_CHANGE_KINDS)[number];

/**
 * Campaign changes (ADR 0053): from a platform's change log (`origin` log, `precision` exact), or
 * seen by comparing a day's settings snapshot with the one before (snapshot, on_or_before). Dated
 * in the brand's zone at load time. Never who made a change.
 */
export const adChangeEvents = whSchema.table(
  "ad_change_events",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    eventId: text("event_id").notNull(),
    changedAt: timestamp("changed_at", { withTimezone: true }),
    reportDate: date("report_date").notNull(),
    reportTz: text("report_tz").notNull(),
    precision: text("precision").$type<"exact" | "on_or_before">().notNull(),
    origin: text("origin").$type<"log" | "snapshot">().notNull(),
    level: text("level").$type<"account" | "campaign" | "ad_group" | "ad">().notNull(),
    campaignId: text("campaign_id"),
    adGroupId: text("ad_group_id"),
    adId: text("ad_id"),
    changeKind: text("change_kind").$type<AdChangeKind>().notNull(),
    oldValue: text("old_value"),
    newValue: text("new_value"),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.eventId, t.reportDate] }),
    factKeys(t),
  ],
);

/**
 * The settings a connector reads of each campaign and ad set on a day (ADR 0053): compared day to
 * day where a platform has no change log. A setting the platform doesn't give is null.
 */
export const adSettingsSnapshot = whSchema.table(
  "ad_settings_snapshot",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    level: text("level").$type<"campaign" | "ad_group">().notNull(),
    objectId: text("object_id").notNull(),
    campaignId: text("campaign_id").notNull(),
    sourceTz: sourceTz(),
    status: text("status"),
    dailyBudget: money("daily_budget"),
    currency: char("currency", { length: 3 }),
    bidStrategy: text("bid_strategy"),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.date, t.level, t.objectId] }),
    factKeys(t),
  ],
);

// SEO rank and domain facts (ADR 0022, as ADR 0036 changes it; migration 0110): provider-neutral,
// each row carrying its provider, so Semrush and Ahrefs are never added together.

/** The providers an SEO row can come from (ADR 0036). */
export const SEO_PROVIDERS = ["semrush", "ahrefs"] as const;
export type SeoProvider = (typeof SEO_PROVIDERS)[number];
/** Whether a domain row is the brand's own, or a competitor saved on the brand (ADR 0022). */
export const SEO_ROLES = ["own", "competitor"] as const;
export type SeoRole = (typeof SEO_ROLES)[number];

/** The keywords a rank tracker follows, with their tags and search volume (a dimension). */
export const rankKeywords = whSchema.table(
  "rank_keywords",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    /** A Semrush Position Tracking campaign; an Ahrefs project and device. */
    trackingId: text("tracking_id").notNull(),
    /** '' for Semrush, whose campaign is one location; Ahrefs' `<country>:<location>`. */
    location: text("location").notNull().default(""),
    keyword: text("keyword").notNull(),
    tags: text("tags").array().notNull().default([]),
    searchVolume: count("search_volume"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.trackingId, t.location, t.keyword],
    }),
    factKeys(t),
  ],
);

/** Each tracked keyword's checked day: position null outside the top 100. */
export const rankKeywordDaily = whSchema.table(
  "rank_keyword_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    provider: text("provider").$type<SeoProvider>().notNull(),
    trackingId: text("tracking_id").notNull(),
    location: text("location").notNull().default(""),
    keyword: text("keyword").notNull(),
    position: smallint("position"),
    visibility: numeric("visibility"),
    estimatedTraffic: numeric("estimated_traffic"),
    landingUrl: text("landing_url"),
    sourceTz: text("source_tz").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.date, t.trackingId, t.location, t.keyword],
    }),
    factKeys(t),
  ],
);

/** A domain's search figures as of a month, dated the 1st (a level, never summed across months). */
export const seoDomainMonthly = whSchema.table(
  "seo_domain_monthly",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    provider: text("provider").$type<SeoProvider>().notNull(),
    domain: text("domain").notNull(),
    /** Semrush's regional database; Ahrefs' country, or `all`. */
    market: text("market").notNull(),
    role: text("role").$type<SeoRole>().notNull(),
    organicKeywords: count("organic_keywords"),
    organicTraffic: count("organic_traffic"),
    organicTrafficCost: money("organic_traffic_cost"),
    paidKeywords: count("paid_keywords"),
    paidTraffic: count("paid_traffic"),
    paidTrafficCost: money("paid_traffic_cost"),
    currency: char("currency", { length: 3 }).notNull().default("USD"),
    organicKeywords1To3: count("organic_keywords_1_3"),
    organicKeywords4To10: count("organic_keywords_4_10"),
    organicKeywords11To20: count("organic_keywords_11_20"),
    organicKeywords21To50: count("organic_keywords_21_50"),
    organicKeywords51To100: count("organic_keywords_51_100"),
    sourceTz: text("source_tz").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.date, t.domain, t.market] }),
    factKeys(t),
  ],
);

/** A domain's backlink profile as of a month, with each provider's own score. */
export const seoBacklinksMonthly = whSchema.table(
  "seo_backlinks_monthly",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    provider: text("provider").$type<SeoProvider>().notNull(),
    domain: text("domain").notNull(),
    role: text("role").$type<SeoRole>().notNull(),
    backlinks: count("backlinks"),
    referringDomains: count("referring_domains"),
    authorityScore: smallint("authority_score"),
    domainRating: numeric("domain_rating", { precision: 5, scale: 2 }),
    sourceTz: text("source_tz").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.connectionId, t.date, t.domain] }), factKeys(t)],
);

// Product reviews from review apps (ADR 0047; migration 0111): daily counts of published reviews,
// never review records. Each connection is one app's store, so two apps are never added together.

/** What a review is of: a product, or the store itself (Judge.me's store reviews). */
export const REVIEW_SUBJECTS = ["product", "store"] as const;
export type ReviewSubject = (typeof REVIEW_SUBJECTS)[number];

/** The day's published reviews by subject and star rating, 0 on a day with none. */
export const reviewDaily = whSchema.table(
  "review_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    subject: text("subject").$type<ReviewSubject>().notNull(),
    rating: smallint("rating").notNull(),
    reviews: count("reviews").notNull(),
    /** Always `reviews * rating`, so a rating is a ratio of two sums. */
    ratingSum: count("rating_sum").notNull(),
    /** The platform's own verified definition; null where it doesn't say. */
    verifiedReviews: count("verified_reviews"),
    sourceTz: text("source_tz").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.date, t.subject, t.rating] }),
    factKeys(t),
  ],
);

/** An uncapped re-cut of review_daily's product rows by product: only product-days with one. */
export const reviewProductDaily = whSchema.table(
  "review_product_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    /** The Shopify product id, as text. */
    productId: text("product_id").notNull(),
    rating: smallint("rating").notNull(),
    reviews: count("reviews").notNull(),
    ratingSum: count("rating_sum").notNull(),
    verifiedReviews: count("verified_reviews"),
    sourceTz: text("source_tz").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.date, t.productId, t.rating] }),
    factKeys(t),
  ],
);

/** The products reviews name, from each one's latest review (a dimension). */
export const reviewProducts = whSchema.table(
  "review_products",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    productId: text("product_id").notNull(),
    title: text("title"),
    /** Judge.me only. */
    handle: text("handle"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.connectionId, t.productId] }), factKeys(t)],
);

// Phone calls and form submissions (ADR 0049; migration 0112): counts per day, never a record per
// call, named for the subject so another call tracking provider can fill them under its own ADR.

/** A tracker's kind: a number per channel, or a pool swapped per web visitor. */
export const CALL_TRACKER_TYPES = ["source", "session"] as const;
export type CallTrackerType = (typeof CALL_TRACKER_TYPES)[number];

/** Inbound calls per day by tracker, source, medium and campaign ('' where unset). */
export const callDaily = whSchema.table(
  "call_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    trackerId: text("tracker_id").notNull(),
    source: text("source").notNull(),
    medium: text("medium").notNull(),
    campaign: text("campaign").notNull(),
    sourceTz: text("source_tz").notNull(),
    calls: count("calls").notNull(),
    answeredCalls: count("answered_calls").notNull(),
    voicemailCalls: count("voicemail_calls").notNull(),
    firstTimeCalls: count("first_time_calls").notNull(),
    /** Calls both answered and from a first-time caller. */
    answeredFirstTimeCalls: count("answered_first_time_calls").notNull(),
    durationSeconds: count("duration_seconds").notNull(),
    answeredDurationSeconds: count("answered_duration_seconds").notNull(),
    goodLeadCalls: count("good_lead_calls").notNull(),
    notALeadCalls: count("not_a_lead_calls").notNull(),
    /** Null where no call that day has a value: no data, never 0. */
    callValue: money("call_value"),
    valuedCalls: count("valued_calls").notNull(),
    /** The connection's currency; null when callValue is. */
    currency: char("currency", { length: 3 }),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.date, t.trackerId, t.source, t.medium, t.campaign],
    }),
    factKeys(t),
  ],
);

/** Form submissions per day by form name, source, medium and campaign ('' where unset). */
export const formSubmissionDaily = whSchema.table(
  "form_submission_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    /** The provider's name for the form, never its URL. */
    formName: text("form_name").notNull(),
    source: text("source").notNull(),
    medium: text("medium").notNull(),
    campaign: text("campaign").notNull(),
    sourceTz: text("source_tz").notNull(),
    submissions: count("submissions").notNull(),
    firstTimeSubmissions: count("first_time_submissions").notNull(),
    goodLeadSubmissions: count("good_lead_submissions").notNull(),
    notALeadSubmissions: count("not_a_lead_submissions").notNull(),
    submissionValue: money("submission_value"),
    valuedSubmissions: count("valued_submissions").notNull(),
    currency: char("currency", { length: 3 }),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.date, t.formName, t.source, t.medium, t.campaign],
    }),
    factKeys(t),
  ],
);

/** Each tracker's name and kind, so a rename shows on all history. No phone numbers. */
export const callTrackers = whSchema.table(
  "call_trackers",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    trackerId: text("tracker_id").notNull(),
    name: text("name").notNull(),
    type: text("type").$type<CallTrackerType>().notNull(),
    /** The provider's source type for a source tracker (search, offline...); null for session. */
    sourceType: text("source_type"),
    status: text("status").$type<"active" | "disabled">().notNull(),
    runId: uuid("run_id").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.connectionId, t.trackerId] }), factKeys(t)],
);

// Affiliate results (ADR 0056; migration 0116), named for the subject so Awin can fill them beside
// Impact.com. Each network is its own source, never added to Shopify's revenue or ad spend.

/** An action's state as of the latest sync. Awin's declined and deleted land as `reversed`. */
export const AFFILIATE_STATES = ["pending", "approved", "reversed"] as const;
export type AffiliateState = (typeof AFFILIATE_STATES)[number];

/** Actions per brand day, partner, state and currency: the count, sale amount and commission. */
export const affiliateActionDaily = whSchema.table(
  "affiliate_action_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    partnerId: text("partner_id").notNull(),
    state: text("state").$type<AffiliateState>().notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    sourceTz: text("source_tz").notNull(),
    actions: count("actions").notNull(),
    saleAmount: money("sale_amount").notNull(),
    commission: money("commission").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.date, t.partnerId, t.state, t.currency],
    }),
    factKeys(t),
  ],
);

/** Clicks per day and partner, on the network's report day; no row where it gives none. */
export const affiliateClickDaily = whSchema.table(
  "affiliate_click_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    partnerId: text("partner_id").notNull(),
    sourceTz: text("source_tz").notNull(),
    clicks: count("clicks").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.date, t.partnerId] }),
    factKeys(t),
  ],
);

/** Each partner's name as the network last gave it, so a rename shows on all history. */
export const affiliatePartners = whSchema.table(
  "affiliate_partners",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    partnerId: text("partner_id").notNull(),
    name: text("name").notNull(),
    runId: uuid("run_id").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.connectionId, t.partnerId] }), factKeys(t)],
);
