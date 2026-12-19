// Post snapshots into wh.social_post_snapshot (ADR 0052): each row is one post's lifetime counters
// as read on a day, with its publish day and age then, in the platform's zone. A counter the
// platform doesn't report is null: no data, not 0. The post itself, as described when read, is
// upserted into wh.social_posts, so a post the day stream hasn't listed is still named. YouTube's
// snapshots aren't read: they're running totals of its per-video days (social.ts).
import { socialPosts, socialPostSnapshot } from "@backcast/db";
import { z } from "zod";
import { defineWhMapping } from "../wh.ts";

const count = z.int().nonnegative().nullable();

/** The post as described when read (facebook-pages.ts's metaPost, kept here apart from it). */
const snapshotPost = z.object({
  id: z.string().min(1).max(200),
  text: z.string().nullable(),
  publishedAt: z.iso.datetime({ offset: true }),
  format: z.enum(["image", "video", "carousel", "reel", "link", "status"]),
});
const DAY = 86_400_000;

/** post_snapshots rows, keyed [accountId, postId]. */
export const postSnapshot = z
  .object({
    /** The day read. */
    date: z.iso.date(),
    accountId: z.string().regex(/^\d{1,100}$/),
    postId: z.string().min(1).max(200),
    publishedDate: z.iso.date(),
    ageDays: z.int().nonnegative(),
    post: snapshotPost,
    views: count,
    reach: count,
    videoViews: count,
    clicks: count,
    likes: count,
    comments: count,
    shares: count,
    saves: count,
    platformEngagements: count,
  })
  .refine((r) => (Date.parse(r.date) - Date.parse(r.publishedDate)) / DAY === r.ageDays, {
    message: "a post's age is the days from its publish day to the day read",
    path: ["ageDays"],
  })
  .refine((r) => r.post.id === r.postId, { message: "the post is the row's", path: ["post"] });
export type PostSnapshot = z.infer<typeof postSnapshot>;

/** The mapping for one provider's post_snapshots stream. */
export function postSnapshotMapping(provider: string) {
  return defineWhMapping({
    provider,
    stream: "post_snapshots",
    table: socialPostSnapshot,
    payload: postSnapshot,
    map: (row: PostSnapshot, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        accountId: row.accountId,
        postId: row.postId,
        date: row.date,
        publishedDate: row.publishedDate,
        ageDays: row.ageDays,
        sourceTz: ctx.sourceTz,
        impressions: null,
        views: row.views,
        reach: row.reach,
        videoViews: row.videoViews,
        watchMinutes: null,
        clicks: row.clicks,
        likes: row.likes,
        comments: row.comments,
        shares: row.shares,
        saves: row.saves,
        platformEngagements: row.platformEngagements,
        followersGained: null,
        followersLost: null,
        runId: ctx.runId,
      },
    ],
    dimension: {
      table: socialPosts,
      key: [socialPosts.workspaceId, socialPosts.connectionId, socialPosts.postId],
      map: (row: PostSnapshot, ctx) => [
        {
          workspaceId: ctx.workspaceId,
          connectionId: ctx.connectionId,
          postId: row.postId,
          accountId: row.accountId,
          title: row.post.text,
          publishedAt: row.post.publishedAt,
          format: row.post.format,
          durationSeconds: null,
        },
      ],
    },
  });
}
