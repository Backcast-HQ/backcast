// The Snapchat Ads connector: campaign performance and the conversions it drove, per day, in the
// ad account's own time zone and currency, from Snap's Marketing API (v1) stats; and below the
// campaign, ad squads, ads and the conversions by ad (ADR 0035).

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
  memberId,
  refreshAccessToken,
  snapchatGet,
  snapchatPages,
} from "./client.ts";
import {
  ACTION_STATS,
  type AdActionsRow,
  adActionsRow,
  type AdReportRow,
  adReportRow,
  type AdSquadReportRow,
  adSquadReportRow,
  type CampaignActionsRow,
  campaignActionsRow,
  type CampaignReportRow,
  campaignReportRow,
  DELIVERY_FIELDS,
  DELIVERY_MEASURES,
  type Names,
  toAdActionsRows,
  toAdReportRow,
  toAdSquadReportRow,
  toCampaignActionsRows,
  toCampaignReportRow,
} from "./rows.ts";
import { type Level, readStats, type StatsRecord } from "./stats.ts";

export {
  API_BASE,
  AUTHORIZE_URL,
  refreshAccessToken,
  SCOPE,
  snapchatError,
  TOKEN_URL,
  TooLargeError,
} from "./client.ts";
export {
  ACTION_FIELDS,
  DELIVERY_FIELDS,
  decimalCount,
  microAmount,
  toAdActionsRows,
  toAdReportRow,
  toAdSquadReportRow,
  toCampaignActionsRows,
  toCampaignReportRow,
  wholeCount,
} from "./rows.ts";
export type { Names } from "./rows.ts";
export { localMidnight, MAX_DAYS_PER_REQUEST, spans, statsParams, statsRecords } from "./stats.ts";
export type {
  AdActionsRow,
  AdReportRow,
  AdSquadReportRow,
  CampaignActionsRow,
  CampaignReportRow,
  Credentials,
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const configSchema = z.object({
  /** The ad account id, a UUID. */
  adAccountId: z
    .string()
    .transform((v) => v.toLowerCase())
    .pipe(z.string().regex(UUID, "an ad account id such as 8adc3db7-8148-4fbf-999c-8d2266369d74")),
});
export type Config = z.infer<typeof configSchema>;

/**
 * Snap credits a conversion to the day of the ad it followed, for up to 28 days after a swipe up
 * (Ads Manager's default window, which every request asks for), so the last 28 days are re-read
 * every run.
 */
const RESTATEMENT_DAYS = 28;
/** Detail below the campaign is read every 6 hours (ADR 0035), each pass the whole 28 days. */
const DETAIL_EVERY_HOURS = 6;

const adAccount = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
  currency: z.string().optional(),
  /** IANA, "America/Los_Angeles" style. */
  timezone: z.string().optional(),
});
type AdAccount = z.infer<typeof adAccount>;

function info(a: AdAccount): AccountInfo {
  return {
    id: a.id,
    name: a.name || `Snapchat ad account ${a.id}`,
    timeZone: a.timezone && isTimeZone(a.timezone) ? a.timezone : "UTC",
    currency: a.currency && /^[A-Z]{3}$/.test(a.currency) ? a.currency : null,
  };
}

/** The configured ad account, or AccessDeniedError when the token can't see it. */
async function describe(ctx: CallContext, adAccountId: string): Promise<AdAccount> {
  const body = z
    .object({ adaccounts: z.array(z.object({ adaccount: adAccount.optional() })).default([]) })
    .parse(await snapchatGet(ctx, apiUrl(`/adaccounts/${adAccountId}`)));
  const found = body.adaccounts[0]?.adaccount;
  if (!found || found.id !== adAccountId) {
    throw new AccessDeniedError(`Snapchat ad account ${adAccountId} isn't reachable`);
  }
  return found;
}

/** The ad account's currency: stats don't carry one. */
async function currencyOf(ctx: CallContext, adAccountId: string): Promise<string> {
  const a = await describe(ctx, adAccountId);
  if (!a.currency || !/^[A-Z]{3}$/.test(a.currency)) {
    throw new PermanentError(`Snapchat ad account ${adAccountId} has no ISO currency`);
  }
  return a.currency;
}

const named = z.object({ id: z.string().min(1), name: z.string().optional() });

/** The names and parents of the account's campaigns, ad squads and ads, deleted ones too. */
async function namesOf(ctx: CallContext, adAccountId: string, depth: Level): Promise<Names> {
  const base = `/adaccounts/${adAccountId}`;
  const params = { read_deleted_entities: "true" };
  const campaigns = new Map<string, { name: string; objective?: string }>();
  for (const raw of await snapchatPages(
    ctx,
    `${base}/campaigns`,
    "campaigns",
    "campaign",
    params,
  )) {
    const c = named.extend({ objective: z.string().optional() }).parse(raw);
    campaigns.set(c.id, { name: c.name ?? "", ...(c.objective ? { objective: c.objective } : {}) });
  }
  const adSquads = new Map<string, { name: string; campaignId: string }>();
  const ads = new Map<string, { name: string; adSquadId: string }>();
  if (depth !== "campaign") {
    for (const raw of await snapchatPages(ctx, `${base}/adsquads`, "adsquads", "adsquad", params)) {
      const s = named.extend({ campaign_id: z.string().min(1) }).parse(raw);
      adSquads.set(s.id, { name: s.name ?? "", campaignId: s.campaign_id });
    }
  }
  if (depth === "ad") {
    for (const raw of await snapchatPages(ctx, `${base}/ads`, "ads", "ad", params)) {
      const a = named.extend({ ad_squad_id: z.string().min(1) }).parse(raw);
      ads.set(a.id, { name: a.name ?? "", adSquadId: a.ad_squad_id });
    }
  }
  return { campaigns, adSquads, ads };
}

