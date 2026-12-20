// The TikTok Ads connector: campaign performance and the conversions it drove, per day, in the
// advertiser's own time zone and currency, read from the Business API's synchronous report; and
// below the campaign, ad groups, ads and the conversions by ad (ADR 0035).

import {
  AccessDeniedError,
  type AccountInfo,
  addDays,
  daysBetween,
  defineConnector,
  defineStream,
  isTimeZone,
  PermanentError,
  ReauthRequiredError,
} from "@backcast/connectors-sdk";
import type { DateWindow } from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  API_VERSION,
  type CallContext,
  type Credentials,
  credentialsSchema,
  tiktokGet,
} from "./client.ts";
import {
  AD_ATTRIBUTES,
  AD_GROUP_ATTRIBUTES,
  AD_INFO_FIELDS,
  type AdActionsRow,
  adActionsRow,
  type AdGroupReportRow,
  adGroupReportRow,
  type AdInfo,
  type AdReportRow,
  adReportRow,
  DELIVERY_MEASURES,
  DELIVERY_METRICS,
  namesParents,
  toAdActionsRows,
  toAdGroupReportRow,
  toAdInfo,
  toAdReportRow,
} from "./detail.ts";
import {
  ACTION_METRICS,
  CAMPAIGN_METRICS,
  type CampaignActionsRow,
  campaignActionsRow,
  type CampaignReportRow,
  campaignReportRow,
  toCampaignActionsRows,
  toCampaignReportRow,
} from "./rows.ts";
import { periodSpans, type ReachPeriod, type ReachRow, reachRow, toReachRow } from "./reach.ts";

export {
  API_BASE,
  API_VERSION,
  apiUrl,
  tiktokError,
  tiktokGet,
  type TokenContext,
} from "./client.ts";
export { periodSpans, toReachRow } from "./reach.ts";
export type { ReachRow } from "./reach.ts";
export {
  ACTION_METRICS,
  CAMPAIGN_METRICS,
  toCampaignActionsRows,
  toCampaignReportRow,
} from "./rows.ts";
export {
  landingPage,
  namesParents,
  toAdActionsRows,
  toAdGroupReportRow,
  toAdInfo,
  toAdReportRow,
} from "./detail.ts";
export type {
  AdActionsRow,
  AdGroupReportRow,
  AdReportRow,
  CampaignActionsRow,
  CampaignReportRow,
  Credentials,
};

export const configSchema = z.object({
  /** The advertiser (ad account) id: digits only, up to 19 of them. */
  advertiserId: z.string().regex(/^\d{1,25}$/, "an advertiser id such as 7012345678901234567"),
});
export type Config = z.infer<typeof configSchema>;

/**
 * TikTok attributes conversions to the day of the click for up to 28 days (its longest click
 * window), so the last 28 days are re-read every run.
 */
const RESTATEMENT_DAYS = 28;
/** TikTok refuses a daily report spanning more than 30 days. */
export const MAX_DAYS_PER_REQUEST = 30;
/** The report's own ceiling on page_size. */
export const PAGE_SIZE = 1000;
/** advertiser/info takes at most this many ids at once. */
const INFO_BATCH = 100;
/** ad/get filters on at most this many ad ids at once. */
export const AD_BATCH = 100;
/**
 * Detail below the campaign is read every 6 hours (ADR 0035), each pass the whole 28 days: four
 * reports a day per stream.
 */
const DETAIL_EVERY_HOURS = 6;

/**
 * A TikTok id as text. Its ids run to 19 digits, past what a JS number holds exactly, so a number
 * is taken only while it's still exact; one that isn't has lost digits in JSON.parse already.
 */
const tiktokId = z.union([
  z.string().regex(/^\d+$/),
  z.number().refine(Number.isSafeInteger, "an id past 2^53 has lost digits").transform(String),
]);

const advertiserInfo = z.object({
  advertiser_id: tiktokId,
  name: z.string().optional(),
  currency: z.string().optional(),
  /** "Etc/GMT+8" style. */
  timezone: z.string().optional(),
  /** "America/Los_Angeles" style: the zone the report's days are in, named. */
  display_timezone: z.string().optional(),
});
type AdvertiserInfo = z.infer<typeof advertiserInfo>;
const INFO_FIELDS = ["advertiser_id", "name", "currency", "timezone", "display_timezone"];

const infoList = z.object({ list: z.array(advertiserInfo).default([]) });

async function readInfo(ctx: CallContext, ids: readonly string[]): Promise<AdvertiserInfo[]> {
  const data = await tiktokGet(ctx, "/advertiser/info/", {
    advertiser_ids: ids,
    fields: INFO_FIELDS,
  });
  return infoList.parse(data ?? {}).list;
}

