// Google Analytics 4 through the Data API (reports) and the Admin API (properties).
import {
  addDays,
  daysBetween,
  decimalString,
  defineConnector,
  defineStream,
  PermanentError,
  type AccountInfo,
  type ConnectorContext,
  type DateWindow,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  googleCredentials,
  googleIdentity,
  googleJson,
  refreshGoogleToken,
  type GoogleCredentials,
} from "./google.ts";
import {
  BASE_METRICS,
  baseMeasures,
  cleanPath,
  foldTail,
  MAX_PATH,
  measuresOf,
} from "./measures.ts";
import { ga4Fields } from "./fields.ts";
import {
  DATA_API,
  mergeGroups,
  readReport,
  toCount,
  type Period,
  type Report,
  type ReportRow,
  type ReportSpec,
} from "./report.ts";

export { classifyGoogleError, nextPacificMidnight, retryAfterSeconds } from "./google.ts";
export { addDecimal, chunkMetrics, mergeGroups, periodDate, toDecimal } from "./report.ts";
export { cleanPath, DAILY_CAP, FOLDED, foldTail } from "./measures.ts";
export { aggregationOf, catalogOf, familyOf, GA4_FAMILIES } from "./fields.ts";

const ADMIN_API = "https://analyticsadmin.googleapis.com/v1beta";

const config = z.object({
  /** The numeric GA4 property id, without the `properties/` prefix. */
  propertyId: z.string().regex(/^\d+$/),
});
type Config = z.infer<typeof config>;
type Ctx = ConnectorContext<Config, GoogleCredentials>;

const count = z.int().nonnegative();
/** A dimension value as GA4 reports it, "(not set)" included. */
const label = (max: number) => z.string().min(1).max(max);

const sessionsRow = z.object({
  date: z.iso.date(),
  channelGroup: label(100),
  source: label(300),
  medium: label(300),
  ...baseMeasures,
  /** The sum of every event's `value` parameter, in the property's currency. Base only. */
  eventValue: decimalString,
});
type SessionsRow = z.infer<typeof sessionsRow>;

const keyEventsRow = z.object({
  date: z.iso.date(),
  channelGroup: label(100),
  eventName: label(100),
  keyEvents: decimalString,
});
type KeyEventsRow = z.infer<typeof keyEventsRow>;

/**
 * Sessions by place (ADR 0031): GA4's countryId (ISO 3166-1 alpha-2) and region (an English
 * subdivision name), each "(not set)" where GA4 can't tell. Never city: a state is as fine as
 * reports go.
 */
const geoRow = z.object({
  date: z.iso.date(),
  countryId: z.union([z.string().regex(/^[A-Z]{2}$/), z.literal("(not set)")]),
  region: label(200),
  channelGroup: label(100),
  ...baseMeasures,
});
type GeoRow = z.infer<typeof geoRow>;

/** Event value is on the base and the events re-cut only: the other re-cuts don't need it. */
const SESSIONS: ReportSpec = {
  dimensions: ["sessionDefaultChannelGroup", "sessionSource", "sessionMedium"],
  metrics: [...BASE_METRICS, "eventValue"],
};

/** The measures every re-cut of the base carries in full. */
const MEASURES = Object.keys(baseMeasures).filter((m) => m !== "currency");

const GEO: ReportSpec = {
  dimensions: ["countryId", "region", "sessionDefaultChannelGroup"],
  metrics: BASE_METRICS,
};

/**
 * A GA4 row's place as the warehouse keeps it (ADR 0031): a country GA4 names by ISO code, and a
 * region only within a known country. Anything else is "(not set)", so two rows GA4 told apart
 * only by a place it couldn't name (a blank region, its "(other)" row) are summed into one.
 */
function place(r: ReportRow): ReportRow {
  const country = r.dimensions.countryId ?? "";
  const known = /^[A-Z]{2}$/.test(country);
  const region = (r.dimensions.region ?? "").trim().slice(0, 200);
  return {
    ...r,
    dimensions: {
      ...r.dimensions,
      countryId: known ? country : "(not set)",
      region: known && region !== "" && region !== "(other)" ? region : "(not set)",
    },
  };
}

