// YouTube Analytics Query API reports and YouTube Data API resources, parsed into rows (ADR 0022).
// Only sums are read: averages and rates (average view duration, view percentage) can't be added
// across days or videos, so they're computed from the sums when read.
import { PermanentError } from "@backcast/connectors-sdk";
import { z } from "zod";

export const ANALYTICS_URL = "https://youtubeanalytics.googleapis.com/v2/reports";
export const DATA_API = "https://www.googleapis.com/youtube/v3";

/** The Query API's ceiling on rows in one response, and the top-videos report's cap. */
export const PAGE_SIZE = 200;

/** What YouTube calls each measure, and what a row calls it. */
export const METRICS = {
  views: "views",
  estimatedMinutesWatched: "watchMinutes",
  likes: "likes",
  comments: "comments",
  shares: "shares",
  subscribersGained: "subscribersGained",
  subscribersLost: "subscribersLost",
} as const;
export type Measure = (typeof METRICS)[keyof typeof METRICS];
export const MEASURES = Object.values(METRICS);

/** The traffic source report's metrics: it has no engagement or subscriber counts. */
export const TRAFFIC_METRICS = ["views", "estimatedMinutesWatched"] as const;

const count = z.int().nonnegative();
/** Watch minutes, as an exact decimal string. YouTube sends whole minutes; nothing assumes so. */
const minutes = z.string().regex(/^\d+(\.\d+)?$/);
const CHANNEL_ID = /^UC[\w-]{22}$/;
export const channelId = z.string().regex(CHANNEL_ID, "a UC... channel id");

/** channel_daily: the channel's totals for a Pacific day. */
export const channelRow = z.object({
  date: z.iso.date(),
  channelId,
  views: count,
  watchMinutes: minutes,
  likes: count,
  comments: count,
  shares: count,
  subscribersGained: count,
  subscribersLost: count,
});
export type ChannelRow = z.infer<typeof channelRow>;

/**
 * video_daily: one of the day's top videos by views, or `(other)`: the channel's total less the
 * listed videos, which may be negative after YouTube removes invalid views.
 */
export const videoRow = z.object({
  date: z.iso.date(),
  channelId,
  videoId: z.string().min(1).max(200),
  folded: z.boolean(),
  views: z.int(),
  watchMinutes: z.string().regex(/^-?\d+(\.\d+)?$/),
  likes: z.int(),
  comments: z.int(),
  shares: z.int(),
  subscribersGained: z.int(),
  subscribersLost: z.int(),
  title: z.string().nullable(),
  publishedAt: z.iso.datetime({ offset: true }).nullable(),
  /** `video`, `short` or `live`; null when YouTube doesn't say. */
  format: z.enum(["video", "short", "live"]).nullable(),
  durationSeconds: z.int().nonnegative().nullable(),
});
export type VideoRow = z.infer<typeof videoRow>;

/**
 * traffic_daily: a day's views and watch time from one traffic source, of one content type. Every
 * source and type of the day is listed, so they add up to the channel's day.
 */
export const trafficRow = z.object({
  date: z.iso.date(),
  channelId,
  /** YouTube's insightTrafficSourceType, lowercased: `yt_search`, `related_video`, `ext_url`... */
  trafficSource: z.string().regex(/^[a-z][a-z0-9_]{0,60}$/),
  /** `video`, `short` or `live`; `story`, or `unspecified` where YouTube doesn't say. */
  contentType: z.string().regex(/^[a-z][a-z_]{0,30}$/),
  views: count,
  watchMinutes: minutes,
});
export type TrafficRow = z.infer<typeof trafficRow>;

/** channel_snapshot: the channel's levels as read today, with its name. */
export const snapshotRow = z.object({
  date: z.iso.date(),
  channelId,
  name: z.string().nullable(),
  handle: z.string().nullable(),
  /** Rounded down to three significant figures by YouTube; null when the channel hides it. */
  subscribers: count.nullable(),
  /** Public videos only. */
  videos: count.nullable(),
});
export type SnapshotRow = z.infer<typeof snapshotRow>;

