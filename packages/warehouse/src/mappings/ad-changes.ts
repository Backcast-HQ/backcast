// Campaign changes (ADR 0053): a platform's change log into wh.ad_change_events, restated a change
// at a time, and each day's settings snapshot into wh.ad_settings_snapshot, which Backcast compares
// with the day before's to see changes where the platform has no change log, or the connection
// lacks the access to read it. Never who made a change.
import { dayIn } from "@backcast/connectors-sdk";
import { adChangeEvents, adSettingsSnapshot, syncState, type ScopedTx } from "@backcast/db";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { defineWhGroupMapping } from "../groups.ts";
import { defineWhMapping } from "../wh.ts";

const CHANGE_KINDS = [
  "status",
  "budget",
  "bid",
  "targeting",
  "creative",
  "schedule",
  "name",
  "other",
] as const;
const id = z.string().min(1).max(200);

/** change_events: one change and kind, as every change-log connector lands it, keyed [eventId]. */
export const changeEventRecord = z.object({
  date: z.iso.date(),
  changedAt: z.iso.datetime({ offset: true }),
  eventId: z.string().min(1).max(300),
  level: z.enum(["account", "campaign", "ad_group", "ad"]),
  campaignId: id.nullable(),
  adGroupId: id.nullable(),
  adId: id.nullable(),
  changeKind: z.enum(CHANGE_KINDS),
  oldValue: z.string().max(500).nullable(),
  newValue: z.string().max(500).nullable(),
});

/** A provider's change log, dated in the brand's zone at load time. */
export function changeLogMapping(provider: string) {
  return defineWhGroupMapping({
    provider,
    stream: "change_events",
    table: adChangeEvents,
    group: adChangeEvents.eventId,
    payload: changeEventRecord,
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        eventId: row.eventId,
        changedAt: new Date(row.changedAt),
        reportDate: dayIn(row.changedAt, ctx.reportTz),
        reportTz: ctx.reportTz,
        precision: "exact" as const,
        origin: "log" as const,
        level: row.level,
        campaignId: row.campaignId,
        adGroupId: row.adGroupId,
        adId: row.adId,
        changeKind: row.changeKind,
        oldValue: row.oldValue,
        newValue: row.newValue,
        runId: ctx.runId,
      },
    ],
  });
}

