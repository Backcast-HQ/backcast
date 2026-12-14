// YouTube: a channel's organic performance through the YouTube Analytics Query API, and its names
// and subscriber count through the YouTube Data API (ADR 0022). The Query API answers any window on
// demand, so history backfills; the bulk Reporting API (thumbnail impressions) covers only the 30
// days before a job is made, so it isn't used. A grant covers one channel (a Brand Account), and
// every report addresses `channel==<id>`, never `MINE`, so a grant can't silently report another
// channel.
import {
  AccessDeniedError,
  addDays,
  dayIn,
  PermanentError,
  defineConnector,
  defineStream,
  type AccountContext,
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
  UnsupportedQueryError,
  type GoogleCredentials,
} from "./google.ts";
import {
  channelId,
  channelRow,
  channelRows,
  channelsResponse,
  DATA_API,
  MEASURES,
  PAGE_SIZE,
  records,
  reportResponse,
  reportUrl,
  snapshotOf,
  snapshotRow,
  TRAFFIC_METRICS,
  trafficRow,
  trafficRows,
  videoRow,
  videoRows,
  videosResponse,
  type Channel,
  type ChannelRow,
  type SnapshotRow,
  type TrafficRow,
  type Video,
  type VideoRow,
} from "./report.ts";

export { classifyGoogleError, UnsupportedQueryError } from "./google.ts";
export {
  addDecimal,
  channelRows,
  contentTypeOf,
  durationSeconds,
  formatOf,
  minutesString,
  records,
  subtractDecimal,
  trafficRows,
  videoRows,
} from "./report.ts";

/** YouTube Analytics reports Pacific days (its `day` dimension: midnight to midnight Pacific). */
export const YOUTUBE_TZ = "America/Los_Angeles";

const config = z.object({
  /** The channel's UC... id, as discovery lists it. */
  channelId,
});
type Config = z.infer<typeof config>;
type Ctx = ConnectorContext<Config, GoogleCredentials>;

/** Every page of a Data API channel listing. */
async function listChannels(
  ctx: Pick<AccountContext<GoogleCredentials>, "credentials" | "http" | "signal">,
  query: Record<string, string>,
): Promise<Channel[]> {
  const out: Channel[] = [];
  let pageToken: string | undefined;
  do {
    const url = new URL(`${DATA_API}/channels`);
    url.searchParams.set("part", "snippet,statistics");
    url.searchParams.set("maxResults", "50");
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const page = channelsResponse.parse(
      await googleJson(ctx, new Request(url), "YouTube channels"),
    );
    out.push(...(page.items ?? []));
    pageToken = page.nextPageToken || undefined;
  } while (pageToken);
  return out;
}

function accountInfo(c: Channel): AccountInfo {
  return {
    id: c.id,
    name: c.snippet?.title?.trim() || c.id,
    timeZone: YOUTUBE_TZ,
    currency: null,
  };
}

async function describe(ctx: Ctx): Promise<AccountInfo> {
  const [found] = await listChannels(ctx, { id: ctx.config.channelId });
  if (!found) throw new AccessDeniedError(`YouTube has no channel ${ctx.config.channelId}`);
  return accountInfo(found);
}

/**
 * The channel's days over a window, in one request: a window is at most 60 days, well under the
 * 200 rows a response holds. A full response would mean days were cut off, so it's refused.
 */
async function report(
  ctx: Ctx,
  window: DateWindow,
  opts: { dimensions: string; sort: string },
): Promise<Record<string, string | number | null>[]> {
  const url = reportUrl(ctx.config.channelId, window.from, window.to, opts);
  const rows = records(
    reportResponse.parse(await googleJson(ctx, new Request(url), "YouTube Analytics report")),
  );
  if (rows.length >= PAGE_SIZE) {
    throw new PermanentError(`YouTube's report for ${window.from} to ${window.to} is too long`);
  }
  return rows;
}

async function channelDays(ctx: Ctx, window: DateWindow): Promise<ChannelRow[]> {
  return channelRows(
    ctx.config.channelId,
    await report(ctx, window, { dimensions: "day", sort: "day" }),
  );
}