const cell = z.union([z.string(), z.number(), z.null()]);
export const reportResponse = z.object({
  columnHeaders: z.array(z.object({ name: z.string() }).loose()),
  rows: z.array(z.array(cell)).optional(),
});
export type ReportResponse = z.infer<typeof reportResponse>;

/** A Query API request for one channel: `channel==<id>`, never `MINE` (ADR 0022). */
export function reportUrl(
  channel: string,
  from: string,
  to: string,
  opts: { dimensions: string; sort: string; maxResults?: number; metrics?: readonly string[] },
): string {
  const url = new URL(ANALYTICS_URL);
  url.searchParams.set("ids", `channel==${channel}`);
  url.searchParams.set("startDate", from);
  url.searchParams.set("endDate", to);
  url.searchParams.set("metrics", (opts.metrics ?? Object.keys(METRICS)).join(","));
  url.searchParams.set("dimensions", opts.dimensions);
  url.searchParams.set("sort", opts.sort);
  url.searchParams.set("maxResults", String(opts.maxResults ?? PAGE_SIZE));
  return url.toString();
}

/**
 * A response's rows as records by column name. The API returns positional arrays, so the headers
 * are the only thing that says which column is which; a missing metric column is refused rather
 * than read as 0.
 */
export function records(
  res: ReportResponse,
  metrics: readonly string[] = Object.keys(METRICS),
): Record<string, string | number | null>[] {
  const names = res.columnHeaders.map((h) => h.name);
  for (const metric of metrics) {
    if (!names.includes(metric))
      throw new PermanentError(`YouTube's report has no ${metric} column`);
  }
  return (res.rows ?? []).map((row) => {
    if (row.length !== names.length)
      throw new PermanentError("a YouTube report row has the wrong width");
    return Object.fromEntries(names.map((n, i) => [n, row[i] ?? null]));
  });
}

/** A metric's whole count. YouTube sends JSON numbers; a fraction or a negative is refused. */
function whole(value: string | number | null, name: string): number {
  const n = typeof value === "string" ? Number(value) : value;
  if (n === null || !Number.isSafeInteger(n) || n < 0) {
    throw new PermanentError(`YouTube sent ${String(value)} for ${name}`);
  }
  return n;
}

/** Minutes as an exact decimal string, from the JSON number YouTube sends. */
export function minutesString(value: string | number | null): string {
  const text = typeof value === "number" ? String(value) : (value ?? "");
  if (!/^\d+(\.\d+)?$/.test(text))
    throw new PermanentError(`YouTube sent ${String(value)} minutes`);
  return text.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

export function measuresOf(
  r: Record<string, string | number | null>,
): Omit<ChannelRow, "date" | "channelId"> {
  return {
    views: whole(r.views ?? null, "views"),
    watchMinutes: minutesString(r.estimatedMinutesWatched ?? null),
    likes: whole(r.likes ?? null, "likes"),
    comments: whole(r.comments ?? null, "comments"),
    shares: whole(r.shares ?? null, "shares"),
    subscribersGained: whole(r.subscribersGained ?? null, "subscribersGained"),
    subscribersLost: whole(r.subscribersLost ?? null, "subscribersLost"),
  };
}

/** The channel report's rows, one per day YouTube reports. */
export function channelRows(
  channel: string,
  rows: readonly Record<string, string | number | null>[],
): ChannelRow[] {
  return rows.map((r) => {
    const date = r.day;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new PermanentError(`a YouTube report row has day ${String(date)}`);
    }
    return { date, channelId: channel, ...measuresOf(r) };
  });
}

/** YouTube's creatorContentType as a post format; null for a story or one YouTube can't name. */
export function formatOf(type: unknown): VideoRow["format"] {
  if (type === "SHORTS") return "short";
  if (type === "LIVE_STREAM") return "live";
  if (type === "VIDEO_ON_DEMAND") return "video";
  return null;
}