const KEY_EVENTS: ReportSpec = {
  dimensions: ["sessionDefaultChannelGroup", "eventName"],
  metrics: ["keyEvents"],
};

/** Sessions by the session's campaign, with its source, medium and channel group (ADR 0033). */
const campaignRow = z.object({
  date: z.iso.date(),
  campaignName: label(500),
  campaignId: label(100),
  source: label(300),
  medium: label(300),
  channelGroup: label(100),
  ...baseMeasures,
});
type CampaignRow = z.infer<typeof campaignRow>;

const CAMPAIGN: ReportSpec = {
  dimensions: [
    "sessionCampaignName",
    "sessionCampaignId",
    "sessionSource",
    "sessionMedium",
    "sessionDefaultChannelGroup",
  ],
  metrics: BASE_METRICS,
};

/** Sessions by device category and new versus returning, with channel group (ADR 0033). */
const deviceRow = z.object({
  date: z.iso.date(),
  deviceCategory: label(50),
  newVsReturning: label(50),
  channelGroup: label(100),
  ...baseMeasures,
});
type DeviceRow = z.infer<typeof deviceRow>;

const DEVICE: ReportSpec = {
  dimensions: ["deviceCategory", "newVsReturning", "sessionDefaultChannelGroup"],
  metrics: BASE_METRICS,
};

