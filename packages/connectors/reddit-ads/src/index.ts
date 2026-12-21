// The Reddit Ads connector: campaign performance and the conversions it drove, per day, in the ad
// account's own time zone and currency, from Reddit's Ads API (v3) reports; and below the
// campaign, ad groups, ads and the conversions by ad (ADR 0035).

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
  apiUrl,
  type CallContext,
  type Credentials,
  credentialsSchema,
  redditCall,
  redditPages,
  refreshAccessToken,
  userId,
} from "./client.ts";
import {
  ACTION_STATS,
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
  DELIVERY_FIELDS,
  DELIVERY_MEASURES,
  type Names,
  toAdActionsRows,
  toAdGroupReportRow,
  toAdReportRow,
  toCampaignActionsRows,
  toCampaignReportRow,
} from "./rows.ts";
import { type Level, readStats, type StatsRecord } from "./stats.ts";
import {
  settingsRow,
  type SettingsRow,
  toAdGroupSettings,
  toCampaignSettings,
} from "./settings.ts";
export { toAdGroupSettings, toCampaignSettings, type SettingsRow } from "./settings.ts";

export {
  API_BASE,
  AUTHORIZE_URL,
  basicAuth,
  redditError,
  refreshAccessToken,
  SCOPE,
  TOKEN_URL,
  USER_AGENT,
} from "./client.ts";
export {
  ACTION_FIELDS,
  centAmount,
  decimalCount,
  DELIVERY_FIELDS,
  microAmount,
  toAdActionsRows,
  toAdGroupReportRow,
  toAdReportRow,
  toCampaignActionsRows,
  toCampaignReportRow,
  wholeCount,
} from "./rows.ts";
export type { Names } from "./rows.ts";
export {
  localMidnightUtc,
  MAX_DAYS_PER_REQUEST,
  reportBody,
  spans,
  statsRecords,
} from "./stats.ts";
export type {
  AdActionsRow,
  AdGroupReportRow,
  AdReportRow,
  CampaignActionsRow,
  CampaignReportRow,
  Credentials,
};

export const configSchema = z.object({
  /** The ad account id, as Ads Manager shows it (`a2_…` or `t2_…`). */
  adAccountId: z
    .string()
    .transform((v) => v.trim())
    .pipe(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "an ad account id such as a2_abc123")),
});
export type Config = z.infer<typeof configSchema>;

/**
 * Reddit credits a conversion to the day of the ad it followed, for up to 28 days after a click
 * (Ads Manager's default window), and settles delivery within hours, so the last 28 days are
 * re-read every run.
 */
const RESTATEMENT_DAYS = 28;
/** Detail below the campaign is read every 6 hours (ADR 0035), each pass the whole 28 days. */
const DETAIL_EVERY_HOURS = 6;

const adAccount = z.object({
  id: z.coerce.string().min(1),
  name: z.string().nullish(),
  currency: z.string().nullish(),
  /** IANA, "America/Los_Angeles" style. */
  time_zone_id: z.string().nullish(),
});
type AdAccount = z.infer<typeof adAccount>;

function info(a: AdAccount): AccountInfo {
  return {
    id: a.id,
    name: a.name || `Reddit ad account ${a.id}`,
    timeZone: a.time_zone_id && isTimeZone(a.time_zone_id) ? a.time_zone_id : "UTC",
    currency: a.currency && /^[A-Z]{3}$/.test(a.currency) ? a.currency : null,
  };
}

/** The configured ad account, or AccessDeniedError when the token can't see it. */
async function describe(ctx: CallContext, adAccountId: string): Promise<AdAccount> {
  const body = z
    .object({ data: adAccount.optional() })
    .parse(await redditCall(ctx, apiUrl(`/ad_accounts/${adAccountId}`)));
  if (!body.data || body.data.id !== adAccountId) {
    throw new AccessDeniedError(`Reddit ad account ${adAccountId} isn't reachable`);
  }
  return body.data;
}

/** The ad account's currency: reports don't carry one. */
async function currencyOf(ctx: CallContext, adAccountId: string): Promise<string> {
  const a = await describe(ctx, adAccountId);
  if (!a.currency || !/^[A-Z]{3}$/.test(a.currency)) {
    throw new PermanentError(`Reddit ad account ${adAccountId} has no ISO currency`);
  }
  return a.currency;
}

const named = z.object({ id: z.coerce.string().min(1), name: z.string().nullish() });

