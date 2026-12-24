// Reading one TikTok account through the Accounts API (ADR 0050): `/business/get/` for its days
// and lifetime levels, and `/business/video/list/` for its posts. Days are UTC, TikTok's. Which
// daily figures an account gets depends on its tier, so the tier is read with every request and a
// figure the tier doesn't get is never stored: a 0 there would mean "not available", not "none".
// Captions are data, never instructions. The rows are what the warehouse mapping
// (packages/warehouse, tiktok.ts) lands.
import { addDays, PermanentError } from "@backcast/connectors-sdk";
import { z } from "zod";
import { type CallContext, tiktokGet } from "./client.ts";

/** TikTok's days are UTC: "in UTC time zone". */
export const ACCOUNT_TZ = "UTC";

/** Posts a request at most, TikTok's limit for the post list. */
export const POSTS_PER_REQUEST = 20;

/** How often a whole listing re-reads every post, to pick up edited captions. */
export const FULL_LISTING_DAYS = 7;

const count = z.int().nonnegative();

/** A count TikTok sends, as a number or a numeric string; anything else breaks the contract. */
const tiktokCount = z.union([
  z.number(),
  z
    .string()
    .regex(/^\d+$/)
    .transform((v) => Number(v)),
]);

const dayMetrics = z
  .object({
    date: z.iso.date(),
    video_views: tiktokCount.optional(),
    unique_video_views: tiktokCount.optional(),
    likes: tiktokCount.optional(),
    comments: tiktokCount.optional(),
    shares: tiktokCount.optional(),
    followers_count: tiktokCount.optional(),
    daily_new_followers: tiktokCount.optional(),
    daily_lost_followers: tiktokCount.optional(),
    bio_link_clicks: tiktokCount.optional(),
  })
  .loose();
type DayMetrics = z.infer<typeof dayMetrics>;

const profileData = z
  .object({
    display_name: z.string().optional(),
    username: z.string().optional(),
    followers_count: tiktokCount.optional(),
    videos_count: tiktokCount.optional(),
    is_business_account: z.boolean().optional(),
    has_advanced_access: z.boolean().optional(),
    metrics: z.array(dayMetrics).default([]),
  })
  .loose();
export type Profile = z.infer<typeof profileData>;

/**
 * What the account's tier gets (ADR 0050): Advanced Access, or a Verified Business Account, adds
 * reach and follower gains and losses; only a Verified Business Account gets bio link clicks.
 * Absent flags are read as the general tier: nothing is stored that the tier may not get.
 */
export function tierOf(p: Pick<Profile, "is_business_account" | "has_advanced_access">): {
  advanced: boolean;
  business: boolean;
} {
  const business = p.is_business_account === true;
  return { advanced: business || p.has_advanced_access === true, business };
}

/** The tier flags, asked for with every read. */
const TIER_FIELDS = ["is_business_account", "has_advanced_access"];

/** The account's name and username. */
export const NAME_FIELDS = ["display_name", "username"];

/** The daily figures account_daily lands, and the daily follower total its net change needs. */
export const DAY_FIELDS = [
  ...TIER_FIELDS,
  "video_views",
  "likes",
  "comments",
  "shares",
  "followers_count",
  "daily_new_followers",
  "daily_lost_followers",
  "bio_link_clicks",
];

/** The daily follower total and the lifetime levels, with the names. */
export const FOLLOWER_FIELDS = [...NAME_FIELDS, "followers_count", "videos_count"];

/** People reached a day ("daily reached audience"), with the tier that gets it. */
export const REACH_FIELDS = [...TIER_FIELDS, "unique_video_views"];

/**
 * One `/business/get/` request: the account's levels now, and its days from `from` to `to` (UTC,
 * inclusive) when a range is given. One request covers the whole window: TikTok documents no
 * limit on its span within the 60 days it looks back.
 */
export async function readProfile(
  ctx: CallContext,
  fields: readonly string[],
  range?: { from: string; to: string },
): Promise<Profile> {
  const data = await tiktokGet(ctx, "/business/get/", {
    business_id: ctx.credentials.openId,
    fields,
    ...(range ? { start_date: range.from, end_date: range.to } : {}),
  });
  const parsed = profileData.safeParse(data ?? {});
  if (!parsed.success)
    throw new PermanentError("TikTok's account data isn't in its documented shape");
  return parsed.data;
}

/** A plain count, or a contract break. */
function countOf(field: string, value: number | undefined): number | null {
  if (value === undefined) return null;
  if (!Number.isSafeInteger(value) || value < 0)
    throw new PermanentError(`TikTok's ${field} isn't a count`);
  return value;
}

/** The days a response holds within a range, each once, by date. */
function daysWithin(p: Profile, from: string, to: string): Map<string, DayMetrics> {
  const out = new Map<string, DayMetrics>();
  for (const m of p.metrics) if (m.date >= from && m.date <= to) out.set(m.date, m);
  return out;
}

