// Facebook Pages: a Page's organic performance by day through Page insights on the Graph API
// (ADR 0046), signed in with the same Meta app and login as Meta Ads. A connection is one Page. The
// login's user token is stored; each run asks for the Page's own token, which Page insights need,
// and never stores it. Days are Pacific, Meta's day for Page insights. Views are organic only:
// Meta Ads reports the paid ones.
import {
  API_VERSION,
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
    reachStream("reach_day", "day"),
    reachStream("reach_week", "week"),
    reachStream("reach_days_28", "days_28"),
  ],
});
