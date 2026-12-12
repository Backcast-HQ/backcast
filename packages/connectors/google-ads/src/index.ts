// The Google Ads connector: campaign totals and conversions per action, per day, in the account's
// own time zone and currency. Reads through the REST API's searchStream.

import {
  AccessDeniedError,
  type AccountInfo,
  defineConnector,
  defineStream,
  PermanentError,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  API_VERSION,
  accessibleCustomers,
  asAccount,
  type Credentials,
  credentialsSchema,
  googleAccountId,
  refreshAccessToken,
  search,
  searchStream,
} from "./client.ts";
import {
  buildGaql,
  CAMPAIGN_FIELDS,
  CONVERSION_ACTION_FIELDS,
  CUSTOMER_CLIENT_QUERY,
  CUSTOMER_QUERY,
  readField,
} from "./gaql.ts";
import {
  type CampaignRow,
  campaignRow,
  type ConversionActionRow,
  conversionActionRow,
  toCampaignRow,
  toConversionActionRow,
} from "./rows.ts";

import {
  periodSpans,
  type ReachPeriod,
  type ReachRow,
  reachQuery,
  reachRow,
  toReachRow,
} from "./reach.ts";

export { buildGaql, responsePath } from "./gaql.ts";
export { periodSpans, reachQuery, toReachRow } from "./reach.ts";
export type { ReachRow } from "./reach.ts";
export { googleAdsError } from "./client.ts";
export { toCampaignRow, toConversionActionRow, toDecimal } from "./rows.ts";
export type { CampaignRow, ConversionActionRow, Credentials };

const customerId = z
  .string()
  .regex(/^\d{10}$/, "a 10-digit Google Ads customer id, without dashes");

export const configSchema = z.object({
  customerId,
  /** The manager account the login reaches this account through, if it isn't granted directly. */
  loginCustomerId: customerId.optional(),
});
export type Config = z.infer<typeof configSchema>;

/**
 * Google keeps revising conversions for up to 30 days as late conversions arrive and attribution
 * settles; restatements were measured inside that window and none beyond it.
 */
const RESTATEMENT_DAYS = 30;