/**
 * The top videos of one day, by views. The report takes no `day` dimension and caps at 200 videos,
 * so it's asked a day at a time. It's asked with `creatorContentType` too, for each video's format;
 * if YouTube refuses that pairing, without it (and the format comes from the video itself).
 */
async function topVideos(
  ctx: Ctx,
  day: string,
  withType: { value: boolean },
): Promise<Record<string, string | number | null>[]> {
  const ask = (dimensions: string) =>
    googleJson(
      ctx,
      new Request(reportUrl(ctx.config.channelId, day, day, { dimensions, sort: "-views" })),
      "YouTube Analytics top videos",
    ).then((body) => records(reportResponse.parse(body)));
  if (withType.value) {
    try {
      return await ask("video,creatorContentType");
    } catch (error) {
      if (!(error instanceof UnsupportedQueryError)) throw error;
      withType.value = false;
    }
  }
  return ask("video");
}

/**
 * A window's views and watch time by day, traffic source and content type. The report isn't
 * capped, but a response holds 200 rows: a window that fills one is read again in pieces of as many
 * days as fitted, down to a day, which YouTube's two dozen or so sources and five content types
 * can't fill. Asked with `creatorContentType`; if YouTube refuses that, without it (every row then
 * `unspecified`).
 */
async function trafficDays(ctx: Ctx, window: DateWindow): Promise<TrafficRow[]> {
  const withType = { value: true };
  const ask = async (
    from: string,
    to: string,
  ): Promise<Record<string, string | number | null>[]> => {
    const dimensions = withType.value
      ? "day,insightTrafficSourceType,creatorContentType"
      : "day,insightTrafficSourceType";
    const url = reportUrl(ctx.config.channelId, from, to, {
      dimensions,
      sort: "day",
      metrics: TRAFFIC_METRICS,
    });
    try {
      const body = await googleJson(ctx, new Request(url), "YouTube Analytics traffic sources");
      return records(reportResponse.parse(body), TRAFFIC_METRICS);
    } catch (error) {
      if (!withType.value || !(error instanceof UnsupportedQueryError)) throw error;
      withType.value = false;
      return ask(from, to);
    }
  };
  const read = async (span: string[]): Promise<Record<string, string | number | null>[]> => {
    const from = span[0] ?? window.from;
    const to = span.at(-1) ?? window.to;
    const rows = await ask(from, to);
    if (rows.length < PAGE_SIZE) return rows;
    if (span.length === 1) {
      throw new PermanentError(`YouTube's traffic sources for ${from} are too many to read`);
    }
    // Rows come by day, so the days a full response reached, less its last (maybe cut short),
    // are how many fit in one: read the span again in pieces that size.
    const fit = new Set(rows.map((r) => r.day)).size - 1;
    const size = Math.min(Math.max(fit, 1), span.length - 1);
    const out: Record<string, string | number | null>[] = [];
    for (let i = 0; i < span.length; i += size) out.push(...(await read(span.slice(i, i + size))));
    return out;
  };
  return trafficRows(ctx.config.channelId, await read(days(window)));
}

/** Each video's title, publish time, length and whether it was live, 50 at a time. */
async function describeVideos(ctx: Ctx, ids: readonly string[]): Promise<Map<string, Video>> {
  const out = new Map<string, Video>();
  for (let i = 0; i < ids.length; i += 50) {
    const url = new URL(`${DATA_API}/videos`);
    url.searchParams.set("part", "snippet,contentDetails,liveStreamingDetails");
    url.searchParams.set("id", ids.slice(i, i + 50).join(","));
    url.searchParams.set("maxResults", "50");
    const page = videosResponse.parse(await googleJson(ctx, new Request(url), "YouTube videos"));
    for (const v of page.items ?? []) out.set(v.id, v);
  }
  return out;
}

function days(window: DateWindow): string[] {
  const out: string[] = [];
  for (let d = window.from; d <= window.to; d = addDays(d, 1)) out.push(d);
  return out;
}

