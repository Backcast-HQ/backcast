// Organic TikTok (ADR 0050): one TikTok account's days, follower total and posts through TikTok's
// Accounts API, part of TikTok API for Business. Its own source, apart from TikTok Ads: the account
// holder signs in through the workspace's TikTok app, and a connection is that one account. Days
// are UTC. TikTok looks back 60 days at most, so history in Backcast starts at most that far back
// and grows from the day the account is connected: no backfill reaches past the look-back, and
// stored days older than it are never re-read or deleted.
import { API_VERSION } from "@backcast/connector-tiktok-ads";
import {
  AccessDeniedError,
  addDays,
  type AccountInfo,
  type ConnectorContext,
  dayIn,
  defineConnector,
  defineStream,
  PermanentError,
  ReauthRequiredError,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  ACCOUNT_TZ,
  accountDayRow,
  type AccountDayRow,
  accountDays,
  DAY_FIELDS,
  FOLLOWER_FIELDS,
  followerDays,
  followersRow,
  type FollowersRow,
  listPosts,
  NAME_FIELDS,
  REACH_FIELDS,
  reachDays,
  reachRow,
  type ReachRow,
  readCursor,
  readProfile,
} from "./account.ts";
import {
  type CallContext,
  type Credentials,
  credentialsSchema,
  refreshAccessToken,
} from "./client.ts";

export {
  ACCOUNT_SCOPES,
  AUTHORIZE_URL,
  exchangeAuthCode,
  REFRESH_URL,
  refreshAccessToken,
  TOKEN_URL,
  type Credentials,
} from "./client.ts";
export {
  ACCOUNT_TZ,
  accountDays,
  DAY_FIELDS,
  followerDays,
  FULL_LISTING_DAYS,
  listPosts,
  POST_FIELDS,
  postFormat,
  postText,
  POSTS_PER_REQUEST,
  reachDays,
  readCursor,
  tierOf,
  type AccountDayRow,
  type FollowersRow,
  type PostCursor,
  type PostRow,
  type ReachRow,
} from "./account.ts";

export const configSchema = z.object({
  /** The TikTok account's `open_id`, as its login names it: `business_id` on every call. */
  businessId: z.string().min(1).max(100),
});
export type Config = z.infer<typeof configSchema>;
type Ctx = ConnectorContext<Config, Credentials>;

/**
 * TikTok's look-back is 60 days. Whether day 60 itself is accepted isn't documented, so the oldest
 * day asked for is 59 days back. Daily metrics are "updated in T + 24-48 hrs", so a day is read
 * once it's over and re-read with the rest of the window. account_daily also asks for the day
 * before its window, for the first day's follower change: its window is 58 days, so that day is
 * the 59th. The follower stream ends today, the day read, with the account's levels.
 */
export const LOOKBACK_DAYS = 59;
const DAY_WINDOW = LOOKBACK_DAYS - 1;
const LAG_DAYS = 1;

function info(
  p: { display_name?: string | undefined; username?: string | undefined },
  id: string,
): AccountInfo {
  const name = p.display_name?.trim() || (p.username ? `@${p.username.trim()}` : "");
  return { id, name: name || `TikTok account ${id}`, timeZone: ACCOUNT_TZ, currency: null };
}

/** The connection's account must be the login's own: one grant is one TikTok account. */
function own(ctx: Ctx): CallContext {
  if (ctx.config.businessId !== ctx.credentials.openId) {
    throw new AccessDeniedError("This TikTok login is for another account");
  }
  return ctx;
}

/** A stream of the account's UTC days, every pass its whole window: nothing older can be read. */
function dayStream<Row extends { date: string; accountId: string }>(def: {
  name: string;
  window: number;
  lag: number;
  rowSchema: z.ZodType<Row>;
  measures: readonly string[];
  read: (
    ctx: Ctx,
    window: { from: string; to: string },
    cursor: string | null,
  ) => Promise<{ rows: Row[]; cursor: string | null }>;
}) {
  return defineStream<Config, Credentials, Row>({
    name: def.name,
    grain: "day",
    timeZone: "utc",
    restatementWindowDays: def.window,
    reportingLagDays: def.lag,
    backfillDays: def.window,
    rowSchema: def.rowSchema,
    measures: def.measures,
    key: ["accountId"],
    async read(ctx, { window, state }) {
      const result = await def.read(ctx, window, state?.cursor ?? null);
      ctx.log("tiktok account read", { stream: def.name, window, rows: result.rows.length });
      return result;
    },
  });
}

