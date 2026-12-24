// Reading an Instagram professional account's insights (ADR 0046) through `/{ig-user-id}/insights`
// on graph.facebook.com. Most daily metrics come only as `metric_type=total_value`, one figure for
// the whole `since` to `until` range, so a day is one request; reach comes as a daily series, and
// over each Monday-to-Sunday week and calendar month as one deduplicated figure. Days are Pacific
// (provisional, ADR 0046). The rows are what the warehouse mapping (packages/warehouse,
// instagram.ts) lands.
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
} from "@backcast/connector-facebook-pages";
import type { CallContext, UsageGuard } from "@backcast/connector-meta-ads";
import { addDays, dayIn, PermanentError } from "@backcast/connectors-sdk";
import { z } from "zod";

/** Instagram's days, as its insights count them: Pacific, like a Page's (to be confirmed). */
export const INSTAGRAM_TZ = PAGE_TZ;

/** A reach series asks for at most 30 days at a time. */
export const REACH_SPAN_DAYS = 30;

const count = z.int().nonnegative();

/**
 * A post as the warehouse stores it, with the address Meta gives for it (ADR 0054): the media's
 * `permalink`, or null when Meta leaves it out (as it does for media flagged for copyright).
 */
export const mediaRow = postRow.extend({ permalink: z.string().nullable() });
export type MediaRow = z.infer<typeof mediaRow>;

/** account_daily rows, as the mapping reads them. */
export const dayRow = z.object({
  date: z.iso.date(),
  accountId: z.string(),
  views: count.nullable(),
  likes: count.nullable(),
  comments: count.nullable(),
  shares: count.nullable(),
  saves: count.nullable(),
  totalInteractions: count.nullable(),
  followersGained: count.nullable(),
  followersLost: count.nullable(),
  media: z.array(mediaRow),
});
export type DayRow = z.infer<typeof dayRow>;

/** reach_* rows: the people the account reached over the period ending `date`. */
export const reachRow = z.object({ date: z.iso.date(), accountId: z.string(), reach: count });
export type ReachRow = z.infer<typeof reachRow>;

const breakdown = z.object({
  dimension_keys: z.array(z.string()).optional(),
  results: z.array(z.object({ dimension_values: z.array(z.string()), value: z.number() })),
});
const totalsResponse = z.object({
  data: z.array(
    z.object({
      name: z.string(),
      total_value: z
        .object({ value: z.number().optional(), breakdowns: z.array(breakdown).optional() })
        .optional(),
    }),
  ),
});
const seriesResponse = z.object({
  data: z.array(
    z.object({
      name: z.string(),
      values: z.array(z.object({ value: z.number().optional(), end_time: z.string() })),
    }),
  ),
});

function asCount(metric: string, value: number | undefined): number | null {
  if (value === undefined) return null;
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new PermanentError(`Instagram's ${metric} isn't a count`);
  }
  return value;
}

/** Meta's `since` and `until` for the days `from` to `to`, as unix seconds, Pacific. */
function range(from: string, to: string): { since: string; until: string } {
  return {
    since: String(dayStart(from, INSTAGRAM_TZ)),
    until: String(dayStart(addDays(to, 1), INSTAGRAM_TZ)),
  };
}

/** One `total_value` read of some metrics over `from` to `to`, by metric. */
async function totals(
  ctx: CallContext,
  guard: UsageGuard,
  accountId: string,
  span: { from: string; to: string },
  params: { metric: string; breakdown?: string },
): Promise<z.infer<typeof totalsResponse>["data"]> {
  const body = totalsResponse.parse(
    await organicGraph(ctx, guard, `${accountId}/insights`, {
      ...params,
      metric_type: "total_value",
      period: "day",
      ...range(span.from, span.to),
    }),
  );
  return body.data;
}

const DAY_METRICS = ["views", "likes", "comments", "shares", "saves", "total_interactions"];

/**
 * One day of the account: each count over that day, and its follows and unfollows by
 * `follow_type` (FOLLOWER is a follow, NON_FOLLOWER an unfollow). Under 100 followers Meta gives
 * no follows, which are then null. A day Meta reports nothing for has no row.
 */
