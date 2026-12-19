// Instagram: a professional account's organic performance by day (ADR 0046), read through the
// Facebook Page it's linked to on graph.facebook.com, with the same Meta app and login as Meta Ads
// and Facebook Pages. Business Login for Instagram (graph.instagram.com) isn't used. A connection is
// one account; it's its own source, never added to its Page's figures.
import {
  lifetime,
  metaUserId,
  organicGraph,
  organicPages,
  postSnapshotRow,
  readBatched,
  snapshotRead,
  type PostCounters,
  type PostSnapshotRow,
} from "@backcast/connector-facebook-pages";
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
  accountDay,
  dailyReach,
  dayRow,
  type DayRow,
  INSTAGRAM_TZ,
  mediaByDay,
  periodReach,
  reachRow,
  type ReachRow,
} from "./insights.ts";

export { mediaFormat, INSTAGRAM_TZ } from "./insights.ts";

export const configSchema = z.object({
  /** The Instagram professional account's numeric id, as discovery lists it. */
  accountId: z.string().regex(/^\d{1,30}$/, "an Instagram account id, all digits"),
});
export type Config = z.infer<typeof configSchema>;
type Ctx = ConnectorContext<Config, Credentials>;

/**
 * Insights are kept up to two years and may lag up to 48 hours. The 60 days are re-read once a day
 * and the last 3 on every other sync: a day is two requests, so every sync re-reading 60 days would
 * spend the app's budget (ADR 0046).
 */
const BACKFILL_DAYS = 730;
const RESTATEMENT_DAYS = 60;
const QUICK_DAYS = 3;
const LAG_DAYS = 2;

const account = z.object({
  id: z.string().regex(/^\d+$/),
  username: z.string().optional(),
  name: z.string().optional(),
  followers_count: z.number().optional(),
  media_count: z.number().optional(),
});
const pageWithAccount = z.object({
  id: z.string(),
  name: z.string().optional(),
  instagram_business_account: account.optional(),
});

/** account_snapshot rows: the follower and media counts on the day read, with the names. */
const snapshotRow = z.object({
  date: z.iso.date(),
  accountId: z.string(),
  name: z.string().nullable(),
  username: z.string().nullable(),
  followers: z.int().nonnegative().nullable(),
  mediaCount: z.int().nonnegative().nullable(),
});

function info(a: z.infer<typeof account>, pageId?: string): AccountInfo {
  return {
    id: a.id,
    name: a.username ? `@${a.username}` : a.name?.trim() || `Instagram account ${a.id}`,
    timeZone: INSTAGRAM_TZ,
    currency: null,
    ...(pageId ? { parentId: pageId } : {}),
  };
}

async function read(ctx: Ctx, guard: UsageGuard): Promise<z.infer<typeof account>> {
  return account.parse(
    await organicGraph(ctx, guard, ctx.config.accountId, {
      fields: "id,username,name,followers_count,media_count",
    }),
  );
}

/**
 * An Instagram post's lifetime counters (ADR 0052), read with the user token as the account's
 * insights are: views, people reached, likes, comments, shares, saves and Meta's total interactions.
 */
export const MEDIA_FIELDS =
  "insights.metric(views,reach,likes,comments,shares,saved,total_interactions)";

/** The permissions an account's media insights need, named when a grant lacks them. */
export const MEDIA_GRANT = ["instagram_basic", "instagram_manage_insights"] as const;

async function mediaCounters(
  ctx: Ctx,
  guard: UsageGuard,
  ids: readonly string[],
): Promise<Map<string, PostCounters>> {
  const media = await readBatched(ctx, guard, ids, MEDIA_FIELDS, ctx.log);
  const out = new Map<string, PostCounters>();
  for (const [id, m] of media) {
    const of = (metric: string) => lifetime(m, metric, "Instagram");
    out.set(id, {
      views: of("views"),
      reach: of("reach"),
      videoViews: null,
      clicks: null,
      likes: of("likes"),
      comments: of("comments"),
      shares: of("shares"),
      saves: of("saved"),
      platformEngagements: of("total_interactions"),
    });
  }
  return out;
}

/** A stream of the account's days, Pacific, re-read over 60 days and backfilled two years. */
function dayStream<Row extends { date: string; accountId: string }>(def: {
  name: string;
  rowSchema: z.ZodType<Row>;
  measures: readonly string[];
  quick?: boolean;
  read: (ctx: Ctx, guard: UsageGuard, window: { from: string; to: string }) => Promise<Row[]>;
}) {
  return defineStream<Config, Credentials, Row>({
    name: def.name,
    grain: "day",
    timeZone: { fixed: INSTAGRAM_TZ },
    restatementWindowDays: RESTATEMENT_DAYS,
    ...(def.quick ? { quickWindowDays: QUICK_DAYS } : {}),
    reportingLagDays: LAG_DAYS,
    backfillDays: BACKFILL_DAYS,
    rowSchema: def.rowSchema,
    measures: def.measures,
    key: ["accountId"],
    async read(ctx, { window }) {
      const guard = new UsageGuard(ctx.config.accountId);
      const rows = await def.read(ctx, guard, window);
      ctx.log("instagram read", { stream: def.name, window, rows: rows.length });
      return { rows, cursor: null };
    },
  });
}

