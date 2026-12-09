// Google Search Console through the Search Console API's Search Analytics query.
import {
  AccessDeniedError,
  addDays,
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
  capQueries,
  DEFAULT_QUERY_ROWS_PER_DAY,
  numberToDecimal,
  type CappedRow,
  type QueryRow,
} from "./queries.ts";

export { classifyGoogleError } from "./google.ts";
export { capQueries, numberToDecimal, OTHER, weightedPosition } from "./queries.ts";

/** The Search Console API, which replaced the legacy www.googleapis.com/webmasters/v3 host. */
const API = "https://searchconsole.googleapis.com/webmasters/v3";

/** Search Analytics returns at most this many rows per request. */
export const PAGE_SIZE = 25_000;

const config = z.object({
  /** The property as Search Console names it: `sc-domain:example.com` or a URL prefix. */
  siteUrl: z.string().regex(/^(sc-domain:\S+|https?:\/\/\S+)$/),
  /** Query rows kept per day before the rest fold into `(other)`. Default 500. */
  queryRowsPerDay: z.int().min(1).max(PAGE_SIZE).optional(),
});
type Config = z.infer<typeof config>;
type Ctx = ConnectorContext<Config, GoogleCredentials>;

const count = z.int().nonnegative();

const deviceRow = z.object({
  date: z.iso.date(),
  device: z.enum(["DESKTOP", "MOBILE", "TABLET"]),
  clicks: count,
  impressions: count,
  /** Average position, as Search Console reports it. */
  position: decimalString,
});
type DeviceRow = z.infer<typeof deviceRow>;

const queryRow = z.object({
  date: z.iso.date(),
  kind: z.enum(["query", "other"]),
  query: z.string().min(1).max(1000),
  clicks: count,
  impressions: count,
  position: decimalString,
});

const response = z.object({
  rows: z
    .array(
      z.object({
        keys: z.array(z.string()),
        clicks: z.number(),
        impressions: z.number(),
        position: z.number(),
      }),
    )
    .optional(),
});

const site = z.object({ siteUrl: z.string(), permissionLevel: z.string() });

/** Every row Search Console has for the dates and dimensions, page by page. Date comes first. */
async function query(ctx: Ctx, window: DateWindow, dimensions: readonly string[]) {
  const url = `${API}/sites/${encodeURIComponent(ctx.config.siteUrl)}/searchAnalytics/query`;
  const rows: {
    date: string;
    keys: string[];
    clicks: number;
    impressions: number;
    position: string;
  }[] = [];
  for (let startRow = 0; ; startRow += PAGE_SIZE) {
    const body = response.parse(
      await googleJson(
        ctx,
        new Request(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            startDate: window.from,
            endDate: window.to,
            dimensions: ["date", ...dimensions],
            // Web search only: Discover and News count differently and would be double counted.
            type: "web",
            // Only days Search Console has finished; fresher data changes for days afterwards.
            dataState: "final",
            rowLimit: PAGE_SIZE,
            startRow,
          }),
        }),
        "Search Console query",
      ),
    );
    for (const row of body.rows ?? []) {
      const [date = "", ...keys] = row.keys;
      if (!Number.isSafeInteger(row.clicks) || !Number.isSafeInteger(row.impressions)) {
        throw new PermanentError(`Search Console sent a fractional count on ${date}`);
      }
      rows.push({
        date,
        keys,
        clicks: row.clicks,
        impressions: row.impressions,
        position: numberToDecimal(row.position),
      });
    }
    if ((body.rows?.length ?? 0) < PAGE_SIZE) return rows;
  }
}

function accountInfo(s: z.infer<typeof site>): AccountInfo {
  // Search Console has no time zone or currency of its own: its days are always Pacific.
  return {
    id: s.siteUrl,
    name: s.siteUrl.replace(/^sc-domain:/, ""),
    timeZone: null,
    currency: null,
  };
}

async function describeSite(ctx: Ctx): Promise<AccountInfo> {
  const url = `${API}/sites/${encodeURIComponent(ctx.config.siteUrl)}`;
  const s = site.parse(await googleJson(ctx, new Request(url), "Search Console site"));
  // An unverified user can see the property listed but read none of its data.
  if (s.permissionLevel === "siteUnverifiedUser") {
    throw new AccessDeniedError("this login is not a verified user of the Search Console property");
  }
  return accountInfo(s);
}

export const connector = defineConnector<Config, GoogleCredentials>({
  id: "gsc",
  name: "Google Search Console",
  sdkVersion: 1,
  api: {
    version: "v1",
    sunsetsOn: null,
    docsUrl: "https://developers.google.com/webmaster-tools/release-notes",
  },
  configSchema: config,
  credentialsSchema: googleCredentials,
  // Search Analytics allows 1,200 queries a minute per site and per user.
  rateLimit: { concurrency: 2, requestsPerMinute: 600 },
  refresh: refreshGoogleToken,
  identityKey: googleIdentity,

  async check(ctx) {
    await describeSite(ctx);
    return { ok: true };
  },

  describeAccount: describeSite,

  async listAccounts(ctx) {
    const body = z
      .object({ siteEntry: z.array(site).optional() })
      .parse(await googleJson(ctx, new Request(`${API}/sites`), "Search Console sites"));
    return (body.siteEntry ?? [])
      .filter((s) => s.permissionLevel !== "siteUnverifiedUser")
      .map(accountInfo);
  },

  streams: [
    defineStream<Config, GoogleCredentials, DeviceRow>({
      name: "search_by_device_daily",
      grain: "day",
      timeZone: { fixed: "America/Los_Angeles" },
      // Search Console finalises a day about three days later and still revises it for a few more.
      reportingLagDays: 3,
      restatementWindowDays: 5,
      // Search Console keeps 16 months.
      backfillDays: 480,
      rowSchema: deviceRow,
      measures: ["clicks", "impressions", "position"],
      key: ["device"],
      async read(ctx, { window }) {
        const rows = (await query(ctx, window, ["device"])).map((r): DeviceRow => ({
          date: r.date,
          device: deviceRow.shape.device.parse(r.keys[0]),
          clicks: r.clicks,
          impressions: r.impressions,
          position: r.position,
        }));
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, GoogleCredentials, CappedRow>({
      name: "search_by_query_daily",
      grain: "day",
      timeZone: { fixed: "America/Los_Angeles" },
      reportingLagDays: 3,
      restatementWindowDays: 5,
      backfillDays: 480,
      // The same searches as the device stream, minus the queries Search Console withholds for
      // privacy (often half the clicks), and with the tail folded: never a source of totals.
      cutOf: "search_by_device_daily",
      capped: true,
      rowSchema: queryRow,
      measures: ["clicks", "impressions", "position"],
      key: ["kind", "query"],
      async read(ctx, { window }) {
        const limit = ctx.config.queryRowsPerDay ?? DEFAULT_QUERY_ROWS_PER_DAY;
        // A day at a time: the cap is per day, and one day's rows are bounded where a month's
        // can run to hundreds of thousands.
        const rows: CappedRow[] = [];
        for (let date = window.from; date <= window.to; date = addDays(date, 1)) {
          const day = (await query(ctx, { from: date, to: date }, ["query"])).map(
            (r): QueryRow => ({
              date: r.date,
              query: r.keys[0] ?? "",
              clicks: r.clicks,
              impressions: r.impressions,
              position: r.position,
            }),
          );
          rows.push(...capQueries(day, limit));
        }
        return { rows, cursor: null };
      },
    }),
  ],
});
