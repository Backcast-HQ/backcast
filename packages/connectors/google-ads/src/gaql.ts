// GAQL, the Google Ads Query Language: the queries each stream runs and how to read their rows.
//
// A query selects snake_case fields (`metrics.cost_micros`); the REST API answers with the same
// path in camelCase (`metrics.costMicros`), and leaves out any field at its default value (a zero
// count, an empty string). Readers here treat a missing value as that default.

import type { DateWindow } from "@backcast/connectors-sdk";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const FIELD = /^[a-z_]+(\.[a-z][a-z0-9_]*)+$/;

/**
 * Builds one daily query. `segments.date` is always selected first: the warehouse's grain is the
 * day, and a query without it would fold the whole window into one undated row. Field names and
 * dates are checked before they go into the query text.
 */
export function buildGaql(opts: {
  resource: string;
  fields: readonly string[];
  window: DateWindow;
  where?: readonly string[];
}): string {
  for (const field of opts.fields) {
    if (!FIELD.test(field)) throw new Error(`Not a GAQL field: ${field}`);
  }
  if (!/^[a-z_]+$/.test(opts.resource)) throw new Error(`Not a GAQL resource: ${opts.resource}`);
  if (!DATE.test(opts.window.from) || !DATE.test(opts.window.to)) {
    throw new Error(`Not a date window: ${opts.window.from}..${opts.window.to}`);
  }
  const selected = [...new Set(["segments.date", ...opts.fields])];
  const where = [
    `segments.date BETWEEN '${opts.window.from}' AND '${opts.window.to}'`,
    ...(opts.where ?? []),
  ];
  return `SELECT ${selected.join(", ")} FROM ${opts.resource} WHERE ${where.join(" AND ")}`;
}

/** The response path for a selected field: `metrics.cost_micros` is read as `metrics.costMicros`. */
export function responsePath(field: string): string[] {
  return field
    .split(".")
    .map((part) => part.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()));
}

/** The value at a selected field in one result row, or undefined when Google left it out. */
export function readField(row: unknown, field: string): unknown {
  let value: unknown = row;
  for (const key of responsePath(field)) {
    if (value === null || typeof value !== "object") return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

/**
 * The measures every level reports. `metrics.conversions` counts only the actions marked primary
 * (the ones that "include in conversions"), so it matches the Google Ads UI's Conversions column;
 * `all_conversions` adds the secondary ones, as the UI's "All conv." does.
 */
const CORE_METRICS = [
  "metrics.impressions",
  "metrics.clicks",
  "metrics.cost_micros",
  "metrics.conversions",
  "metrics.conversions_value",
  "metrics.all_conversions",
  "metrics.all_conversions_value",
] as const;

/**
 * Video views and watch depth. The quartiles are Google's shares of impressions, not counts.
 * Google answers 0, not "not reported", on campaign types that can't serve video; the warehouse
 * mapping decides by channel type which to keep.
 */
const VIDEO_METRICS = [
  "metrics.video_trueview_views",
  "metrics.video_quartile_p25_rate",
  "metrics.video_quartile_p50_rate",
  "metrics.video_quartile_p75_rate",
  "metrics.video_quartile_p100_rate",
] as const;

/** Campaign totals per day, with the campaign-level counts only it reports. */
export const CAMPAIGN_FIELDS = [
  "campaign.id",
  "campaign.name",
  "campaign.status",
  "campaign.advertising_channel_type",
  ...CORE_METRICS,
  "metrics.view_through_conversions",
  /** Revenue from conversions with cart data, never added to sales. */
  "metrics.revenue_micros",
  "metrics.engagements",
  ...VIDEO_METRICS,
  "customer.currency_code",
] as const;

/** Ad groups per day. Performance Max has asset groups instead (ASSET_GROUP_FIELDS). */
export const AD_GROUP_FIELDS = [
  "campaign.id",
  "campaign.advertising_channel_type",
  "ad_group.id",
  "ad_group.name",
  "ad_group.status",
  "ad_group.type",
  ...CORE_METRICS,
  ...VIDEO_METRICS,
  "customer.currency_code",
] as const;

/** Performance Max asset groups per day. Google reports no video counts on them. */
export const ASSET_GROUP_FIELDS = [
  "campaign.id",
  "campaign.advertising_channel_type",
  "asset_group.id",
  "asset_group.name",
  "asset_group.status",
  ...CORE_METRICS,
  "customer.currency_code",
] as const;

/**
 * Ads per day, with what names one (its own name, else a responsive ad's first headline) and
 * where it sends people (its first final URL).
 */
export const AD_FIELDS = [
  "campaign.id",
  "campaign.advertising_channel_type",
  "ad_group.id",
  "ad_group_ad.status",
  "ad_group_ad.ad.id",
  "ad_group_ad.ad.name",
  "ad_group_ad.ad.type",
  "ad_group_ad.ad.final_urls",
  "ad_group_ad.ad.responsive_search_ad.headlines",
  "ad_group_ad.ad.responsive_display_ad.headlines",
  ...CORE_METRICS,
  ...VIDEO_METRICS,
  "customer.currency_code",
] as const;

/** Campaigns per day and device. Watch depth isn't kept by device, only video views. */
export const DEVICE_FIELDS = [
  "campaign.id",
  "campaign.advertising_channel_type",
  "segments.device",
  ...CORE_METRICS,
  "metrics.video_trueview_views",
  "customer.currency_code",
] as const;

/**
 * Conversions per campaign, day and conversion action. Google won't return cost, impressions or
 * clicks segmented by conversion action, so this is a second query over the same campaign rows.
 * Both the primary figures (`metrics.conversions`) and the totals that include secondary actions
 * (`metrics.all_conversions`) are read, so a lead or purchase can be counted the way the campaign
 * totals count it.
 */
export const CONVERSION_ACTION_FIELDS = [
  "campaign.id",
  "segments.conversion_action",
  "segments.conversion_action_name",
  "segments.conversion_action_category",
  "metrics.conversions",
  "metrics.conversions_value",
  "metrics.all_conversions",
  "metrics.all_conversions_value",
  "customer.currency_code",
] as const;

/** The account's own details: name, currency and IANA time zone. */
export const CUSTOMER_QUERY =
  "SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone " +
  "FROM customer LIMIT 1";

/**
 * Every enabled account under a customer, the customer included (at level 0). A manager lists its
 * whole tree; any other account lists only itself.
 */
export const CUSTOMER_CLIENT_QUERY =
  "SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager, " +
  "customer_client.status, customer_client.time_zone, customer_client.currency_code, " +
  "customer_client.level FROM customer_client WHERE customer_client.status = 'ENABLED'";