/** settings_snapshot: a campaign's or ad set's settings as read today, keyed [level, objectId]. */
export const settingsSnapshotRow = z.object({
  date: z.iso.date(),
  level: z.enum(["campaign", "ad_group"]),
  objectId: id,
  campaignId: id,
  status: z.string().min(1).max(100).nullable(),
  /** In the account's currency, as an exact decimal; null where it has none of its own. */
  dailyBudget: z
    .string()
    .regex(/^\d+(\.\d+)?$/)
    .nullable(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  bidStrategy: z.string().min(1).max(100).nullable(),
});

/**
 * Whether Backcast compares snapshots for this connection: always for a platform with no change log,
 * and for one with a change log only while its stream's cursor says it couldn't be read.
 */
async function compares(
  tx: ScopedTx,
  connectionId: string,
  logStream: string | undefined,
): Promise<boolean> {
  if (logStream === undefined) return true;
  const [row] = await tx
    .select({ cursor: syncState.cursor })
    .from(syncState)
    .where(and(eq(syncState.connectionId, connectionId), eq(syncState.stream, logStream)));
  if (!row?.cursor) return false;
  try {
    const denied = (JSON.parse(row.cursor) as { denied?: unknown }).denied;
    return Array.isArray(denied) && denied.length > 0;
  } catch {
    return false;
  }
}

/** How far back a day's snapshot looks for the one before it: a missed day still compares. */
const COMPARE_BACK_DAYS = 31;

/**
 * Changes seen by comparing (ADR 0053, section 3): each campaign's and ad set's status, daily budget
 * and bid strategy on a day against its latest snapshot before, as a change on or before that day.
 * Rebuilt for the days loaded; a connection whose change log reads again gets none.
 */
export function compareSettings(logStream?: string) {
  return async (
    tx: ScopedTx,
    load: { connectionId: string; window: { from: string; to: string }; runId: string },
  ): Promise<void> => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`wh:${load.connectionId}:wh.ad_change_events`}, 0))`,
    );
    await tx.execute(sql`
      delete from wh.ad_change_events
       where connection_id = ${load.connectionId} and origin = 'snapshot'
         and report_date between ${load.window.from}::date and ${load.window.to}::date`);
    if (!(await compares(tx, load.connectionId, logStream))) return;
    await tx.execute(
      sql`select ensure_month_partitions('wh.ad_change_events'::regclass, ${load.window.from}::date, ${load.window.to}::date)`,
    );
    await tx.execute(sql`
      with days as (
        select s.*,
               lag(s.date) over w as before_date,
               lag(s.status) over w as before_status,
               lag(trim_scale(s.daily_budget)::text) over w as before_budget,
               lag(s.bid_strategy) over w as before_bid
          from wh.ad_settings_snapshot s
         where s.connection_id = ${load.connectionId}
           and s.date between ${load.window.from}::date - ${COMPARE_BACK_DAYS}::int and ${load.window.to}::date
        window w as (partition by s.level, s.object_id order by s.date)
      )
      insert into wh.ad_change_events
        (workspace_id, connection_id, event_id, changed_at, report_date, report_tz, precision,
         origin, level, campaign_id, ad_group_id, change_kind, old_value, new_value, run_id)
      select d.workspace_id, d.connection_id,
             'snapshot:' || d.level || ':' || d.object_id || ':' || v.kind || ':' || d.date,
             null, d.date, d.source_tz, 'on_or_before', 'snapshot', d.level, d.campaign_id,
             case when d.level = 'ad_group' then d.object_id end, v.kind, v.old, v.new,
             ${load.runId}::uuid
        from days d
        cross join lateral (values
          ('status', d.before_status, d.status),
          ('budget', d.before_budget, trim_scale(d.daily_budget)::text),
          ('bid', d.before_bid, d.bid_strategy)
        ) as v(kind, old, new)
       where d.date between ${load.window.from}::date and ${load.window.to}::date
         and d.before_date is not null
         and v.old is distinct from v.new`);
  };
}

/**
 * A provider's settings snapshot. `logStream` names its change-log stream, when it has one: then
 * the snapshot is only compared while that stream can't read the log.
 */
export function settingsSnapshotMapping(provider: string, logStream?: string) {
  return defineWhMapping({
    provider,
    stream: "settings_snapshot",
    table: adSettingsSnapshot,
    payload: settingsSnapshotRow,
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        date: row.date,
        level: row.level,
        objectId: row.objectId,
        campaignId: row.campaignId,
        sourceTz: ctx.sourceTz,
        status: row.status,
        dailyBudget: row.dailyBudget,
        currency: row.dailyBudget === null ? null : row.currency,
        bidStrategy: row.bidStrategy,
        runId: ctx.runId,
      },
    ],
    afterLoad: compareSettings(logStream),
  });
}

/** Google Ads' change log (`change_event`). */
export const googleChangeLog = changeLogMapping("google-ads");
/** Google's campaigns' and ad groups' settings: compared only while its change log can't be read. */
export const googleSettingsSnapshot = settingsSnapshotMapping("google-ads", "change_events");
/** Meta's ad account activities. */
export const metaChangeLog = changeLogMapping("meta-ads");
/** Meta's campaigns' and ad sets' settings: compared only while its activities can't be read. */
export const metaSettingsSnapshot = settingsSnapshotMapping("meta-ads", "change_events");
/** TikTok's campaigns' and ad groups' settings: it has no change log the connector can read. */
export const tiktokSettingsSnapshot = settingsSnapshotMapping("tiktok-ads");
/** Microsoft Advertising's campaigns' and ad groups' settings: no change log the connector reads. */
export const microsoftSettingsSnapshot = settingsSnapshotMapping("microsoft-ads");
/** LinkedIn's campaigns' settings: no change log the connector reads, and no ad group level. */
export const linkedinSettingsSnapshot = settingsSnapshotMapping("linkedin-ads");
/** Pinterest's campaigns' and ad groups' settings: no change log the connector reads. */
export const pinterestSettingsSnapshot = settingsSnapshotMapping("pinterest-ads");
/** Snapchat's campaigns' and ad squads' settings: no change log the connector reads. */
export const snapchatSettingsSnapshot = settingsSnapshotMapping("snapchat-ads");
/** Reddit's campaigns' and ad groups' settings: no change log the connector reads. */
export const redditSettingsSnapshot = settingsSnapshotMapping("reddit-ads");
/** Amazon's Sponsored Products campaigns' and ad groups' settings: no change log it reads. */
export const amazonSettingsSnapshot = settingsSnapshotMapping("amazon-ads");
/** Criteo's ad sets' settings: no change log the connector reads, and no campaign status. */
export const criteoSettingsSnapshot = settingsSnapshotMapping("criteo");
