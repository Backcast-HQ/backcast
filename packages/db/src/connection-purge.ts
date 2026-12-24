// Deleting a removed connection's data (issue #25), one short transaction at a time, then the
// connection itself. `removeConnection` marks it removed in the web request; the worker's
// `connection.purge` job runs these steps, each inside withWorkspace, so RLS keeps every statement
// to the job's own workspace. The warehouse's foreign keys stay as they are (a shared contract): the
// rows go first, and the connection's own delete cascades whatever is left.
import { and, eq, gte, isNotNull, lt, sql, type SQL } from "drizzle-orm";
import { getTableConfig, type PgColumn, type PgTable } from "drizzle-orm/pg-core";
import { lockConnectionEfforts } from "./brand-connections.ts";
import { connections } from "./schema/connections.ts";
import { pickedDaily, pickedRecordFields } from "./schema/field-picks.ts";
import { rawLiveIdListings, rawRecords } from "./schema/raw.ts";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adConversionActions,
  adDaily,
  adDetailActionDaily,
  adDeviceActionDaily,
  adDeviceDaily,
  adGroupDaily,
  adReach,
  socialAccountDaily,
  socialAccounts,
  socialAccountSnapshot,
  socialPostDaily,
  socialPosts,
  socialTrafficDaily,
  socialReach,
  socialPostSnapshot,
  adChangeEvents,
  adSettingsSnapshot,
  rankKeywordDaily,
  rankKeywords,
  seoBacklinksMonthly,
  seoDomainMonthly,
  reviewDaily,
  reviewProductDaily,
  reviewProducts,
  callDaily,
  callTrackers,
  affiliateActionDaily,
  affiliateClickDaily,
  affiliatePartners,
  formSubmissionDaily,
  adGroups,
  adKeywordDaily,
  adKeywords,
  ads,
  adSearchShareDaily,
  adSearchTermDaily,
  customDaily,
  crmContactDaily,
  crmDeals,
  crmPipelines,
  subscriptionCharges,
  subscriptionProducts,
  subscriptions,
  subscriptionSnapshot,
  emailCampaignDaily,
  emailCampaigns,
  emailFlowDaily,
  emailFlows,
  merchantPerformanceDaily,
  merchantProductDaily,
  merchantProducts,
  searchDeviceDaily,
  searchQueryDaily,
  shopifyOrders,
  shopifySales,
  webCampaignDaily,
  webDeviceDaily,
  webEventDaily,
  webGeoDaily,
  webLandingPageDaily,
  webPageDaily,
  webItemDaily,
  webKeyEventDaily,
  webSessionsDaily,
  webUsersDaily,
  webUsersMonthly,
  webUsersWeekly,
} from "./schema/wh.ts";
import type { ScopedTx } from "./tenant.ts";

interface PurgeTable {
  table: PgTable;
  connectionId: PgColumn;
  /** The day a month-partitioned table is partitioned by; deleted a month at a time. */
  day?: PgColumn;
}

const byDay = <T extends PgTable & { connectionId: PgColumn }>(
  table: T,
  day: PgColumn,
): PurgeTable => ({ table, connectionId: table.connectionId, day });
const whole = <T extends PgTable & { connectionId: PgColumn }>(table: T): PurgeTable => ({
  table,
  connectionId: table.connectionId,
});

/**
 * Every raw and wh table holding a connection's rows, by qualified name. A test checks this against
 * the foreign keys to `connections`, so a new warehouse table can't be missed. (One that were would
 * still go, with the connection, in the last step.)
 */
