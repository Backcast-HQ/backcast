// Post snapshots into wh.social_post_snapshot (ADR 0052): each row is one post's lifetime counters
// as read on a day, with its publish day and age then, in the platform's zone. A counter the
// platform doesn't report is null, or left out of the row: no data, not 0. Facebook Pages,
// Instagram and LinkedIn Pages land here through this mapping. The post itself, as described when read, is
// upserted into wh.social_posts, so a post the day stream hasn't listed is still named. YouTube's
// snapshots aren't read: they're running totals of its per-video days (social.ts).
import { socialPosts, socialPostSnapshot } from "@backcast/db";
import { z } from "zod";
import { defineWhMapping } from "../wh.ts";

/** A counter: null or left out when the platform doesn't report it. */
const count = z.int().nonnegative().nullable().optional();

/**
 * The post as described when read (facebook-pages.ts's metaPost and linkedin-pages.ts's
 * linkedinPost, kept here apart from them): every platform's formats.
 */
const snapshotPost = z.object({
  id: z.string().min(1).max(200),
  text: z.string().nullable(),
  publishedAt: z.iso.datetime({ offset: true }),
  format: z.enum([
    "image",
    "video",
    "carousel",
    "reel",
    "link",
    "status",
    "document",
    "poll",
    "reshare",
  ]),
});
const DAY = 86_400_000;

/** The longest post address `wh.social_posts` keeps (ADR 0054). */
const PERMALINK_MAX = 2048;

/**
 * A post's address as its platform gave it, for `wh.social_posts.permalink` (ADR 0054): kept as
 * given when it's an https address of at most 2,048 characters, else null, so an odd value from a
 * platform never fails a load. Which hosts the Posts tab links to is the tab's to check.
 */
export function permalink(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  return value.startsWith("https://") && value.length <= PERMALINK_MAX ? value : null;
}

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
    impressions: count,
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
        impressions: row.impressions ?? null,
        views: row.views ?? null,
        reach: row.reach ?? null,
        videoViews: row.videoViews ?? null,
        watchMinutes: null,
        clicks: row.clicks ?? null,
        likes: row.likes ?? null,
        comments: row.comments ?? null,
        shares: row.shares ?? null,
        saves: row.saves ?? null,
        platformEngagements: row.platformEngagements ?? null,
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