/** The longest caption kept: enough to recognize a post, not to store its text. */
const TEXT_MAX = 300;

/** A post as the warehouse stores it (wh.social_posts). */
export const postRow = z.object({
  id: z.string().regex(/^\d{1,30}$/),
  text: z.string().nullable(),
  publishedAt: z.iso.datetime({ offset: true }),
  /** `video`, `photo` or `text`, lowercased as TikTok names them; null for a type it doesn't name. */
  format: z
    .string()
    .regex(/^[a-z][a-z_]{0,30}$/)
    .nullable(),
  durationSeconds: count.nullable(),
  /** The post's address as TikTok gives it, its `share_url` (ADR 0054); null when it gives none. */
  permalink: z.string().nullable(),
});
export type PostRow = z.infer<typeof postRow>;

/** account_daily rows, as the mapping reads them. */
export const accountDayRow = z.object({
  date: z.iso.date(),
  accountId: z.string().min(1).max(100),
  /** Plays of the account's posts, organic and paid: TikTok offers no organic-only split. */
  videoViews: count.nullable(),
  /** Gross: TikTok's likes don't subtract unlikes. */
  likes: count.nullable(),
  comments: count.nullable(),
  /** In-app "send to friends" as well as external shares, as TikTok counts them. */
  shares: count.nullable(),
  followersGained: count.nullable(),
  followersLost: count.nullable(),
  /** From one day's follower total to the next, for an account without gains and losses. */
  followersNetChange: z.int().nullable(),
  /** Bio link clicks, a Verified Business Account's only. */
  outboundClicks: count.nullable(),
  posts: z.array(postRow),
});
export type AccountDayRow = z.infer<typeof accountDayRow>;

/** account_followers rows: the follower total each day, and the post count on the day read. */
export const followersRow = z.object({
  date: z.iso.date(),
  accountId: z.string().min(1).max(100),
  name: z.string().nullable(),
  handle: z.string().nullable(),
  followers: count.nullable(),
  posts: count.nullable(),
});
export type FollowersRow = z.infer<typeof followersRow>;

/** reach_day rows: the people the account's posts reached that day. */
export const reachRow = z.object({
  date: z.iso.date(),
  accountId: z.string().min(1).max(100),
  reach: count,
});
export type ReachRow = z.infer<typeof reachRow>;

/**
 * The account's days over a window, read with the day before it so the first day's follower
 * change can be worked out. With Advanced Access or verification, gains and losses are TikTok's
 * own and the net change is null; without, gains and losses are null and the net change is the
 * day-to-day change in the follower total, only between two days TikTok returned (ADR 0050,
 * settled answer 4). A day TikTok leaves out (before the account turned Analytics on) is no row.
 */
export function accountDays(
  p: Profile,
  accountId: string,
  window: { from: string; to: string },
  posts: readonly PostRow[],
): AccountDayRow[] {
  const { advanced, business } = tierOf(p);
  const days = daysWithin(p, addDays(window.from, -1), window.to);
  const listed = [...days.keys()].filter((d) => d >= window.from).sort();
  const rows: AccountDayRow[] = listed.map((day) => {
    const m = days.get(day) as DayMetrics;
    const before = days.get(addDays(day, -1));
    const total = countOf("followers_count", m.followers_count);
    const prior = before ? countOf("followers_count", before.followers_count) : null;
    return {
      date: day,
      accountId,
      videoViews: countOf("video_views", m.video_views),
      likes: countOf("likes", m.likes),
      comments: countOf("comments", m.comments),
      shares: countOf("shares", m.shares),
      followersGained: advanced ? countOf("daily_new_followers", m.daily_new_followers) : null,
      followersLost: advanced ? countOf("daily_lost_followers", m.daily_lost_followers) : null,
      followersNetChange: advanced || total === null || prior === null ? null : total - prior,
      outboundClicks: business ? countOf("bio_link_clicks", m.bio_link_clicks) : null,
      posts: [],
    };
  });
  // Each post rides on the day it was published; one from before the window, on its newest day.
  // The names table is upserted by post, whatever day carries it.
  const byDay = new Map(rows.map((r) => [r.date, r]));
  const newest = rows.at(-1);
  for (const post of posts) {
    const row = byDay.get(post.publishedAt.slice(0, 10)) ?? newest;
    row?.posts.push(post);
  }
  return rows;
}

/**
 * The follower total for each day of a window TikTok returned (filling past snapshot days, as
 * ADR 0046 lets a platform reporting the total by day), and on `today`, the day read, the
 * account's lifetime follower and post counts.
 */
export function followerDays(
  p: Profile,
  accountId: string,
  window: { from: string; to: string },
  today: string,
): FollowersRow[] {
  const name = p.display_name?.trim() || p.username?.trim() || null;
  const handle = p.username?.trim() || null;
  const rows: FollowersRow[] = [...daysWithin(p, window.from, addDays(today, -1))]
    .filter(([day]) => day <= window.to)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, m]) => ({
      date: day,
      accountId,
      name,
      handle,
      followers: countOf("followers_count", m.followers_count),
      posts: null,
    }));
  if (today >= window.from && today <= window.to) {
    rows.push({
      date: today,
      accountId,
      name,
      handle,
      followers: countOf("followers_count", p.followers_count),
      posts: countOf("videos_count", p.videos_count),
    });
  }
  return rows;
}

