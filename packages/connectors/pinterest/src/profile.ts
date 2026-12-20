// Reading one Pinterest business profile through REST API v5 (ADR 0050): `GET /user_account` for
// its names and follower total, and `GET /user_account/analytics` for its organic days. A profile
// read through an ad account it owns passes that `ad_account_id` on every call (Pinterest's
// Business Access). Days are UTC, Pinterest's. The rows are what the warehouse mapping
// (packages/warehouse, pinterest.ts) lands.
import { type CallContext, pinterestGet } from "@backcast/connector-pinterest-ads";
import { addDays, PermanentError } from "@backcast/connectors-sdk";
import { z } from "zod";

/** Pinterest's days are UTC: "Metrics date (UTC)". */
export const PROFILE_TZ = "UTC";

/** `start_date` to `end_date` spans at most 90 days a request. */
export const SPAN_DAYS = 90;

const count = z.int().nonnegative();

/** A profile as `GET /user_account` describes it, with what reading it needs. */
const userAccount = z
  .object({
    id: z.string().regex(/^\d{1,30}$/),
    account_type: z.string().optional(),
    username: z.string().nullable().optional(),
    business_name: z.string().nullable().optional(),
    follower_count: z.number().nullable().optional(),
  })
  .loose();
export type UserAccount = z.infer<typeof userAccount>;

/** Where a profile is read: as the login's own, or as the owner of an ad account it can read. */
export interface ProfileRef {
  profileId: string;
  adAccountId?: string | undefined;
}

const via = (adAccountId: string | undefined): Record<string, string> =>
  adAccountId ? { ad_account_id: adAccountId } : {};

/** The profile the login reads directly, or through an ad account. */
export async function readUserAccount(
  ctx: CallContext,
  adAccountId?: string,
): Promise<UserAccount> {
  const parsed = userAccount.safeParse(await pinterestGet(ctx, "/user_account", via(adAccountId)));
  if (!parsed.success)
    throw new PermanentError("Pinterest's user account isn't in its documented shape");
  return parsed.data;
}

/** Only business profiles have analytics; personal ones aren't offered (ADR 0050). */
export const isBusiness = (a: UserAccount) => a.account_type === "BUSINESS";

/** A profile's name as Pinterest shows it: its business name, else its username. */
export function profileName(a: UserAccount): string | null {
  return a.business_name?.trim() || a.username?.trim() || null;
}

const dailyMetric = z.object({
  date: z.iso.date(),
  data_status: z.string(),
  metrics: z.record(z.string(), z.number()).default({}),
});
const analyticsBlock = z.object({ daily_metrics: z.array(dailyMetric).default([]) }).loose();
/** Keyed by the split: `all` without one. */
const analyticsResponse = z.record(z.string(), analyticsBlock);

/**
 * A day is stored once Pinterest has it: `READY`, or `ESTIMATE`, replaced when restated.
 * `PROCESSING` and every `BEFORE_…` status write no row: no data, not 0.
 */
export const STORED_STATUSES: ReadonlySet<string> = new Set(["READY", "ESTIMATE"]);

/**
 * The organic view Pinterest Analytics shows by default (ADR 0050, settled answer 3): organic
 * activity only, on the profile's own Pins and on Pins from its claimed website. No
 * `metric_types`, so a day carries every metric the account gives, video views included where it
 * gives them.
 */
export const ANALYTICS_FILTERS = {
  content_type: "ORGANIC",
  source: "ALL",
  from_claimed_content: "BOTH",
} as const;

/** profile_daily rows, as the mapping reads them. */
export const profileDayRow = z.object({
  date: z.iso.date(),
  accountId: z.string().regex(/^\d{1,30}$/),
  /** Times the profile's Pins were on screen. */
  impressions: count.nullable(),
  /** Clicks that open a Pin in close-up. */
  pinClicks: count.nullable(),
  /** Clicks off Pinterest to a Pin's destination. */
  outboundClicks: count.nullable(),
  saves: count.nullable(),
  /** Pinterest's own engagement figure. */
  engagements: count.nullable(),
  /** `VIDEO_MRC_VIEW`, where the account gives it by day. */
  videoViews: count.nullable(),
});
export type ProfileDayRow = z.infer<typeof profileDayRow>;

/** profile_followers rows: the follower total as it stands on the day read, with the names. */
export const followersRow = z.object({
  date: z.iso.date(),
  accountId: z.string().regex(/^\d{1,30}$/),
  name: z.string().nullable(),
  handle: z.string().nullable(),
  followers: count.nullable(),
});
export type FollowersRow = z.infer<typeof followersRow>;

/** A plain count, or a contract break. */
function countOf(metric: string, value: number | undefined): number | null {
  if (value === undefined) return null;
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new PermanentError(`Pinterest's ${metric} isn't a count`);
  }
  return value;
}

/** Every day from `from` to `to`, in spans of at most `size` days. */
export function spans(from: string, to: string, size: number): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  for (let start = from; start <= to; start = addDays(start, size)) {
    const end = addDays(start, size - 1);
    out.push({ from: start, to: end < to ? end : to });
  }
  return out;
}

/**
 * The profile's organic days over a window, a request per 90 days. A day is kept only when it
 * falls inside the window and Pinterest has it (`STORED_STATUSES`); the rest are counted in the log.
 */
export async function profileDays(
  ctx: CallContext & { log: (message: string, fields?: Record<string, unknown>) => void },
  ref: ProfileRef,
  window: { from: string; to: string },
): Promise<ProfileDayRow[]> {
  const rows = new Map<string, ProfileDayRow>();
  const skipped: Record<string, number> = {};
  for (const span of spans(window.from, window.to, SPAN_DAYS)) {
    const parsed = analyticsResponse.safeParse(
      await pinterestGet(ctx, "/user_account/analytics", {
        start_date: span.from,
        end_date: span.to,
        ...ANALYTICS_FILTERS,
        ...via(ref.adAccountId),
      }),
    );
    if (!parsed.success) {
      throw new PermanentError("Pinterest's account analytics aren't in their documented shape");
    }
    const blocks = Object.entries(parsed.data);
    const block = parsed.data.all ?? (blocks.length === 1 ? blocks[0]?.[1] : undefined);
    for (const day of block?.daily_metrics ?? []) {
      if (day.date < span.from || day.date > span.to) continue;
      if (!STORED_STATUSES.has(day.data_status)) {
        skipped[day.data_status] = (skipped[day.data_status] ?? 0) + 1;
        continue;
      }
      const m = day.metrics;
      rows.set(day.date, {
        date: day.date,
        accountId: ref.profileId,
        impressions: countOf("IMPRESSION", m.IMPRESSION),
        pinClicks: countOf("PIN_CLICK", m.PIN_CLICK),
        outboundClicks: countOf("OUTBOUND_CLICK", m.OUTBOUND_CLICK),
        saves: countOf("SAVE", m.SAVE),
        engagements: countOf("ENGAGEMENT", m.ENGAGEMENT),
        videoViews: countOf("VIDEO_MRC_VIEW", m.VIDEO_MRC_VIEW),
      });
    }
  }
  if (Object.keys(skipped).length > 0) ctx.log("pinterest days not stored", { skipped });
  return [...rows.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}
