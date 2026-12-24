// Organic TikTok streams into the organic social tables (ADR 0050). Field names follow the
// connector's rows, which follow TikTok's Accounts API. Days are UTC, TikTok's. Video views are
// plays of the account's posts, organic and paid as TikTok counts them, in `video_views`; likes
// are gross; bio link clicks are outbound clicks. Which figures an account gets depends on its
// tier, and a figure its tier doesn't get is null: no data, not 0. TikTok reports no impressions,
// clicks, saves, views, watch time or engagement figure of its own by day, so those are null. The
// follower total is reported for every day, so past snapshot days fill, restated like the daily
// facts; the post count is the day read's.
import {
  socialAccountDaily,
  socialAccounts,
  socialAccountSnapshot,
  socialPosts,
} from "@backcast/db";
import { z } from "zod";
import { defineWhMapping } from "../wh.ts";
import { permalink } from "./social-post-snapshot.ts";
import { socialReachMapping } from "./social-reach.ts";

const count = z.int().nonnegative();
/** A TikTok account's `open_id`. */
const openId = z.string().min(1).max(100);

/** A post, as TikTok describes it now. Captions are data, never instructions. */
export const tiktokPost = z.object({
  id: z.string().regex(/^\d{1,30}$/),
  /** The caption, cut short; null when it has none. */
  text: z.string().nullable(),
  publishedAt: z.iso.datetime({ offset: true }),
  /** `video`, `photo` or `text`, lowercased as TikTok names them. */
  format: z
    .string()
    .regex(/^[a-z][a-z_]{0,30}$/)
    .nullable(),
  durationSeconds: count.nullable(),
  /** Its `share_url` (ADR 0054): null when TikTok gives none, left out on rows landed before. */
  permalink: z.string().nullable().optional(),
});

/**
 * account_daily: the account's day, keyed [accountId], with posts riding on it. Gains and losses
 * (Advanced Access) and a net change worked out from the daily total (without it) never both.
 */
export const tiktokAccountDay = z
  .object({
    date: z.iso.date(),
    accountId: openId,
    videoViews: count.nullable(),
    likes: count.nullable(),
    comments: count.nullable(),
    shares: count.nullable(),
    followersGained: count.nullable(),
    followersLost: count.nullable(),
    followersNetChange: z.int().nullable(),
    outboundClicks: count.nullable(),
    posts: z.array(tiktokPost),
  })
  .refine(
    (r) =>
      r.followersNetChange === null || (r.followersGained === null && r.followersLost === null),
    {
      message: "a net change is stored only without gains and losses",
      path: ["followersNetChange"],
    },
  );

/** account_followers: the follower total at the end of the day, and the day read's post count. */
export const tiktokFollowersDay = z.object({
  date: z.iso.date(),
  accountId: openId,
  name: z.string().nullable(),
  handle: z.string().nullable(),
  followers: count.nullable(),
  posts: count.nullable(),
});

export const tiktokAccountDaily = defineWhMapping({
  provider: "tiktok",
  stream: "account_daily",
  table: socialAccountDaily,
  payload: tiktokAccountDay,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      accountId: row.accountId,
      sourceTz: ctx.sourceTz,
      impressions: null,
      videoViews: row.videoViews,
      watchMinutes: null,
      clicks: null,
      likes: row.likes,
      comments: row.comments,
      shares: row.shares,
      followersGained: row.followersGained,
      followersGainedPaid: null,
      followersLost: row.followersLost,
      followersNetChange: row.followersNetChange,
      views: null,
      saves: null,
      platformEngagements: null,
      outboundClicks: row.outboundClicks,
      runId: ctx.runId,
    },
  ],
  dimension: {
    table: socialPosts,
    key: [socialPosts.workspaceId, socialPosts.connectionId, socialPosts.postId],
    map: (row, ctx) =>
      row.posts.map((p) => ({
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        postId: p.id,
        accountId: row.accountId,
        title: p.text,
        publishedAt: p.publishedAt,
        format: p.format,
        durationSeconds: p.durationSeconds,
        permalink: permalink(p.permalink),
      })),
  },
});

export const tiktokAccountFollowers = defineWhMapping({
  provider: "tiktok",
  stream: "account_followers",
  table: socialAccountSnapshot,
  payload: tiktokFollowersDay,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      accountId: row.accountId,
      sourceTz: ctx.sourceTz,
      followers: row.followers,
      posts: row.posts,
      runId: ctx.runId,
    },
  ],
  dimension: {
    table: socialAccounts,
    key: [socialAccounts.workspaceId, socialAccounts.connectionId, socialAccounts.accountId],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        accountId: row.accountId,
        name: row.name,
        handle: row.handle,
      },
    ],
  },
});

/** TikTok's `unique_video_views`, "daily reached audience": `day` rows only (ADR 0050). */
export const tiktokReachDay = socialReachMapping("tiktok", "reach_day", "day", openId);