export const connector = defineConnector<Config, GoogleCredentials>({
  id: "youtube",
  name: "YouTube",
  sdkVersion: 1,
  api: {
    version: "v2",
    sunsetsOn: null,
    docsUrl: "https://developers.google.com/youtube/analytics/revision_history",
  },
  configSchema: config,
  credentialsSchema: googleCredentials,
  // YouTube Analytics documents no per-minute limit; the Data API's daily units are plenty for
  // the few calls a sync makes (1 unit each).
  rateLimit: { concurrency: 2, requestsPerMinute: 120 },
  refresh: refreshGoogleToken,
  identityKey: googleIdentity,

  async check(ctx) {
    await describe(ctx);
    // Reading the channel isn't reading its analytics, which only the channel's owner (or a
    // manager of its Brand Account) may: ask for one day.
    const day = addDays(dayIn(new Date().toISOString(), YOUTUBE_TZ), -3);
    await googleJson(
      ctx,
      new Request(reportUrl(ctx.config.channelId, day, day, { dimensions: "day", sort: "day" })),
      "YouTube Analytics report",
    );
    return { ok: true };
  },

  describeAccount: describe,

  /**
   * The channels the grant owns. Signing in with a Brand Account picks its channel at Google's
   * consent screen, so a grant usually lists one; a channel this login only manages is reached by
   * choosing it there.
   */
  async listAccounts(ctx) {
    return (await listChannels(ctx, { mine: "true" })).map(accountInfo);
  },

  streams: [
    defineStream<Config, GoogleCredentials, ChannelRow>({
      name: "channel_daily",
      grain: "day",
      timeZone: { fixed: YOUTUBE_TZ },
      // The default: one request reads the whole window. YouTube trails by about two days.
      restatementWindowDays: 60,
      reportingLagDays: 2,
      backfillDays: 365,
      rowSchema: channelRow,
      measures: MEASURES,
      key: ["channelId"],
      async read(ctx, { window }) {
        return { rows: await channelDays(ctx, window), cursor: null };
      },
    }),
    defineStream<Config, GoogleCredentials, VideoRow>({
      name: "video_daily",
      grain: "day",
      timeZone: { fixed: YOUTUBE_TZ },
      // The day's top 200 videos and one (other) row with the rest of the channel's day: never a
      // source of totals. A request a day, so only a week is re-read; each channel_daily load
      // recomputes (other) for the older days from the restated totals (ADR 0022).
      cutOf: "channel_daily",
      capped: true,
      restatementWindowDays: 7,
      reportingLagDays: 2,
      backfillDays: 365,
      rowSchema: videoRow,
      measures: MEASURES,
      key: ["channelId", "videoId"],
      async read(ctx, { window }) {
        const totals = new Map((await channelDays(ctx, window)).map((r) => [r.date, r]));
        const withType = { value: true };
        const listed = new Map<string, Record<string, string | number | null>[]>();
        for (const day of days(window)) listed.set(day, await topVideos(ctx, day, withType));
        const ids = [
          ...new Set([...listed.values()].flat().map((r) => String(r.video ?? ""))),
        ].filter((id) => id !== "");
        const videos = await describeVideos(ctx, ids);
        const rows = [...listed].flatMap(([day, top]) =>
          videoRows(day, ctx.config.channelId, top, totals.get(day), videos),
        );
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, GoogleCredentials, TrafficRow>({
      name: "traffic_daily",
      grain: "day",
      timeZone: { fixed: YOUTUBE_TZ },
      // Every source and content type of the day, uncapped, so it adds up to the channel's views
      // and watch time; restated over the same window as the channel's days.
      cutOf: "channel_daily",
      restatementWindowDays: 60,
      reportingLagDays: 2,
      backfillDays: 365,
      rowSchema: trafficRow,
      measures: ["views", "watchMinutes"],
      key: ["channelId", "trafficSource", "contentType"],
      async read(ctx, { window }) {
        return { rows: await trafficDays(ctx, window), cursor: null };
      },
    }),
    defineStream<Config, GoogleCredentials, SnapshotRow>({
      name: "channel_snapshot",
      grain: "snapshot",
      timeZone: { fixed: YOUTUBE_TZ },
      restatementWindowDays: 1,
      reportingLagDays: 0,
      backfillDays: 1,
      rowSchema: snapshotRow,
      measures: ["subscribers", "videos"],
      key: ["channelId"],
      async read(ctx, { window }) {
        const [found] = await listChannels(ctx, { id: ctx.config.channelId });
        return { rows: found ? [snapshotOf(window.to, found)] : [], cursor: null };
      },
    }),
  ],
});