function text(row: unknown, field: string): string {
  const value = readField(row, field);
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

function isManager(row: unknown): boolean {
  return readField(row, "customer_client.manager") === true;
}

/**
 * Reach once a day (ADR 0035), over a window the SDK starts on a period's first day: 14 days is
 * the current and previous week, 62 the current and previous month. One query per period.
 */
const REACH_WINDOW_DAYS: Record<ReachPeriod, number> = { week: 14, month: 62 };

function reachStream(period: ReachPeriod) {
  return defineStream<Config, Credentials, ReachRow>({
    name: period === "week" ? "reach_weekly" : "reach_monthly",
    grain: period,
    timeZone: "account",
    restatementWindowDays: REACH_WINDOW_DAYS[period],
    everyHours: 24,
    rowSchema: reachRow,
    key: ["campaignId"],
    measures: ["reach", "impressions"],
    async read(ctx, { window }) {
      const { customerId: id, loginCustomerId } = ctx.config;
      const rows: ReachRow[] = [];
      for (const span of periodSpans(window, period)) {
        const results = await asAccount(ctx, id, loginCustomerId, (login) =>
          searchStream(ctx, id, reachQuery(span), login),
        );
        for (const result of results) {
          const row = toReachRow(result, span.from);
          if (row) rows.push(row);
        }
      }
      ctx.log("google-ads reach read", { period, window, rows: rows.length });
      return { rows, cursor: null };
    },
  });
}

export const connector = defineConnector<Config, Credentials>({
  id: "google-ads",
  name: "Google Ads",
  sdkVersion: 1,
  api: {
    version: API_VERSION,
    // Google lists v26's sunset as November 2027 without a day; the month's first is the safe end.
    sunsetsOn: "2027-11-01",
    docsUrl: "https://developers.google.com/google-ads/api/docs/sunset-dates",
  },
  configSchema,
  credentialsSchema,
  // The Cloud project's daily operations are shared by every connection made through its client.
  rateLimit: { concurrency: 2, sharedBy: "app" },

  refresh: (ctx) => refreshAccessToken(ctx),

  identityKey: (ctx) => googleAccountId(ctx),

  async listAccounts(ctx) {
    const found = new Map<string, AccountInfo>();
    for (const root of await accessibleCustomers(ctx)) {
      let rows: unknown[];
      try {
        rows = await search(ctx, root, CUSTOMER_CLIENT_QUERY, root);
      } catch (error) {
        // One customer the login can't query (canceled, or a link that was removed) mustn't hide
        // the rest.
        if (error instanceof AccessDeniedError || error instanceof PermanentError) {
          ctx.log("google-ads customer skipped in discovery", { customerId: root });
          continue;
        }
        throw error;
      }
      for (const row of rows) {
        const id = text(row, "customer_client.id");
        // Managers hold no spend of their own; a person picks the accounts under them.
        if (!id || isManager(row)) continue;
        const direct = id === root;
        // An account the login was granted directly needs no manager; keep that entry over one
        // found under a manager.
        if (found.has(id) && !direct) continue;
        found.set(id, {
          id,
          name: text(row, "customer_client.descriptive_name") || `Google Ads ${id}`,
          timeZone: text(row, "customer_client.time_zone") || null,
          currency: text(row, "customer_client.currency_code") || null,
          ...(direct ? {} : { parentId: root }),
        });
      }
    }
    return [...found.values()];
  },

  async describeAccount(ctx) {
    const { customerId: id, loginCustomerId } = ctx.config;
    const [row] = await asAccount(ctx, id, loginCustomerId, (login) =>
      search(ctx, id, CUSTOMER_QUERY, login),
    );
    if (row === undefined) throw new PermanentError(`Google Ads account ${id} returned no details`);
    return {
      id,
      name: text(row, "customer.descriptive_name") || `Google Ads ${id}`,
      timeZone: text(row, "customer.time_zone") || null,
      currency: text(row, "customer.currency_code") || null,
    };
  },

  async check(ctx) {
    const { customerId: id, loginCustomerId } = ctx.config;
    try {
      await asAccount(ctx, id, loginCustomerId, (login) => search(ctx, id, CUSTOMER_QUERY, login));
      return { ok: true };
    } catch (error) {
      if (error instanceof AccessDeniedError || error instanceof PermanentError) {
        return { ok: false, reason: error.message };
      }
      throw error;
    }
  },

  streams: [
    defineStream<Config, Credentials, CampaignRow>({
      name: "campaign_performance_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      rowSchema: campaignRow,
      key: ["campaignId"],
      measures: ["impressions", "clicks", "costMicros", "conversions", "conversionsValue"],
      async read(ctx, { window }) {
        const { customerId: id, loginCustomerId } = ctx.config;
        const query = buildGaql({ resource: "campaign", fields: CAMPAIGN_FIELDS, window });
        const results = await asAccount(ctx, id, loginCustomerId, (login) =>
          searchStream(ctx, id, query, login),
        );
        const rows = results.map(toCampaignRow);
        ctx.log("google-ads campaigns read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, ConversionActionRow>({
      name: "conversion_action_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      // The same campaign rows cut by conversion action: never summed with the campaign totals.
      // Its `conversions` include secondary actions; `primaryConversions` are the campaign's own
      // conversions split by action. They aren't listed in `measures` because the SDK requires a
      // re-cut's measures to be among its base's; naming them is a contract question for the SDK.
      cutOf: "campaign_performance_daily",
      rowSchema: conversionActionRow,
      key: ["campaignId", "conversionActionId"],
      measures: ["conversions", "conversionsValue"],
      async read(ctx, { window }) {
        const { customerId: id, loginCustomerId } = ctx.config;
        const query = buildGaql({ resource: "campaign", fields: CONVERSION_ACTION_FIELDS, window });
        const results = await asAccount(ctx, id, loginCustomerId, (login) =>
          searchStream(ctx, id, query, login),
        );
        const rows = results.map(toConversionActionRow);
        ctx.log("google-ads conversion actions read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    reachStream("week"),
    reachStream("month"),
  ],
});
