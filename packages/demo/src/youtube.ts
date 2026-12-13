// The demo brand's YouTube channel (ADR 0022): a coffee roaster's how-to videos, Shorts and the
// odd live tasting. Each video's daily views climb in its first days and fade, a back catalog keeps
// earning, and the day's channel totals are its listed videos plus the rest in `(other)`, so the
// breakdown adds up exactly. Each video's views and minutes are also split across traffic sources
// by its format, so the traffic rows add up to the channel's day too. Subscribers are read as
// YouTube gives them: rounded down to three significant figures.
import type { mappings } from "@backcast/warehouse";
import type { z } from "zod";
import { addDays, DEMO_FROM, demand } from "./calendar.ts";
import { rng } from "./random.ts";

export type YoutubeChannelRow = z.infer<typeof mappings.channelDaily>;
export type YoutubeVideoRow = z.infer<typeof mappings.videoDaily>;
export type YoutubeSnapshotRow = z.infer<typeof mappings.channelSnapshot>;
export type YoutubeTrafficRow = z.infer<typeof mappings.trafficDaily>;

export interface YoutubeStreams {
  "youtube/channel_daily": YoutubeChannelRow[];
  "youtube/video_daily": YoutubeVideoRow[];
  "youtube/channel_snapshot": YoutubeSnapshotRow[];
  "youtube/traffic_daily": YoutubeTrafficRow[];
}

export const YOUTUBE_CHANNEL = "UCfernhillcoffeeroasters";
const NAME = "Fernhill Coffee Roasters (demo)";
const HANDLE = "@fernhilldemo";
/** Public videos from before the demo year, which earn the back catalog's views. */
const BACK_CATALOG = 180;

type Format = "video" | "short" | "live";
interface Video {
  id: string;
  title: string;
  published: string; // YYYY-MM-DD
  format: Format;
  seconds: number;
  /** Views on its best day. */
  peak: number;
}

const TOPICS = [
  "How to dial in espresso at home",
  "Pour-over in five minutes",
  "French press, the right way",
  "Cold brew for a week",
  "What roast level means",
  "Single origin vs. blend",
  "Grinding for every brewer",
  "Inside our roastery",
  "Tasting notes, explained",
  "Water and your coffee",
  "Holiday gift guide for coffee lovers",
  "Meet the farmers behind our house blend",
];

/** About two videos a week through the year: long-form, Shorts, and a monthly live tasting. */
function catalog(): Video[] {
  const videos: Video[] = [];
  const r = rng("youtube-catalog");
  let n = 0;
  for (let week = 0; week < 52; week++) {
    const monday = addDays(DEMO_FROM, week * 7);
    const add = (format: Format, offset: number) => {
      const topic = TOPICS[n % TOPICS.length] ?? "Coffee at home";
      const title =
        format === "short"
          ? `${topic} #shorts`
          : format === "live"
            ? `Live tasting: ${topic.toLowerCase()}`
            : topic;
      const seconds =
        format === "short"
          ? r.int(20, 59)
          : format === "live"
            ? r.int(2400, 4200)
            : r.int(300, 900);
      const peak =
        format === "short"
          ? r.int(600, 2400)
          : format === "live"
            ? r.int(150, 400)
            : r.int(250, 900);
      videos.push({
        id: `fhdemo${String(n).padStart(5, "0")}`,
        title,
        published: addDays(monday, offset),
        format,
        seconds,
        peak,
      });
      n++;
    };
    add("video", 1);
    add("short", 4);
    if (week % 4 === 2) add("live", 3);
  }
  return videos;
}

/** A video's views on a day: a quick climb to its peak, then a fade to a long tail. */
function viewsOn(v: Video, date: string, seed: string): number {
  if (date < v.published) return 0;
  const age = (Date.parse(date) - Date.parse(v.published)) / 86_400_000;
  // Shorts burn out fastest; a live stream's day is its stream.
  const fade = v.format === "short" ? 3 : v.format === "live" ? 1.5 : 9;
  const curve =
    v.format === "live"
      ? Math.exp(-age / fade) + 0.03
      : age < 1
        ? 0.6
        : Math.exp(-(age - 1) / fade) + 0.03;
  const r = rng("youtube-views", v.id, seed);
  return Math.round(r.jitter(v.peak * curve * (0.6 + 0.4 * demand(date)), 0.2));
}

/** The share of a video's length watched per view, by format: Shorts are watched through. */
const WATCH_SHARE: Record<Format, number> = { short: 0.8, video: 0.42, live: 0.18 };

interface Counts {
  views: number;
  minutes: number;
  likes: number;
  comments: number;
  shares: number;
  gained: number;
  lost: number;
}

function countsOf(views: number, minutesPerView: number, key: string): Counts {
  const r = rng("youtube-engagement", key);
  const gained = Math.round(r.jitter(views * 0.006, 0.4));
  return {
    views,
    minutes: Math.round(views * minutesPerView),
    likes: Math.round(r.jitter(views * 0.04, 0.3)),
    comments: Math.round(r.jitter(views * 0.004, 0.5)),
    shares: Math.round(r.jitter(views * 0.003, 0.5)),
    gained,
    lost: Math.round(r.jitter(gained * 0.3, 0.5)),
  };
}

const measures = (c: Counts) => ({
  views: c.views,
  watchMinutes: String(c.minutes),
  likes: c.likes,
  comments: c.comments,
  shares: c.shares,
  subscribersGained: c.gained,
  subscribersLost: c.lost,
});

