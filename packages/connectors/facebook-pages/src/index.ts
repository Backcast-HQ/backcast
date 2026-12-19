// Facebook Pages: a Page's organic performance by day through Page insights on the Graph API
// (ADR 0046), signed in with the same Meta app and login as Meta Ads. A connection is one Page. The
// login's user token is stored; each run asks for the Page's own token, which Page insights need,
// and never stores it. Days are Pacific, Meta's day for Page insights. Views are organic only:
// Meta Ads reports the paid ones.
import {
  API_VERSION,
  type CallContext,
  credentialsSchema,
  type Credentials,
  UsageGuard,
} from "@backcast/connector-meta-ads";
import {
  AccessDeniedError,
  addDays,
  type AccountInfo,
  type ConnectorContext,
  dayIn,
  defineConnector,
  defineStream,
  PermanentError,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  followerTotals,
  followersRow,
  type FollowersRow,
  pageDayRow,
  type PageDayRow,
  pageDays,
  postsByDay,
  reachOver,
  reachRow,
  type ReachRow,
} from "./insights.ts";
import { asPage, metaUserId, organicGraph, organicPages, PAGE_TZ } from "./organic.ts";
import {
  lifetime,
  postSnapshotRow,
  readBatched,
  snapshotRead,
  type PostCounters,
  type PostSnapshotRow,
} from "./posts.ts";

export {
  asPage,
  dayEndingAt,
  dayStart,
  isoInstant,
  metaUserId,
  ORGANIC_SCOPES,
  organicGraph,
  organicPages,
  PAGE_TZ,
  postRow,
  postText,
  spans,
  type PostRow,
} from "./organic.ts";
export { pageDays, postFormat, readSeries, SPAN_DAYS } from "./insights.ts";
export {
  duePosts,
  isPermissionRefusal,
  LAST_AGE,
  lifetime,
  listingWindow,
  postAccess,
  postSnapshotRow,
  readBatched,
  readCursor,
  SEED_DAYS,
  snapshotDue,
  snapshotRead,
  type BatchedPost,
  type PostCounters,
  type PostCursor,
  type PostSnapshotRow,
} from "./posts.ts";

export const configSchema = z.object({
  /** The Page's numeric id, as discovery lists it. */
  pageId: z.string().regex(/^\d{1,30}$/, "a Page id, all digits"),
});
export type Config = z.infer<typeof configSchema>;
type Ctx = ConnectorContext<Config, Credentials>;

/**
 * Page insights go back two years, Meta's limit; Meta revises recent days, so the default 60 are
 * re-read. Insights for a day land the next day.
 */
const BACKFILL_DAYS = 730;
const RESTATEMENT_DAYS = 60;
const LAG_DAYS = 1;

const page = z.object({ id: z.string().regex(/^\d+$/), name: z.string().optional() });

function info(p: z.infer<typeof page>): AccountInfo {
  return {
    id: p.id,
    name: p.name?.trim() || `Facebook Page ${p.id}`,
    timeZone: PAGE_TZ,
    currency: null,
  };
}

async function describe(ctx: Ctx): Promise<AccountInfo> {
  return info(
    page.parse(
      await organicGraph(ctx, new UsageGuard(ctx.config.pageId), ctx.config.pageId, {
        fields: "id,name",
      }),
    ),
  );
}

/** A stream of the Page's days, Pacific, re-read over 60 days and backfilled two years. */
function dayStream<Row extends { date: string; accountId: string }>(def: {
  name: string;
  rowSchema: z.ZodType<Row>;
  measures: readonly string[];
  read: (ctx: Ctx, guard: UsageGuard, window: { from: string; to: string }) => Promise<Row[]>;
}) {
  return defineStream<Config, Credentials, Row>({
    name: def.name,
    grain: "day",
    timeZone: { fixed: PAGE_TZ },
    restatementWindowDays: RESTATEMENT_DAYS,
    reportingLagDays: LAG_DAYS,
    backfillDays: BACKFILL_DAYS,
    rowSchema: def.rowSchema,
    measures: def.measures,
    key: ["accountId"],
    async read(ctx, { window }) {
      const guard = new UsageGuard(ctx.config.pageId);
      const rows = await def.read(ctx, guard, window);
      ctx.log("facebook page read", { stream: def.name, window, rows: rows.length });
      return { rows, cursor: null };
    },
  });
}

/**
 * A Facebook post's lifetime counters (ADR 0052): views (`post_media_view`), people reached
 * (`post_total_media_view_unique`), every reaction, clicks, and the post's comment and share
 * counts. A post Meta returns with no `shares` has none: Meta leaves the field out at 0.
 */
export const POST_FIELDS = [
  "insights.metric(post_media_view,post_total_media_view_unique,post_reactions_by_type_total,post_clicks).period(lifetime)",
  "shares",
  "comments.summary(true).limit(0)",
].join(",");

/** The permissions a Page's post insights need, named when a grant lacks them. */
export const POST_GRANT = ["pages_read_engagement", "read_insights"] as const;

const postEdges = z
  .object({
    shares: z.object({ count: z.int().nonnegative() }).optional(),
    comments: z.object({ summary: z.object({ total_count: z.int().nonnegative() }) }).optional(),
  })
  .loose();