function zoneOf(a: AdvertiserInfo): string | null {
  for (const zone of [a.display_timezone, a.timezone]) {
    if (zone && isTimeZone(zone)) return zone;
  }
  return null;
}

function info(a: AdvertiserInfo, fallbackName?: string): AccountInfo {
  return {
    id: a.advertiser_id,
    name: a.name || fallbackName || `TikTok advertiser ${a.advertiser_id}`,
    timeZone: zoneOf(a),
    currency: a.currency && /^[A-Z]{3}$/.test(a.currency) ? a.currency : null,
  };
}

/** The configured advertiser's details, or AccessDeniedError when the token can't see it. */
async function describe(ctx: CallContext, advertiserId: string): Promise<AdvertiserInfo> {
  const found = (await readInfo(ctx, [advertiserId])).find((a) => a.advertiser_id === advertiserId);
  if (!found) throw new AccessDeniedError(`TikTok advertiser ${advertiserId} isn't reachable`);
  return found;
}

/** The advertiser's currency: report rows don't carry one. */
async function currencyOf(ctx: CallContext, advertiserId: string): Promise<string> {
  const a = await describe(ctx, advertiserId);
  if (!a.currency || !/^[A-Z]{3}$/.test(a.currency)) {
    throw new PermanentError(`TikTok advertiser ${advertiserId} has no ISO currency`);
  }
  return a.currency;
}

/** A window cut into spans TikTok accepts, oldest first. */
export function spans(window: DateWindow): DateWindow[] {
  const out: DateWindow[] = [];
  for (let from = window.from; daysBetween(from, window.to) >= 0;) {
    const end = addDays(from, MAX_DAYS_PER_REQUEST - 1);
    const to = daysBetween(end, window.to) >= 0 ? end : window.to;
    out.push({ from, to });
    from = addDays(to, 1);
  }
  return out;
}

const reportPage = z.object({
  list: z.array(z.unknown()).default([]),
  page_info: z.object({ total_page: z.number().int().nonnegative().optional() }).optional(),
});

/** The report levels this connector reads, each keyed by its own id and the day. */
const LEVELS = {
  campaign: { dataLevel: "AUCTION_CAMPAIGN", dimension: "campaign_id" },
  adGroup: { dataLevel: "AUCTION_ADGROUP", dimension: "adgroup_id" },
  ad: { dataLevel: "AUCTION_AD", dimension: "ad_id" },
} as const;

/**
 * Every record of a daily report over a window, each page in turn. The report is keyed by its
 * level's id and the day; names, objectives and the ids above the level come back as metrics, as
 * TikTok's attribute metrics do.
 */
export async function readReport(
  ctx: CallContext,
  advertiserId: string,
  window: DateWindow,
  metrics: readonly string[],
  level: keyof typeof LEVELS = "campaign",
): Promise<unknown[]> {
  const { dataLevel, dimension } = LEVELS[level];
  const records: unknown[] = [];
  for (const span of spans(window)) {
    let page = 1;
    let pages: number;
    do {
      const data = reportPage.parse(
        (await tiktokGet(ctx, "/report/integrated/get/", {
          advertiser_id: advertiserId,
          report_type: "BASIC",
          data_level: dataLevel,
          dimensions: [dimension, "stat_time_day"],
          metrics,
          start_date: span.from,
          end_date: span.to,
          page: String(page),
          page_size: String(PAGE_SIZE),
        })) ?? {},
      );
      records.push(...data.list);
      pages = data.page_info?.total_page ?? 1;
      page += 1;
    } while (page <= pages);
  }
  return records;
}

/**
 * The format, landing page and status of the ads that delivered, from ad/get, 100 ids a call.
 * Deleted ads are asked for too: their history still delivered.
 */
export async function readAds(
  ctx: CallContext,
  advertiserId: string,
  adIds: readonly string[],
): Promise<Map<string, AdInfo>> {
  const found = new Map<string, AdInfo>();
  const page = z.object({
    list: z.array(z.unknown()).default([]),
    page_info: z.object({ total_page: z.number().int().nonnegative().optional() }).optional(),
  });
  for (let i = 0; i < adIds.length; i += AD_BATCH) {
    const filtering = JSON.stringify({
      ad_ids: adIds.slice(i, i + AD_BATCH),
      primary_status: "STATUS_ALL",
    });
    const data = page.parse(
      (await tiktokGet(ctx, "/ad/get/", {
        advertiser_id: advertiserId,
        filtering,
        fields: AD_INFO_FIELDS,
        page: "1",
        page_size: String(AD_BATCH),
      })) ?? {},
    );
    for (const ad of data.list) {
      const [adId, info] = toAdInfo(ad);
      found.set(adId, info);
    }
  }
  return found;
}