export const connector = defineConnector<Config, Credentials>({
  id: "instagram",
  name: "Instagram",
  sdkVersion: 1,
  api: {
    version: API_VERSION,
    // Meta hasn't announced v26.0's end yet; it lists each version's date as it sets it.
    sunsetsOn: null,
    docsUrl: "https://developers.facebook.com/docs/graph-api/changelog/versions",
  },
  configSchema,
  credentialsSchema,
  // Meta's budgets are the app's, shared by every connection through it.
  rateLimit: { concurrency: 2, sharedBy: "app" },

  identityKey: metaUserId,

  /** The Instagram professional accounts linked to the Pages the person has a task on. */
  async listAccounts(ctx) {
    const pages = await organicPages(ctx, new UsageGuard(null), "me/accounts", {
      fields: "id,name,instagram_business_account{id,username,name}",
      limit: "100",
    });
    return pages.flatMap((item) => {
      const page = pageWithAccount.parse(item);
      return page.instagram_business_account
        ? [info(page.instagram_business_account, page.id)]
        : [];
    });
  },

  async describeAccount(ctx) {
    return info(await read(ctx, new UsageGuard(ctx.config.accountId)));
  },

  async check(ctx) {
    try {
      // Reading the account isn't reading its insights: ask for a day of views.
      const guard = new UsageGuard(ctx.config.accountId);
      await read(ctx, guard);
      const day = addDays(dayIn(new Date().toISOString(), INSTAGRAM_TZ), -3);
      await accountDay(ctx, guard, ctx.config.accountId, day, []);
      return { ok: true };
    } catch (error) {
      if (error instanceof AccessDeniedError || error instanceof PermanentError) {
        return { ok: false, reason: error.message };
      }
      throw error;
    }
  },

  streams: [
    dayStream<DayRow>({
      name: "account_daily",
      rowSchema: dayRow,
      quick: true,
      measures: [
        "views",
        "likes",
        "comments",
        "shares",
        "saves",
        "totalInteractions",
        "followersGained",
        "followersLost",
      ],
      async read(ctx, guard, window) {
        const media = await mediaByDay(ctx, guard, ctx.config.accountId, window);
        const rows: DayRow[] = [];
        for (let day = window.from; day <= window.to; day = addDays(day, 1)) {
          const row = await accountDay(ctx, guard, ctx.config.accountId, day, media.get(day) ?? []);
          if (row) rows.push(row);
        }
        return rows;
      },
    }),
    defineStream<Config, Credentials, z.infer<typeof snapshotRow>>({
      name: "account_snapshot",
      grain: "snapshot",
      timeZone: { fixed: INSTAGRAM_TZ },
      restatementWindowDays: 1,
      reportingLagDays: 0,
      backfillDays: 1,
      rowSchema: snapshotRow,
      measures: ["followers", "mediaCount"],
      key: ["accountId"],
      async read(ctx, { window }) {
        const a = await read(ctx, new UsageGuard(ctx.config.accountId));
        const counted = (n: number | undefined) =>
          n !== undefined && Number.isSafeInteger(n) && n >= 0 ? n : null;
        return {
          rows: [
            {
              date: window.to,
              accountId: a.id,
              name: a.name?.trim() || null,
              username: a.username ?? null,
              followers: counted(a.followers_count),
              mediaCount: counted(a.media_count),
            },
          ],
          cursor: null,
        };
      },
    }),
    // Each post's lifetime counters, read today (ADR 0052): every 6 hours, each read replacing
    // the day's rows, so a day is never skipped. Not backfilled: a snapshot is what was true then.
    defineStream<Config, Credentials, PostSnapshotRow>({
      name: "post_snapshots",
      grain: "snapshot",
      timeZone: { fixed: INSTAGRAM_TZ },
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
        const guard = new UsageGuard(ctx.config.accountId);
        const result = await snapshotRead({
          today: window.to,
          zone: INSTAGRAM_TZ,
          accountId: ctx.config.accountId,
          cursor: state?.cursor,
          grant: MEDIA_GRANT,
          list: (listed) => mediaByDay(ctx, guard, ctx.config.accountId, listed),
          counters: (ids) => mediaCounters(ctx, guard, ids),
        });
        ctx.log("instagram read", { stream: "post_snapshots", rows: result.rows.length });
        return result;
      },
    }),
    dayStream<ReachRow>({
      name: "reach_day",
      rowSchema: reachRow,
      measures: ["reach"],
      read: (ctx, guard, window) => dailyReach(ctx, guard, ctx.config.accountId, window),
    }),
    dayStream<ReachRow>({
      name: "reach_week",
      rowSchema: reachRow,
      measures: ["reach"],
      read: (ctx, guard, window) => periodReach(ctx, guard, ctx.config.accountId, window, "week"),
    }),
    dayStream<ReachRow>({
      name: "reach_month",
      rowSchema: reachRow,
      measures: ["reach"],
      read: (ctx, guard, window) => periodReach(ctx, guard, ctx.config.accountId, window, "month"),
    }),
  ],
});
