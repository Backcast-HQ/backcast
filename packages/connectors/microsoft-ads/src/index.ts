// The Microsoft Advertising connector: campaign totals, conversions per goal, and the same totals
// by ad group, keyword and search term, per day in the account's own time zone and currency. Reads
// through the Reporting service's REST API (v13), one report per stream and window.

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
import {
  type AdvertiserAccount,
  API_VERSION,
  type Credentials,
  credentialsSchema,
  currentUserId,
  getAccount,
  refreshAccessToken,
  searchAccounts,
} from "./client.ts";
import { goalCategories } from "./goals.ts";
import { type ReportAccount, type ReportType, runReport } from "./report.ts";
import {
  addDecimal,
  AD_GROUP_COLUMNS,
  type AdGroupRow,
  adGroupRow,
  CAMPAIGN_COLUMNS,
  type CampaignRow,
  campaignRow,
  CORE_MEASURES,
  GOAL_COLUMNS,
  type GoalRow,
  goalRow,
  KEYWORD_COLUMNS,
  type KeywordRow,
  keywordRow,
  sumByKey,
  sumGoalRows,
  toAdGroupRow,
  toCampaignRow,
  toGoalRow,
  toKeywordRow,
} from "./rows.ts";
import {
  capSearchTerms,
  chunkWindow,
  SEARCH_TERM_COLUMNS,
  type SearchTermRow,
  searchTermRow,
  toSearchTerm,
} from "./search.ts";
import { ianaZone } from "./time-zones.ts";
import { readSettings, settingsRow, type SettingsRow } from "./settings.ts";

export {
  AUTHORIZE_URL,
  credentialsSchema,
  faultOf,
  microsoftAdsError,
  refreshAccessToken,
  SCOPES,
  TOKEN_URL,
} from "./client.ts";
export type { Credentials } from "./client.ts";
export { csvRecords, firstZipEntry, parseCsv, reportText } from "./files.ts";
export { GOAL_TYPES, goalCategories } from "./goals.ts";
export { POLL_DELAYS_MS, reportRequest, runReport } from "./report.ts";
export {
  addDecimal,
  compareDecimal,
  countCell,
  decimalCell,
  goalCategory,
  sumByKey,
  toAdGroupRow,
  toCampaignRow,
  toCode,
  toGoalRow,
  toKeywordRow,
} from "./rows.ts";
export type { AdGroupRow, CampaignRow, GoalRow, KeywordRow } from "./rows.ts";
export { capSearchTerms, chunkWindow, OTHER, toSearchTerm } from "./search.ts";
export type { SearchTermRow } from "./search.ts";
export { ianaZone, TIME_ZONES } from "./time-zones.ts";
export {
  budgetAmount,
  CAMPAIGN_TYPES,
  toAdGroupSettings,
  toCampaignSettings,
  type SettingsRow,
} from "./settings.ts";

const longIdText = (what: string) =>
  z.string().regex(/^\d{1,20}$/, `the ${what}, digits only (the account ID, not its number)`);

export const configSchema = z.object({
  /** The ad account's id: what the API calls AccountId, not the "number" the UI shows. */
  accountId: longIdText("Microsoft Advertising account ID"),
  /** The customer (manager account) that owns it, sent as `CustomerId`; read from the account if left out. */
  customerId: longIdText("customer ID").optional(),
});
export type Config = z.infer<typeof configSchema>;

/**
 * Days every run reads again. Microsoft's conversion goals count conversions for 30 days after the
 * click by default (up to 90), credited to the click's day, so the last 30 days keep moving.
 */
const RESTATEMENT_DAYS = 30;
/** Detail below the campaign is read every 6 hours, not hourly, as Google's is (ADR 0035). */
const DETAIL_EVERY_HOURS = 6;
/** Search terms are the biggest report: read once a day, in weeks, and back 13 months. */
const SEARCH_TERMS_EVERY_HOURS = 24;
const SEARCH_TERM_CHUNK_DAYS = 7;
const SEARCH_TERM_BACKFILL_DAYS = 396;

/** The accounts this process has read, by login and account, for their customer and currency. */
const known = new Map<string, AdvertiserAccount>();

/** Forget remembered accounts. Tests only. */
export function forgetAccounts(): void {
  known.clear();
}

async function account(ctx: ConnectorContext<Config, Credentials>): Promise<AdvertiserAccount> {
  const key = `${ctx.loginId}\u0000${ctx.config.accountId}`;
  const seen = known.get(key);
  if (seen) return seen;
  const found = await getAccount(ctx, ctx.config.accountId);
  known.set(key, found);
  return found;
}

async function reportAccount(ctx: ConnectorContext<Config, Credentials>): Promise<ReportAccount> {
  const customerId = ctx.config.customerId ?? (await account(ctx)).ParentCustomerId;
  if (!customerId) {
    throw new PermanentError(
      `Microsoft Advertising account ${ctx.config.accountId} has no customer`,
    );
  }
  return { customerId, accountId: ctx.config.accountId };
}

/** The account's currency, for the reports that carry no CurrencyCode column. */
async function accountCurrency(ctx: ConnectorContext<Config, Credentials>): Promise<string> {
  const code = (await account(ctx)).CurrencyCode ?? "";
  if (!/^[A-Z]{3}$/.test(code)) {
    throw new PermanentError(
      `Microsoft Advertising account ${ctx.config.accountId} has no currency`,
    );
  }
  return code;
}

