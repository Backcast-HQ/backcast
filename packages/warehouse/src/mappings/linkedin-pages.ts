// LinkedIn company page streams into the organic social tables (ADR 0022). Field names follow the
// connector's rows, which follow the Community Management API. Days are UTC, LinkedIn's. Its share
// statistics give impressions, post clicks, reactions (as likes), comments and shares; its follower
// statistics give the organic gain, which nets unfollows in, so it lands as the net change with
// gains null, and the paid gain apart (ADR 0022, amended at build). LinkedIn reports no views,
// video views, watch time, saves or losses by day, so those are null: no data, not 0. The follower
// total is exact, dated the day read. Post snapshots (ADR 0052) land through the shared mapping:
// impressions, unique impressions as reach, clicks, reactions as likes, comments and reposts.
import {
  socialAccountDaily,
  socialAccounts,
  socialAccountSnapshot,
  socialPosts,
} from "@backcast/db";
import { z } from "zod";
import { defineWhMapping } from "../wh.ts";
import { postSnapshotMapping } from "./social-post-snapshot.ts";

const count = z.int().nonnegative();
const organizationId = z.string().regex(/^\d{1,20}$/);

/** A post published on the day, as LinkedIn describes it now. Text is data, never instructions. */
export const linkedinPost = z.object({
  /** The post's URN, which its statistics are asked by. */
  id: z.string().regex(/^urn:li:(share|ugcPost):\d{1,30}$/),
  /** The post's commentary as people read it, cut short; null when it has none. */
  text: z.string().nullable(),
  publishedAt: z.iso.datetime({ offset: true }),
  format: z.enum(["image", "video", "document", "carousel", "link", "poll", "reshare", "status"]),
});

/** page_daily: the page's UTC day, keyed [accountId], with the posts published on it. */
export const linkedinPageDay = z.object({
  date: z.iso.date(),
  accountId: organizationId,
  impressions: count,
  clicks: count,
  likes: count,
  comments: count,
  shares: count,
  /** LinkedIn's organic follower gain: net of unfollows, so it may be negative. */
  followersNetChange: z.int(),
  followersGainedPaid: count,
  posts: z.array(linkedinPost),
});

/** page_followers: the page's follower total on the day read, with its names. */
export const linkedinPageFollowersSnapshot = z.object({
  date: z.iso.date(),
  accountId: organizationId,
  name: z.string().nullable(),
  /** The page's vanity name, the end of its linkedin.com/company/ URL. */
  handle: z.string().nullable(),
  followers: count,
});

export const linkedinPageDaily = defineWhMapping({
  provider: "linkedin-pages",
  stream: "page_daily",
  table: socialAccountDaily,
  payload: linkedinPageDay,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      accountId: row.accountId,
      sourceTz: ctx.sourceTz,
      impressions: row.impressions,
      videoViews: null,
      watchMinutes: null,
      clicks: row.clicks,
      likes: row.likes,
      comments: row.comments,
      shares: row.shares,
      followersGained: null,
      followersGainedPaid: row.followersGainedPaid,
      followersLost: null,
      followersNetChange: row.followersNetChange,
      views: null,
      saves: null,
      platformEngagements: null,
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

export const linkedinPageFollowers = defineWhMapping({
  provider: "linkedin-pages",
  stream: "page_followers",
  table: socialAccountSnapshot,
  payload: linkedinPageFollowersSnapshot,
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

/** post_snapshots: each post's lifetime counters as read on the day (ADR 0052). */
export const linkedinPostSnapshots = postSnapshotMapping("linkedin-pages");
