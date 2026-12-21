// The Amazon Ads connector: Sponsored Products campaigns, ad groups, keywords and search terms,
// per day, in the advertiser profile's own time zone and currency, read from the Reporting API
// v3's asynchronous reports. Purchases are Amazon's 7-day attributed orders and sales (rows.ts).

import {
  AccessDeniedError,
  type AccountInfo,
  defineConnector,
  defineStream,
  isTimeZone,
  PermanentError,
  ReauthRequiredError,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  adsJson,
  adsHeaders,
  amazonUserId,
  type CallContext,
  type Credentials,
  credentialsSchema,
  refreshAccessToken,
  type Region,
  REGION_NAMES,
  REGIONS,
} from "./client.ts";
import { readReport, type ReportSpec, type ReportTarget, type Sleep } from "./reports.ts";
import { readSettings, settingsRow, type SettingsRow } from "./settings.ts";
import {
  AD_GROUP_COLUMNS,
  type AdGroupReportRow,
  adGroupReportRow,
  CAMPAIGN_COLUMNS,
  type CampaignActionsRow,
  campaignActionsRow,
  type CampaignReportRow,
  campaignReportRow,
  EXACT_FIELDS,
  KEYWORD_COLUMNS,
  KEYWORD_TYPES,
  type KeywordRow,
  keywordRow,
  SEARCH_TERM_COLUMNS,
  type SearchTermRow,
  searchTermRow,
  toAdGroupReportRow,
  toCampaignActionsRows,
  toCampaignReportRow,
  toKeywordRow,
  toSearchTermRows,
} from "./rows.ts";

export {
  budgetAmount,
  SETTINGS_STATES,
  toAdGroupSettings,
  toCampaignSettings,
  type SettingsRow,
} from "./settings.ts";
export {
  amazonError,
  parseExact,
  refreshAccessToken,
  REGION_NAMES,
  REGIONS,
  SCOPES,
  type Region,
} from "./client.ts";
export {
  awaitReport,
  createReport,
  downloadReport,
  POLL_DELAYS,
  reportRequest,
  reportSpans,
} from "./reports.ts";
export {
  addDecimal,
  PURCHASES_7D,
  toAdGroupReportRow,
  toCampaignActionsRows,
  toCampaignReportRow,
  toKeywordRow,
  toSearchTermRows,
} from "./rows.ts";
export type {
  AdGroupReportRow,
  CampaignActionsRow,
  CampaignReportRow,
  Credentials,
  KeywordRow,
  SearchTermRow,
};

export const configSchema = z.object({
  /** The advertiser profile: one advertiser in one marketplace. Digits only. */
  profileId: z.string().regex(/^\d{1,25}$/, "a profile id such as 1234567890123456"),
});
export type Config = z.infer<typeof configSchema>;

/**
 * Amazon credits a sale up to 14 days after the click (7 for the counts read here), and settles
 * invalid clicks within days, so each run re-reads the last 30 days: one report, under Amazon's
 * 31-day ceiling.
 */
export const RESTATEMENT_DAYS = 30;
/**
 * Amazon keeps Sponsored Products report data for 95 days and refuses older ranges, so history
 * goes back 90, with room for the profile's zone and the day the backfill runs.
 */
export const BACKFILL_DAYS = 90;
/**
 * Every report takes minutes to make, and Amazon throttles a profile that asks too often, so the
 * campaign reports run every 3 hours, ad groups and keywords every 12 and search terms once a day.
 */
const CAMPAIGN_EVERY_HOURS = 3;
const DETAIL_EVERY_HOURS = 12;
const SEARCH_TERMS_EVERY_HOURS = 24;
/** Settings are read every 6 hours, as every platform's are (ADR 0053): two list calls. */
const SETTINGS_EVERY_HOURS = 6;

const profile = z.object({
  profileId: z.string().regex(/^\d+$/),
  countryCode: z.string().optional(),
  currencyCode: z.string().optional(),
  timezone: z.string().optional(),
  accountInfo: z
    .object({
      name: z.string().optional(),
      /** seller, vendor or agency. */
      type: z.string().optional(),
      marketplaceStringId: z.string().optional(),
    })
    .optional(),
});
type Profile = z.infer<typeof profile>;

/** Every profile a login reaches on one regional host. */
async function profilesAt(ctx: CallContext, region: Region): Promise<Profile[]> {
  const { body } = await adsJson(
    ctx,
    new Request(`${REGIONS[region].api}/v2/profiles`, {
      headers: adsHeaders(ctx),
      signal: ctx.signal,
    }),
    ["profileId"],
  );
  return z.array(profile).parse(body);
}

/**
 * Profiles that run Sponsored Products: a seller's or a vendor's. An agency profile holds no
 * campaigns of its own.
 */
const advertises = (p: Profile) => p.accountInfo?.type !== "agency";