/**
 * Reach for one level over one period: the report with no day dimension, so TikTok counts each
 * person once across the range. Campaigns are paged; the advertiser is one row.
 */
export async function readReach(
  ctx: CallContext,
  advertiserId: string,
  level: "campaign" | "advertiser",
  span: DateWindow,
): Promise<unknown[]> {
  const records: unknown[] = [];
  let page = 1;
  let pages: number;
  do {
    const data = reportPage.parse(
      (await tiktokGet(ctx, "/report/integrated/get/", {
        advertiser_id: advertiserId,
        report_type: "BASIC",
        data_level: level === "campaign" ? "AUCTION_CAMPAIGN" : "AUCTION_ADVERTISER",
        dimensions: [level === "campaign" ? "campaign_id" : "advertiser_id"],
        metrics: ["reach", "impressions"],
        start_date: span.from,
        end_date: span.to,
        page: String(page),
        page_size: String(PAGE_SIZE),
      })) ?? {},
    );
    records.push(...data.list);
    pages = data.page_info?.total_page ?? 1;
    page += 1;
  } while (page <= pages);
  return records;
}

/**
 * Reach once a day (ADR 0035), over a window the SDK starts on a period's first day: 14 days is
 * the current and previous week, 62 the current and previous month.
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
      const id = ctx.config.advertiserId;
      const rows: ReachRow[] = [];
      for (const span of periodSpans(window, period)) {
        for (const level of ["campaign", "advertiser"] as const) {
          for (const record of await readReach(ctx, id, level, span)) {
            const row = toReachRow(record, level, span.from);
            if (row) rows.push(row);
          }
        }
      }
      ctx.log("tiktok reach read", { period, window, rows: rows.length });
      return { rows, cursor: null };
    },
  });
}

const CAMPAIGN_FIELDS = Object.values(CAMPAIGN_METRICS);
const DELIVERY_FIELDS = Object.values(DELIVERY_METRICS);
const ACTION_FIELDS = Object.values(ACTION_METRICS).flatMap((a) =>
  a.value ? [a.count, a.value] : [a.count],
);

import {
  AD_GROUP_SETTINGS_FIELDS,
  CAMPAIGN_SETTINGS_FIELDS,
  settingsRow,
  type SettingsRow,
  toSettingsRow,
} from "./settings.ts";
export { toSettingsRow, type SettingsRow } from "./settings.ts";

/** Every item of a paged list endpoint (campaign/get, adgroup/get). */
async function readList(
  ctx: CallContext,
  path: string,
  params: Record<string, string | readonly string[]>,
): Promise<unknown[]> {
  const page = z.object({
    list: z.array(z.unknown()).default([]),
    page_info: z.object({ total_page: z.number().int().nonnegative().optional() }).optional(),
  });
  const items: unknown[] = [];
  for (let n = 1; ; n++) {
    const data = page.parse(
      (await tiktokGet(ctx, path, { ...params, page: String(n), page_size: String(PAGE_SIZE) })) ??
        {},
    );
    items.push(...data.list);
    if (n >= (data.page_info?.total_page ?? 1)) return items;
  }
}

