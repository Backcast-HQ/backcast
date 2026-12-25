// The built-in dimensions (ADR 0019, 0032): breakdowns every brand has, and what a custom field's
// rules can read (ADR 0043). No database or Node code, so the browser reads them too.

/**
 * Breakdowns every brand has (ADR 0019, 0032): `platform` is the connection's provider,
 * `campaign_name` the platform's campaign, by name. Both are campaign field names, which a custom
 * dimension's key can never be. The rest are columns of one family of facts, named after it with a
 * dot (`web.` for site analytics, `search.` for organic search, `geo.` for place, `product.` for
 * what a store sold), which a custom key never has: GA4's session channel group, source, medium
 * and campaign, device, new or returning, landing page, page and event name (ADR 0033), Search
 * Console's query and device, the country (ISO 3166-1 alpha-2) and region (an English state or
 * province name) of GA4's sessions and Shopify's orders (ADR 0031), the product, variant,
 * vendor, type and SKU of a store's sales, an order's customer type, sales channel, discount
 * code and last visit (`order.`), and a customer's cohort, the month of their first order
 * (`customer.cohort`, ADR 0034). The ids the warehouse holds beside the names (ADR 0043), so a
 * lookup can name them: every ad platform's `campaign_id`, Klaviyo's campaign and flow and their
 * ids (`email.`), and Shopify's `product.id`. Recharge's subscriptions (ADR 0048): the product and
 * variant subscribed to, by name, the interval ("1 month"), whether prepaid, the cancellation
 * reason a customer picked, and a charge's type, checkout or recurring (`subscription.`). SEO
 * figures (ADR 0022): the domain (the brand's own, or a competitor saved on the brand) and the
 * market a domain's monthly figures were read for (`seo.`), and a rank tracker's keyword
 * (`rank.keyword`). Reviews (ADR 0047): a review's star rating, 1 to 5, what it's of, `product`
 * or `store`, and the product, by the name its latest review gave it (`review.`). Calls and form
 * submissions (ADR 0049): the source, medium and campaign the call tracking provider credits a call
 * or a submission to, as it reports them, the tracker a call came in on, by name, and its kind
 * (`call.`), and a form's name (`form.name`). Affiliate results (ADR 0056): the partner an action
 * is credited to, by its latest name, and the action's state, `pending` or `approved` (`affiliate.`).
 */
export const BUILT_IN_DIMENSIONS = [
  "platform",
  "campaign_name",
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
] as const;
export type BuiltInDimension = (typeof BUILT_IN_DIMENSIONS)[number];
/** The built-in dimensions read from a fact table's own column, not from the campaign (ADR 0032). */
export type ColumnDimension = Exclude<BuiltInDimension, "platform" | "campaign_name">;

/** The column dimensions: every built-in breakdown but `platform` and `campaign_name`. */
export const COLUMN_DIMENSION_KEYS = BUILT_IN_DIMENSIONS.filter(
  (d): d is ColumnDimension => d !== "platform" && d !== "campaign_name",
);
const COLUMNS = new Set<string>(COLUMN_DIMENSION_KEYS);

/** Whether a name is a column dimension, such as `web.page` or `order.utm_source`. */
export const isColumnDimension = (d: string): d is ColumnDimension => COLUMNS.has(d);

/** The id dimensions (ADR 0043): a dimension whose values are ids a lookup can name. */
export const ID_DIMENSIONS = [
  "campaign_id",
  "email.campaign",
  "email.campaign_id",
  "email.flow",
  "email.flow_id",
  "product.id",
  "post.id",
] as const satisfies readonly ColumnDimension[];
const IDS = new Set<string>(ID_DIMENSIONS);

/** Whether a name is one of the id dimensions ADR 0043 adds. */
export const isIdDimension = (d: string): boolean => IDS.has(d);