function info(p: Profile): AccountInfo {
  const zone = p.timezone && isTimeZone(p.timezone) ? p.timezone : null;
  const name = p.accountInfo?.name || `Amazon profile ${p.profileId}`;
  return {
    id: p.profileId,
    name: p.countryCode ? `${name} (${p.countryCode})` : name,
    timeZone: zone,
    currency: p.currencyCode && /^[A-Z]{3}$/.test(p.currencyCode) ? p.currencyCode : null,
  };
}

/** The login's own region first, then the others. */
const regionsFrom = (own: Region): Region[] => [own, ...REGION_NAMES.filter((r) => r !== own)];

/**
 * The region each login's profiles were last found in, in this process: a profile id is global,
 * but a call has to go to its region's host.
 */
const foundIn = new Map<string, Region>();

/** Forget remembered regions. Tests only. */
export function forgetRegions(): void {
  foundIn.clear();
}

/**
 * The configured profile and the host that serves it. The remembered region is asked first, then
 * the login's own, then the rest; a host that refuses the token (it was granted elsewhere) is
 * passed over. AccessDeniedError when no host lists the profile.
 */
async function locate(
  ctx: CallContext & { loginId: string },
  profileId: string,
): Promise<{ profile: Profile; target: ReportTarget }> {
  const key = `${ctx.loginId}\u0000${profileId}`;
  const remembered = foundIn.get(key);
  const order = remembered
    ? [remembered, ...regionsFrom(ctx.credentials.region).filter((r) => r !== remembered)]
    : regionsFrom(ctx.credentials.region);
  for (const region of order) {
    let profiles: Profile[];
    try {
      profiles = await profilesAt(ctx, region);
    } catch (error) {
      if (region === ctx.credentials.region) throw error;
      if (error instanceof AccessDeniedError || error instanceof ReauthRequiredError) continue;
      throw error;
    }
    const found = profiles.find((p) => p.profileId === profileId);
    if (found) {
      foundIn.set(key, region);
      return { profile: found, target: { api: REGIONS[region].api, profileId } };
    }
  }
  throw new AccessDeniedError(`Amazon Ads profile ${profileId} isn't reachable with this login`);
}

/** The profile's host and currency: report rows don't carry one. */
async function reportTarget(
  ctx: CallContext & { loginId: string },
  profileId: string,
): Promise<{ target: ReportTarget; currency: string }> {
  const { profile: p, target } = await locate(ctx, profileId);
  if (!p.currencyCode || !/^[A-Z]{3}$/.test(p.currencyCode)) {
    throw new PermanentError(`Amazon Ads profile ${profileId} has no ISO currency`);
  }
  return { target, currency: p.currencyCode };
}

const CAMPAIGNS: ReportSpec = {
  reportTypeId: "spCampaigns",
  groupBy: ["campaign"],
  columns: CAMPAIGN_COLUMNS,
};
const AD_GROUPS: ReportSpec = {
  reportTypeId: "spCampaigns",
  groupBy: ["adGroup"],
  columns: AD_GROUP_COLUMNS,
};
const KEYWORDS: ReportSpec = {
  reportTypeId: "spTargeting",
  groupBy: ["targeting"],
  columns: KEYWORD_COLUMNS,
  filters: [{ field: "keywordType", values: KEYWORD_TYPES }],
};
const SEARCH_TERMS: ReportSpec = {
  reportTypeId: "spSearchTerm",
  groupBy: ["searchTerm"],
  columns: SEARCH_TERM_COLUMNS,
};

/** How the connector waits between polls; tests swap it for one that doesn't. */
let sleep: Sleep | undefined;
export function setSleep(next: Sleep | undefined): void {
  sleep = next;
}

const DELIVERY_MEASURES = ["impressions", "clicks", "spend", "purchases7d", "sales7d"] as const;