/** A path with no query string, or the folded tail's "(other)". */
const path = z
  .string()
  .min(1)
  .max(MAX_PATH)
  .regex(/^[^?#]*$/);

/** Sessions by the page they began on, with channel group, capped per day (ADR 0033). */
const landingPageRow = z.object({
  date: z.iso.date(),
  landingPage: path,
  folded: z.boolean(),
  channelGroup: label(100),
  ...baseMeasures,
});
type LandingPageRow = z.infer<typeof landingPageRow>;

const LANDING_PAGE: ReportSpec = {
  dimensions: ["landingPage", "sessionDefaultChannelGroup"],
  metrics: BASE_METRICS,
};

/** Page views and the events on each page, by page path and channel group, capped per day. */
const pageRow = z.object({
  date: z.iso.date(),
  pagePath: path,
  folded: z.boolean(),
  channelGroup: label(100),
  screenPageViews: count,
  eventCount: count,
  keyEvents: decimalString,
  userEngagementSeconds: count,
});
type PageRow = z.infer<typeof pageRow>;

const PAGE: ReportSpec = {
  dimensions: ["pagePath", "sessionDefaultChannelGroup"],
  metrics: ["screenPageViews", "eventCount", "keyEvents", "userEngagementDuration"],
};

/** Every event by name and channel group: count, key events and value (ADR 0033). */
const eventRow = z.object({
  date: z.iso.date(),
  eventName: label(100),
  channelGroup: label(100),
  eventCount: count,
  keyEvents: decimalString,
  /** The sum of the events' `value` parameter, in the property's currency. */
  eventValue: decimalString,
  currency: z.string().regex(/^[A-Z]{3}$/),
});
type EventRow = z.infer<typeof eventRow>;

const EVENTS: ReportSpec = {
  dimensions: ["eventName", "sessionDefaultChannelGroup"],
  metrics: ["eventCount", "keyEvents", "eventValue"],
};

/**
 * Items (ADR 0033): GA4's item-scoped ecommerce counts and item revenue, by the item's id, name,
 * brand and category. GA4 won't pair an item dimension with a session or channel one, so this is
 * its own grain, not a re-cut of anything. Capped per day by items viewed, like pages.
 */
const itemRow = z.object({
  date: z.iso.date(),
  itemId: label(100),
  itemName: label(500),
  itemBrand: label(200),
  itemCategory: label(200),
  folded: z.boolean(),
  itemsViewed: count,
  itemsAddedToCart: count,
  itemsCheckedOut: count,
  itemsPurchased: count,
  itemRevenue: decimalString,
  currency: z.string().regex(/^[A-Z]{3}$/),
});
type ItemRow = z.infer<typeof itemRow>;

const ITEM_DIMENSIONS = ["itemId", "itemName", "itemBrand", "itemCategory"] as const;
const ITEM_LENGTHS: Record<(typeof ITEM_DIMENSIONS)[number], number> = {
  itemId: 100,
  itemName: 500,
  itemBrand: 200,
  itemCategory: 200,
};
const ITEMS: ReportSpec = {
  dimensions: ITEM_DIMENSIONS,
  metrics: ["itemsViewed", "itemsAddedToCart", "itemsCheckedOut", "itemsPurchased", "itemRevenue"],
};

/**
 * GA4's distinct users for a whole day, ISO week or month (ADR 0033), by channel group and for the
 * whole property: the property's row is ALL_CHANNELS, never the sum of the groups, since one user
 * can arrive through two. Never summed across periods.
 */
const usersRow = z.object({
  date: z.iso.date(),
  channelGroup: label(100),
  activeUsers: count,
  totalUsers: count,
  returningUsers: count,
});
type UsersRow = z.infer<typeof usersRow>;

/** The channel group of the whole property's users row. */
export const ALL_CHANNELS = "(all)";

const RETURNING = {
  filter: { fieldName: "newVsReturning", stringFilter: { value: "returning" } },
};

/** The property's currency, required once a report has rows with amounts. */
function currencyOf(report: Report): string {
  if (report.rows.length > 0 && !report.currencyCode) {
    throw new PermanentError("GA4 report has revenue but no currency");
  }
  return report.currencyCode ?? "";
}

/** A dimension GA4 left out of a row, as "(not set)". */
const dim = (r: ReportRow, name: string) => r.dimensions[name] ?? "(not set)";

/** The rows of a path re-cut: paths cleaned, rows they now share summed, the tail folded. */
function pathRows(report: Report, spec: ReportSpec, dimension: string, rankBy: string) {
  const cleaned = report.rows.map((r) => ({
    ...r,
    dimensions: { ...r.dimensions, [dimension]: cleanPath(r.dimensions[dimension]) },
  }));
  return foldTail(mergeGroups([cleaned], spec), dimension, rankBy);
}

/**
 * Users for each period in the window: four small reports (users by channel group and in total,
 * returning users by channel group and in total), joined into one row per period and group. Read
 * whole, never a day at a time: distinct users don't add up across days.
 */
async function readUsers(ctx: Ctx, period: Period, window: DateWindow): Promise<UsersRow[]> {
  const spec = (dimensions: string[], metrics: string[], filter?: Record<string, unknown>) => ({
    period,
    dimensions,
    metrics,
    distinct: true,
    ...(filter ? { filter } : {}),
  });
  const channel = ["sessionDefaultChannelGroup"];
  const reports = [
    await readReport(
      ctx,
      ctx.config.propertyId,
      spec(channel, ["activeUsers", "totalUsers"]),
      window,
    ),
    await readReport(ctx, ctx.config.propertyId, spec([], ["activeUsers", "totalUsers"]), window),
    await readReport(ctx, ctx.config.propertyId, spec(channel, ["activeUsers"], RETURNING), window),
    await readReport(ctx, ctx.config.propertyId, spec([], ["activeUsers"], RETURNING), window),
  ];
  for (const report of reports) checkReport(ctx, report, window);
  const [byChannel, total, returningByChannel, returningTotal] = reports.map((r) => r.rows);
  const rows = new Map<string, UsersRow>();
  const at = (r: ReportRow, grouped: boolean) => {
    const channelGroup = grouped ? dim(r, "sessionDefaultChannelGroup") : ALL_CHANNELS;
    const key = `${r.date}\u0000${channelGroup}`;
    let row = rows.get(key);
    if (!row) {
      row = { date: r.date, channelGroup, activeUsers: 0, totalUsers: 0, returningUsers: 0 };
      rows.set(key, row);
    }
    return row;
  };
  const users = (r: ReportRow, metric: string) => toCount(r.metrics[metric] ?? "0", metric);
  for (const [list, grouped] of [
    [byChannel, true],
    [total, false],
  ] as const) {
    // Distinct users are never added up: two rows for one key ("" and "(not set)") keep the
    // larger count.
    for (const r of list ?? []) {
      const row = at(r, grouped);
      row.activeUsers = Math.max(row.activeUsers, users(r, "activeUsers"));
      row.totalUsers = Math.max(row.totalUsers, users(r, "totalUsers"));
    }
  }
  for (const [list, grouped] of [
    [returningByChannel, true],
    [returningTotal, false],
  ] as const) {
    for (const r of list ?? []) {
      const row = at(r, grouped);
      row.returningUsers = Math.max(row.returningUsers, users(r, "activeUsers"));
    }
  }
  // Each report is GA4's own estimate, and thresholding can withhold a row from one and not
  // another, so returning users can come back above users: they're some of them, never more.
  const out = [...rows.values()];
  for (const row of out) {
    if (row.returningUsers > row.activeUsers) {
      ctx.log("ga4 returning users above users; capped", {
        date: row.date,
        channelGroup: row.channelGroup,
      });
      row.returningUsers = row.activeUsers;
    }
  }
  return out;
}

function usersStream(name: string, grain: "day" | "week" | "month", period: Period) {
  return defineStream<Config, GoogleCredentials, UsersRow>({
    name,
    grain,
    timeZone: "account",
    // Re-reads the periods in the last 7 days, the current one until it's complete.
    restatementWindowDays: 7,
    rowSchema: usersRow,
    measures: ["activeUsers", "totalUsers", "returningUsers"],
    key: ["channelGroup"],
    read: async (ctx, { window }) => ({ rows: await readUsers(ctx, period, window), cursor: null }),
  });
}

const property = z.object({
  name: z.string(),
  displayName: z.string(),
  timeZone: z.string().optional(),
  currencyCode: z.string().optional(),
  parent: z.string().optional(),
});

const accountSummaries = z.object({
  accountSummaries: z
    .array(
      z.object({
        account: z.string(),
        displayName: z.string().optional(),
        propertySummaries: z
          .array(z.object({ property: z.string(), displayName: z.string().optional() }))
          .optional(),
      }),
    )
    .optional(),
  nextPageToken: z.string().optional(),
});

/**
 * Reads a report for the window. A sampled multi-day report is read again one day at a time,
 * since GA4 samples by the events a request covers and a single day rarely crosses the limit.
 * What still comes back sampled or thresholded is loaded and logged: GA4 has no unsampled
 * alternative in the Data API.
 */
async function read(ctx: Ctx, spec: ReportSpec, window: DateWindow): Promise<Report> {
  const report = await readReport(ctx, ctx.config.propertyId, spec, window);
  if (report.sampled && daysBetween(window.from, window.to) > 0) {
    ctx.log("ga4 report sampled; reading one day at a time", { window });
    const days: Report[] = [];
    for (let d = window.from; d <= window.to; d = addDays(d, 1)) {
      days.push(await readReport(ctx, ctx.config.propertyId, spec, { from: d, to: d }));
    }
    return {
      ...report,
      rows: days.flatMap((r) => r.rows),
      sampled: days.some((r) => r.sampled),
      thresholded: days.some((r) => r.thresholded),
      otherRow: days.some((r) => r.otherRow),
    };
  }
  return report;
}

function checkReport(ctx: Ctx, report: Report, window: DateWindow): void {
  if (report.sampled) ctx.log("ga4 report is sampled: numbers are estimates", { window });
  if (report.thresholded) {
    ctx.log("ga4 report is subject to thresholding: rows may be withheld", { window });
  }
  if (report.otherRow) {
    // Totals still add up; only the breakdown of the folded rows is lost.
    ctx.log('ga4 folded rows past its cardinality limit into "(other)"', { window });
  }
  if (report.timeZone !== null && report.timeZone !== ctx.accountTimeZone) {
    // GA4 dates rows in the property's zone. Loading them under the connection's old zone would
    // shift every day, so stop until the connection records the new zone.
    throw new PermanentError(
      `GA4 property time zone is ${report.timeZone} but the connection records ${ctx.accountTimeZone}; describe the account again`,
    );
  }
}

function accountInfo(p: z.infer<typeof property>): AccountInfo {
  const info: AccountInfo = {
    id: p.name.replace(/^properties\//, ""),
    name: p.displayName,
    timeZone: p.timeZone ?? null,
    currency: p.currencyCode ?? null,
  };
  if (p.parent?.startsWith("accounts/")) info.parentId = p.parent.slice("accounts/".length);
  return info;
}

export const connector = defineConnector<Config, GoogleCredentials>({
  id: "ga4",
  name: "Google Analytics 4",
  sdkVersion: 1,
  // The Data and Admin APIs are both v1beta with no announced retirement.
  api: {
    version: "v1beta",
    sunsetsOn: null,
    docsUrl: "https://developers.google.com/analytics/devguides/reporting/data/v1/changelog",
  },
  configSchema: config,
  credentialsSchema: googleCredentials,
  // GA4 allows ten concurrent requests per property, shared by every app reading it.
  rateLimit: { concurrency: 2, sharedBy: "account" },
  refresh: refreshGoogleToken,
  identityKey: googleIdentity,
  // Every other field the property offers, for a team to pick (ADR 0044).
  fields: ga4Fields,

  async check(ctx) {
    await googleJson(
      ctx,
      new Request(`${DATA_API}/properties/${ctx.config.propertyId}:runReport`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dateRanges: [{ startDate: "yesterday", endDate: "yesterday" }],
          metrics: [{ name: "sessions" }],
          limit: "1",
        }),
      }),
      "GA4 runReport",
    );
    return { ok: true };
  },

  async describeAccount(ctx) {
    const body = await googleJson(
      ctx,
      new Request(`${ADMIN_API}/properties/${ctx.config.propertyId}`),
      "GA4 property",
    );
    return accountInfo(property.parse(body));
  },

  async listAccounts(ctx) {
    const accounts: AccountInfo[] = [];
    let pageToken: string | undefined;
    do {
      const url = new URL(`${ADMIN_API}/accountSummaries`);
      url.searchParams.set("pageSize", "200");
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const body = accountSummaries.parse(await googleJson(ctx, new Request(url), "GA4 accounts"));
      for (const account of body.accountSummaries ?? []) {
        for (const p of account.propertySummaries ?? []) {
          // Summaries carry no zone or currency; describeAccount records them on connecting.
          accounts.push({
            id: p.property.replace(/^properties\//, ""),
            name: p.displayName ?? p.property,
            timeZone: null,
            currency: null,
            parentId: account.account.replace(/^accounts\//, ""),
          });
        }
      }
      pageToken = body.nextPageToken || undefined;
    } while (pageToken);
    return accounts;
  },

  streams: [
    defineStream<Config, GoogleCredentials, SessionsRow>({
      name: "sessions_by_channel_daily",
      grain: "day",
      timeZone: "account",
      // GA4 keeps processing for a few days, then settles (measured at 7).
      restatementWindowDays: 7,
      rowSchema: sessionsRow,
      measures: [...MEASURES, "eventValue"],
      key: ["channelGroup", "source", "medium"],
      async read(ctx, { window }) {
        const report = await read(ctx, SESSIONS, window);
        checkReport(ctx, report, window);
        const currency = currencyOf(report);
        const rows = report.rows.map((r): SessionsRow => ({
          date: r.date,
          channelGroup: dim(r, "sessionDefaultChannelGroup"),
          source: dim(r, "sessionSource"),
          medium: dim(r, "sessionMedium"),
          ...measuresOf(r, currency),
          eventValue: r.metrics.eventValue ?? "0",
        }));
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, GoogleCredentials, KeyEventsRow>({
      name: "key_events_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: 7,
      // Splits the base stream's keyEvents by event name: never summed with it.
      cutOf: "sessions_by_channel_daily",
      rowSchema: keyEventsRow,
      measures: ["keyEvents"],
      key: ["channelGroup", "eventName"],
      async read(ctx, { window }) {
        const report = await read(ctx, KEY_EVENTS, window);
        checkReport(ctx, report, window);
        const rows = report.rows.map((r): KeyEventsRow => ({
          date: r.date,
          channelGroup: r.dimensions.sessionDefaultChannelGroup ?? "(not set)",
          eventName: r.dimensions.eventName ?? "(not set)",
          keyEvents: r.metrics.keyEvents ?? "0",
        }));
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, GoogleCredentials, GeoRow>({
      name: "geo_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: 7,
      // The base stream's sessions split by place: never summed with it (ADR 0031).
      cutOf: "sessions_by_channel_daily",
      rowSchema: geoRow,
      measures: MEASURES,
      key: ["countryId", "region", "channelGroup"],
      async read(ctx, { window }) {
        const report = await read(ctx, GEO, window);
        checkReport(ctx, report, window);
        const currency = currencyOf(report);
        const rows = mergeGroups([report.rows.map(place)], GEO).map((r): GeoRow => ({
          date: r.date,
          countryId: r.dimensions.countryId ?? "(not set)",
          region: r.dimensions.region ?? "(not set)",
          channelGroup: dim(r, "sessionDefaultChannelGroup"),
          ...measuresOf(r, currency),
        }));
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, GoogleCredentials, CampaignRow>({
      name: "campaign_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: 7,
      // The base stream's sessions by campaign (ADR 0033): never summed with it.
      cutOf: "sessions_by_channel_daily",
      rowSchema: campaignRow,
      measures: MEASURES,
      key: ["campaignName", "campaignId", "source", "medium", "channelGroup"],
      async read(ctx, { window }) {
        const report = await read(ctx, CAMPAIGN, window);
        checkReport(ctx, report, window);
        const currency = currencyOf(report);
        // A name past the column's length is cut, and rows that then share a key are summed.
        const cut = report.rows.map((r) => ({
          ...r,
          dimensions: {
            ...r.dimensions,
            sessionCampaignName: dim(r, "sessionCampaignName").slice(0, 500),
            sessionCampaignId: dim(r, "sessionCampaignId").slice(0, 100),
          },
        }));
        const rows = mergeGroups([cut], CAMPAIGN).map((r): CampaignRow => ({
          date: r.date,
          campaignName: dim(r, "sessionCampaignName"),
          campaignId: dim(r, "sessionCampaignId"),
          source: dim(r, "sessionSource"),
          medium: dim(r, "sessionMedium"),
          channelGroup: dim(r, "sessionDefaultChannelGroup"),
          ...measuresOf(r, currency),
        }));
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, GoogleCredentials, DeviceRow>({
      name: "device_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: 7,
      cutOf: "sessions_by_channel_daily",
      rowSchema: deviceRow,
      measures: MEASURES,
      key: ["deviceCategory", "newVsReturning", "channelGroup"],
      async read(ctx, { window }) {
        const report = await read(ctx, DEVICE, window);
        checkReport(ctx, report, window);
        const currency = currencyOf(report);
        const rows = report.rows.map((r): DeviceRow => ({
          date: r.date,
          deviceCategory: dim(r, "deviceCategory"),
          newVsReturning: dim(r, "newVsReturning"),
          channelGroup: dim(r, "sessionDefaultChannelGroup"),
          ...measuresOf(r, currency),
        }));
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, GoogleCredentials, LandingPageRow>({
      name: "landing_page_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: 7,
      cutOf: "sessions_by_channel_daily",
      rowSchema: landingPageRow,
      measures: MEASURES,
      key: ["landingPage", "channelGroup"],
      async read(ctx, { window }) {
        const report = await read(ctx, LANDING_PAGE, window);
        checkReport(ctx, report, window);
        const currency = currencyOf(report);
        const rows = pathRows(report, LANDING_PAGE, "landingPage", "sessions").map(
          (r): LandingPageRow => ({
            date: r.date,
            landingPage: dim(r, "landingPage"),
            folded: r.folded,
            channelGroup: dim(r, "sessionDefaultChannelGroup"),
            ...measuresOf(r, currency),
          }),
        );
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, GoogleCredentials, PageRow>({
      name: "page_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: 7,
      // Page views and events by page: a part of the base's, read only for a query by page.
      cutOf: "sessions_by_channel_daily",
      rowSchema: pageRow,
      measures: ["screenPageViews", "eventCount", "keyEvents", "userEngagementSeconds"],
      key: ["pagePath", "channelGroup"],
      async read(ctx, { window }) {
        const report = await read(ctx, PAGE, window);
        checkReport(ctx, report, window);
        const rows = pathRows(report, PAGE, "pagePath", "screenPageViews").map((r): PageRow => ({
          date: r.date,
          pagePath: dim(r, "pagePath"),
          folded: r.folded,
          channelGroup: dim(r, "sessionDefaultChannelGroup"),
          screenPageViews: toCount(r.metrics.screenPageViews ?? "0", "screenPageViews"),
          eventCount: toCount(r.metrics.eventCount ?? "0", "eventCount"),
          keyEvents: r.metrics.keyEvents ?? "0",
          userEngagementSeconds: toCount(
            r.metrics.userEngagementDuration ?? "0",
            "userEngagementDuration",
          ),
        }));
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, GoogleCredentials, EventRow>({
      name: "events_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: 7,
      // Every event by name: event count and key events split by name, never summed with the base.
      cutOf: "sessions_by_channel_daily",
      rowSchema: eventRow,
      measures: ["eventCount", "keyEvents", "eventValue"],
      key: ["eventName", "channelGroup"],
      async read(ctx, { window }) {
        const report = await read(ctx, EVENTS, window);
        checkReport(ctx, report, window);
        const currency = currencyOf(report);
        const rows = report.rows.map((r): EventRow => ({
          date: r.date,
          eventName: dim(r, "eventName"),
          channelGroup: dim(r, "sessionDefaultChannelGroup"),
          eventCount: toCount(r.metrics.eventCount ?? "0", "eventCount"),
          keyEvents: r.metrics.keyEvents ?? "0",
          eventValue: r.metrics.eventValue ?? "0",
          currency,
        }));
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, GoogleCredentials, ItemRow>({
      name: "items_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: 7,
      rowSchema: itemRow,
      measures: [
        "itemsViewed",
        "itemsAddedToCart",
        "itemsCheckedOut",
        "itemsPurchased",
        "itemRevenue",
      ],
      key: [...ITEM_DIMENSIONS],
      async read(ctx, { window }) {
        const report = await read(ctx, ITEMS, window);
        checkReport(ctx, report, window);
        const currency = currencyOf(report);
        // Values past a column's length are cut, and rows that then share a key are summed.
        const cut = report.rows.map((r) => ({
          ...r,
          dimensions: Object.fromEntries(
            ITEM_DIMENSIONS.map((d) => [
              d,
              dim(r, d).trim().slice(0, ITEM_LENGTHS[d]) || "(not set)",
            ]),
          ),
        }));
        const rows = foldTail(mergeGroups([cut], ITEMS), ITEM_DIMENSIONS, "itemsViewed").map(
          (r): ItemRow => ({
            date: r.date,
            itemId: dim(r, "itemId"),
            itemName: dim(r, "itemName"),
            itemBrand: dim(r, "itemBrand"),
            itemCategory: dim(r, "itemCategory"),
            folded: r.folded,
            itemsViewed: toCount(r.metrics.itemsViewed ?? "0", "itemsViewed"),
            itemsAddedToCart: toCount(r.metrics.itemsAddedToCart ?? "0", "itemsAddedToCart"),
            itemsCheckedOut: toCount(r.metrics.itemsCheckedOut ?? "0", "itemsCheckedOut"),
            itemsPurchased: toCount(r.metrics.itemsPurchased ?? "0", "itemsPurchased"),
            itemRevenue: r.metrics.itemRevenue ?? "0",
            currency,
          }),
        );
        return { rows, cursor: null };
      },
    }),
    usersStream("users_daily", "day", "date"),
    usersStream("users_weekly", "week", "isoYearIsoWeek"),
    usersStream("users_monthly", "month", "yearMonth"),
  ],
});
