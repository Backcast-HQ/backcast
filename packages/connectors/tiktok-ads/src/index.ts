// The TikTok Ads connector: campaign performance and the conversions it drove, per day, in the
// advertiser's own time zone and currency, read from the Business API's synchronous report.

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

export { API_BASE, apiUrl, tiktokError } from "./client.ts";
export { periodSpans, toReachRow } from "./reach.ts";
export type { ReachRow } from "./reach.ts";
export {
  ACTION_METRICS,
  CAMPAIGN_METRICS,
  toCampaignActionsRows,
  toCampaignReportRow,
} from "./rows.ts";
export type { CampaignActionsRow, CampaignReportRow, Credentials };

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

/**
 * Every record of the campaign-level daily report over a window, each page in turn. The report is
 * keyed by campaign and day; names and objectives come back as metrics, as TikTok's attribute
 * metrics do.
 */
export async function readReport(
  ctx: CallContext,
  advertiserId: string,
  window: DateWindow,
  metrics: readonly string[],
): Promise<unknown[]> {
  const records: unknown[] = [];
  for (const span of spans(window)) {
    let page = 1;
    let pages: number;
    do {
      const data = reportPage.parse(
        (await tiktokGet(ctx, "/report/integrated/get/", {
          advertiser_id: advertiserId,
          report_type: "BASIC",
          data_level: "AUCTION_CAMPAIGN",
          dimensions: ["campaign_id", "stat_time_day"],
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
const ACTION_FIELDS = Object.values(ACTION_METRICS).flatMap((a) =>
  a.value ? [a.count, a.value] : [a.count],
);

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
    reachStream("week"),
    reachStream("month"),
  ],
});