export const connector = defineConnector<Config, Credentials>({
  id: "tiktok-ads",
  name: "TikTok Ads",
  sdkVersion: 1,
  api: {
    version: API_VERSION,
    // TikTok hasn't announced an end for v1.3.
    sunsetsOn: null,
    docsUrl: "https://business-api.tiktok.com/portal/docs?id=1740579480076290",
  },
  configSchema,
  credentialsSchema,
  rateLimit: { concurrency: 2 },

  async identityKey(ctx) {
    const user = z
      .object({ core_user_id: tiktokId })
      .parse(await tiktokGet(ctx, "/user/info/", {}));
    return user.core_user_id;
  },

  async listAccounts(ctx) {
    // Every advertiser the token's user was given, directly or through a Business Center. This
    // endpoint is the one that takes the app's secret.
    const listed = z
      .object({
        list: z
          .array(
            z.object({
              advertiser_id: tiktokId,
              advertiser_name: z.string().optional(),
            }),
          )
          .default([]),
      })
      .parse(
        (await tiktokGet(ctx, "/oauth2/advertiser/get/", {
          app_id: ctx.credentials.appId,
          secret: ctx.credentials.appSecret,
        })) ?? {},
      ).list;
    const names = new Map(listed.map((a) => [a.advertiser_id, a.advertiser_name]));
    const ids = [...names.keys()];
    const found = new Map<string, AdvertiserInfo>();
    for (let i = 0; i < ids.length; i += INFO_BATCH) {
      for (const a of await readInfo(ctx, ids.slice(i, i + INFO_BATCH))) {
        found.set(a.advertiser_id, a);
      }
    }
    return ids.map((id) =>
      info(found.get(id) ?? { advertiser_id: id }, names.get(id) || undefined),
    );
  },

  async describeAccount(ctx) {
    return info(await describe(ctx, ctx.config.advertiserId));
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
    // Today's settings of each campaign and ad group (ADR 0053), compared day to day: TikTok has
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
        const advertiserId = ctx.config.advertiserId;
        const currency = await currencyOf(ctx, advertiserId);
        const campaigns = await readList(ctx, "/campaign/get/", {
          advertiser_id: advertiserId,
          fields: CAMPAIGN_SETTINGS_FIELDS,
        });
        const groups = await readList(ctx, "/adgroup/get/", {
          advertiser_id: advertiserId,
          fields: AD_GROUP_SETTINGS_FIELDS,
        });
        const rows = [
          ...campaigns.map((c) => toSettingsRow(c, "campaign", window.to, currency)),
          ...groups.map((g) => toSettingsRow(g, "ad_group", window.to, currency)),
        ].filter((r) => r !== null);
        ctx.log("tiktok settings read", { campaigns: campaigns.length, groups: groups.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, CampaignReportRow>({
      name: "campaign_report_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      rowSchema: campaignReportRow,
      key: ["campaignId"],
      measures: [
        "impressions",
        "clicks",
        "spend",
        "videoPlays",
        "videoWatched2s",
        "videoWatched6s",
        "videoViewsP25",
        "videoViewsP50",
        "videoViewsP75",
        "videoViewsP100",
        "likes",
        "comments",
        "shares",
        "follows",
      ],
      async read(ctx, { window }) {
        const currency = await currencyOf(ctx, ctx.config.advertiserId);
        const records = await readReport(ctx, ctx.config.advertiserId, window, CAMPAIGN_FIELDS);
        const rows = records.map((r) => toCampaignReportRow(r, currency));
        ctx.log("tiktok campaign report read", { window, rows: rows.length });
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
        const currency = await currencyOf(ctx, ctx.config.advertiserId);
        const records = await readReport(ctx, ctx.config.advertiserId, window, ACTION_FIELDS);
        const rows = records.flatMap((r) => toCampaignActionsRows(r, currency));
        ctx.log("tiktok campaign actions read", { window, rows: rows.length });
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
        const currency = await currencyOf(ctx, ctx.config.advertiserId);
        const metrics = [...AD_GROUP_ATTRIBUTES, ...DELIVERY_FIELDS];
        const records = await readReport(ctx, ctx.config.advertiserId, window, metrics, "adGroup");
        const usable = records.filter((r) => namesParents(r, ["campaign_id"]));
        const rows = usable.map((r) => toAdGroupReportRow(r, currency));
        const unfiled = records.length - usable.length;
        ctx.log("tiktok ad groups read", { window, rows: rows.length, unfiled });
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
        const advertiserId = ctx.config.advertiserId;
        const currency = await currencyOf(ctx, advertiserId);
        const metrics = [...AD_ATTRIBUTES, ...DELIVERY_FIELDS];
        const all = await readReport(ctx, advertiserId, window, metrics, "ad");
        const records = all.filter((r) => namesParents(r, ["campaign_id", "adgroup_id"]));
        const ids = new Set<string>();
        for (const r of records) {
          const adId = z.object({ dimensions: z.object({ ad_id: z.string() }) }).parse(r)
            .dimensions.ad_id;
          ids.add(adId);
        }
        const ads = await readAds(ctx, advertiserId, [...ids]);
        const rows = records.map((r) => toAdReportRow(r, currency, ads));
        const unfiled = all.length - records.length;
        ctx.log("tiktok ads read", { window, rows: rows.length, described: ads.size, unfiled });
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
        const currency = await currencyOf(ctx, ctx.config.advertiserId);
        const metrics = ["campaign_id", "adgroup_id", ...ACTION_FIELDS];
        const records = await readReport(ctx, ctx.config.advertiserId, window, metrics, "ad");
        const usable = records.filter((r) => namesParents(r, ["campaign_id", "adgroup_id"]));
        const rows = usable.flatMap((r) => toAdActionsRows(r, currency));
        const unfiled = records.length - usable.length;
        ctx.log("tiktok ad actions read", { window, rows: rows.length, unfiled });
        return { rows, cursor: null };
      },
    }),
    reachStream("week"),
    reachStream("month"),
  ],
});
