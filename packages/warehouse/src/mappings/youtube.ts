// YouTube streams into the organic social tables (ADR 0022). Field names follow the connector's
// rows, which follow YouTube Analytics. Days are Pacific, the connection's zone. YouTube reports no
// impressions or clicks through its Query API, and no paid or net follower change, so those columns
// are null: no data, not 0. Subscribers are its followers.
import {
  socialAccountDaily,
  socialAccounts,
  socialAccountSnapshot,
  socialPostDaily,
  socialPosts,
  socialTrafficDaily,
} from "@backcast/db";
import { z } from "zod";
import { refoldSocialPosts, snapshotVideos } from "../social.ts";
import { defineWhMapping, type MapContext } from "../wh.ts";

const count = z.int().nonnegative();
const channelId = z.string().regex(/^UC[\w-]{22}$/);
const OTHER = "(other)";

/** channel_daily: the channel's totals for a Pacific day, keyed [channelId]. */
export const channelDaily = z.object({
  date: z.iso.date(),
  channelId,
  views: count,
  watchMinutes: z.string().regex(/^\d+(\.\d+)?$/),
  likes: count,
  comments: count,
  shares: count,
  subscribersGained: count,
  subscribersLost: count,
});

/**
 * video_daily: one of the day's top videos, or the folded `(other)` row with the rest of the
 * channel's day, which may be negative. Keyed [channelId, videoId].
 */
export const videoDaily = z
  .object({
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
    format: z.enum(["video", "short", "live"]).nullable(),
    durationSeconds: z.int().nonnegative().nullable(),
  })
  .refine((r) => r.folded === (r.videoId === OTHER), {
    message: "only (other) is folded",
    path: ["folded"],
  })
  .refine(
    (r) =>
      r.folded ||
      [r.views, r.likes, r.comments, r.shares, r.subscribersGained, r.subscribersLost].every(
        (n) => n >= 0,
      ),
    { message: "a listed video's counts can't be negative", path: ["views"] },
  )
  .refine((r) => r.folded || !r.watchMinutes.startsWith("-"), {
    message: "a listed video's watch time can't be negative",
    path: ["watchMinutes"],
  });

/**
 * traffic_daily: a day's views and watch time from one traffic source (YouTube's, lowercased), of
 * one content type, keyed [channelId, trafficSource, contentType]. Every source and type is
 * listed, so a day adds up to the channel's.
 */
export const trafficDaily = z.object({
  date: z.iso.date(),
  channelId,
  trafficSource: z.string().regex(/^[a-z][a-z0-9_]{0,60}$/),
  contentType: z.string().regex(/^[a-z][a-z_]{0,30}$/),
  views: count,
  watchMinutes: z.string().regex(/^\d+(\.\d+)?$/),
});

/** channel_snapshot: the channel's subscriber and public video counts on the day read. */
export const channelSnapshot = z.object({
  date: z.iso.date(),
  channelId,
  name: z.string().nullable(),
  handle: z.string().nullable(),
  subscribers: count.nullable(),
  videos: count.nullable(),
});

type Measures = Pick<
  z.infer<typeof channelDaily>,
  | "views"
  | "watchMinutes"
  | "likes"
  | "comments"
  | "shares"
  | "subscribersGained"
  | "subscribersLost"
>;

function measuresOf(row: Measures, ctx: MapContext) {
  return {
    workspaceId: ctx.workspaceId,
    connectionId: ctx.connectionId,
    sourceTz: ctx.sourceTz,
    impressions: null,
    videoViews: row.views,
    watchMinutes: row.watchMinutes,
    clicks: null,
    likes: row.likes,
    comments: row.comments,
    shares: row.shares,
    followersGained: row.subscribersGained,
    followersLost: row.subscribersLost,
    runId: ctx.runId,
  };
}

export const youtubeChannelDaily = defineWhMapping({
  provider: "youtube",
  stream: "channel_daily",
  table: socialAccountDaily,
  payload: channelDaily,
  map: (row, ctx) => [
    {
      ...measuresOf(row, ctx),
      date: row.date,
      accountId: row.channelId,
      followersGainedPaid: null,
      followersNetChange: null,
    },
  ],
  // The video stream re-reads only a week: older days' (other) follow the restated totals.
  afterLoad: refoldSocialPosts,
});

export const youtubeVideoDaily = defineWhMapping({
  provider: "youtube",
  stream: "video_daily",
  table: socialPostDaily,
  payload: videoDaily,
  // Each video's running totals at its snapshot ages (ADR 0052), from the days just loaded.
  afterLoad: snapshotVideos,
  map: (row, ctx) => [
    {
      ...measuresOf(row, ctx),
      date: row.date,
      accountId: row.channelId,
      postId: row.videoId,
      folded: row.folded,
    },
  ],
  dimension: {
    table: socialPosts,
    key: [socialPosts.workspaceId, socialPosts.connectionId, socialPosts.postId],
    map: (row, ctx) =>
      row.folded
        ? []
        : [
            {
              workspaceId: ctx.workspaceId,
              connectionId: ctx.connectionId,
              postId: row.videoId,
              accountId: row.channelId,
              title: row.title,
              publishedAt: row.publishedAt,
              format: row.format,
              durationSeconds: row.durationSeconds,
            },
          ],
  },
});

export const youtubeTrafficDaily = defineWhMapping({
  provider: "youtube",
  stream: "traffic_daily",
  table: socialTrafficDaily,
  payload: trafficDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      accountId: row.channelId,
      trafficSource: row.trafficSource,
      contentType: row.contentType,
      sourceTz: ctx.sourceTz,
      videoViews: row.views,
      watchMinutes: row.watchMinutes,
      runId: ctx.runId,
    },
  ],
});

export const youtubeChannelSnapshot = defineWhMapping({
  provider: "youtube",
  stream: "channel_snapshot",
  table: socialAccountSnapshot,
  payload: channelSnapshot,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      accountId: row.channelId,
      sourceTz: ctx.sourceTz,
      followers: row.subscribers,
      posts: row.videos,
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
        accountId: row.channelId,
        name: row.name,
        handle: row.handle,
      },
    ],
  },
});