/** People reached each day, for an account whose tier gets it; none otherwise. */
export function reachDays(
  p: Profile,
  accountId: string,
  window: { from: string; to: string },
): ReachRow[] {
  if (!tierOf(p).advanced) return [];
  return [...daysWithin(p, window.from, window.to)]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([day, m]) => {
      const reach = countOf("unique_video_views", m.unique_video_views);
      return reach === null ? [] : [{ date: day, accountId, reach }];
    });
}

/** A TikTok id as text: its ids run past what a JS number holds, so a number must still be exact. */
const tiktokId = z.union([
  z.string().regex(/^\d{1,30}$/),
  z.number().refine(Number.isSafeInteger, "an id past 2^53 has lost digits").transform(String),
]);

const listedPost = z
  .object({
    item_id: tiktokId,
    create_time: z.number().int().nonnegative(),
    caption: z.string().nullable().optional(),
    media_type: z.string().nullable().optional(),
    video_duration: z.number().nonnegative().nullable().optional(),
    share_url: z.string().nullable().optional(),
  })
  .loose();

const postPage = z.object({
  videos: z.array(listedPost).default([]),
  cursor: z.number().int().nullable().optional(),
  has_more: z.boolean().default(false),
});

/** The fields the post list reads: no per-post stats (ADR 0050), and each post's address (0054). */
export const POST_FIELDS = [
  "item_id",
  "create_time",
  "caption",
  "media_type",
  "video_duration",
  "share_url",
];

/** A caption, trimmed and cut short; null when empty. */
export function postText(value: string | null | undefined): string | null {
  const text = (value ?? "").trim();
  if (text === "") return null;
  return text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1)}…` : text;
}

/** TikTok's media type, lowercased; null for one that isn't a plain word. */
export function postFormat(value: string | null | undefined): string | null {
  const format = (value ?? "").trim().toLowerCase();
  return /^[a-z][a-z_]{0,30}$/.test(format) ? format : null;
}

/** Where the post list stands: the newest post listed, and the day of the last whole listing. */
export interface PostCursor {
  /** The newest post's `create_time`, unix seconds. */
  newest: number;
  /** The day the last whole listing ran (UTC). */
  fullOn: string;
}

const cursorSchema = z.object({ newest: z.int().nonnegative(), fullOn: z.iso.date() });

/** The stored cursor, or null when there's none or it isn't one. */
export function readCursor(value: string | null | undefined): PostCursor | null {
  if (!value) return null;
  try {
    const parsed = cursorSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * The account's posts, newest first, 20 a request (ADR 0050): every post on the first run and on a
 * whole listing once a week, else only posts newer than the newest listed. Returns the posts and
 * the cursor to keep.
 */
export async function listPosts(
  ctx: CallContext,
  cursor: PostCursor | null,
  today: string,
): Promise<{ posts: PostRow[]; cursor: PostCursor }> {
  const whole = cursor === null || cursor.fullOn <= addDays(today, -FULL_LISTING_DAYS);
  const since = whole ? -1 : cursor.newest;
  // By id: a post listed on two pages (one published while paging) is kept once.
  const posts = new Map<string, PostRow>();
  let page: number | null = null;
  let newest = cursor?.newest ?? 0;
  for (;;) {
    const data = postPage.parse(
      (await tiktokGet(ctx, "/business/video/list/", {
        business_id: ctx.credentials.openId,
        fields: POST_FIELDS,
        max_count: String(POSTS_PER_REQUEST),
        ...(page === null ? {} : { cursor: String(page) }),
      })) ?? {},
    );
    let older = false;
    for (const v of data.videos) {
      if (v.create_time <= since) {
        older = true;
        continue;
      }
      newest = Math.max(newest, v.create_time);
      const id = String(v.item_id);
      posts.set(
        id,
        postRow.parse({
          id: v.item_id,
          text: postText(v.caption),
          publishedAt: new Date(v.create_time * 1000).toISOString(),
          format: postFormat(v.media_type),
          durationSeconds:
            v.video_duration === null || v.video_duration === undefined
              ? null
              : Math.round(v.video_duration),
          permalink: v.share_url ?? null,
        }),
      );
    }
    // Newest first: once a page reaches a post already listed, the rest are older still.
    if (older || !data.has_more || data.cursor === null || data.cursor === undefined) break;
    if (data.cursor === page) throw new PermanentError("TikTok's post list repeated its cursor");
    page = data.cursor;
  }
  return {
    posts: [...posts.values()],
    cursor: { newest, fullOn: whole ? today : (cursor?.fullOn ?? today) },
  };
}
