// Reading a Page's insights (ADR 0046): `/{page-id}/insights` by day, at most 90 days a request,
// each value dated on the Pacific day ending at its `end_time`, and the Page's posts by the day they
// were published. The rows are what the warehouse mapping (packages/warehouse, facebook-pages.ts)
// lands.
import type { CallContext, UsageGuard } from "@backcast/connector-meta-ads";
import { addDays, dayIn, PermanentError } from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  dayEndingAt,
  dayStart,
  isoInstant,
  organicGraph,
  organicPages,
  PAGE_TZ,
  postRow,
  postText,
  spans,
  type PostRow,
} from "./organic.ts";

/** Page insights answer at most 90 days a request. */
export const SPAN_DAYS = 90;

const count = z.int().nonnegative();

/** page_daily rows, as the mapping reads them. */
export const pageDayRow = z.object({
  date: z.iso.date(),
  accountId: z.string(),
  views: count.nullable(),
  videoViews: count.nullable(),
  reactions: count.nullable(),
  postEngagements: count.nullable(),
  followersGained: count.nullable(),
  followersLost: count.nullable(),
  followersNetChange: z.int().nullable(),
  posts: z.array(postRow),
});
export type PageDayRow = z.infer<typeof pageDayRow>;

/** page_followers rows: the Page's follower total at the end of each day, with its name. */
export const followersRow = z.object({
  date: z.iso.date(),
  accountId: z.string(),
  name: z.string().nullable(),
  followers: count.nullable(),
});
export type FollowersRow = z.infer<typeof followersRow>;

/** reach_* rows: the people the Page reached over the period ending `date`. */
export const reachRow = z.object({ date: z.iso.date(), accountId: z.string(), reach: count });
export type ReachRow = z.infer<typeof reachRow>;

const insightValue = z.object({
  // A count, or counts by type (reactions) or by breakdown value (views from ads or not).
  value: z.union([z.number(), z.record(z.string(), z.number())]).optional(),
  end_time: z.string(),
});
const insightsResponse = z.object({
  data: z.array(z.object({ name: z.string(), period: z.string(), values: z.array(insightValue) })),
});

/** Every value of every metric asked for, by metric and day, within `from` to `to`. */
export type Series = Map<string, Map<string, number | Record<string, number>>>;

/**
 * One period's metrics over a window, a request per 90 days. `since` and `until` are dates, and a
 * value is kept only when the day it's for falls inside the window, whatever Meta sends around it.
 */
export async function readSeries(
  ctx: CallContext,
  guard: UsageGuard,
  pageId: string,
  window: { from: string; to: string },
  params: { metric: string; period: "day" | "week" | "days_28"; breakdown?: string },
): Promise<Series> {
  const out: Series = new Map();
  for (const span of spans(window.from, window.to, SPAN_DAYS)) {
    const body = insightsResponse.parse(
      await organicGraph(ctx, guard, `${pageId}/insights`, {
        ...params,
        since: span.from,
        until: addDays(span.to, 1),
      }),
    );
    for (const metric of body.data) {
      if (metric.period !== params.period) continue;
      const days = out.get(metric.name) ?? new Map<string, number | Record<string, number>>();
      out.set(metric.name, days);
      for (const v of metric.values) {
        const day = dayEndingAt(v.end_time, PAGE_TZ);
        if (day < span.from || day > span.to || v.value === undefined) continue;
        days.set(day, v.value);
      }
    }
  }
  return out;
}

/** A plain count; a value by type is a contract break here. */
function countOf(
  metric: string,
  value: number | Record<string, number> | undefined,
): number | null {
  if (value === undefined) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new PermanentError(`Meta's ${metric} isn't a count`);
  }
  return value;
}

/** Counts by type, added up (every reaction, ADR 0046); a plain count is taken as the total. */
function totalOf(
  metric: string,
  value: number | Record<string, number> | undefined,
): number | null {
  if (value === undefined) return null;
  if (typeof value === "number") return countOf(metric, value);
  let total = 0;
  for (const n of Object.values(value)) total += countOf(metric, n) ?? 0;
  return total;
}

/**
 * Organic views: `page_media_view` by `is_from_ads`, less the ad rows. A value Meta didn't break
 * down can't be told apart from paid views, so it's no data rather than a total with ads in it.
 */
function organicViews(value: number | Record<string, number> | undefined): number | null {
  if (value === undefined || typeof value === "number") return null;
  let organic = 0;
  for (const [key, n] of Object.entries(value)) {
    if (/^(true|1)$/i.test(key)) continue;
    organic += countOf("page_media_view", n) ?? 0;
  }
  return organic;
}

const DAY_METRICS = [
  "page_video_views_organic",
  "page_actions_post_reactions_total",
  "page_post_engagements",
  "page_daily_follows",
  "page_daily_unfollows_unique",
  "page_follows",
].join(",");

/**
 * The Page's days over a window. Meta's daily follows and unfollows are checked against the
 * day-to-day change in its follower total (ADR 0046, settled answer 4): if on any day of the
 * window they don't add up to it, every day of the window stores the change in the total as the
 * net change, with gains and losses null.
 */
