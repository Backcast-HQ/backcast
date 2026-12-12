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
  DATA_API,
  mergeGroups,
  readReport,
  toCount,
  type Report,
  type ReportRow,
  type ReportSpec,
} from "./report.ts";

export { classifyGoogleError, nextPacificMidnight, retryAfterSeconds } from "./google.ts";
export { addDecimal, chunkMetrics, mergeGroups, toDecimal } from "./report.ts";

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
  sessions: count,
  engagedSessions: count,
  screenPageViews: count,
  /** Every key event together; fractional when a key event counts by value. */
  keyEvents: decimalString,
  /** In the property's currency; negative on a day refunds outweigh sales. */
  totalRevenue: decimalString,
  /** userEngagementDuration, in seconds. */
  userEngagementSeconds: count,
  currency: z.string().regex(/^[A-Z]{3}$/),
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
  sessions: count,
  engagedSessions: count,
  screenPageViews: count,
  keyEvents: decimalString,
  totalRevenue: decimalString,
  userEngagementSeconds: count,
  currency: z.string().regex(/^[A-Z]{3}$/),
});
type GeoRow = z.infer<typeof geoRow>;

const SESSIONS: ReportSpec = {
  dimensions: ["sessionDefaultChannelGroup", "sessionSource", "sessionMedium"],
  metrics: [
    "sessions",
    "engagedSessions",
    "screenPageViews",
    "keyEvents",
    "totalRevenue",
    "userEngagementDuration",
  ],
};

const GEO: ReportSpec = {
  dimensions: ["countryId", "region", "sessionDefaultChannelGroup"],
  metrics: SESSIONS.metrics,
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
      measures: [
        "sessions",
        "engagedSessions",
        "screenPageViews",
        "keyEvents",
        "totalRevenue",
        "userEngagementSeconds",
      ],
      key: ["channelGroup", "source", "medium"],
      async read(ctx, { window }) {
        const report = await read(ctx, SESSIONS, window);
        checkReport(ctx, report, window);
        if (report.rows.length > 0 && !report.currencyCode) {
          throw new PermanentError("GA4 report has revenue but no currency");
        }
        const rows = report.rows.map((r): SessionsRow => ({
          date: r.date,
          channelGroup: r.dimensions.sessionDefaultChannelGroup ?? "(not set)",
          source: r.dimensions.sessionSource ?? "(not set)",
          medium: r.dimensions.sessionMedium ?? "(not set)",
          sessions: toCount(r.metrics.sessions ?? "0", "sessions"),
          engagedSessions: toCount(r.metrics.engagedSessions ?? "0", "engagedSessions"),
          screenPageViews: toCount(r.metrics.screenPageViews ?? "0", "screenPageViews"),
          keyEvents: r.metrics.keyEvents ?? "0",
          totalRevenue: r.metrics.totalRevenue ?? "0",
          userEngagementSeconds: toCount(
            r.metrics.userEngagementDuration ?? "0",
            "userEngagementDuration",
          ),
          currency: report.currencyCode ?? "",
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
      measures: [
        "sessions",
        "engagedSessions",
        "screenPageViews",
        "keyEvents",
        "totalRevenue",
        "userEngagementSeconds",
      ],
      key: ["countryId", "region", "channelGroup"],
      async read(ctx, { window }) {
        const report = await read(ctx, GEO, window);
        checkReport(ctx, report, window);
        if (report.rows.length > 0 && !report.currencyCode) {
          throw new PermanentError("GA4 report has revenue but no currency");
        }
        const rows = mergeGroups([report.rows.map(place)], GEO).map((r): GeoRow => {
          return {
            date: r.date,
            countryId: r.dimensions.countryId ?? "(not set)",
            region: r.dimensions.region ?? "(not set)",
            channelGroup: r.dimensions.sessionDefaultChannelGroup ?? "(not set)",
            sessions: toCount(r.metrics.sessions ?? "0", "sessions"),
            engagedSessions: toCount(r.metrics.engagedSessions ?? "0", "engagedSessions"),
            screenPageViews: toCount(r.metrics.screenPageViews ?? "0", "screenPageViews"),
            keyEvents: r.metrics.keyEvents ?? "0",
            totalRevenue: r.metrics.totalRevenue ?? "0",
            userEngagementSeconds: toCount(
              r.metrics.userEngagementDuration ?? "0",
              "userEngagementDuration",
            ),
            currency: report.currencyCode ?? "",
          };
        });
        return { rows, cursor: null };
      },
    }),
  ],
});
