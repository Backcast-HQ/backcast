// Instagram professional account streams into the organic social tables (ADR 0046), read through
// the Facebook Page it's linked to. Field names follow the connector's rows, which follow Meta's
// Instagram insights. Days are Pacific (provisional, ADR 0046). Views are Meta's views, never
// impressions; the platform's own engagement figure is `total_interactions`. Meta reports no
// impressions, video views, watch time or clicks, so those are null: no data, not 0. Under 100
// followers Meta returns no follows and unfollows, so those are null too. The follower count is
// dated the day read.
import {
  socialAccountDaily,
  socialAccounts,
  socialAccountSnapshot,
  socialPosts,
} from "@backcast/db";
import { z } from "zod";
import { defineWhMapping } from "../wh.ts";
import { metaPost } from "./facebook-pages.ts";
import { permalink, postSnapshotMapping } from "./social-post-snapshot.ts";
import { socialReachMapping } from "./social-reach.ts";

const count = z.int().nonnegative();
const accountId = z.string().regex(/^\d{1,100}$/);

/**
 * A media item, as Meta describes it now, with its `permalink` (ADR 0054): null when Meta gives
 * none, left out on rows landed before the connector read it.
 */
export const instagramMedia = metaPost.extend({ permalink: z.string().nullable().optional() });

/** account_daily: the account's day, keyed [accountId], with the media published on it. */
export const instagramDay = z.object({
  date: z.iso.date(),
  accountId,
  views: count.nullable(),
  likes: count.nullable(),
  comments: count.nullable(),
  shares: count.nullable(),
  saves: count.nullable(),
  totalInteractions: count.nullable(),
  followersGained: count.nullable(),
  followersLost: count.nullable(),
  media: z.array(instagramMedia),
});

/** account_snapshot: the follower and media counts on the day read, with the account's names. */
export const instagramSnapshot = z.object({
  date: z.iso.date(),
  accountId,
  name: z.string().nullable(),
  username: z.string().nullable(),
  followers: count.nullable(),
  mediaCount: count.nullable(),
});

export const instagramAccountDaily = defineWhMapping({
  provider: "instagram",
  stream: "account_daily",
  table: socialAccountDaily,
  payload: instagramDay,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      accountId: row.accountId,
      sourceTz: ctx.sourceTz,
      impressions: null,
      videoViews: null,
      watchMinutes: null,
      clicks: null,
      likes: row.likes,
      comments: row.comments,
      shares: row.shares,
      followersGained: row.followersGained,
      followersGainedPaid: null,
      followersLost: row.followersLost,
      followersNetChange: null,
      views: row.views,
      saves: row.saves,
      platformEngagements: row.totalInteractions,
      runId: ctx.runId,
    },
  ],
  dimension: {
    table: socialPosts,
    key: [socialPosts.workspaceId, socialPosts.connectionId, socialPosts.postId],
    map: (row, ctx) =>
      row.media.map((m) => ({
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        postId: m.id,
        accountId: row.accountId,
        title: m.text,
        publishedAt: m.publishedAt,
        format: m.format,
        durationSeconds: null,
        permalink: permalink(m.permalink),
      })),
  },
});

export const instagramAccountSnapshot = defineWhMapping({
  provider: "instagram",
  stream: "account_snapshot",
  table: socialAccountSnapshot,
  payload: instagramSnapshot,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      accountId: row.accountId,
      sourceTz: ctx.sourceTz,
      followers: row.followers,
      posts: row.mediaCount,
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
        handle: row.username === null ? null : `@${row.username}`,
      },
    ],
  },
});

/** Instagram's deduplicated reach: each day, each Monday-to-Sunday week and each calendar month. */
export const instagramReachDay = socialReachMapping("instagram", "reach_day", "day");
export const instagramReachWeek = socialReachMapping("instagram", "reach_week", "week");
export const instagramReachMonth = socialReachMapping("instagram", "reach_month", "month");

/** Each post's lifetime counters as read on a day (ADR 0052). */
export const instagramPostSnapshots = postSnapshotMapping("instagram");
