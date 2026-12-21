// The Google Ads connector: campaign totals and conversions per action, per day, in the account's
// own time zone and currency. Reads through the REST API's searchStream.

import {
  AccessDeniedError,
  type AccountInfo,
  type ConnectorContext,
  type DateWindow,
  defineConnector,
  defineStream,
  PermanentError,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import { googleAdsFields } from "./fields.ts";
import {
  API_VERSION,
  accessibleCustomers,
  asAccount,
  CloudProjectNotApprovedError,
  type Credentials,
  credentialsSchema,
  googleAccountId,
  refreshAccessToken,
  search,
  searchStream,
} from "./client.ts";
import {
  AD_FIELDS,
  AD_GROUP_ACTION_FIELDS,
  AD_GROUP_FIELDS,
  AD_GROUP_SHARE_FIELDS,
  CAMPAIGN_SHARE_FIELDS,
  KEYWORD_FIELDS,
  PMAX_ONLY,
  PMAX_SEARCH_TERM_FIELDS,
  SEARCH_NETWORK_ONLY,
  SEARCH_TERM_FIELDS,
  ASSET_GROUP_FIELDS,
  buildGaql,
  CAMPAIGN_FIELDS,
  CONVERSION_ACTION_FIELDS,
  CUSTOMER_CLIENT_QUERY,
  CUSTOMER_QUERY,
  DEVICE_FIELDS,
  readField,
} from "./gaql.ts";
import {
  type AdGroupRow,
  adGroupRow,
  type AdRow,
  adRow,
  type CampaignRow,
  campaignRow,
  type ConversionActionRow,
  conversionActionRow,
  CORE_MEASURES,
  type DeviceRow,
  deviceRow,
  toAdGroupRow,
  toAdRow,
  toAssetGroupRow,
  toCampaignRow,
  toConversionActionRow,
  toDeviceRows,
  VIDEO_MEASURES,
} from "./rows.ts";
import {
  type AdGroupActionRow,
  adGroupActionRow,
  capSearchTerms,
  chunkWindow,
  type KeywordRow,
  keywordRow,
  type SearchShareRow,
  searchShareRow,
  type SearchTermRow,
  searchTermRow,
  toAdGroupActionRow,
  toKeywordRow,
  toPmaxSearchTerm,
  toSearchShareRow,
  toSearchTerm,
} from "./search.ts";

export {
  capSearchTerms,
  chunkWindow,
  OTHER,
  SHARE_BOUNDS,
  toAdGroupActionRow,
  toKeywordRow,
  toSearchShareRow,
} from "./search.ts";
export type { AdGroupActionRow, KeywordRow, SearchShareRow, SearchTermRow };
import {
  periodSpans,
  type ReachPeriod,
  type ReachRow,
  reachQuery,
  reachRow,
  toReachRow,
} from "./reach.ts";

export { buildGaql, responsePath } from "./gaql.ts";
export { ACCESS_LEVELS_URL, CloudProjectNotApprovedError, googleAdsError } from "./client.ts";
export {
  addDecimal,
  landingPage,
  toAdGroupRow,
  toAdRow,
  toAssetGroupRow,
  toCampaignRow,
  toConversionActionRow,
  toDecimal,
  toDeviceRows,
  typeWords,
} from "./rows.ts";
export type { AdGroupRow, AdRow, CampaignRow, ConversionActionRow, Credentials, DeviceRow };
export { periodSpans, reachQuery, toReachRow } from "./reach.ts";
import {
  CHANGE_EVENT_LIMIT,
  changeEventQuery,
  changeEventRow,
  type ChangeEventRow,
  toChangeEventRows,
} from "./changes.ts";
export {
  changeEventQuery,
  changeLogAccess,
  instantIn,
  toChangeEventRows,
  type ChangeEventRow,
} from "./changes.ts";
export type { ReachRow } from "./reach.ts";
import {
  AD_GROUP_SETTINGS_QUERY,
  CAMPAIGN_SETTINGS_QUERY,
  settingsRow,
  type SettingsRow,
  toSettingsRow,
} from "./settings.ts";
export { toSettingsRow, type SettingsRow } from "./settings.ts";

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

/**
 * Detail below the campaign is read every 6 hours, not hourly (ADR 0035): each pass reads the whole
 * restatement window, so it's revised as the totals are, at a quarter of the requests.
 */
const DETAIL_EVERY_HOURS = 6;

/** Search terms are the biggest report: read once a day, in weeks, and back 13 months. */
const SEARCH_TERMS_EVERY_HOURS = 24;
const SEARCH_TERM_CHUNK_DAYS = 7;
const SEARCH_TERM_BACKFILL_DAYS = 396;

/** Runs one GAQL query over a window as the configured account. */
async function query(
  ctx: ConnectorContext<Config, Credentials>,
  resource: string,
  fields: readonly string[],
  window: DateWindow,
  where: readonly string[] = [],
): Promise<unknown[]> {
  const { customerId: id, loginCustomerId } = ctx.config;
  const gaql = buildGaql({ resource, fields, window, where });
  return asAccount(ctx, id, loginCustomerId, (login) => searchStream(ctx, id, gaql, login));
}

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
        // the rest. A Test-only Cloud project fails them all, so that's said, not skipped.
        if (error instanceof CloudProjectNotApprovedError) throw error;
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

  // Every other field the account offers, for a team to pick (ADR 0044).
  fields: googleAdsFields,

  streams: [
    defineStream<Config, Credentials, CampaignRow>({
      name: "campaign_performance_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      rowSchema: campaignRow,
      key: ["campaignId"],
      measures: [
        ...CORE_MEASURES,
        "viewThroughConversions",
        "cartRevenueMicros",
        "engagements",
        ...VIDEO_MEASURES,
      ],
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
    defineStream<Config, Credentials, AdGroupRow>({
      name: "ad_group_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      // Ad groups, and Performance Max's asset groups (it has no ad groups), in one stream: the
      // two never overlap, so together they are the campaigns' spend by group.
      cutOf: "campaign_performance_daily",
      rowSchema: adGroupRow,
      key: ["campaignId", "adGroupId"],
      measures: [...CORE_MEASURES, ...VIDEO_MEASURES],
      async read(ctx, { window }) {
        const groups = await query(ctx, "ad_group", AD_GROUP_FIELDS, window);
        const assetGroups = await query(ctx, "asset_group", ASSET_GROUP_FIELDS, window);
        const rows = [...groups.map(toAdGroupRow), ...assetGroups.map(toAssetGroupRow)];
        ctx.log("google-ads ad groups read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, AdRow>({
      name: "ad_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      // Performance Max, Smart and Hotel campaigns have no ad group ads, so this holds less spend
      // than the totals for an account that runs them, as Google's own ads report does.
      cutOf: "campaign_performance_daily",
      rowSchema: adRow,
      key: ["campaignId", "adGroupId", "adId"],
      measures: [...CORE_MEASURES, ...VIDEO_MEASURES],
      async read(ctx, { window }) {
        const rows = (await query(ctx, "ad_group_ad", AD_FIELDS, window)).map(toAdRow);
        ctx.log("google-ads ads read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, DeviceRow>({
      name: "device_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_performance_daily",
      rowSchema: deviceRow,
      key: ["campaignId", "device"],
      measures: [...CORE_MEASURES, "videoViews"],
      async read(ctx, { window }) {
        const rows = toDeviceRows(await query(ctx, "campaign", DEVICE_FIELDS, window));
        ctx.log("google-ads devices read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, KeywordRow>({
      name: "keyword_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_performance_daily",
      rowSchema: keywordRow,
      key: ["campaignId", "adGroupId", "criterionId"],
      measures: [...CORE_MEASURES],
      async read(ctx, { window }) {
        const rows = (await query(ctx, "keyword_view", KEYWORD_FIELDS, window)).map(toKeywordRow);
        ctx.log("google-ads keywords read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, SearchTermRow>({
      name: "search_term_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      backfillDays: SEARCH_TERM_BACKFILL_DAYS,
      everyHours: SEARCH_TERMS_EVERY_HOURS,
      cutOf: "campaign_performance_daily",
      // Each ad group's day keeps its top terms and folds the rest into `(other)`.
      capped: true,
      rowSchema: searchTermRow,
      key: ["campaignId", "adGroupId", "kind", "searchTerm", "matchType"],
      measures: [...CORE_MEASURES],
      async read(ctx, { window }) {
        const terms = [];
        // A week at a time: a month of a big account's terms is a very long answer.
        for (const week of chunkWindow(window, SEARCH_TERM_CHUNK_DAYS)) {
          const search = await query(ctx, "search_term_view", SEARCH_TERM_FIELDS, week);
          const pmax = await query(
            ctx,
            "campaign_search_term_view",
            PMAX_SEARCH_TERM_FIELDS,
            week,
            [PMAX_ONLY],
          );
          terms.push(...search.map(toSearchTerm), ...pmax.map(toPmaxSearchTerm));
        }
        const rows = capSearchTerms(terms);
        ctx.log("google-ads search terms read", { window, terms: terms.length, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, AdGroupActionRow>({
      name: "ad_group_action_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      // As conversion_action_daily, by ad group: `conversions` include secondary actions.
      cutOf: "campaign_performance_daily",
      rowSchema: adGroupActionRow,
      key: ["campaignId", "adGroupId", "conversionActionId"],
      measures: ["conversions", "conversionsValue"],
      async read(ctx, { window }) {
        const results = await query(ctx, "ad_group", AD_GROUP_ACTION_FIELDS, window);
        const rows = results.map(toAdGroupActionRow);
        ctx.log("google-ads ad group actions read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, SearchShareRow>({
      name: "search_share_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      // Not a re-cut: its impressions are the Search network's only, and its own rows at two
      // levels (a campaign's, with an empty adGroupId, and its ad groups') are never added up.
      rowSchema: searchShareRow,
      key: ["campaignId", "adGroupId"],
      measures: ["impressions", "searchImpressionShare", "budgetLostShare", "rankLostShare"],
      async read(ctx, { window }) {
        const where = [SEARCH_NETWORK_ONLY];
        const campaigns = await query(ctx, "campaign", CAMPAIGN_SHARE_FIELDS, window, where);
        const groups = await query(ctx, "ad_group", AD_GROUP_SHARE_FIELDS, window, where);
        const rows = [
          ...campaigns.map((r) => toSearchShareRow(r, "campaign")),
          ...groups.map((r) => toSearchShareRow(r, "ad_group")),
        ].filter((r) => r !== null);
        ctx.log("google-ads search impression share read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    reachStream("week"),
    reachStream("month"),
    // The account's change log (ADR 0053): Google keeps 30 days, so a connection starts with the
    // last 29 and keeps what it read. Each change is its own group, so a read that finds none
    // deletes nothing. Without access to it, the stream lands nothing and says so in its cursor.
    defineStream<Config, Credentials, ChangeEventRow>({
      name: "change_events",
      grain: "record",
      timeZone: "account",
      timestampColumn: "changedAt",
      restateBy: "eventId",
      restatementWindowDays: 7,
      backfillDays: 29,
      everyHours: DETAIL_EVERY_HOURS,
      rowSchema: changeEventRow,
      key: ["eventId"],
      async read(ctx, { window }) {
        const { customerId: id, loginCustomerId } = ctx.config;
        const run = (w: DateWindow) =>
          asAccount(ctx, id, loginCustomerId, (login) =>
            searchStream(ctx, id, changeEventQuery(w), login),
          );
        let results: unknown[];
        try {
          results = await run(window);
          // At Google's limit there may be more: read the window a day at a time instead.
          if (results.length >= CHANGE_EVENT_LIMIT) {
            results = [];
            for (let day = window.from; day <= window.to; day = nextDay(day)) {
              results.push(...(await run({ from: day, to: day })));
            }
          }
        } catch (error) {
          if (error instanceof AccessDeniedError) {
            ctx.log("google-ads change log not readable", { window });
            return { rows: [], cursor: JSON.stringify({ denied: ["change_event"] }) };
          }
          throw error;
        }
        const rows = results.flatMap((r) => toChangeEventRows(r, ctx.accountTimeZone));
        ctx.log("google-ads change events read", { window, events: results.length });
        return { rows, cursor: null };
      },
    }),
    // Each campaign's and ad group's settings today (ADR 0053), compared day to day only while
    // change_events can't read the change log, so a connection never gets both.
    defineStream<Config, Credentials, SettingsRow>({
      name: "settings_snapshot",
      grain: "snapshot",
      timeZone: "account",
      restatementWindowDays: 1,
      reportingLagDays: 0,
      backfillDays: 1,
      everyHours: DETAIL_EVERY_HOURS,
      rowSchema: settingsRow,
      key: ["level", "objectId"],
      async read(ctx, { window }) {
        const { customerId: id, loginCustomerId } = ctx.config;
        const run = (q: string) =>
          asAccount(ctx, id, loginCustomerId, (login) => searchStream(ctx, id, q, login));
        const campaigns = await run(CAMPAIGN_SETTINGS_QUERY);
        const groups = await run(AD_GROUP_SETTINGS_QUERY);
        const rows = [
          ...campaigns.map((r) => toSettingsRow(r, "campaign", window.to)),
          ...groups.map((r) => toSettingsRow(r, "ad_group", window.to)),
        ].filter((r) => r !== null);
        ctx.log("google-ads settings read", { campaigns: campaigns.length, groups: groups.length });
        return { rows, cursor: null };
      },
    }),
  ],
});

const nextDay = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