export async function pageDays(
  ctx: CallContext,
  guard: UsageGuard,
  pageId: string,
  window: { from: string; to: string },
  posts: ReadonlyMap<string, PostRow[]>,
): Promise<PageDayRow[]> {
  // The day before the window too, for the first day's change in the total.
  const series = await readSeries(
    ctx,
    guard,
    pageId,
    { from: addDays(window.from, -1), to: window.to },
    { metric: DAY_METRICS, period: "day" },
  );
  const views = await readSeries(ctx, guard, pageId, window, {
    metric: "page_media_view",
    period: "day",
    breakdown: "is_from_ads",
  });
  const at = (metric: string, day: string, from: Series = series) => from.get(metric)?.get(day);
  const days = new Set<string>();
  for (const s of [series, views]) {
    for (const byDay of s.values()) for (const day of byDay.keys()) days.add(day);
  }
  const listed = [...days].filter((d) => d >= window.from && d <= window.to).sort();
  const follows = (day: string) => ({
    gained: countOf("page_daily_follows", at("page_daily_follows", day)),
    lost: countOf("page_daily_unfollows_unique", at("page_daily_unfollows_unique", day)),
    total: countOf("page_follows", at("page_follows", day)),
    before: countOf("page_follows", at("page_follows", addDays(day, -1))),
  });
  const tracks = listed.every((day) => {
    const f = follows(day);
    if (f.gained === null || f.lost === null || f.total === null || f.before === null) return true;
    return f.gained - f.lost === f.total - f.before;
  });
  return listed.map((day) => {
    const f = follows(day);
    const net = f.total === null || f.before === null ? null : f.total - f.before;
    return {
      date: day,
      accountId: pageId,
      views: organicViews(at("page_media_view", day, views)),
      videoViews: countOf("page_video_views_organic", at("page_video_views_organic", day)),
      reactions: totalOf(
        "page_actions_post_reactions_total",
        at("page_actions_post_reactions_total", day),
      ),
      postEngagements: countOf("page_post_engagements", at("page_post_engagements", day)),
      followersGained: tracks ? f.gained : null,
      followersLost: tracks ? f.lost : null,
      followersNetChange: tracks ? null : net,
      posts: posts.get(day) ?? [],
    };
  });
}

/** The Page's follower total at the end of each day of a window. */
export async function followerTotals(
  ctx: CallContext,
  guard: UsageGuard,
  pageId: string,
  window: { from: string; to: string },
  name: string | null,
): Promise<FollowersRow[]> {
  const series = await readSeries(ctx, guard, pageId, window, {
    metric: "page_follows",
    period: "day",
  });
  return [...(series.get("page_follows") ?? [])]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, value]) => ({
      date: day,
      accountId: pageId,
      name,
      followers: countOf("page_follows", value),
    }));
}

/** People reached (`page_total_media_view_unique`) over one period, for every day of a window. */
export async function reachOver(
  ctx: CallContext,
  guard: UsageGuard,
  pageId: string,
  window: { from: string; to: string },
  period: "day" | "week" | "days_28",
): Promise<ReachRow[]> {
  const series = await readSeries(ctx, guard, pageId, window, {
    metric: "page_total_media_view_unique",
    period,
  });
  return [...(series.get("page_total_media_view_unique") ?? [])]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([day, value]) => {
      const reach = countOf("page_total_media_view_unique", value);
      return reach === null ? [] : [{ date: day, accountId: pageId, reach }];
    });
}

const attachment = z.object({
  media_type: z.string().optional(),
  type: z.string().optional(),
  url: z.string().optional(),
});
const publishedPost = z.object({
  id: z.string().min(1),
  message: z.string().optional(),
  created_time: z.string(),
  attachments: z.object({ data: z.array(attachment) }).optional(),
});

/** A post's format from its first attachment: a reel, carousel, video, image or link, or a status. */
export function postFormat(a: z.infer<typeof attachment> | undefined): PostRow["format"] {
  if (!a) return "status";
  const type = (a.type ?? "").toLowerCase();
  const media = (a.media_type ?? "").toLowerCase();
  if (/\/reels?\//.test(a.url ?? "")) return "reel";
  if (media === "album" || type.includes("album")) return "carousel";
  if (media === "video" || type.startsWith("video")) return "video";
  if (media === "photo" || type === "photo") return "image";
  if (media === "link" || type === "share") return "link";
  return "status";
}

/** The Page's posts published over a window, by the Pacific day each was published on. */
export async function postsByDay(
  ctx: CallContext,
  guard: UsageGuard,
  pageId: string,
  window: { from: string; to: string },
): Promise<Map<string, PostRow[]>> {
  const items = await organicPages(ctx, guard, `${pageId}/published_posts`, {
    fields: "id,message,created_time,attachments{media_type,type,url}",
    since: String(dayStart(window.from, PAGE_TZ)),
    until: String(dayStart(addDays(window.to, 1), PAGE_TZ)),
    limit: "100",
  });
  const out = new Map<string, PostRow[]>();
  for (const item of items) {
    const p = publishedPost.parse(item);
    const publishedAt = isoInstant(p.created_time);
    const day = dayIn(publishedAt, PAGE_TZ);
    if (day < window.from || day > window.to) continue;
    const list = out.get(day) ?? [];
    list.push({
      id: p.id,
      text: postText(p.message),
      publishedAt,
      format: postFormat(p.attachments?.data[0]),
    });
    out.set(day, list);
  }
  return out;
}