async function postCounters(
  ctx: Ctx,
  pageCtx: CallContext,
  guard: UsageGuard,
  ids: readonly string[],
): Promise<Map<string, PostCounters>> {
  const posts = await readBatched(pageCtx, guard, ids, POST_FIELDS, ctx.log);
  const out = new Map<string, PostCounters>();
  for (const [id, post] of posts) {
    const edges = postEdges.parse(post);
    out.set(id, {
      views: lifetime(post, "post_media_view", "Meta"),
      reach: lifetime(post, "post_total_media_view_unique", "Meta"),
      videoViews: null,
      clicks: lifetime(post, "post_clicks", "Meta"),
      likes: lifetime(post, "post_reactions_by_type_total", "Meta"),
      comments: edges.comments?.summary.total_count ?? null,
      shares: edges.shares?.count ?? 0,
      saves: null,
      platformEngagements: null,
    });
  }
  return out;
}

/** The Page's reach over one of Meta's periods, for every day it reports. */
const reachStream = (name: string, period: "day" | "week" | "days_28") =>
  dayStream<ReachRow>({
    name,
    rowSchema: reachRow,
    measures: ["reach"],
    async read(ctx, guard, window) {
      const pageCtx = await asPage(ctx, guard, ctx.config.pageId);
      return reachOver(pageCtx, guard, ctx.config.pageId, window, period);
    },
  });

export const connector = defineConnector<Config, Credentials>({
  id: "facebook-pages",
  name: "Facebook Pages",
  sdkVersion: 1,
  api: {
    version: API_VERSION,
    // Meta hasn't announced v26.0's end yet; it lists each version's date as it sets it.
    sunsetsOn: null,
    docsUrl: "https://developers.facebook.com/docs/graph-api/changelog/versions",
  },
  configSchema,
  credentialsSchema,
  // Meta's budgets are the app's, shared by every connection through it, Meta Ads' too.
  rateLimit: { concurrency: 2, sharedBy: "app" },

  identityKey: metaUserId,

  /** The Pages the person has a task on, a business portfolio's assigned ones included. */
  async listAccounts(ctx) {
    const items = await organicPages(ctx, new UsageGuard(null), "me/accounts", {
      fields: "id,name",
      limit: "100",
    });
    return items.map((item) => info(page.parse(item)));
  },

  describeAccount: describe,

  async check(ctx) {
    try {
      // Reading the Page isn't reading its insights, which need the Page's token: ask for a day.
      const guard = new UsageGuard(ctx.config.pageId);
      const pageCtx = await asPage(ctx, guard, ctx.config.pageId);
      const day = addDays(dayIn(new Date().toISOString(), PAGE_TZ), -3);
      await organicGraph(pageCtx, guard, `${ctx.config.pageId}/insights`, {
        metric: "page_follows",
        period: "day",
        since: day,
        until: addDays(day, 1),
      });
      return { ok: true };
    } catch (error) {
      if (error instanceof AccessDeniedError || error instanceof PermanentError) {
        return { ok: false, reason: error.message };
      }
      throw error;
    }
  },

  streams: [
    dayStream<PageDayRow>({
      name: "page_daily",
      rowSchema: pageDayRow,
      measures: [
        "views",
        "videoViews",
        "reactions",
        "postEngagements",
        "followersGained",
        "followersLost",
        "followersNetChange",
      ],
      async read(ctx, guard, window) {
        const pageCtx = await asPage(ctx, guard, ctx.config.pageId);
        const posts = await postsByDay(pageCtx, guard, ctx.config.pageId, window);
        return pageDays(pageCtx, guard, ctx.config.pageId, window, posts);
      },
    }),
    // Meta reports the follower total for every day, so past snapshot days fill (ADR 0046).
    dayStream<FollowersRow>({
      name: "page_followers",
      rowSchema: followersRow,
      measures: ["followers"],
      async read(ctx, guard, window) {
        const { name } = await describe(ctx);
        const pageCtx = await asPage(ctx, guard, ctx.config.pageId);
        return followerTotals(pageCtx, guard, ctx.config.pageId, window, name);
      },
    }),
    // Each post's lifetime counters, read today (ADR 0052): every 6 hours, each read replacing
    // the day's rows, so a day is never skipped. Not backfilled: a snapshot is what was true then.
    defineStream<Config, Credentials, PostSnapshotRow>({
      name: "post_snapshots",
      grain: "snapshot",
      timeZone: { fixed: PAGE_TZ },
      restatementWindowDays: 1,
      reportingLagDays: 0,
      backfillDays: 1,
      everyHours: 6,
      rowSchema: postSnapshotRow,
      measures: [
        "views",
        "reach",
        "videoViews",
        "clicks",
        "likes",
        "comments",
        "shares",
        "saves",
        "platformEngagements",
      ],
      key: ["accountId", "postId"],
      async read(ctx, { window, state }) {
        const guard = new UsageGuard(ctx.config.pageId);
        // The Page's token, asked for once a read.
        let token: Promise<CallContext> | undefined;
        const pageCtx = () => (token ??= asPage(ctx, guard, ctx.config.pageId));
        const result = await snapshotRead({
          today: window.to,
          zone: PAGE_TZ,
          accountId: ctx.config.pageId,
          cursor: state?.cursor,
          grant: POST_GRANT,
          list: async (listed) => postsByDay(await pageCtx(), guard, ctx.config.pageId, listed),
          counters: async (ids) => postCounters(ctx, await pageCtx(), guard, ids),
        });
        ctx.log("facebook page read", { stream: "post_snapshots", rows: result.rows.length });
        return result;
      },
    }),
    reachStream("reach_day", "day"),
    reachStream("reach_week", "week"),
    reachStream("reach_days_28", "days_28"),
  ],
});
