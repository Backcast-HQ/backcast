/**
 * Bindings: which `wh` column feeds each catalog input (ADR 0009). An input binds to exactly one
 * totals table per provider and never to a re-cut summed with its totals (ADR 0002). Where an
 * input lists several bindings, their rows are disjoint and add up.
 */
import {
  adCampaignDaily,
  adConversionActionDaily,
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
   * An expression works too, for a dimension looked up rather than stored (a customer's cohort),
   * with the join it reads from in `joins`.
   */
  columns?: Partial<Record<ColumnDimension, PgColumn | SQL>>;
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
}

/** The built-in dimensions a fact column holds. */
export const COLUMN_DIMENSIONS: ReadonlySet<string> = new Set<ColumnDimension>([
  "web.channel_group",
  "web.source",
  "web.medium",
  "search.query",
  "search.device",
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

const ads = { table: adCampaignDaily, connectionId: adCampaignDaily.connectionId };
const adDay = {
  ...ads,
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
/** What a sale line sold (ADR 0034): null on lines that aren't products. */
const PRODUCT_COLUMNS = {
  "product.title": shopifySales.productTitle,
  "product.variant": shopifySales.variantTitle,
  "product.vendor": shopifySales.vendor,
  "product.type": shopifySales.productType,
  "product.sku": shopifySales.sku,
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
  },
];

/** Inputs whose meaning doesn't depend on a revenue scope. */
const BINDINGS: Readonly<Record<string, readonly Binding[]>> = {
  impressions: [{ ...adDay, measure: sql`${adCampaignDaily.impressions}` }],
  clicks: [{ ...adDay, measure: sql`${adCampaignDaily.clicks}` }],
  spend: [{ ...adDay, currency: adCampaignDaily.currency, measure: sql`${adCampaignDaily.spend}` }],
  paid_engagements: engagement("engagements"),
  video_views: engagement("videoViews"),
  likes: engagement("likes"),
  comments: engagement("comments"),
  shares: engagement("shares"),
  follows: engagement("follows"),
  sessions: [{ ...web, measure: sql`${webSessionsDaily.sessions}` }],
  page_views: [{ ...web, measure: sql`${webSessionsDaily.screenPageViews}` }],
  engaged_sessions: [{ ...web, measure: sql`${webSessionsDaily.engagedSessions}` }],
  key_events: [{ ...web, measure: sql`${webSessionsDaily.keyEvents}` }],
  web_total_revenue: [
    { ...web, currency: webSessionsDaily.currency, measure: sql`${webSessionsDaily.totalRevenue}` },
  ],
  organic_sessions: [
    {
      ...web,
      measure: sql`${webSessionsDaily.sessions}`,
      filter: sql`${webSessionsDaily.channelGroup} = 'Organic Search'`,
    },
  ],
  search_impressions: [search("impressions")],
  search_clicks: [search("clicks")],
  search_position_impressions: [search("positionImpressions")],
  delivered: email("delivered"),
  opens: email("opens"),
  email_clicks: email("clicks"),
  unsubscribes: email("unsubscribes"),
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
  leads: "no lead events chosen: pick which key events count as leads in the brand's settings",
  organic_conversions: "organic key event binding not built yet (ADR 0009)",
  keywords_top_10: "no warehouse table yet",
  keywords_top_3: "no warehouse table yet",
  reach: "no warehouse table yet",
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
 */
function purchaseBindings(
  actions: readonly { connectionId: string; actionId: string }[],
  measure: "conversions" | "conversionsValue",
): Binding[] {
  const a = adConversionActionDaily;
  // Only the accounts with a chosen action say which days were reported: another account's spend
  // on a day these haven't landed isn't a day of 0 purchases.
  const connectionIds = [...new Set(actions.map((p) => p.connectionId))];
  return [
    {
      table: a,
      connectionId: a.connectionId,
      date: a.date,
      ...(measure === "conversionsValue" ? { currency: a.currency } : {}),
      measure: sql`${a[measure]}`,
      connectionIds,
      filter: sql`(${a.connectionId}, ${a.actionId}) in (${sql.join(
        actions.map((p) => sql`(${p.connectionId}::uuid, ${p.actionId})`),
        sql`, `,
      )})`,
    },
    { ...adDay, measure: sql`0`, connectionIds },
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
  const bindings = own.bindings.flatMap((b) => {
    const pair = other.bindings.find((o) => o.table === b.table);
    if (!pair) return [];
    const rows = [b.rows, pair.rows, pair.filter].filter((r) => r !== undefined);
    const narrowed = and(...rows);
    if (!narrowed) return [b];
    // The narrowing reads the binding's own table, so its re-cuts can't carry it: a narrowed part
    // has none, and can't be split by what only they have.
    const { recuts: _recuts, ...own } = b;
    return [{ ...own, rows: narrowed }];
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