/** YouTube's creatorContentType as a traffic row's content type: never none, as it's in the key. */
export function contentTypeOf(type: unknown): string {
  return formatOf(type) ?? (type === "STORY" ? "story" : "unspecified");
}

/**
 * The traffic source report's rows. Two of YouTube's content types that read the same here (an
 * unnamed one beside UNSPECIFIED) are summed into one row.
 */
export function trafficRows(
  channel: string,
  rows: readonly Record<string, string | number | null>[],
): TrafficRow[] {
  const byKey = new Map<string, TrafficRow>();
  for (const r of rows) {
    const date = r.day;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new PermanentError(`a YouTube report row has day ${String(date)}`);
    }
    const source =
      typeof r.insightTrafficSourceType === "string"
        ? r.insightTrafficSourceType.toLowerCase()
        : "";
    if (!/^[a-z][a-z0-9_]{0,60}$/.test(source)) {
      throw new PermanentError(`YouTube sent traffic source ${String(r.insightTrafficSourceType)}`);
    }
    const contentType = contentTypeOf(r.creatorContentType);
    const views = whole(r.views ?? null, "views");
    const watchMinutes = minutesString(r.estimatedMinutesWatched ?? null);
    const key = `${date}|${source}|${contentType}`;
    const seen = byKey.get(key);
    byKey.set(
      key,
      seen
        ? {
            ...seen,
            views: seen.views + views,
            watchMinutes: addDecimal(seen.watchMinutes, watchMinutes),
          }
        : { date, channelId: channel, trafficSource: source, contentType, views, watchMinutes },
    );
  }
  return [...byKey.values()];
}

/** An ISO 8601 duration (`PT1H2M3S`, `P1DT2S`) in seconds; null for anything else. */
export function durationSeconds(duration: string | undefined): number | null {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(duration ?? "");
  if (!m || duration === "P" || duration?.endsWith("T")) return null;
  const [, d = "0", h = "0", min = "0", s = "0"] = m;
  return ((Number(d) * 24 + Number(h)) * 60 + Number(min)) * 60 + Number(s);
}

export const channelsResponse = z.object({
  items: z
    .array(
      z
        .object({
          id: z.string(),
          snippet: z
            .object({ title: z.string().optional(), customUrl: z.string().optional() })
            .loose()
            .optional(),
          statistics: z
            .object({
              subscriberCount: z.string().optional(),
              hiddenSubscriberCount: z.boolean().optional(),
              videoCount: z.string().optional(),
            })
            .loose()
            .optional(),
        })
        .loose(),
    )
    .optional(),
  nextPageToken: z.string().optional(),
});
export type Channel = NonNullable<z.infer<typeof channelsResponse>["items"]>[number];

export const videosResponse = z.object({
  items: z
    .array(
      z
        .object({
          id: z.string(),
          snippet: z
            .object({ title: z.string().optional(), publishedAt: z.string().optional() })
            .loose()
            .optional(),
          contentDetails: z.object({ duration: z.string().optional() }).loose().optional(),
          liveStreamingDetails: z
            .object({ actualStartTime: z.string().optional() })
            .loose()
            .optional(),
        })
        .loose(),
    )
    .optional(),
});
export type Video = NonNullable<z.infer<typeof videosResponse>["items"]>[number];