export const connector = defineConnector<Config, Credentials>({
  id: "amazon-ads",
  name: "Amazon Ads",
  sdkVersion: 1,
  api: {
    // Reporting v3 and profiles v2. Amazon hasn't announced an end for either.
    version: "reporting-v3",
    sunsetsOn: null,
    docsUrl: "https://advertising.amazon.com/API/docs/en-us/release-notes/deprecations",
  },
  configSchema,
  credentialsSchema,
  rateLimit: { concurrency: 1 },

  refresh: (ctx) => refreshAccessToken(ctx),

  identityKey: (ctx) => amazonUserId(ctx),

  async listAccounts(ctx) {
    const found = new Map<string, AccountInfo>();
    for (const region of regionsFrom(ctx.credentials.region)) {
      let profiles: Profile[];
      try {
        profiles = await profilesAt(ctx, region);
      } catch (error) {
        // A token granted in one region may be refused by another's host. Only the login's own
        // region failing means the login itself is wrong.
        if (region === ctx.credentials.region) throw error;
        if (error instanceof AccessDeniedError || error instanceof ReauthRequiredError) {
          ctx.log("amazon-ads region skipped in discovery", { region });
          continue;
        }
        throw error;
      }
      for (const p of profiles.filter(advertises)) {
        if (!found.has(p.profileId)) found.set(p.profileId, info(p));
      }
    }
    return [...found.values()];
  },

  async describeAccount(ctx) {
    return info((await locate(ctx, ctx.config.profileId)).profile);
  },

  async check(ctx) {
    try {
      await locate(ctx, ctx.config.profileId);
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
      backfillDays: BACKFILL_DAYS,
      everyHours: CAMPAIGN_EVERY_HOURS,
      rowSchema: campaignReportRow,
      key: ["campaignId"],
      measures: [...DELIVERY_MEASURES, "purchases14d", "sales14d", "unitsSold7d"],
      async read(ctx, { window }) {
        const { target, currency } = await reportTarget(ctx, ctx.config.profileId);
        const records = await readReport(ctx, target, CAMPAIGNS, window, EXACT_FIELDS, sleep);
        const rows = records.map((r) => toCampaignReportRow(r, currency));
        ctx.log("amazon-ads campaigns read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, CampaignActionsRow>({
      name: "campaign_actions_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      backfillDays: BACKFILL_DAYS,
      everyHours: CAMPAIGN_EVERY_HOURS,
      rowSchema: campaignActionsRow,
      key: ["campaignId", "actionType"],
      measures: ["conversions", "conversionsValue"],
      async read(ctx, { window }) {
        // The campaign report again: Amazon hands back the one already made (reports.ts).
        const { target, currency } = await reportTarget(ctx, ctx.config.profileId);
        const records = await readReport(ctx, target, CAMPAIGNS, window, EXACT_FIELDS, sleep);
        const rows = records.flatMap((r) => toCampaignActionsRows(r, currency));
        ctx.log("amazon-ads campaign purchases read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, AdGroupReportRow>({
      name: "ad_group_report_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      backfillDays: BACKFILL_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_report_daily",
      rowSchema: adGroupReportRow,
      key: ["campaignId", "adGroupId"],
      measures: [...DELIVERY_MEASURES],
      async read(ctx, { window }) {
        const { target, currency } = await reportTarget(ctx, ctx.config.profileId);
        const records = await readReport(ctx, target, AD_GROUPS, window, EXACT_FIELDS, sleep);
        const rows = records.map((r) => toAdGroupReportRow(r, currency));
        ctx.log("amazon-ads ad groups read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, KeywordRow>({
      name: "keyword_report_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      backfillDays: BACKFILL_DAYS,
      everyHours: DETAIL_EVERY_HOURS,
      cutOf: "campaign_report_daily",
      rowSchema: keywordRow,
      key: ["campaignId", "adGroupId", "keywordId"],
      measures: [...DELIVERY_MEASURES],
      async read(ctx, { window }) {
        const { target, currency } = await reportTarget(ctx, ctx.config.profileId);
        const records = await readReport(ctx, target, KEYWORDS, window, EXACT_FIELDS, sleep);
        const rows = records.flatMap((r) => toKeywordRow(r, currency) ?? []);
        const unnamed = records.length - rows.length;
        ctx.log("amazon-ads keywords read", { window, rows: rows.length, unnamed });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, SearchTermRow>({
      name: "search_term_report_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      backfillDays: BACKFILL_DAYS,
      everyHours: SEARCH_TERMS_EVERY_HOURS,
      cutOf: "campaign_report_daily",
      rowSchema: searchTermRow,
      key: ["campaignId", "adGroupId", "searchTerm", "matchType"],
      measures: [...DELIVERY_MEASURES],
      async read(ctx, { window }) {
        const { target, currency } = await reportTarget(ctx, ctx.config.profileId);
        const records = await readReport(ctx, target, SEARCH_TERMS, window, EXACT_FIELDS, sleep);
        const { rows, dropped } = toSearchTermRows(records, currency);
        ctx.log("amazon-ads search terms read", { window, rows: rows.length, dropped });
        return { rows, cursor: null };
      },
    }),
    // Today's settings of each Sponsored Products campaign and ad group (ADR 0053), compared day
    // to day: Amazon has no change log the connector can read.
    defineStream<Config, Credentials, SettingsRow>({
      name: "settings_snapshot",
      grain: "snapshot",
      timeZone: "account",
      restatementWindowDays: 1,
      reportingLagDays: 0,
      backfillDays: 1,
      everyHours: SETTINGS_EVERY_HOURS,
      rowSchema: settingsRow,
      key: ["level", "objectId"],
      async read(ctx, { window }) {
        const { target, currency } = await reportTarget(ctx, ctx.config.profileId);
        const got = await readSettings(ctx, target, window.to, currency);
        ctx.log("amazon-ads settings read", { campaigns: got.campaigns, groups: got.groups });
        return { rows: got.rows, cursor: null };
      },
    }),
  ],
});