export async function accountDay(
  ctx: CallContext,
  guard: UsageGuard,
  accountId: string,
  day: string,
  media: readonly MediaRow[],
): Promise<DayRow | null> {
  const counts = await totals(
    ctx,
    guard,
    accountId,
    { from: day, to: day },
    {
      metric: DAY_METRICS.join(","),
    },
  );
  if (counts.length === 0) return null;
  const of = (name: string) =>
    asCount(name, counts.find((m) => m.name === name)?.total_value?.value);
  const follows = await totals(
    ctx,
    guard,
    accountId,
    { from: day, to: day },
    {
      metric: "follows_and_unfollows",
      breakdown: "follow_type",
    },
  );
  const results = follows[0]?.total_value?.breakdowns?.[0]?.results;
  const byType = (type: string) =>
    results === undefined
      ? null
      : (asCount(
          "follows_and_unfollows",
          results.find((r) => r.dimension_values[0]?.toUpperCase() === type)?.value,
        ) ?? 0);
  return {
    date: day,
    accountId,
    views: of("views"),
    likes: of("likes"),
    comments: of("comments"),
    shares: of("shares"),
    saves: of("saves"),
    totalInteractions: of("total_interactions"),
    followersGained: byType("FOLLOWER"),
    followersLost: byType("NON_FOLLOWER"),
    media: [...media],
  };
}

/** The account's daily reach over a window, as Meta's daily series, 30 days a request. */
export async function dailyReach(
  ctx: CallContext,
  guard: UsageGuard,
  accountId: string,
  window: { from: string; to: string },
): Promise<ReachRow[]> {
  const out = new Map<string, number>();
  for (const span of spans(window.from, window.to, REACH_SPAN_DAYS)) {
    const body = seriesResponse.parse(
      await organicGraph(ctx, guard, `${accountId}/insights`, {
        metric: "reach",
        period: "day",
        ...range(span.from, span.to),
      }),
    );
    for (const v of body.data.find((m) => m.name === "reach")?.values ?? []) {
      const day = dayEndingAt(v.end_time, INSTAGRAM_TZ);
      const reach = asCount("reach", v.value);
      if (day < span.from || day > span.to || reach === null) continue;
      out.set(day, reach);
    }
  }
  return [...out]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, reach]) => ({ date, accountId, reach }));
}

/**
 * Deduplicated reach over each whole period ending inside the window (ADR 0046, settled answer
 * 2): a Monday-to-Sunday week dated on its Sunday, or a calendar month on its last day. The
 * period may start before the window; only whole periods are read.
 */
export async function periodReach(
  ctx: CallContext,
  guard: UsageGuard,
  accountId: string,
  window: { from: string; to: string },
  period: "week" | "month",
): Promise<ReachRow[]> {
  const rows: ReachRow[] = [];
  for (let end = window.from; end <= window.to; end = addDays(end, 1)) {
    const next = addDays(end, 1);
    const closes =
      period === "week"
        ? new Date(`${end}T00:00:00Z`).getUTCDay() === 0
        : next.slice(8, 10) === "01";
    if (!closes) continue;
    const start = period === "week" ? addDays(end, -6) : `${end.slice(0, 7)}-01`;
    const [reach] = await totals(
      ctx,
      guard,
      accountId,
      { from: start, to: end },
      {
        metric: "reach",
      },
    );
    const value = asCount("reach", reach?.total_value?.value);
    if (value !== null) rows.push({ date: end, accountId, reach: value });
  }
  return rows;
}

const mediaItem = z.object({
  id: z.string().min(1),
  caption: z.string().optional(),
  timestamp: z.string(),
  media_type: z.string().optional(),
  media_product_type: z.string().optional(),
  permalink: z.string().optional(),
});

/** A media item's format; null for a story, which isn't kept (ADR 0046). */
export function mediaFormat(m: {
  media_type?: string | undefined;
  media_product_type?: string | undefined;
}): PostRow["format"] | null {
  const product = (m.media_product_type ?? "").toUpperCase();
  const type = (m.media_type ?? "").toUpperCase();
  if (product === "STORY") return null;
  if (product === "REELS") return "reel";
  if (type === "CAROUSEL_ALBUM") return "carousel";
  if (type === "VIDEO") return "video";
  return "image";
}

/** The account's posts, carousels and reels published over a window, by Pacific day. */
export async function mediaByDay(
  ctx: CallContext,
  guard: UsageGuard,
  accountId: string,
  window: { from: string; to: string },
): Promise<Map<string, MediaRow[]>> {
  const items = await organicPages(ctx, guard, `${accountId}/media`, {
    fields: "id,caption,timestamp,media_type,media_product_type,permalink",
    ...range(window.from, window.to),
    limit: "100",
  });
  const out = new Map<string, MediaRow[]>();
  for (const item of items) {
    const m = mediaItem.parse(item);
    const format = mediaFormat(m);
    if (format === null) continue;
    const publishedAt = isoInstant(m.timestamp);
    const day = dayIn(publishedAt, INSTAGRAM_TZ);
    if (day < window.from || day > window.to) continue;
    out.set(day, [
      ...(out.get(day) ?? []),
      { id: m.id, text: postText(m.caption), publishedAt, format, permalink: m.permalink ?? null },
    ]);
  }
  return out;
}