export const PURGE_TABLES: ReadonlyMap<string, PurgeTable> = new Map(
  [
    byDay(rawRecords, rawRecords.date),
    byDay(adCampaignDaily, adCampaignDaily.date),
    byDay(adConversionActionDaily, adConversionActionDaily.date),
    byDay(adGroupDaily, adGroupDaily.date),
    byDay(adDaily, adDaily.date),
    byDay(adDeviceDaily, adDeviceDaily.date),
    byDay(adKeywordDaily, adKeywordDaily.date),
    byDay(adSearchTermDaily, adSearchTermDaily.date),
    byDay(adDetailActionDaily, adDetailActionDaily.date),
    byDay(adDeviceActionDaily, adDeviceActionDaily.date),
    byDay(adSearchShareDaily, adSearchShareDaily.date),
    byDay(adReach, adReach.date),
    byDay(shopifySales, shopifySales.reportDate),
    byDay(shopifyOrders, shopifyOrders.reportDate),
    byDay(webSessionsDaily, webSessionsDaily.date),
    byDay(webKeyEventDaily, webKeyEventDaily.date),
    byDay(webGeoDaily, webGeoDaily.date),
    byDay(webCampaignDaily, webCampaignDaily.date),
    byDay(webDeviceDaily, webDeviceDaily.date),
    byDay(webLandingPageDaily, webLandingPageDaily.date),
    byDay(webPageDaily, webPageDaily.date),
    byDay(webEventDaily, webEventDaily.date),
    byDay(webItemDaily, webItemDaily.date),
    byDay(webUsersDaily, webUsersDaily.date),
    byDay(webUsersWeekly, webUsersWeekly.date),
    byDay(webUsersMonthly, webUsersMonthly.date),
    byDay(searchDeviceDaily, searchDeviceDaily.date),
    byDay(searchQueryDaily, searchQueryDaily.date),
    byDay(emailCampaignDaily, emailCampaignDaily.date),
    byDay(emailFlowDaily, emailFlowDaily.date),
    byDay(customDaily, customDaily.date),
    byDay(pickedDaily, pickedDaily.date),
    byDay(merchantPerformanceDaily, merchantPerformanceDaily.date),
    byDay(merchantProductDaily, merchantProductDaily.date),
    byDay(crmContactDaily, crmContactDaily.date),
    byDay(crmDeals, crmDeals.reportDate),
    byDay(subscriptions, subscriptions.reportDate),
    byDay(subscriptionCharges, subscriptionCharges.reportDate),
    byDay(subscriptionSnapshot, subscriptionSnapshot.date),
    byDay(socialAccountDaily, socialAccountDaily.date),
    byDay(socialPostDaily, socialPostDaily.date),
    byDay(socialAccountSnapshot, socialAccountSnapshot.date),
    byDay(socialTrafficDaily, socialTrafficDaily.date),
    byDay(socialReach, socialReach.date),
    byDay(socialPostSnapshot, socialPostSnapshot.date),
    byDay(adChangeEvents, adChangeEvents.reportDate),
    byDay(adSettingsSnapshot, adSettingsSnapshot.date),
    byDay(rankKeywordDaily, rankKeywordDaily.date),
    byDay(seoDomainMonthly, seoDomainMonthly.date),
    byDay(seoBacklinksMonthly, seoBacklinksMonthly.date),
    byDay(reviewDaily, reviewDaily.date),
    byDay(reviewProductDaily, reviewProductDaily.date),
    byDay(callDaily, callDaily.date),
    byDay(formSubmissionDaily, formSubmissionDaily.date),
    byDay(affiliateActionDaily, affiliateActionDaily.date),
    byDay(affiliateClickDaily, affiliateClickDaily.date),
    // A listing's staged ids go with it (ADR 0041).
    whole(rawLiveIdListings),
    whole(adCampaigns),
    whole(adConversionActions),
    whole(adGroups),
    whole(ads),
    whole(adKeywords),
    whole(emailCampaigns),
    whole(emailFlows),
    whole(merchantProducts),
    whole(crmPipelines),
    whole(subscriptionProducts),
    whole(socialAccounts),
    whole(socialPosts),
    whole(rankKeywords),
    whole(reviewProducts),
    whole(callTrackers),
    whole(affiliatePartners),
    whole(pickedRecordFields),
  ].map((t) => {
    const config = getTableConfig(t.table);
    return [`${config.schema ?? "public"}.${config.name}`, t] as const;
  }),
);

