// GAQL, the Google Ads Query Language: the queries each stream runs and how to read their rows.
//
// A query selects snake_case fields (`metrics.cost_micros`); the REST API answers with the same
// path in camelCase (`metrics.costMicros`), and leaves out any field at its default value (a zero
// count, an empty string). Readers here treat a missing value as that default.

import type { DateWindow } from "@backcast/connectors-sdk";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const FIELD = /^[a-z_]+(\.[a-z_]+)+$/;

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
 * Campaign totals per day. `metrics.conversions` counts only the actions marked primary (the ones
 * that "include in conversions"), so these totals match the Google Ads UI's Conversions column.
 */
export const CAMPAIGN_FIELDS = [
  "campaign.id",
  "campaign.name",
  "campaign.status",
  "campaign.advertising_channel_type",
  "metrics.impressions",
  "metrics.clicks",
  "metrics.cost_micros",
  "metrics.conversions",
  "metrics.conversions_value",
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