type ReadContext = CallContext & {
  config: Config;
  accountTimeZone: string;
  log: (message: string, fields?: Record<string, unknown>) => void;
};

/** The currency, the names down to a level, and every entity-day of its stats over a window. */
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
    : { campaigns: new Map(), adSquads: new Map(), ads: new Map() };
  const records = await readStats(ctx, id, level, fields, window, ctx.accountTimeZone);
  return { currency, names, records };
}

const DELIVERY_STATS = Object.values(DELIVERY_FIELDS);

import {
  settingsRow,
  type SettingsRow,
  toAdSquadSettings,
  toCampaignSettings,
} from "./settings.ts";
export { toAdSquadSettings, toCampaignSettings, type SettingsRow } from "./settings.ts";

export const connector = defineConnector<Config, Credentials>({
  id: "snapchat-ads",
  name: "Snapchat Ads",
  sdkVersion: 1,
  api: {
    version: API_VERSION,
    // Snap hasn't announced an end for v1.
    sunsetsOn: null,
    docsUrl: "https://developers.snap.com/api/marketing-api/Ads-API/introduction",
  },
  configSchema,
  credentialsSchema,
  // Snap allows 10 requests a second per token; two streams at once stay well inside it.
  rateLimit: { concurrency: 2 },
  refresh: (ctx) => refreshAccessToken(ctx),

  identityKey: (ctx) => memberId(ctx),

  async listAccounts(ctx) {
    // Every ad account in every organization the member belongs to.
    const orgs = await snapchatPages(ctx, "/me/organizations", "organizations", "organization", {
      with_ad_accounts: "true",
    });
    const accounts = new Map<string, AccountInfo>();
    for (const org of orgs) {
      const { ad_accounts } = z.object({ ad_accounts: z.array(adAccount).default([]) }).parse(org);
      for (const a of ad_accounts) accounts.set(a.id, info(a));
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
        const got = await read(ctx, "campaign", DELIVERY_STATS, window);
        const rows = got.records.map((r) => toCampaignReportRow(r, got.names, got.currency));
        ctx.log("snapchat campaign stats read", { window, rows: rows.length });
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
        ctx.log("snapchat campaign actions read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, AdSquadReportRow>({
      name: "ad_squad_report_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_report_daily",
      rowSchema: adSquadReportRow,
      key: ["campaignId", "adSquadId"],
      measures: [...DELIVERY_MEASURES],
      async read(ctx, { window }) {
        const got = await read(ctx, "adsquad", DELIVERY_STATS, window);
        const rows = got.records.flatMap(
          (r) => toAdSquadReportRow(r, got.names, got.currency) ?? [],
        );
        const unfiled = got.records.length - rows.length;
        ctx.log("snapchat ad squads read", { window, rows: rows.length, unfiled });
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
      key: ["campaignId", "adSquadId", "adId"],
      measures: [...DELIVERY_MEASURES],
      async read(ctx, { window }) {
        const got = await read(ctx, "ad", DELIVERY_STATS, window);
        const rows = got.records.flatMap((r) => toAdReportRow(r, got.names, got.currency) ?? []);
        const unfiled = got.records.length - rows.length;
        ctx.log("snapchat ads read", { window, rows: rows.length, unfiled });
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
      key: ["campaignId", "adSquadId", "adId", "actionType"],
      measures: ["conversions", "conversionsValue"],
      async read(ctx, { window }) {
        const got = await read(ctx, "ad", ACTION_STATS, window);
        const rows = got.records.flatMap((r) => toAdActionsRows(r, got.names, got.currency));
        ctx.log("snapchat ad actions read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    // Today's settings of each live campaign and ad squad (ADR 0053), compared day to day: Snap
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
        const base = `/adaccounts/${id}`;
        const campaigns = await snapchatPages(ctx, `${base}/campaigns`, "campaigns", "campaign");
        const squads = await snapchatPages(ctx, `${base}/adsquads`, "adsquads", "adsquad");
        const rows = [
          ...campaigns.map((c) => toCampaignSettings(c, window.to)),
          ...squads.map((s) => toAdSquadSettings(s, window.to, currency)),
        ].filter((r) => r !== null);
        ctx.log("snapchat settings read", { campaigns: campaigns.length, squads: squads.length });
        return { rows, cursor: null };
      },
    }),
  ],
});