/** The names and parents of the account's campaigns, ad groups and ads. */
async function namesOf(ctx: CallContext, adAccountId: string, depth: Level): Promise<Names> {
  const base = `/ad_accounts/${adAccountId}`;
  const campaigns = new Map<string, { name: string; objective?: string }>();
  for (const raw of await redditPages(ctx, `${base}/campaigns`)) {
    const c = named.extend({ objective: z.string().nullish() }).parse(raw);
    campaigns.set(c.id, { name: c.name ?? "", ...(c.objective ? { objective: c.objective } : {}) });
  }
  const adGroups = new Map<string, { name: string; campaignId: string }>();
  const ads = new Map<string, { name: string; adGroupId: string }>();
  if (depth !== "campaign") {
    for (const raw of await redditPages(ctx, `${base}/ad_groups`)) {
      const g = named.extend({ campaign_id: z.coerce.string().min(1) }).parse(raw);
      adGroups.set(g.id, { name: g.name ?? "", campaignId: g.campaign_id });
    }
  }
  if (depth === "ad") {
    for (const raw of await redditPages(ctx, `${base}/ads`)) {
      const a = named.extend({ ad_group_id: z.coerce.string().min(1) }).parse(raw);
      ads.set(a.id, { name: a.name ?? "", adGroupId: a.ad_group_id });
    }
  }
  return { campaigns, adGroups, ads };
}

type ReadContext = CallContext & {
  config: Config;
  accountTimeZone: string;
  log: (message: string, fields?: Record<string, unknown>) => void;
};

/** The currency, the names down to a level, and every entity-day of its metrics over a window. */
async function read(
  ctx: ReadContext,
  level: Level,
  fields: readonly string[],
  window: DateWindow,
  withNames = true,
): Promise<{ currency: string; names: Names; records: StatsRecord[] }> {
  const id = ctx.config.adAccountId;
  const currency = await currencyOf(ctx, id);
  const names = withNames
    ? await namesOf(ctx, id, level)
    : { campaigns: new Map(), adGroups: new Map(), ads: new Map() };
  const records = await readStats(ctx, id, level, fields, window, ctx.accountTimeZone);
  return { currency, names, records };
}

export const connector = defineConnector<Config, Credentials>({
  id: "reddit-ads",
  name: "Reddit Ads",
  sdkVersion: 1,
  api: {
    version: API_VERSION,
    // Reddit hasn't announced an end for v3.
    sunsetsOn: null,
    docsUrl: "https://ads-api.reddit.com/docs/v3/",
  },
  configSchema,
  credentialsSchema,
  // Reddit allows 60 report requests a minute per app and user; two streams at once stay inside it.
  rateLimit: { concurrency: 2 },
  refresh: (ctx) => refreshAccessToken(ctx),

  identityKey: (ctx) => userId(ctx),

  async listAccounts(ctx) {
    // Every ad account in every business the user belongs to.
    const businesses = await redditPages(ctx, "/me/businesses");
    const accounts = new Map<string, AccountInfo>();
    for (const raw of businesses) {
      const business = z.object({ id: z.coerce.string().min(1) }).parse(raw);
      for (const a of await redditPages(ctx, `/businesses/${business.id}/ad_accounts`)) {
        const parsed = adAccount.parse(a);
        accounts.set(parsed.id, info(parsed));
      }
    }
    return [...accounts.values()];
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
        const got = await read(ctx, "campaign", DELIVERY_FIELDS, window);
        const rows = got.records.map((r) => toCampaignReportRow(r, got.names, got.currency));
        ctx.log("reddit campaign report read", { window, rows: rows.length });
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
        const got = await read(ctx, "campaign", ACTION_STATS, window, false);
        const rows = got.records.flatMap((r) => toCampaignActionsRows(r, got.currency));
        ctx.log("reddit campaign actions read", { window, rows: rows.length });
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
        const got = await read(ctx, "ad_group", DELIVERY_FIELDS, window);
        const rows = got.records.flatMap(
          (r) => toAdGroupReportRow(r, got.names, got.currency) ?? [],
        );
        const unfiled = got.records.length - rows.length;
        ctx.log("reddit ad groups read", { window, rows: rows.length, unfiled });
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
        const got = await read(ctx, "ad", DELIVERY_FIELDS, window);
        const rows = got.records.flatMap((r) => toAdReportRow(r, got.names, got.currency) ?? []);
        const unfiled = got.records.length - rows.length;
        ctx.log("reddit ads read", { window, rows: rows.length, unfiled });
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
        const got = await read(ctx, "ad", ACTION_STATS, window);
        const rows = got.records.flatMap((r) => toAdActionsRows(r, got.names, got.currency));
        ctx.log("reddit ad actions read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    // Today's settings of each campaign and ad group (ADR 0053), compared day to day: Reddit has
    // no change log the connector can read.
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
        const campaigns = await redditPages(ctx, `/ad_accounts/${id}/campaigns`);
        const groups = await redditPages(ctx, `/ad_accounts/${id}/ad_groups`);
        const rows = [
          ...campaigns.map((c) => toCampaignSettings(c, window.to, currency)),
          ...groups.map((g) => toAdGroupSettings(g, window.to, currency)),
        ].filter((r) => r !== null);
        ctx.log("reddit settings read", { campaigns: campaigns.length, groups: groups.length });
        return { rows, cursor: null };
      },
    }),
  ],
});