async function report(
  ctx: ConnectorContext<Config, Credentials>,
  type: ReportType,
  columns: readonly string[],
  window: DateWindow,
): Promise<Record<string, string>[]> {
  return runReport(ctx, await reportAccount(ctx), type, columns, window);
}

function info(a: AdvertiserAccount): AccountInfo {
  return {
    id: a.Id,
    name: a.Name?.trim() || `Microsoft Ads ${a.Number ?? a.Id}`,
    timeZone: ianaZone(a.TimeZone),
    currency: a.CurrencyCode && /^[A-Z]{3}$/.test(a.CurrencyCode) ? a.CurrencyCode : null,
  };
}

export const connector = defineConnector<Config, Credentials>({
  id: "microsoft-ads",
  name: "Microsoft Advertising",
  sdkVersion: 1,
  api: {
    version: API_VERSION,
    // Microsoft has announced no end for v13; it retires SOAP on 2027-01-31, and this is REST.
    sunsetsOn: null,
    docsUrl: "https://learn.microsoft.com/en-us/advertising/guides/migration-guide",
  },
  configSchema,
  credentialsSchema,
  // Microsoft limits how many reports a user builds at once (ConcurrentRequestOverLimit, retried
  // after a wait) and calls a minute per user or customer; it publishes no numbers.
  rateLimit: { concurrency: 2 },

  refresh: (ctx) => refreshAccessToken(ctx),

  identityKey: (ctx) => currentUserId(ctx),

  async listAccounts(ctx) {
    const accounts = await searchAccounts(ctx, await currentUserId(ctx));
    return accounts.map((a) => ({
      ...info(a),
      ...(a.ParentCustomerId ? { parentId: a.ParentCustomerId } : {}),
    }));
  },

  async describeAccount(ctx) {
    return info(await account(ctx));
  },

  async check(ctx) {
    try {
      await getAccount(ctx, ctx.config.accountId);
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
      measures: [...CORE_MEASURES, "viewThroughConversions"],
      async read(ctx, { window }) {
        const records = await report(
          ctx,
          "CampaignPerformanceReportRequest",
          CAMPAIGN_COLUMNS,
          window,
        );
        const rows = sumByKey(
          records.map(toCampaignRow),
          (r) => [r.campaignId],
          (a, b) => ({
            viewThroughConversions: addViewThrough(a, b),
          }),
        );
        ctx.log("microsoft-ads campaigns read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, GoalRow>({
      name: "conversion_goal_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      // The campaign rows cut by conversion goal: never summed with the campaign totals. Its
      // `conversions` include goals excluded from bidding; `primaryConversions` are the campaign's
      // own conversions split by goal, as Google's conversion_action_daily has them.
      cutOf: "campaign_performance_daily",
      rowSchema: goalRow,
      key: ["campaignId", "goalId"],
      measures: ["conversions", "conversionsValue"],
      async read(ctx, { window }) {
        const records = await report(
          ctx,
          "ConversionPerformanceReportRequest",
          GOAL_COLUMNS,
          window,
        );
        const currency = await accountCurrency(ctx);
        const categories =
          records.length === 0
            ? new Map<string, string>()
            : await goalCategories(
                ctx,
                await reportAccount(ctx),
                records.map((r) => r.GoalId ?? "").filter((id) => /^\d+$/.test(id)),
              );
        const rows = sumGoalRows(records.map((r) => toGoalRow(r, categories, currency)));
        ctx.log("microsoft-ads conversion goals read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, AdGroupRow>({
      name: "ad_group_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_performance_daily",
      rowSchema: adGroupRow,
      key: ["campaignId", "adGroupId"],
      measures: [...CORE_MEASURES],
      async read(ctx, { window }) {
        const records = await report(
          ctx,
          "AdGroupPerformanceReportRequest",
          AD_GROUP_COLUMNS,
          window,
        );
        const rows = sumByKey(records.map(toAdGroupRow), (r) => [r.campaignId, r.adGroupId]);
        ctx.log("microsoft-ads ad groups read", { window, rows: rows.length });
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
        const records = await report(
          ctx,
          "KeywordPerformanceReportRequest",
          KEYWORD_COLUMNS,
          window,
        );
        const rows = sumByKey(records.map(toKeywordRow), (r) => [
          r.campaignId,
          r.adGroupId,
          r.criterionId,
        ]);
        ctx.log("microsoft-ads keywords read", { window, rows: rows.length });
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
        const currency = await accountCurrency(ctx);
        const terms = [];
        // A week at a time: a month of a big account's terms is a very long file.
        for (const week of chunkWindow(window, SEARCH_TERM_CHUNK_DAYS)) {
          const records = await report(
            ctx,
            "SearchQueryPerformanceReportRequest",
            SEARCH_TERM_COLUMNS,
            week,
          );
          terms.push(...records.map((r) => toSearchTerm(r, currency)));
        }
        const rows = capSearchTerms(terms);
        ctx.log("microsoft-ads search terms read", {
          window,
          terms: terms.length,
          rows: rows.length,
        });
        return { rows, cursor: null };
      },
    }),
    // Today's settings of each campaign and ad group (ADR 0053), compared day to day: Microsoft
    // has no change log the connector can read.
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
        const currency = await accountCurrency(ctx);
        const got = await readSettings(ctx, await reportAccount(ctx), window.to, currency);
        ctx.log("microsoft-ads settings read", { campaigns: got.campaigns, groups: got.groups });
        return { rows: got.rows, cursor: null };
      },
    }),
  ],
});

function addViewThrough(a: CampaignRow, b: CampaignRow): string {
  return addDecimal(a.viewThroughConversions, b.viewThroughConversions);
}