/** A count YouTube sends as a string, or null when it's missing or not a whole number. */
export function countOf(value: string | undefined): number | null {
  if (value === undefined || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

/** The snapshot row for a channel as the Data API describes it, dated `day`. */
export function snapshotOf(day: string, channel: Channel): SnapshotRow {
  const stats = channel.statistics;
  return {
    date: day,
    channelId: channel.id,
    name: channel.snippet?.title?.trim() || null,
    handle: channel.snippet?.customUrl?.trim() || null,
    subscribers: stats?.hiddenSubscriberCount ? null : countOf(stats?.subscriberCount),
    videos: countOf(stats?.videoCount),
  };
}

/**
 * One day's video rows: each listed video, with its title, publish time, format and length, and
 * `(other)` with the rest of the channel's day. Without the channel's day (not reported yet),
 * there's no `(other)`. A video listed twice (once per content type) is summed into one row.
 */
export function videoRows(
  day: string,
  channel: string,
  listed: Record<string, string | number | null>[],
  total: ChannelRow | undefined,
  videos: ReadonlyMap<string, Video>,
): VideoRow[] {
  const byId = new Map<string, VideoRow>();
  for (const r of listed) {
    const id = typeof r.video === "string" ? r.video : "";
    if (!id || id === "(other)")
      throw new PermanentError(`YouTube listed a video with id ${String(r.video)}`);
    const m = measuresOf(r);
    const seen = byId.get(id);
    const video = videos.get(id);
    // A premiere or a scheduled stream has live details too: only one that went live is live.
    const live = video?.liveStreamingDetails?.actualStartTime ? "live" : null;
    // Listed under two content types, the video keeps the first type's format.
    const row: VideoRow = seen
      ? {
          ...seen,
          views: seen.views + m.views,
          watchMinutes: addDecimal(seen.watchMinutes, m.watchMinutes),
          likes: seen.likes + m.likes,
          comments: seen.comments + m.comments,
          shares: seen.shares + m.shares,
          subscribersGained: seen.subscribersGained + m.subscribersGained,
          subscribersLost: seen.subscribersLost + m.subscribersLost,
        }
      : {
          date: day,
          channelId: channel,
          videoId: id,
          folded: false,
          ...m,
          title: video?.snippet?.title ?? null,
          publishedAt: validInstant(video?.snippet?.publishedAt),
          format: formatOf(r.creatorContentType) ?? live,
          durationSeconds: durationSeconds(video?.contentDetails?.duration),
        };
    byId.set(id, row);
  }
  const rows = [...byId.values()];
  if (!total) return rows;
  const sum = (k: Exclude<Measure, "watchMinutes">) =>
    total[k] - rows.reduce((a, r) => a + r[k], 0);
  rows.push({
    date: day,
    channelId: channel,
    videoId: "(other)",
    folded: true,
    views: sum("views"),
    watchMinutes: rows.reduce((a, r) => subtractDecimal(a, r.watchMinutes), total.watchMinutes),
    likes: sum("likes"),
    comments: sum("comments"),
    shares: sum("shares"),
    subscribersGained: sum("subscribersGained"),
    subscribersLost: sum("subscribersLost"),
    title: null,
    publishedAt: null,
    format: null,
    durationSeconds: null,
  });
  return rows;
}

function validInstant(value: string | undefined): string | null {
  return value && z.iso.datetime({ offset: true }).safeParse(value).success ? value : null;
}

/** Exact decimal arithmetic on strings, through scaled BigInts. */
function scaled(value: string): { n: bigint; scale: number } {
  const negative = value.startsWith("-");
  const [int = "0", frac = ""] = value.replace(/^-/, "").split(".");
  const n = BigInt(int + frac);
  return { n: negative ? -n : n, scale: frac.length };
}
function combine(a: string, b: string, sign: 1n | -1n): string {
  const x = scaled(a);
  const y = scaled(b);
  const scale = Math.max(x.scale, y.scale);
  const n = x.n * 10n ** BigInt(scale - x.scale) + sign * y.n * 10n ** BigInt(scale - y.scale);
  const negative = n < 0n;
  const digits = (negative ? -n : n).toString().padStart(scale + 1, "0");
  const int = digits.slice(0, digits.length - scale);
  const frac = digits.slice(digits.length - scale).replace(/0+$/, "");
  return `${negative ? "-" : ""}${int}${frac ? `.${frac}` : ""}`;
}
export const addDecimal = (a: string, b: string) => combine(a, b, 1n);
export const subtractDecimal = (a: string, b: string) => combine(a, b, -1n);
