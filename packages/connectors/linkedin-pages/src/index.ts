// LinkedIn Pages: a company page's organic performance by day through LinkedIn's Community
// Management API (ADR 0022), signed in through a LinkedIn app of its own: LinkedIn allows that
// product only alone on an app, so it's never LinkedIn Ads' app, though both read the same
// versioned `/rest` API through LinkedIn Ads' client. A connection is one organization the member
// administers. Days are UTC, LinkedIn's; statistics reach back 12 months, rolling.
import {
  API_VERSION,
  type Credentials,
  credentialsSchema,
  memberId,
  refreshAccessToken,
} from "@backcast/connector-linkedin-ads";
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
  adminOrganizations,
  followerTotal,
  followersRow,
  type FollowersRow,
  type Organization,
  PAGE_TZ,
  pageDayRow,
  type PageDayRow,
  pageDays,
  postsByDay,
  readOrganization,
  withScopes,
} from "./pages.ts";
import { postCounters, postSnapshotRow, snapshotRead, type PostSnapshotRow } from "./snapshots.ts";

export {
  adminOrganizations,
  grantedScopes,
  INTROSPECT_URL,
  orgUrn,
  PAGE_SCOPES,
  PAGE_TZ,
  pageDays,
  postFormat,
  postRow,
  postsByDay,
  postText,
  SPAN_DAYS,
  spans,
  STREAM_SCOPES,
  withScopes,
  type PostRow,
} from "./pages.ts";
export {
  BATCH,
  duePosts,
  LAST_AGE,
  listingWindow,
  POST_GRANT,
  postAccess,
  postCounters,
  postSnapshotRow,
  readCursor,
  SEED_DAYS,
  snapshotDue,
  snapshotRead,
  type PostCounters,
  type PostCursor,
  type PostSnapshotRow,
} from "./snapshots.ts";

export const configSchema = z.object({
  /** The organization's numeric id, as discovery lists it. */
  organizationId: z.string().regex(/^\d{1,20}$/, "an organization id, all digits"),
});
export type Config = z.infer<typeof configSchema>;
type Ctx = ConnectorContext<Config, Credentials>;

/**
 * Statistics reach back 12 months, rolling, and LinkedIn refuses a range that starts earlier, so
 * the backfill stops at 364 days. Recent days are revised, so the default 60 are re-read; a day is
 * read once it's over.
 */
const BACKFILL_DAYS = 364;
const RESTATEMENT_DAYS = 60;
const LAG_DAYS = 1;

function info(o: Organization): AccountInfo {
  return {
    id: o.id,
    name: o.name ?? `LinkedIn Page ${o.id}`,
    timeZone: PAGE_TZ,
    currency: null,
  };
}

export const connector = defineConnector<Config, Credentials>({
  id: "linkedin-pages",
  name: "LinkedIn Pages",
  sdkVersion: 1,
  api: {
    version: API_VERSION,
    // LinkedIn Ads' version, and its end: LinkedIn retires each monthly version about a year on.
    sunsetsOn: "2027-10-01",
    docsUrl: "https://learn.microsoft.com/en-us/linkedin/marketing/versioning",
  },
  configSchema,
  credentialsSchema,
  rateLimit: { concurrency: 2 },

  refresh: (ctx) => refreshAccessToken(ctx),

  identityKey: (ctx) => memberId(ctx),

  /** The pages the member is an approved administrator of, by name. */
  async listAccounts(ctx) {
    const out: AccountInfo[] = [];
    for (const id of await adminOrganizations(ctx)) {
      try {
        out.push(info(await readOrganization(ctx, id)));
      } catch (error) {
        // A page the member can list but not open still belongs in the list, by its id.
        if (!(error instanceof AccessDeniedError)) throw error;
        out.push(info({ id, name: null, handle: null }));
      }
    }
    return out;
  },

  async describeAccount(ctx) {
    return info(await readOrganization(ctx, ctx.config.organizationId));
  },

  async check(ctx) {
    try {
      // Reading the page isn't reading its statistics, which only an admin's grant may: ask for
      // one day of follower gains, which need the admin scope.
      const day = addDays(dayIn(new Date().toISOString(), PAGE_TZ), -3);
      await withScopes(ctx, "page_daily", () =>
        pageDays(ctx, ctx.config.organizationId, { from: day, to: day }, new Map()),
      );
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
    defineStream<Config, Credentials, PageDayRow>({
      name: "page_daily",
      grain: "day",
      timeZone: "utc",
      restatementWindowDays: RESTATEMENT_DAYS,
      reportingLagDays: LAG_DAYS,
      backfillDays: BACKFILL_DAYS,
      rowSchema: pageDayRow,
      measures: [
        "impressions",
        "clicks",
        "likes",
        "comments",
        "shares",
        "followersNetChange",
        "followersGainedPaid",
      ],
      key: ["accountId"],
      async read(ctx: Ctx, { window }) {
        const id = ctx.config.organizationId;
        const rows = await withScopes(ctx, "page_daily", async () =>
          pageDays(ctx, id, window, await postsByDay(ctx, id, window)),
        );
        ctx.log("linkedin page read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    // networkSizes gives the total only as it stands now, so it's dated the day read (ADR 0022).
    defineStream<Config, Credentials, FollowersRow>({
      name: "page_followers",
      grain: "snapshot",
      timeZone: "utc",
      restatementWindowDays: 1,
      reportingLagDays: 0,
      backfillDays: 1,
      rowSchema: followersRow,
      measures: ["followers"],
      key: ["accountId"],
      async read(ctx: Ctx, { window }) {
        const id = ctx.config.organizationId;
        const row = await withScopes(ctx, "page_followers", async () => {
          const org = await readOrganization(ctx, id);
          return {
            date: window.to,
            accountId: id,
            name: org.name,
            handle: org.handle,
            followers: await followerTotal(ctx, id),
          };
        });
        return { rows: [row], cursor: null };
      },
    }),
    // Each post's lifetime counters, read today (ADR 0052): every 6 hours, each read replacing the
    // day's rows, so a day is never skipped. Not backfilled: a snapshot is what was true then.
    defineStream<Config, Credentials, PostSnapshotRow>({
      name: "post_snapshots",
      grain: "snapshot",
      timeZone: "utc",
      restatementWindowDays: 1,
      reportingLagDays: 0,
      backfillDays: 1,
      everyHours: 6,
      rowSchema: postSnapshotRow,
      measures: ["impressions", "reach", "clicks", "likes", "comments", "shares"],
      key: ["accountId", "postId"],
      async read(ctx: Ctx, { window, state }) {
        const id = ctx.config.organizationId;
        const result = await snapshotRead({
          ctx,
          today: window.to,
          accountId: id,
          cursor: state?.cursor,
          list: async (listed) => postsByDay(ctx, id, listed),
          counters: async (ids) => postCounters(ctx, id, ids, ctx.log),
        });
        ctx.log("linkedin page read", { stream: "post_snapshots", rows: result.rows.length });
        return result;
      },
    }),
  ],
});