/** One statement's worth of a purge: a table, and for a partitioned one, one month of it. */
export interface PurgeStep {
  table: string;
  /** The first day of the month, inclusive, for a month-partitioned table. */
  from?: string;
  /** The first day of the next month, exclusive. */
  to?: string;
}

/** A removed connection waiting for its purge, or null if there's none by that id here. */
export async function removedConnection(
  tx: ScopedTx,
  connectionId: string,
): Promise<{ brandId: string; removedAt: Date } | null> {
  const [row] = await tx
    .select({ brandId: connections.brandId, removedAt: connections.removedAt })
    .from(connections)
    .where(and(eq(connections.id, connectionId), isNotNull(connections.removedAt)));
  return row?.removedAt ? { brandId: row.brandId, removedAt: row.removedAt } : null;
}

const nextMonth = (month: string): string => {
  const d = new Date(`${month}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 10);
};

/** The calendar months from the one holding `first` through the one holding `last`. */
export function monthsBetween(first: string, last: string): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  for (let from = `${first.slice(0, 7)}-01`; from <= last; from = nextMonth(from)) {
    out.push({ from, to: nextMonth(from) });
  }
  return out;
}

/**
 * The statements that delete a removed connection's data: a month at a time for each partitioned
 * table (so each hits one partition), and once for each of the rest. Empty when there's none left,
 * or the connection isn't a removed one in this workspace.
 */
export async function purgeSteps(tx: ScopedTx, connectionId: string): Promise<PurgeStep[]> {
  if (!(await removedConnection(tx, connectionId))) return [];
  const steps: PurgeStep[] = [];
  for (const [name, t] of PURGE_TABLES) {
    if (!t.day) {
      const [any] = await tx
        .select({ one: sql`1` })
        .from(t.table)
        .where(eq(t.connectionId, connectionId))
        .limit(1);
      if (any) steps.push({ table: name });
      continue;
    }
    const [range] = await tx
      .select({
        first: sql<string | null>`min(${t.day})::text`,
        last: sql<string | null>`max(${t.day})::text`,
      })
      .from(t.table)
      .where(eq(t.connectionId, connectionId));
    if (!range?.first || !range.last) continue;
    for (const m of monthsBetween(range.first, range.last)) steps.push({ table: name, ...m });
  }
  return steps;
}

/**
 * Runs one step: deletes the connection's rows in that table (and month). Returns how many. Deletes
 * nothing unless the connection is a removed one in this workspace.
 */
export async function purgeStep(
  tx: ScopedTx,
  connectionId: string,
  step: PurgeStep,
): Promise<number> {
  const t = PURGE_TABLES.get(step.table);
  if (!t) throw new Error(`purgeStep: ${step.table} isn't a table a connection's data is in`);
  const where: SQL[] = [eq(t.connectionId, connectionId)];
  if (t.day) {
    if (!step.from || !step.to) throw new Error(`purgeStep: ${step.table} goes a month at a time`);
    where.push(gte(t.day, step.from), lt(t.day, step.to));
  }
  if (!(await removedConnection(tx, connectionId))) return 0;
  const done = await tx.delete(t.table).where(and(...where));
  return done.rowCount ?? 0;
}

/**
 * The purge's last step, once its data is gone: deletes the removed connection, with anything a
 * sync or discovery still running at the removal added since (its foreign keys cascade). Locks the
 * connection, then the efforts any such discovery linked to it, as `removeConnection` does, and
 * returns them for the caller to settle in the same transaction. Null when there's no removed
 * connection by that id here.
 */
export async function finishConnectionPurge(
  tx: ScopedTx,
  connectionId: string,
): Promise<{ brandId: string; efforts: string[] } | null> {
  const [found] = await tx
    .select({ brandId: connections.brandId })
    .from(connections)
    .where(and(eq(connections.id, connectionId), isNotNull(connections.removedAt)))
    .for("update");
  if (!found) return null;
  const efforts = await lockConnectionEfforts(tx, found.brandId, connectionId);
  await tx
    .delete(connections)
    .where(and(eq(connections.id, connectionId), isNotNull(connections.removedAt)));
  return { brandId: found.brandId, efforts };
}
