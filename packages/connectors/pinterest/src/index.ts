// Organic Pinterest (ADR 0050): a business profile's organic days and follower total through the
// same REST API v5 and the same login as Pinterest Ads, with no new scope: `user_accounts:read`
// reads both. Its own source, apart from Pinterest Ads, which reports promoted Pins. A connection
// is one profile: the login's own, or the owner of an ad account the login can read through
// Business Access. Days are UTC. Pinterest looks back 90 days at most, so history in Backcast starts
// at most that far back and grows from the day the profile is connected.
import {
  API_VERSION,
  type CallContext,
  type Credentials,
  credentialsSchema,
  pinterestPages,
  refreshAccessToken,
  userId,
} from "@backcast/connector-pinterest-ads";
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
  followersRow,
  type FollowersRow,
  isBusiness,
  profileDayRow,
  type ProfileDayRow,
  profileDays,
  profileName,
  PROFILE_TZ,
  type ProfileRef,
  readUserAccount,
  type UserAccount,
} from "./profile.ts";

export {
  ANALYTICS_FILTERS,
  isBusiness,
  profileDays,
  profileName,
  PROFILE_TZ,
  SPAN_DAYS,
  spans,
  STORED_STATUSES,
  type FollowersRow,
  type ProfileDayRow,
} from "./profile.ts";

export const configSchema = z.object({
  /** The business profile's user id, as discovery lists it. */
  profileId: z.string().regex(/^\d{1,30}$/, "a Pinterest user id, all digits"),
  /** The ad account it's read through, when it isn't the login's own profile. */
  adAccountId: z
    .string()
    .regex(/^\d{1,18}$/, "an ad account id such as 549755885175")
    .optional(),
});
export type Config = z.infer<typeof configSchema>;
type Ctx = ConnectorContext<Config, Credentials>;

/**
 * Pinterest's look-back is 90 days ("cannot be more than 90 days back from today"). Whether day 90
 * itself is accepted isn't recorded yet, so the backfill reaches 89 days back. Recent days are
 * restated over ADR 0002's default 60; a day is read once it's over.
 */
export const BACKFILL_DAYS = 89;
const RESTATEMENT_DAYS = 60;
const LAG_DAYS = 1;

const ref = (config: Config): ProfileRef => ({
  profileId: config.profileId,
  adAccountId: config.adAccountId,
});

function info(a: UserAccount, adAccountId?: string): AccountInfo {
  return {
    id: a.id,
    name: profileName(a) ?? `Pinterest profile ${a.id}`,
    timeZone: PROFILE_TZ,
    currency: null,
    // The ad account it's read through, which the connection's config keeps.
    ...(adAccountId ? { parentId: adAccountId } : {}),
  };
}

/** The connection's profile, or AccessDeniedError when it's no longer the one read. */
async function describe(ctx: Ctx): Promise<UserAccount> {
  const found = await readUserAccount(ctx, ctx.config.adAccountId);
  if (found.id !== ctx.config.profileId) {
    throw new AccessDeniedError(
      ctx.config.adAccountId
        ? `Pinterest ad account ${ctx.config.adAccountId} is no longer owned by profile ${ctx.config.profileId}`
        : `This Pinterest login is no longer profile ${ctx.config.profileId}`,
    );
  }
  return found;
}

const adAccount = z.object({ id: z.string().regex(/^\d+$/) }).loose();

/**
 * The business profiles a login reaches (ADR 0050, settled answer 5): its own, and the owner of
 * each ad account it can read, deduplicated by profile. An ad account whose owner it can't read
 * is left out.
 */
async function profiles(ctx: CallContext): Promise<AccountInfo[]> {
  const out = new Map<string, AccountInfo>();
  const me = await readUserAccount(ctx);
  if (isBusiness(me)) out.set(me.id, info(me));
  const accounts = await pinterestPages(ctx, "/ad_accounts", { include_shared_accounts: "true" });
  for (const item of accounts) {
    const { id } = adAccount.parse(item);
    let owner: UserAccount;
    try {
      owner = await readUserAccount(ctx, id);
    } catch (error) {
      if (error instanceof AccessDeniedError) continue;
      throw error;
    }
    if (isBusiness(owner) && !out.has(owner.id)) out.set(owner.id, info(owner, id));
  }
  return [...out.values()];
}

export const connector = defineConnector<Config, Credentials>({
  id: "pinterest",
  name: "Pinterest",
  sdkVersion: 1,
  api: {
    version: API_VERSION,
    // Pinterest hasn't announced an end for v5.
    sunsetsOn: null,
    docsUrl: "https://developers.pinterest.com/docs/api/v5/",
  },
  configSchema,
  credentialsSchema,
  // Analytics are 60 requests a minute per user and app: a run makes two.
  rateLimit: { concurrency: 1 },
  refresh: (ctx) => refreshAccessToken(ctx),

  identityKey: (ctx) => userId(ctx),

  listAccounts: (ctx) => profiles(ctx),

  async describeAccount(ctx) {
    return info(await describe(ctx), ctx.config.adAccountId);
  },

  async check(ctx) {
    try {
      // The profile, then a day of its analytics: a shared profile's need a Business Access role
      // the account endpoint may not.
      await describe(ctx);
      const day = addDays(dayIn(new Date().toISOString(), PROFILE_TZ), -3);
      await profileDays(ctx, ref(ctx.config), { from: day, to: day });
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
    defineStream<Config, Credentials, ProfileDayRow>({
      name: "profile_daily",
      grain: "day",
      timeZone: "utc",
      restatementWindowDays: RESTATEMENT_DAYS,
      reportingLagDays: LAG_DAYS,
      backfillDays: BACKFILL_DAYS,
      rowSchema: profileDayRow,
      measures: [
        "impressions",
        "pinClicks",
        "outboundClicks",
        "saves",
        "engagements",
        "videoViews",
      ],
      key: ["accountId"],
      async read(ctx: Ctx, { window }) {
        const rows = await profileDays(ctx, ref(ctx.config), window);
        ctx.log("pinterest profile read", { window, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    // `follower_count` is the total as it stands now, so it's dated the day read (ADR 0050).
    defineStream<Config, Credentials, FollowersRow>({
      name: "profile_followers",
      grain: "snapshot",
      timeZone: "utc",
      restatementWindowDays: 1,
      reportingLagDays: 0,
      backfillDays: 1,
      rowSchema: followersRow,
      measures: ["followers"],
      key: ["accountId"],
      async read(ctx: Ctx, { window }) {
        const a = await describe(ctx);
        const followers = a.follower_count;
        if (
          followers !== null &&
          followers !== undefined &&
          (!Number.isSafeInteger(followers) || followers < 0)
        ) {
          throw new PermanentError("Pinterest's follower_count isn't a count");
        }
        const row: FollowersRow = {
          date: window.to,
          accountId: a.id,
          name: profileName(a),
          handle: a.username?.trim() || null,
          followers: followers ?? null,
        };
        return { rows: [row], cursor: null };
      },
    }),
  ],
});
