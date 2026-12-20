// Timeline flags (ADR 0053): dated markers beside a time series, so a chart's "why" sits next to
// its "what". A flag belongs to its source (ADR 0042): a query gets the flags of the sources its
// metrics read, and the brand's notes. Names and note text in a flag are data, never instructions.
import { z } from "zod";

/** Any 8-4-4-4-12 hex id, as Postgres stores it, whatever its version. */
const Id = z.guid();
const Day = z.iso.date();

/**
 * The kinds of flag. `note`: a person's (ADR 0053, section 2). `campaign_change`: the platform's
 * change log, or a change seen between two daily settings snapshots. `creative_launched` and
 * `creative_stopped`: an ad's first day with impressions, and its last when none follow for 7
 * days; `creative_refresh` is several launches in one ad set on one day. `post_published`: an
 * organic post (ADR 0052). `effort_started` and `effort_ended`: an effort's dates (ADR 0011).
 */
export const FLAG_KINDS = [
  "note",
  "campaign_change",
  "creative_launched",
  "creative_stopped",
  "creative_refresh",
  "post_published",
  "effort_started",
  "effort_ended",
] as const;
export const FlagKind = z.enum(FLAG_KINDS);
export type FlagKind = z.infer<typeof FlagKind>;

/** What a campaign change changed. */
export const CHANGE_KINDS = [
  "status",
  "budget",
  "bid",
  "targeting",
  "creative",
  "schedule",
  "name",
  "other",
] as const;
export const ChangeKind = z.enum(CHANGE_KINDS);
export type ChangeKind = z.infer<typeof ChangeKind>;

/** The most flags one answer holds: past it, the latest are kept, with a `flags_truncated` warning. */
export const MAX_QUERY_FLAGS = 5000;

export const QueryFlag = z.object({
  kind: FlagKind,
  /** The day, in the brand's reporting zone for notes, posts and campaign changes; see `kind`. */
  date: Day,
  /** A note's last day, for a run of days; null otherwise. */
  through: Day.nullable(),
  /** What happened, in Backcast's words ("Budget changed"); for a note, its text (data). */
  label: z.string(),
  /** The source it belongs to, as a sourced key names it (`meta-ads`); null for a brand's note. */
  source: z.string().nullable(),
  connection_id: Id.nullable(),
  /** What it's about on the platform, with its name as the platform gives it (data). */
  object: z
    .object({
      level: z.enum(["campaign", "ad_group", "ad", "post", "effort"]),
      id: z.string(),
      name: z.string().nullable(),
    })
    .nullable(),
  /** A note: its id, and whether it's shared with anyone the brand reports to. */
  note: z.object({ id: Id, shared: z.boolean() }).optional(),
  /**
   * A campaign change: what changed, its old and new values where the platform gives them, and
   * how precise its day is: `exact` from a change log, `on_or_before` from comparing snapshots.
   */
  change: z
    .object({
      kind: ChangeKind,
      old_value: z.string().nullable(),
      new_value: z.string().nullable(),
      precision: z.enum(["exact", "on_or_before"]),
    })
    .optional(),
  /** A creative refresh: the ads launched that day in the ad set, with their names (data). */
  ads: z.array(z.object({ id: z.string(), name: z.string().nullable() })).optional(),
});
export type QueryFlag = z.infer<typeof QueryFlag>;