export const connector = defineConnector<Config, Credentials>({
  id: "tiktok",
  name: "TikTok",
  sdkVersion: 1,
  api: {
    version: API_VERSION,
    // TikTok hasn't announced an end for v1.3.
    sunsetsOn: null,
    docsUrl: "https://business-api.tiktok.com/portal/docs?id=1740579480076290",
  },
  configSchema,
  credentialsSchema,
  // 40 requests a minute per account and endpoint: a run makes a handful.
  rateLimit: { concurrency: 1, requestsPerMinute: 40 },
  // The access token lasts a day: renewed before most runs.
  refresh: (ctx) => refreshAccessToken(ctx),

  identityKey: async (ctx) => ctx.credentials.openId,

  /** One grant is one TikTok account: the login lists exactly that one, its own. */
  async listAccounts(ctx) {
    const p = await readProfile(ctx, NAME_FIELDS);
    return [info(p, ctx.credentials.openId)];
  },

  async describeAccount(ctx) {
    return info(await readProfile(own(ctx), NAME_FIELDS), ctx.config.businessId);
  },

  async check(ctx) {
    try {
      // Reading the profile isn't reading insights, which need the user.insights scope: ask for a
      // day of them.
      const day = addDays(dayIn(new Date().toISOString(), ACCOUNT_TZ), -3);
      await readProfile(own(ctx), DAY_FIELDS, { from: day, to: day });
      return { ok: true };
    } catch (error) {
      if (
        error instanceof AccessDeniedError ||
        error instanceof PermanentError ||
        error instanceof ReauthRequiredError
      ) {
        return { ok: false, reason: error.message };
      }
      throw error;
    }
  },

  streams: [
    // The account's days, with its posts riding on them into wh.social_posts.
    dayStream<AccountDayRow>({
      name: "account_daily",
      window: DAY_WINDOW,
      lag: LAG_DAYS,
      rowSchema: accountDayRow,
      measures: [
        "videoViews",
        "likes",
        "comments",
        "shares",
        "followersGained",
        "followersLost",
        "followersNetChange",
        "outboundClicks",
      ],
      async read(ctx, window, stored) {
        const call = own(ctx);
        const profile = await readProfile(call, DAY_FIELDS, {
          from: addDays(window.from, -1),
          to: window.to,
        });
        const listed = await listPosts(call, readCursor(stored), window.to);
        const rows = accountDays(profile, ctx.config.businessId, window, listed.posts);
        // With no day to carry them, the posts wait for a read that has one.
        return { rows, cursor: rows.length > 0 ? JSON.stringify(listed.cursor) : stored };
      },
    }),
    // TikTok reports the follower total for every day, so past snapshot days fill (ADR 0046), and
    // today, the day read, carries the lifetime follower and post counts.
    dayStream<FollowersRow>({
      name: "account_followers",
      window: LOOKBACK_DAYS,
      lag: 0,
      rowSchema: followersRow,
      measures: ["followers", "posts"],
      async read(ctx, window) {
        const before = addDays(window.to, -1);
        const profile = await readProfile(
          own(ctx),
          FOLLOWER_FIELDS,
          before >= window.from ? { from: window.from, to: before } : undefined,
        );
        return {
          rows: followerDays(profile, ctx.config.businessId, window, window.to),
          cursor: null,
        };
      },
    }),
    // People reached by day (`unique_video_views`), for accounts with Advanced Access or
    // verification only: `day` rows, restated with the daily facts.
    dayStream<ReachRow>({
      name: "reach_day",
      window: DAY_WINDOW,
      lag: LAG_DAYS,
      rowSchema: reachRow,
      measures: ["reach"],
      async read(ctx, window) {
        const profile = await readProfile(own(ctx), REACH_FIELDS, window);
        return { rows: reachDays(profile, ctx.config.businessId, window), cursor: null };
      },
    }),
  ],
});
