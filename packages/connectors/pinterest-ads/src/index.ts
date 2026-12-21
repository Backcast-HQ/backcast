// The Pinterest Ads connector: campaign performance and the conversions it drove, per day, in the
// ad account's own time zone and currency, read from Pinterest's asynchronous reports (API v5); and
// below the campaign, ad groups, ads and the conversions by ad (ADR 0035).

import {
  AccessDeniedError,
  type AccountInfo,
  type DateWindow,
  defineConnector,
  defineStream,
  isTimeZone,
  PermanentError,
  ReauthRequiredError,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  API_VERSION,
  type CallContext,
  type Credentials,
  credentialsSchema,
  pinterestGet,
  pinterestPages,
  refreshAccessToken,
  userId,
} from "./client.ts";
import { type Level, readReport, reportingZone } from "./report.ts";
import {
  settingsRow,
  type SettingsRow,
  toAdGroupSettings,
  toCampaignSettings,
} from "./settings.ts";
export { toAdGroupSettings, toCampaignSettings, type SettingsRow } from "./settings.ts";
import {
  ACTION_FIELDS,
  ATTRIBUTES,
  type AdActionsRow,
  adActionsRow,
  type AdGroupReportRow,
  adGroupReportRow,
  type AdReportRow,
  adReportRow,
  type CampaignActionsRow,
  campaignActionsRow,
  type CampaignReportRow,
  campaignReportRow,
  DELIVERY_COLUMNS,
  DELIVERY_MEASURES,
  namesParents,
  toAdActionsRows,
  toAdGroupReportRow,
  toAdReportRow,
  toCampaignActionsRows,
  toCampaignReportRow,
} from "./rows.ts";

export {
  API_BASE,
  API_VERSION,
  apiUrl,
  basicAuth,
  credentialsSchema,
  pinterestError,
  pinterestGet,
  pinterestPages,
  refreshAccessToken,
  TOKEN_URL,
  userId,
  type CallContext,
} from "./client.ts";
export {
  LEVELS,
  MAX_DAYS_PER_REPORT,
  readReportSpan,
  reportBody,
  reportingZone,
  reportRecords,
  spans,
} from "./report.ts";
export type { Sleep } from "./report.ts";
export {
  ACTION_COLUMNS,
  DELIVERY_COLUMNS,
  decimalCount,
  idOf,
  microAmount,
  namesParents,
  toAdActionsRows,
  toAdGroupReportRow,
  toAdReportRow,
  toCampaignActionsRows,
  toCampaignReportRow,
} from "./rows.ts";
export type {
  AdActionsRow,
  AdGroupReportRow,
  AdReportRow,
  CampaignActionsRow,
  CampaignReportRow,
  Credentials,
};

export const configSchema = z.object({
  /** The ad account id: digits only, up to 18 of them. */
  adAccountId: z.string().regex(/^\d{1,18}$/, "an ad account id such as 549755885175"),
});
export type Config = z.infer<typeof configSchema>;

/**
 * Pinterest attributes conversions to the day of the ad action for up to 30 days after a click or
 * an engagement (Ads Manager's default windows, which the reports ask for), so the last 30 days
 * are re-read every run.
 */
const RESTATEMENT_DAYS = 30;
/**
 * Detail below the campaign is read every 6 hours (ADR 0035), each pass the whole 30 days: four
 * reports a day per stream.
 */
const DETAIL_EVERY_HOURS = 6;

const adAccount = z.object({
  id: z.string().regex(/^\d+$/),
  name: z.string().optional(),
  currency: z.string().optional(),
  /** IANA, "America/Los_Angeles" style; absent where the account reports in UTC. */
  time_zone: z.string().nullable().optional(),
});
type AdAccount = z.infer<typeof adAccount>;

function info(a: AdAccount): AccountInfo {
  return {
    id: a.id,
    name: a.name || `Pinterest ad account ${a.id}`,
    // Pinterest reports an account without a zone of its own in UTC.
    timeZone: a.time_zone && isTimeZone(a.time_zone) ? a.time_zone : "UTC",
    currency: a.currency && /^[A-Z]{3}$/.test(a.currency) ? a.currency : null,
  };
}

/** The configured ad account, or AccessDeniedError when the token can't see it. */
async function describe(ctx: CallContext, adAccountId: string): Promise<AdAccount> {
  const found = adAccount.parse(await pinterestGet(ctx, `/ad_accounts/${adAccountId}`));
  if (found.id !== adAccountId) {
    throw new AccessDeniedError(`Pinterest ad account ${adAccountId} isn't reachable`);
  }
  return found;
}

/** The ad account's currency: report rows don't carry one. */
async function currencyOf(ctx: CallContext, adAccountId: string): Promise<string> {
  const a = await describe(ctx, adAccountId);
  if (!a.currency || !/^[A-Z]{3}$/.test(a.currency)) {
    throw new PermanentError(`Pinterest ad account ${adAccountId} has no ISO currency`);
  }
  return a.currency;
}

type ReadContext = CallContext & {
  config: Config;
  accountTimeZone: string;
  log: (message: string, fields?: Record<string, unknown>) => void;
};

/** The currency, and every record of one level's daily report over a window. */
async function records(
  ctx: ReadContext,
  level: Level,
  columns: readonly string[],
  window: DateWindow,
): Promise<{ currency: string; records: unknown[] }> {
  const id = ctx.config.adAccountId;
  const currency = await currencyOf(ctx, id);
  const zone = reportingZone(ctx.accountTimeZone);
  return { currency, records: await readReport(ctx, id, level, columns, window, zone) };
}

