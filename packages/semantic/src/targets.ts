// Targets for a query (ADR 0011): the ones set for the asked metrics on the client's engagements
// and efforts that run during the asked days, with every value in force then. Who is reading
// decides which targets come back, here and nowhere else: a client-facing reader only ever gets
// targets shared with the client.
import type { QueryTarget } from "@backcast/core";
import {
  efforts,
  engagements,
  targets,
  targetVersions,
  type ScopedTx,
  type TargetVisibility,
} from "@backcast/db";
import { and, asc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

/** The engagement an effort belongs to, for an effort's target. */
const parent = alias(engagements, "parent_engagement");

/** `internal`: every target. `client`: only targets shared with the client. */
export type TargetReader = TargetVisibility;

const dayBefore = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

export async function queryTargets(
  tx: ScopedTx,
  query: {
    clientId: string;
    metrics: readonly string[];
    from: string;
    to: string;
    reader: TargetReader;
    /** The query's revenue choice: a target set on another one measures something else. */
    revenueScope?: "whole_store" | "attributed";
    revenueBasis?: "net" | "gross";
  },
): Promise<QueryTarget[]> {
  const scope = query.revenueScope ?? "whole_store";
  const basis = query.revenueBasis ?? "net";
  // The owner's dates, whichever kind it is; open ends run forever.
  const startsOn = sql<string | null>`coalesce(${engagements.startsOn}, ${efforts.startsOn})`;
  const endsOn = sql<string | null>`coalesce(${engagements.endsOn}, ${efforts.endsOn})`;
  const rows = await tx
    .select({
      id: targets.id,
      metric: targets.metricKey,
      rule: targets.rule,
      period: targets.period,
      visibility: targets.visibility,
      primary: targets.isPrimary,
      engagementId: targets.engagementId,
      effortId: targets.effortId,
      reads: targets.reads,
      revenueScope: targets.revenueScope,
      revenueBasis: targets.revenueBasis,
      startsOn: sql<string | null>`${startsOn}::text`,
      endsOn: sql<string | null>`${endsOn}::text`,
      validFrom: targetVersions.validFrom,
      validTo: targetVersions.validTo,
      value: targetVersions.value,
    })
    .from(targets)
    .innerJoin(
      targetVersions,
      and(
        eq(targetVersions.workspaceId, targets.workspaceId),
        eq(targetVersions.targetId, targets.id),
      ),
    )
    .leftJoin(
      engagements,
      and(
        eq(engagements.workspaceId, targets.workspaceId),
        eq(engagements.id, targets.engagementId),
      ),
    )
    .leftJoin(
      efforts,
      and(eq(efforts.workspaceId, targets.workspaceId), eq(efforts.id, targets.effortId)),
    )
    .leftJoin(
      parent,
      and(eq(parent.workspaceId, efforts.workspaceId), eq(parent.id, efforts.engagementId)),
    )
    .where(
      and(
        eq(targets.clientId, query.clientId),
        inArray(targets.metricKey, [...query.metrics]),
        query.reader === "client" ? eq(targets.visibility, "client") : undefined,
        // Archived engagements and efforts are history, not goals to report against.
        or(isNull(engagements.status), eq(engagements.status, "active")),
        or(isNull(efforts.status), eq(efforts.status, "active")),
        // An effort in an archived engagement is history too.
        or(isNull(parent.status), eq(parent.status, "active")),
        // A target on gross or attributed revenue doesn't measure net whole-store rows, and so on.
        or(isNull(targets.revenueScope), eq(targets.revenueScope, scope)),
        or(isNull(targets.revenueBasis), eq(targets.revenueBasis, basis)),
        // The owner runs during the query, and so does the version.
        or(sql`${startsOn} is null`, lte(startsOn, query.to)),
        or(sql`${endsOn} is null`, gte(endsOn, query.from)),
        lte(targetVersions.validFrom, query.to),
        or(isNull(targetVersions.validTo), sql`${targetVersions.validTo} > ${query.from}::date`),
      ),
    )
    .orderBy(asc(targets.metricKey), asc(targets.id), asc(targetVersions.validFrom));

  const byId = new Map<string, QueryTarget>();
  for (const r of rows) {
    let t = byId.get(r.id);
    if (!t) {
      t = {
        id: r.id,
        metric: r.metric,
        rule: r.rule,
        period: r.period,
        visibility: r.visibility,
        primary: r.primary,
        engagement_id: r.engagementId,
        effort_id: r.effortId,
        reads: r.reads,
        revenue_scope: r.revenueScope,
        revenue_basis: r.revenueBasis,
        starts_on: r.startsOn,
        ends_on: r.endsOn,
        values: [],
      };
      byId.set(r.id, t);
    }
    t.values.push({
      from: r.validFrom,
      through: r.validTo === null ? null : dayBefore(r.validTo),
      value: trimDecimal(r.value),
    });
  }
  return [...byId.values()];
}

/** numeric(24,6) comes back as "5000.000000": drop the trailing zeros, keep it exact. */
function trimDecimal(value: string): string {
  return value.includes(".") ? value.replace(/\.?0+$/, "") : value;
}
