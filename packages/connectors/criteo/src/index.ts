// The Criteo connector: retargeting and display campaigns, and the sales they drove, per day, from
// Criteo's Marketing Solutions statistics, by campaign and below it by ad set (ADR 0035). Criteo
// computes days and amounts in any zone and currency asked for, so a connection reads the brand's
// own reporting days and currency, chosen when it's connected.

import {
  AccessDeniedError,
  type AccountInfo,
  type DateWindow,
  defineConnector,
  defineStream,
  PermanentError,
  ReauthRequiredError,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  API_VERSION,
  type CallContext,
  type Credentials,
  credentialsSchema,
  listAdvertisers,
  refreshAccessToken,
} from "./client.ts";
import {
  ACTION_STATS,
  type AdGroupActionsRow,
  adGroupActionsRow,
  type AdGroupReportRow,
  adGroupReportRow,
  type CampaignActionsRow,
  campaignActionsRow,
  type CampaignReportRow,
  campaignReportRow,
  DELIVERY_MEASURES,
  DELIVERY_METRICS,
  toAdGroupActionsRows,
  toAdGroupReportRow,
  toCampaignActionsRows,
  toCampaignReportRow,
} from "./rows.ts";
import { type Level, readStats, type StatsRecord } from "./stats.ts";
import { readAdSets, settingsRow, type SettingsRow, toAdSetSettings } from "./settings.ts";
export { toAdSetSettings, type SettingsRow } from "./settings.ts";

export {
  API_BASE,
  AUTHORIZE_URL,
  criteoError,
  refreshAccessToken,
  TOKEN_URL,
  tokenForm,
} from "./client.ts";
export {
  ACTION_METRICS,
  decimalCount,
  DELIVERY_METRICS,
  exactAmount,
  toAdGroupActionsRows,
  toAdGroupReportRow,
  toCampaignActionsRows,
  toCampaignReportRow,
  wholeCount,
} from "./rows.ts";
export { MAX_DAYS_PER_REQUEST, reportBody, spans, statsRecords } from "./stats.ts";
export type {
  AdGroupActionsRow,
  AdGroupReportRow,
  CampaignActionsRow,
  CampaignReportRow,
  Credentials,
};

export const configSchema = z.object({
  /** The advertiser's numeric id, as Criteo's Commerce Growth shows it. */
  advertiserId: z
    .string()
    .transform((v) => v.trim())
    .pipe(z.string().regex(/^\d{1,20}$/, "a numeric advertiser id such as 12345")),
  /**
   * The ISO currency Criteo reports amounts in: the brand's reporting currency, set when the
   * advertiser is connected. Criteo converts its amounts into it.
   */
  currency: z.string().regex(/^[A-Z]{3}$/, "an ISO currency code such as USD"),
});
export type Config = z.infer<typeof configSchema>;

/**
 * Criteo credits a sale for up to 30 days after a click, and settles delivery within hours, so the
 * last 30 days are re-read every run.
 */
const RESTATEMENT_DAYS = 30;
/** Detail below the campaign is read every 6 hours (ADR 0035), each pass the whole 30 days. */
const DETAIL_EVERY_HOURS = 6;

function info(a: { id: string; name: string | null }, currency: string | null): AccountInfo {
  // No zone: Criteo reports in whichever one it's asked for, so a connection takes the brand's.
  return { id: a.id, name: a.name || `Criteo advertiser ${a.id}`, timeZone: null, currency };
}

/** The configured advertiser, or AccessDeniedError when the consent doesn't cover it. */
async function describe(
  ctx: CallContext,
  advertiserId: string,
): Promise<{ id: string; name: string | null }> {
  const found = (await listAdvertisers(ctx)).find((a) => a.id === advertiserId);
  if (!found) throw new AccessDeniedError(`Criteo advertiser ${advertiserId} isn't reachable`);
  return found;
}

type ReadContext = CallContext & {
  config: Config;
  accountTimeZone: string;
  log: (message: string, fields?: Record<string, unknown>) => void;
};

function read(
  ctx: ReadContext,
  level: Level,
  metrics: readonly string[],
  window: DateWindow,
): Promise<StatsRecord[]> {
  return readStats(ctx, level, metrics, window, {
    advertiserId: ctx.config.advertiserId,
    currency: ctx.config.currency,
    timeZone: ctx.accountTimeZone,
  });
}

export const connector = defineConnector<Config, Credentials>({
  id: "criteo",
  name: "Criteo",
  sdkVersion: 1,
  api: {
    version: API_VERSION,
    // Criteo retires each dated version about a year after it ships.
    sunsetsOn: "2027-07-01",
    docsUrl: "https://developers.criteo.com/marketing-solutions/docs/campaign-statistics",
  },
  configSchema,
  credentialsSchema,
  // Criteo limits calls per app and advertiser; two streams at once stay well inside it.
  rateLimit: { concurrency: 2 },
  refresh: (ctx) => refreshAccessToken(ctx),

  async listAccounts(ctx) {
    return (await listAdvertisers(ctx)).map((a) => info(a, null));
  },

  async describeAccount(ctx) {
    return info(await describe(ctx, ctx.config.advertiserId), ctx.config.currency);
  },

  async check(ctx) {
    try {
      await describe(ctx, ctx.config.advertiserId);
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
        const records = await read(ctx, "campaign", DELIVERY_METRICS, window);
        const rows = records.map((r) => toCampaignReportRow(r, ctx.config.currency));
        ctx.log("criteo campaign report read", { window, rows: rows.length });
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
        const records = await read(ctx, "campaign", ACTION_STATS, window);
        const rows = records.flatMap((r) => toCampaignActionsRows(r, ctx.config.currency));
        ctx.log("criteo campaign actions read", { window, rows: rows.length });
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
        const records = await read(ctx, "ad_set", DELIVERY_METRICS, window);
        const rows = records.map((r) => toAdGroupReportRow(r, ctx.config.currency));
        ctx.log("criteo ad sets read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, AdGroupActionsRow>({
      name: "ad_group_actions_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_actions_daily",
      rowSchema: adGroupActionsRow,
      key: ["campaignId", "adGroupId", "actionType"],
      measures: ["conversions", "conversionsValue"],
      async read(ctx, { window }) {
        const records = await read(ctx, "ad_set", ACTION_STATS, window);
        const rows = records.flatMap((r) => toAdGroupActionsRows(r, ctx.config.currency));
        ctx.log("criteo ad set actions read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    // Today's status and cost controller of each ad set (ADR 0053), compared day to day: Criteo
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
        const adSets = await readAdSets(ctx, ctx.config.advertiserId);
        const rows = adSets.map((s) => toAdSetSettings(s, window.to)).filter((r) => r !== null);
        ctx.log("criteo settings read", { adSets: adSets.length });
        return { rows, cursor: null };
      },
    }),
  ],
});