const DELIVERY_FIELDS = Object.values(DELIVERY_COLUMNS);

export const connector = defineConnector<Config, Credentials>({
  id: "pinterest-ads",
  name: "Pinterest Ads",
  sdkVersion: 1,
  api: {
    version: API_VERSION,
    // Pinterest hasn't announced an end for v5.
    sunsetsOn: null,
    docsUrl: "https://developers.pinterest.com/docs/api/v5/",
  },
  configSchema,
  credentialsSchema,
  // Pinterest's analytics budget is per user and app; two reports at once stay well inside it.
  rateLimit: { concurrency: 2 },
  refresh: (ctx) => refreshAccessToken(ctx),

  identityKey: (ctx) => userId(ctx),

  async listAccounts(ctx) {
    // Every ad account the user owns or was given through Business Access.
    const items = await pinterestPages(ctx, "/ad_accounts", { include_shared_accounts: "true" });
    return items.map((item) => info(adAccount.parse(item)));
  },

  async describeAccount(ctx) {
    return info(await describe(ctx, ctx.config.adAccountId));
  },

  async check(ctx) {
    try {
      await describe(ctx, ctx.config.adAccountId);
      return { ok: true };
    } catch (error) {
      if (
        error instanceof AccessDeniedError ||
        error instanceof PermanentError ||
        error instanceof ReauthRequiredError
      ) {
        return { ok: false, reason: error.message };
      }
      throw error;
    }
  },

  streams: [
    defineStream<Config, Credentials, CampaignReportRow>({
      name: "campaign_report_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      rowSchema: campaignReportRow,
      key: ["campaignId"],
      measures: [...DELIVERY_MEASURES],
      async read(ctx, { window }) {
        const columns = [...ATTRIBUTES.campaign, ...DELIVERY_FIELDS];
        const got = await records(ctx, "campaign", columns, window);
        const rows = got.records.map((r) => toCampaignReportRow(r, got.currency));
        ctx.log("pinterest campaign report read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, CampaignActionsRow>({
      name: "campaign_actions_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      rowSchema: campaignActionsRow,
      key: ["campaignId", "actionType"],
      measures: ["conversions", "conversionsValue"],
      async read(ctx, { window }) {
        const got = await records(ctx, "campaign", ["CAMPAIGN_ID", ...ACTION_FIELDS], window);
        const rows = got.records.flatMap((r) => toCampaignActionsRows(r, got.currency));
        ctx.log("pinterest campaign actions read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, AdGroupReportRow>({
      name: "ad_group_report_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_report_daily",
      rowSchema: adGroupReportRow,
      key: ["campaignId", "adGroupId"],
      measures: [...DELIVERY_MEASURES],
      async read(ctx, { window }) {
        const columns = [...ATTRIBUTES.adGroup, ...DELIVERY_FIELDS];
        const got = await records(ctx, "adGroup", columns, window);
        const usable = got.records.filter((r) => namesParents(r, ["CAMPAIGN_ID"]));
        const rows = usable.map((r) => toAdGroupReportRow(r, got.currency));
        const unfiled = got.records.length - usable.length;
        ctx.log("pinterest ad groups read", { window, rows: rows.length, unfiled });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, AdReportRow>({
      name: "ad_report_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_report_daily",
      rowSchema: adReportRow,
      key: ["campaignId", "adGroupId", "adId"],
      measures: [...DELIVERY_MEASURES],
      async read(ctx, { window }) {
        const columns = [...ATTRIBUTES.ad, ...DELIVERY_FIELDS];
        const got = await records(ctx, "ad", columns, window);
        const usable = got.records.filter((r) => namesParents(r, ["CAMPAIGN_ID", "AD_GROUP_ID"]));
        const rows = usable.map((r) => toAdReportRow(r, got.currency));
        const unfiled = got.records.length - usable.length;
        ctx.log("pinterest ads read", { window, rows: rows.length, unfiled });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, AdActionsRow>({
      name: "ad_actions_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_actions_daily",
      rowSchema: adActionsRow,
      key: ["campaignId", "adGroupId", "adId", "actionType"],
      measures: ["conversions", "conversionsValue"],
      async read(ctx, { window }) {
        const columns = ["CAMPAIGN_ID", "AD_GROUP_ID", "AD_ID", ...ACTION_FIELDS];
        const got = await records(ctx, "ad", columns, window);
        const usable = got.records.filter((r) => namesParents(r, ["CAMPAIGN_ID", "AD_GROUP_ID"]));
        const rows = usable.flatMap((r) => toAdActionsRows(r, got.currency));
        const unfiled = got.records.length - usable.length;
        ctx.log("pinterest ad actions read", { window, rows: rows.length, unfiled });
        return { rows, cursor: null };
      },
    }),
    // Today's settings of each campaign and ad group (ADR 0053), compared day to day: Pinterest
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
        const id = ctx.config.adAccountId;
        const currency = await currencyOf(ctx, id);
        const campaigns = await pinterestPages(ctx, `/ad_accounts/${id}/campaigns`);
        const groups = await pinterestPages(ctx, `/ad_accounts/${id}/ad_groups`);
        const rows = [
          ...campaigns.map((c) => toCampaignSettings(c, window.to, currency)),
          ...groups.map((g) => toAdGroupSettings(g, window.to, currency)),
        ].filter((r) => r !== null);
        ctx.log("pinterest settings read", { campaigns: campaigns.length, groups: groups.length });
        return { rows, cursor: null };
      },
    }),
  ],
});
