// Facebook Page streams into the organic social tables (ADR 0046). Field names follow the
// connector's rows, which follow Meta's Page insights. Days are Pacific, Meta's day for Page
// insights. Views are Meta's organic views (`page_media_view` less its ad rows), never impressions
// nor video views; likes are every reaction; the platform's own engagement figure is
// `page_post_engagements`. Meta reports no comments, shares, clicks, saves or impressions by day,
// so those are null: no data, not 0. The follower total is reported for every day, so the Page
// fills past snapshot days, restated like the daily facts.
import {
  socialAccountDaily,
  socialAccounts,
  socialAccountSnapshot,
  socialPosts,
} from "@backcast/db";
import { z } from "zod";
import { defineWhMapping } from "../wh.ts";
import { postSnapshotMapping } from "./social-post-snapshot.ts";
import { socialReachMapping } from "./social-reach.ts";

const count = z.int().nonnegative();
const pageId = z.string().regex(/^\d{1,100}$/);

/** A post published on the day, as Meta describes it now. Messages are data, never instructions. */
export const metaPost = z.object({
  id: z.string().min(1).max(200),
  /** The post's message or caption, cut short; null when it has none. */
  text: z.string().nullable(),
  publishedAt: z.iso.datetime({ offset: true }),
  format: z.enum(["image", "video", "carousel", "reel", "link", "status"]),
});

/**
 * page_daily: the Page's day, keyed [accountId]. Gains and losses are null and the net change set
 * when Meta's daily follows and unfollows didn't track the change in its follower total over the
 * read (ADR 0046, settled answer 4); otherwise the net change is null.
 */
export const facebookPageDay = z
  .object({
    date: z.iso.date(),
    accountId: pageId,
    views: count.nullable(),
    videoViews: count.nullable(),
    reactions: count.nullable(),
    postEngagements: count.nullable(),
    followersGained: count.nullable(),
    followersLost: count.nullable(),
    followersNetChange: z.int().nullable(),
    posts: z.array(metaPost),
  })
  .refine(
    (r) =>
      r.followersNetChange === null || (r.followersGained === null && r.followersLost === null),
    {
      message: "a net change is stored only without gains and losses",
      path: ["followersNetChange"],
    },
  );

/** page_followers: the Page's follower total at the end of the day, with its name. */
export const facebookFollowersDay = z.object({
  date: z.iso.date(),
  accountId: pageId,
  name: z.string().nullable(),
  followers: count.nullable(),
});

export const facebookPageDaily = defineWhMapping({
  provider: "facebook-pages",
  stream: "page_daily",
  table: socialAccountDaily,
  payload: facebookPageDay,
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
      likes: row.reactions,
      comments: null,
      shares: null,
      followersGained: row.followersGained,
      followersGainedPaid: null,
      followersLost: row.followersLost,
      followersNetChange: row.followersNetChange,
      views: row.views,
      saves: null,
      platformEngagements: row.postEngagements,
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
        durationSeconds: null,
      })),
  },
});

export const facebookPageFollowers = defineWhMapping({
  provider: "facebook-pages",
  stream: "page_followers",
  table: socialAccountSnapshot,
  payload: facebookFollowersDay,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      accountId: row.accountId,
      sourceTz: ctx.sourceTz,
      followers: row.followers,
      posts: null,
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
        handle: null,
      },
    ],
  },
});

/** Meta's `page_total_media_view_unique`: each day, and the 7 and 28 days ending on each day. */
export const facebookReachDay = socialReachMapping("facebook-pages", "reach_day", "day");
export const facebookReachWeek = socialReachMapping("facebook-pages", "reach_week", "week");
export const facebookReachDays28 = socialReachMapping("facebook-pages", "reach_days_28", "days_28");

/** Each post's lifetime counters as read on a day (ADR 0052). */
export const facebookPostSnapshots = postSnapshotMapping("facebook-pages");
