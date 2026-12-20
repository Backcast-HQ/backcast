// Organic Pinterest streams into the organic social tables (ADR 0050). Field names follow the
// connector's rows, which follow Pinterest's account analytics, organic only. Days are UTC,
// Pinterest's. Impressions (times Pins were on screen) land in `impressions`, Pin clicks (a Pin
// opened in close-up) in `clicks`, outbound clicks apart from them, saves, and Pinterest's own
// engagement figure in `platform_engagements`; video views where the account gives them by day.
// Pinterest reports no likes, comments, shares, follower gains or losses, views or watch time at
// the account level, so those are null: no data, not 0. The follower total is as it stands, dated
// the day read; `posts` is null, as Pinterest's Pin count counts saved Pins too.
import { socialAccountDaily, socialAccounts, socialAccountSnapshot } from "@backcast/db";
import { z } from "zod";
import { defineWhMapping } from "../wh.ts";

const count = z.int().nonnegative();
const profileId = z.string().regex(/^\d{1,30}$/);

/** profile_daily: the profile's organic UTC day, keyed [accountId]. */
export const pinterestProfileDay = z.object({
  date: z.iso.date(),
  accountId: profileId,
  impressions: count.nullable(),
  pinClicks: count.nullable(),
  outboundClicks: count.nullable(),
  saves: count.nullable(),
  engagements: count.nullable(),
  videoViews: count.nullable(),
});

/** profile_followers: the follower total on the day read, with the profile's names. */
export const pinterestFollowersDay = z.object({
  date: z.iso.date(),
  accountId: profileId,
  name: z.string().nullable(),
  handle: z.string().nullable(),
  followers: count.nullable(),
});

export const pinterestProfileDaily = defineWhMapping({
  provider: "pinterest",
  stream: "profile_daily",
  table: socialAccountDaily,
  payload: pinterestProfileDay,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      accountId: row.accountId,
      sourceTz: ctx.sourceTz,
      impressions: row.impressions,
      videoViews: row.videoViews,
      watchMinutes: null,
      clicks: row.pinClicks,
      likes: null,
      comments: null,
      shares: null,
      followersGained: null,
      followersGainedPaid: null,
      followersLost: null,
      followersNetChange: null,
      views: null,
      saves: row.saves,
      platformEngagements: row.engagements,
      outboundClicks: row.outboundClicks,
      runId: ctx.runId,
    },
  ],
});

export const pinterestProfileFollowers = defineWhMapping({
  provider: "pinterest",
  stream: "profile_followers",
  table: socialAccountSnapshot,
  payload: pinterestFollowersDay,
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
        handle: row.handle,
      },
    ],
  },
});