/** Where each format's views come from, as shares of YouTube's traffic sources. */
const SOURCES: Record<Format, [source: string, share: number][]> = {
  video: [
    ["yt_search", 0.35],
    ["related_video", 0.3],
    ["subscriber", 0.12],
    ["ext_url", 0.08],
    ["yt_channel", 0.06],
    ["no_link_other", 0.05],
    ["playlist", 0.04],
  ],
  short: [
    ["shorts", 0.8],
    ["yt_search", 0.05],
    ["related_video", 0.05],
    ["yt_channel", 0.05],
    ["no_link_other", 0.05],
  ],
  live: [
    ["subscriber", 0.35],
    ["notification", 0.3],
    ["yt_channel", 0.15],
    ["related_video", 0.1],
    ["ext_url", 0.1],
  ],
};
const CONTENT_TYPE: Record<Format, string> = { video: "video", short: "short", live: "live" };

/** A whole count split by shares, exactly: the largest remainders take what rounding down left. */
function split(n: number, shares: readonly [string, number][]): Map<string, number> {
  const all = shares.reduce((a, [, w]) => a + w, 0);
  const parts = shares.map(([k, w], i) => {
    const x = (n * w) / all;
    return { k, i, x, v: Math.floor(x) };
  });
  let left = n - parts.reduce((a, p) => a + p.v, 0);
  for (const p of [...parts].sort((a, b) => b.x - b.v - (a.x - a.v) || a.i - b.i)) {
    if (left <= 0) break;
    p.v++;
    left--;
  }
  return new Map(parts.map((p) => [p.k, p.v]));
}

/** Rounded down to three significant figures, as the Data API gives a subscriber count. */
function rounded(n: number): number {
  if (n < 1000) return n;
  const step = 10 ** (Math.floor(Math.log10(n)) - 2);
  return Math.floor(n / step) * step;
}

export function emptyYoutube(): YoutubeStreams {
  return {
    "youtube/channel_daily": [],
    "youtube/video_daily": [],
    "youtube/channel_snapshot": [],
    "youtube/traffic_daily": [],
  };
}

/** The channel's rows for the demo year's days. */
export function youtubeRows(days: readonly string[]): YoutubeStreams {
  const out = emptyYoutube();
  const videos = catalog();
  let subscribers = 11_840;
  for (const date of days) {
    const listed: YoutubeVideoRow[] = [];
    const total: Counts = {
      views: 0,
      minutes: 0,
      likes: 0,
      comments: 0,
      shares: 0,
      gained: 0,
      lost: 0,
    };
    const traffic = new Map<string, { views: number; minutes: number }>();
    const add = (c: Counts, format: Format) => {
      for (const k of Object.keys(total) as (keyof Counts)[]) total[k] += c[k];
      const views = split(c.views, SOURCES[format]);
      // Minutes go only to the sources that brought views, and a source with neither is no row.
      const minutes = split(
        c.minutes,
        SOURCES[format].filter(([source]) => (views.get(source) ?? 0) > 0),
      );
      for (const [source] of SOURCES[format]) {
        if ((views.get(source) ?? 0) === 0) continue;
        const key = `${source}|${CONTENT_TYPE[format]}`;
        const t = traffic.get(key) ?? { views: 0, minutes: 0 };
        t.views += views.get(source) ?? 0;
        t.minutes += minutes.get(source) ?? 0;
        traffic.set(key, t);
      }
    };
    for (const v of videos) {
      const views = viewsOn(v, date, date);
      if (views <= 0) continue;
      const c = countsOf(views, (v.seconds / 60) * WATCH_SHARE[v.format], `${v.id}/${date}`);
      add(c, v.format);
      listed.push({
        date,
        channelId: YOUTUBE_CHANNEL,
        videoId: v.id,
        folded: false,
        ...measures(c),
        title: v.title,
        publishedAt: `${v.published}T16:00:00Z`,
        format: v.format,
        durationSeconds: v.seconds,
      });
    }
    // The back catalog: older videos, each too small to make the day's top list.
    const r = rng("youtube-back-catalog", date);
    const back = countsOf(
      Math.round(r.jitter(BACK_CATALOG * 2.2 * demand(date), 0.15)),
      4.1,
      `back/${date}`,
    );
    // Its videos are long-form: Shorts and streams fade within days.
    add(back, "video");
    listed.sort((a, b) => b.views - a.views || a.videoId.localeCompare(b.videoId));
    out["youtube/video_daily"].push(...listed, {
      date,
      channelId: YOUTUBE_CHANNEL,
      videoId: "(other)",
      folded: true,
      ...measures(back),
      title: null,
      publishedAt: null,
      format: null,
      durationSeconds: null,
    });
    out["youtube/channel_daily"].push({ date, channelId: YOUTUBE_CHANNEL, ...measures(total) });
    for (const [key, t] of [...traffic].sort(([a], [b]) => a.localeCompare(b))) {
      const [trafficSource = "", contentType = ""] = key.split("|");
      out["youtube/traffic_daily"].push({
        date,
        channelId: YOUTUBE_CHANNEL,
        trafficSource,
        contentType,
        views: t.views,
        watchMinutes: String(t.minutes),
      });
    }
    subscribers += total.gained - total.lost;
    out["youtube/channel_snapshot"].push({
      date,
      channelId: YOUTUBE_CHANNEL,
      name: NAME,
      handle: HANDLE,
      subscribers: rounded(subscribers),
      videos: BACK_CATALOG + videos.filter((v) => v.published <= date).length,
    });
  }
  return out;
}
