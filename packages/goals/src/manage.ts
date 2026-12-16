// Reading and changing engagements, efforts and targets (ADR 0011). Every function runs in a
// workspace-scoped transaction, so row level security keeps it to the workspace; brand ids are
// checked as well, so a request for one brand can't touch another's rows.
import { randomUUID } from "node:crypto";
import {
  batches,
  connections,
  effortLinks,
  efforts,
  engagements,
  recordTargetChange,
  targets,
  targetVersions,
  type ChangedBy,
  type EffortChannel,
  type GoalStatus,
  type ScopedTx,
  type TargetPeriod,
  type TargetReads,
  type TargetRule,
  type TargetVisibility,
} from "@backcast/db";
import { and, asc, count, desc, eq, inArray, isNull, lte, ne, or, gt, sql } from "drizzle-orm";
import { addDays, datesFromLinks } from "./discover.ts";

/** A row the caller named doesn't exist in this workspace and brand. */
export class GoalNotFoundError extends Error {
  override readonly name = "GoalNotFoundError";
}

/** A change the rules don't allow, in words a person can act on. */
export class GoalRuleError extends Error {
  override readonly name = "GoalRuleError";
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar day, YYYY-MM-DD: 2026-02-30 isn't one. */
function isDay(d: string): boolean {
  if (!DAY.test(d)) return false;
  const t = Date.parse(`${d}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d;
}
function checkDates(startsOn: string | null, endsOn: string | null) {
  for (const d of [startsOn, endsOn]) {
    if (d !== null && !isDay(d)) throw new GoalRuleError(`${d} is not a date (YYYY-MM-DD)`);
  }
  if (startsOn !== null && endsOn !== null && endsOn < startsOn) {
    throw new GoalRuleError("the end date is before the start date");
  }
}
function checkName(name: string, max: number): string {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > max) {
    throw new GoalRuleError(`a name has 1 to ${max} characters`);
  }
  return trimmed;
}

/** Runs a write, turning a unique-index refusal into a rule a person can act on. */
async function uniquely<T>(message: string, write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    const code = (e: unknown) =>
      typeof e === "object" && e !== null && "code" in e
        ? (e as { code: unknown }).code
        : undefined;
    const cause = error instanceof Error ? error.cause : undefined;
    if (code(error) === "23505" || code(cause) === "23505") throw new GoalRuleError(message);
    throw error;
  }
}

// Engagements

export interface EngagementSummary {
  id: string;
  name: string;
  startsOn: string | null;
  endsOn: string | null;
  status: GoalStatus;
  efforts: number;
}

export async function listEngagements(
  tx: ScopedTx,
  brandId: string,
  opts: { status?: GoalStatus } = {},
): Promise<EngagementSummary[]> {
  return tx
    .select({
      id: engagements.id,
      name: engagements.name,
      startsOn: engagements.startsOn,
      endsOn: engagements.endsOn,
      status: engagements.status,
      // Qualified by hand: Drizzle writes a column of the only table in the query without its table,
      // which inside the subquery would name the effort's own column.
      efforts: sql<number>`(select count(*)::int from ${efforts} e where e.workspace_id = ${engagements}.workspace_id and e.engagement_id = ${engagements}.id and e.status = 'active')`,
    })
    .from(engagements)
    .where(
      and(
        eq(engagements.brandId, brandId),
        opts.status ? eq(engagements.status, opts.status) : undefined,
      ),
    )
    .orderBy(desc(engagements.startsOn), asc(engagements.name));
}

export async function createEngagement(
  tx: ScopedTx,
  input: {
    workspaceId: string;
    brandId: string;
    name: string;
    startsOn?: string | null;
    endsOn?: string | null;
  },
): Promise<string> {
  const startsOn = input.startsOn ?? null;
  const endsOn = input.endsOn ?? null;
  checkDates(startsOn, endsOn);
  const id = randomUUID();
  await tx.insert(engagements).values({
    workspaceId: input.workspaceId,
    id,
    brandId: input.brandId,
    name: checkName(input.name, 200),
    startsOn,
    endsOn,
  });
  return id;
}

export async function updateEngagement(
  tx: ScopedTx,
  brandId: string,
  id: string,
  change: { name?: string; startsOn?: string | null; endsOn?: string | null; status?: GoalStatus },
): Promise<void> {
  const [current] = await tx
    .select({ startsOn: engagements.startsOn, endsOn: engagements.endsOn })
    .from(engagements)
    .where(and(eq(engagements.brandId, brandId), eq(engagements.id, id)));
  if (!current) throw new GoalNotFoundError("no such engagement");
  const startsOn = change.startsOn === undefined ? current.startsOn : change.startsOn;
  const endsOn = change.endsOn === undefined ? current.endsOn : change.endsOn;
  checkDates(startsOn, endsOn);
  await tx
    .update(engagements)
    .set({
      ...(change.name === undefined ? {} : { name: checkName(change.name, 200) }),
      ...(change.status === undefined ? {} : { status: change.status }),
      startsOn,
      endsOn,
      updatedAt: new Date(),
    })
    .where(and(eq(engagements.brandId, brandId), eq(engagements.id, id)));
}

// Efforts

export interface EffortSummary {
  id: string;
  name: string;
  channel: EffortChannel;
  origin: "discovered" | "manual";
  status: GoalStatus;
  engagementId: string | null;
  startsOn: string | null;
  endsOn: string | null;
  links: number;
}

/** Which efforts to list. `engagementId: null` lists the unassigned ones. */
export interface EffortFilter {
  status?: GoalStatus;
  engagementId?: string | null;
  channel?: EffortChannel;
  /** Efforts running at any time in this range, inclusive. */
  activeFrom?: string;
  activeTo?: string;
  /** Only these efforts. */
  ids?: readonly string[];
  limit?: number;
}

export async function listEfforts(
  tx: ScopedTx,
  brandId: string,
  filter: EffortFilter = {},
): Promise<EffortSummary[]> {
  checkDates(filter.activeFrom ?? null, null);
  checkDates(filter.activeTo ?? null, null);
  const limit = Math.max(1, Math.min(Math.trunc(filter.limit ?? 500), 2000));
  return tx
    .select({
      id: efforts.id,
      name: efforts.name,
      channel: efforts.channel,
      origin: efforts.origin,
      status: efforts.status,
      engagementId: efforts.engagementId,
      startsOn: efforts.startsOn,
      endsOn: efforts.endsOn,
      links: count(effortLinks.externalId),
    })
    .from(efforts)
    .leftJoin(
      effortLinks,
      and(eq(effortLinks.workspaceId, efforts.workspaceId), eq(effortLinks.effortId, efforts.id)),
    )
    .where(
      and(
        eq(efforts.brandId, brandId),
        filter.status ? eq(efforts.status, filter.status) : undefined,
        filter.engagementId === null
          ? isNull(efforts.engagementId)
          : filter.engagementId
            ? eq(efforts.engagementId, filter.engagementId)
            : undefined,
        filter.channel ? eq(efforts.channel, filter.channel) : undefined,
        filter.ids ? inArray(efforts.id, [...filter.ids]) : undefined,
        filter.activeTo
          ? or(isNull(efforts.startsOn), lte(efforts.startsOn, filter.activeTo))
          : undefined,
        filter.activeFrom
          ? or(isNull(efforts.endsOn), gt(efforts.endsOn, sql`${filter.activeFrom}::date - 1`))
          : undefined,
      ),
    )
    .groupBy(efforts.workspaceId, efforts.id)
    .orderBy(desc(efforts.startsOn), asc(efforts.name), asc(efforts.id))
    .limit(limit);
}

/**
 * The brand's engagement, share-locked so it can't be archived while efforts join it, and only
 * if it's active.
 */
async function requireActiveEngagement(tx: ScopedTx, brandId: string, engagementId: string) {
  const [eng] = await tx
    .select({ status: engagements.status })
    .from(engagements)
    .where(and(eq(engagements.brandId, brandId), eq(engagements.id, engagementId)))
    .for("share");
  if (!eng) throw new GoalNotFoundError("no such engagement");
  if (eng.status !== "active") {
    throw new GoalRuleError("efforts can only join an active engagement; restore it first");
  }
}

/** Makes an effort by hand: no links yet, so it counts nothing until campaigns are moved in. */
export async function createEffort(
  tx: ScopedTx,
  input: {
    workspaceId: string;
    brandId: string;
    name: string;
    channel: EffortChannel;
    engagementId?: string | null;
    startsOn?: string | null;
    endsOn?: string | null;
  },
): Promise<string> {
  const startsOn = input.startsOn ?? null;
  const endsOn = input.endsOn ?? null;
  checkDates(startsOn, endsOn);
  if (input.engagementId) {
    await requireActiveEngagement(tx, input.brandId, input.engagementId);
  }
  const id = randomUUID();
  await tx.insert(efforts).values({
    workspaceId: input.workspaceId,
    id,
    brandId: input.brandId,
    engagementId: input.engagementId ?? null,
    name: checkName(input.name, 500),
    nameEdited: true,
    channel: input.channel,
    origin: "manual",
    startsOn,
    endsOn,
    datesEdited: startsOn !== null || endsOn !== null,
  });
  return id;
}

async function requireEfforts(tx: ScopedTx, brandId: string, ids: readonly string[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return unique;
  const found = await tx
    .select({ id: efforts.id })
    .from(efforts)
    .where(and(eq(efforts.brandId, brandId), inArray(efforts.id, unique)));
  if (found.length !== unique.length) throw new GoalNotFoundError("no such effort");
  return unique;
}

/** Assigns efforts to one of the same brand's engagements, or back to none. */
export async function assignEfforts(
  tx: ScopedTx,
  brandId: string,
  effortIds: readonly string[],
  engagementId: string | null,
): Promise<void> {
  const ids = await requireEfforts(tx, brandId, effortIds);
  if (ids.length === 0) return;
  if (engagementId !== null) {
    await requireActiveEngagement(tx, brandId, engagementId);
  }
  await tx
    .update(efforts)
    .set({ engagementId, updatedAt: new Date() })
    .where(and(eq(efforts.brandId, brandId), inArray(efforts.id, ids)));
}

/** Renames an effort. From then on discovery leaves its name alone. */
export async function renameEffort(
  tx: ScopedTx,
  brandId: string,
  id: string,
  name: string,
): Promise<void> {
  await requireEfforts(tx, brandId, [id]);
  await tx
    .update(efforts)
    .set({ name: checkName(name, 500), nameEdited: true, updatedAt: new Date() })
    .where(and(eq(efforts.brandId, brandId), eq(efforts.id, id)));
}

/** Sets an effort's dates. From then on discovery leaves them alone. */
export async function setEffortDates(
  tx: ScopedTx,
  brandId: string,
  id: string,
  startsOn: string | null,
  endsOn: string | null,
): Promise<void> {
  checkDates(startsOn, endsOn);
  await requireEfforts(tx, brandId, [id]);
  await tx
    .update(efforts)
    .set({ startsOn, endsOn, datesEdited: true, updatedAt: new Date() })
    .where(and(eq(efforts.brandId, brandId), eq(efforts.id, id)));
}

/** Archives or restores efforts. Archived efforts keep their links and targets. */
export async function setEffortStatus(
  tx: ScopedTx,
  brandId: string,
  effortIds: readonly string[],
  status: GoalStatus,
): Promise<void> {
  const ids = await requireEfforts(tx, brandId, effortIds);
  if (ids.length === 0) return;
  await tx
    .update(efforts)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(efforts.brandId, brandId), inArray(efforts.id, ids)));
}

/**
 * Merges efforts into one: their links move to `intoId`, and each emptied effort is archived, never
 * deleted, so its history and targets survive.
 *
 * It locks every effort involved before moving links, as removing a connection does, so the two
 * wait for each other. A discovery updating the same links first can still deadlock with it:
 * Postgres aborts one transaction, nothing is half done, and the caller should run it again on
 * error 40P01 (as the remove-connection action does).
 */
export async function mergeEfforts(
  tx: ScopedTx,
  brandId: string,
  intoId: string,
  fromIds: readonly string[],
): Promise<void> {
  const from = fromIds.filter((id) => id !== intoId);
  await requireEfforts(tx, brandId, [intoId, ...from]);
  if (from.length === 0) return;
  // Every effort involved, in id order, before any link moves: removeConnection locks efforts the
  // same way, so the two wait for each other instead of deadlocking on the links.
  await tx
    .select({ id: efforts.id })
    .from(efforts)
    .where(and(eq(efforts.brandId, brandId), inArray(efforts.id, [intoId, ...from])))
    .orderBy(asc(efforts.id))
    .for("update");
  const [into] = await tx
    .select({ status: efforts.status, datesEdited: efforts.datesEdited })
    .from(efforts)
    .where(and(eq(efforts.brandId, brandId), eq(efforts.id, intoId)));
  if (into?.status !== "active") {
    throw new GoalRuleError("campaigns can only be merged into an active effort; restore it first");
  }
  await tx
    .update(effortLinks)
    .set({ effortId: intoId })
    .where(and(eq(effortLinks.brandId, brandId), inArray(effortLinks.effortId, from)));
  await tx
    .update(efforts)
    .set({ merged: true, updatedAt: new Date() })
    .where(and(eq(efforts.brandId, brandId), eq(efforts.id, intoId)));
  await setEffortStatus(tx, brandId, from, "archived");
  // Its dates now span every campaign it holds, unless a person set them.
  if (!into.datesEdited) {
    const links = await tx
      .select({ firstDay: effortLinks.firstDay, lastDay: effortLinks.lastDay })
      .from(effortLinks)
      .where(and(eq(effortLinks.brandId, brandId), eq(effortLinks.effortId, intoId)));
    const dates = datesFromLinks(links, addDays(new Date().toISOString().slice(0, 10), -1));
    if (dates) {
      await tx
        .update(efforts)
        .set({ ...dates, updatedAt: new Date() })
        .where(and(eq(efforts.brandId, brandId), eq(efforts.id, intoId)));
    }
  }
}

/**
 * Tidies the efforts a removed connection fed, in the transaction that removed it, with the efforts
 * still locked by `removeConnection` (@backcast/db). An effort that held only that campaign and is
 * still as discovery left it goes: discovered, active, unassigned, no target, never renamed, merged
 * into, dated, owned, budgeted or given a goal type. Every other effort stays. One that still has
 * campaigns from other accounts gets its dates from those, unless a person set them. Returns how
 * many were deleted.
 */
export async function settleRemovedEfforts(
  tx: ScopedTx,
  brandId: string,
  effortIds: readonly string[],
): Promise<number> {
  let deleted = 0;
  const through = addDays(new Date().toISOString().slice(0, 10), -1);
  // In batches, so an account with tens of thousands of efforts stays under Postgres's limit on
  // bind parameters.
  for (const ids of batches(effortIds)) {
    const rows = await tx
      .select({
        id: efforts.id,
        origin: efforts.origin,
        status: efforts.status,
        engagementId: efforts.engagementId,
        nameEdited: efforts.nameEdited,
        merged: efforts.merged,
        datesEdited: efforts.datesEdited,
        startsOn: efforts.startsOn,
        endsOn: efforts.endsOn,
        ownerId: efforts.ownerId,
        budget: efforts.budget,
        goalType: efforts.goalType,
      })
      .from(efforts)
      .where(and(eq(efforts.brandId, brandId), inArray(efforts.id, ids)));
    const left = new Map<string, { firstDay: string | null; lastDay: string | null }[]>();
    for (const l of await tx
      .select({
        effortId: effortLinks.effortId,
        firstDay: effortLinks.firstDay,
        lastDay: effortLinks.lastDay,
      })
      .from(effortLinks)
      .where(and(eq(effortLinks.brandId, brandId), inArray(effortLinks.effortId, ids)))) {
      left.set(l.effortId, [...(left.get(l.effortId) ?? []), l]);
    }
    const targeted = new Set(
      (
        await tx
          .selectDistinct({ effortId: targets.effortId })
          .from(targets)
          .where(and(eq(targets.brandId, brandId), inArray(targets.effortId, ids)))
      ).map((t) => t.effortId),
    );
    const untouched = rows
      .filter(
        (e) =>
          !e.merged &&
          e.origin === "discovered" &&
          e.status === "active" &&
          e.engagementId === null &&
          !e.nameEdited &&
          !e.datesEdited &&
          e.ownerId === null &&
          e.budget === null &&
          e.goalType === null &&
          !targeted.has(e.id) &&
          !left.has(e.id),
      )
      .map((e) => e.id);
    if (untouched.length > 0) {
      await tx
        .delete(efforts)
        .where(and(eq(efforts.brandId, brandId), inArray(efforts.id, untouched)));
      deleted += untouched.length;
    }
    // Every effort that stays, unless a person set its dates: its dates come from the campaigns
    // it still holds. With none, or none with days yet, the old ones came from the removed account.
    const gone = new Set(untouched);
    for (const e of rows) {
      if (e.datesEdited || gone.has(e.id)) continue;
      const dates = datesFromLinks(left.get(e.id) ?? [], through) ?? {
        startsOn: null,
        endsOn: null,
      };
      if (dates.startsOn === e.startsOn && dates.endsOn === e.endsOn) continue;
      await tx
        .update(efforts)
        .set({ ...dates, updatedAt: new Date() })
        .where(and(eq(efforts.brandId, brandId), eq(efforts.id, e.id)));
    }
  }
  return deleted;
}

/** Deletes an effort with no links. One with links is archived instead (ADR 0011). */
export async function deleteEffort(tx: ScopedTx, brandId: string, id: string): Promise<void> {
  await requireEfforts(tx, brandId, [id]);
  const [linked] = await tx
    .select({ n: count() })
    .from(effortLinks)
    .where(and(eq(effortLinks.brandId, brandId), eq(effortLinks.effortId, id)));
  if ((linked?.n ?? 0) > 0) {
    throw new GoalRuleError("an effort with campaigns can't be deleted; archive it instead");
  }
  // Deleting would take its targets and their history with it.
  const [targeted] = await tx
    .select({ n: count() })
    .from(targets)
    .where(and(eq(targets.brandId, brandId), eq(targets.effortId, id)));
  if ((targeted?.n ?? 0) > 0) {
    throw new GoalRuleError("an effort with targets can't be deleted; archive it instead");
  }
  await tx.delete(efforts).where(and(eq(efforts.brandId, brandId), eq(efforts.id, id)));
}

// Targets

export interface TargetSummary {
  id: string;
  engagementId: string | null;
  effortId: string | null;
  metricKey: string;
  rule: TargetRule;
  period: TargetPeriod;
  visibility: TargetVisibility;
  reads: TargetReads | null;
  isPrimary: boolean;
  revenueScope: "whole_store" | "attributed" | null;
  revenueBasis: "net" | "gross" | null;
  /** The version in force on the day asked for, or null if none was. */
  value: string | null;
  validFrom: string | null;
}

/** Who is reading: a workspace member sees every target, a reader outside the team only `shared`. */
export type TargetReader = "internal" | "shared";

/**
 * A brand's targets with the value in force on `day`. A `shared` reader never receives an
 * internal target: the filter is here, not in any report's layout (ADR 0011).
 */
export async function listTargets(
  tx: ScopedTx,
  brandId: string,
  opts: { reader: TargetReader; day: string; engagementId?: string; effortId?: string },
): Promise<TargetSummary[]> {
  if (!DAY.test(opts.day)) throw new GoalRuleError(`${opts.day} is not a date (YYYY-MM-DD)`);
  return tx
    .select({
      id: targets.id,
      engagementId: targets.engagementId,
      effortId: targets.effortId,
      metricKey: targets.metricKey,
      rule: targets.rule,
      period: targets.period,
      visibility: targets.visibility,
      reads: targets.reads,
      isPrimary: targets.isPrimary,
      revenueScope: targets.revenueScope,
      revenueBasis: targets.revenueBasis,
      value: targetVersions.value,
      validFrom: targetVersions.validFrom,
    })
    .from(targets)
    .leftJoin(
      targetVersions,
      and(
        eq(targetVersions.workspaceId, targets.workspaceId),
        eq(targetVersions.targetId, targets.id),
        lte(targetVersions.validFrom, opts.day),
        or(isNull(targetVersions.validTo), gt(targetVersions.validTo, opts.day)),
      ),
    )
    .where(
      and(
        eq(targets.brandId, brandId),
        opts.reader === "shared" ? eq(targets.visibility, "shared") : undefined,
        opts.engagementId ? eq(targets.engagementId, opts.engagementId) : undefined,
        opts.effortId ? eq(targets.effortId, opts.effortId) : undefined,
      ),
    )
    .orderBy(desc(targets.isPrimary), asc(targets.metricKey), asc(targets.id));
}

export interface NewTarget {
  workspaceId: string;
  brandId: string;
  /** Exactly one of these. */
  engagementId?: string;
  effortId?: string;
  /**
   * A sourced key (`spend@meta-ads`, ADR 0042) or a blend's (`blend.total_ad_spend`), or for
   * efforts a catalog metric key (the efforts' own across their platforms). The caller checks it against the catalog and the brand's
   * blends.
   */
  metricKey: string;
  rule: TargetRule;
  period: TargetPeriod;
  value: string;
  validFrom: string;
  visibility?: TargetVisibility;
  /** The member making it; required for a target shared from the start (ADR 0011). */
  createdBy?: string;
  reads?: TargetReads;
  isPrimary?: boolean;
  revenueScope?: "whole_store" | "attributed";
  revenueBasis?: "net" | "gross";
}

const DECIMAL = /^-?\d{1,18}(\.\d{1,6})?$/;

/**
 * Whether a target's key names its source or is a team's blend (ADR 0042) or custom metric (ADR
 * 0045, which may read several sources), by its shape.
 */
const namesSource = (key: string) =>
  key.includes("@") || key.startsWith("blend.") || key.startsWith("metric.");

export async function createTarget(tx: ScopedTx, input: NewTarget): Promise<string> {
  if ((input.engagementId === undefined) === (input.effortId === undefined)) {
    throw new GoalRuleError("a target belongs to one engagement or one effort");
  }
  if (!DECIMAL.test(input.value)) throw new GoalRuleError(`${input.value} is not a number`);
  checkDates(input.validFrom, null);
  // A source says whose revenue it is, and a blend's parts each name theirs (ADR 0042).
  if (input.revenueScope !== undefined && namesSource(input.metricKey)) {
    throw new GoalRuleError("a target on a source or a blend takes no revenue scope");
  }
  const shared = input.visibility === "shared";
  if (shared && input.createdBy === undefined) {
    throw new GoalRuleError("a target shared from the start records who shared it");
  }
  // The engagement or effort must be this brand's and still active: an archived one is closed.
  const { engagementId, effortId } = input;
  const [owner] =
    engagementId !== undefined
      ? await tx
          .select({ status: engagements.status })
          .from(engagements)
          .where(and(eq(engagements.brandId, input.brandId), eq(engagements.id, engagementId)))
      : effortId !== undefined
        ? await tx
            .select({ status: efforts.status })
            .from(efforts)
            .where(and(eq(efforts.brandId, input.brandId), eq(efforts.id, effortId)))
        : [];
  if (!owner) throw new GoalNotFoundError("no such engagement or effort");
  if (owner.status === "archived") {
    throw new GoalRuleError(
      `an archived ${input.engagementId ? "engagement" : "effort"} takes no new targets`,
    );
  }
  const now = new Date();
  const id = randomUUID();
  await uniquely(
    "this already has a target for that metric, period and revenue choice, or already has a primary target",
    () =>
      tx.insert(targets).values({
        workspaceId: input.workspaceId,
        id,
        brandId: input.brandId,
        engagementId: input.engagementId ?? null,
        effortId: input.effortId ?? null,
        metricKey: input.metricKey,
        rule: input.rule,
        period: input.period,
        visibility: input.visibility ?? "internal",
        ...(shared ? { visibilityChangedAt: now, visibilityChangedBy: input.createdBy } : {}),
        reads: input.engagementId === undefined ? null : (input.reads ?? "brand"),
        isPrimary: input.isPrimary ?? false,
        revenueScope: input.revenueScope ?? null,
        revenueBasis: input.revenueBasis ?? null,
      }),
  );
  await tx.insert(targetVersions).values({
    workspaceId: input.workspaceId,
    targetId: id,
    validFrom: input.validFrom,
    value: input.value,
  });
  return id;
}

/**
 * Changes a target's value from a day on. The version in force then ends the day before, so history
 * is still judged on the value that applied at the time. A day before every value set so far
 * starts the target earlier: the new value runs up to the first one, and nothing in force changes.
 * A day between set values is refused, since it would rewrite history.
 */
export async function setTargetValue(
  tx: ScopedTx,
  brandId: string,
  targetId: string,
  value: string,
  from: string,
): Promise<void> {
  if (!DECIMAL.test(value)) throw new GoalRuleError(`${value} is not a number`);
  checkDates(from, null);
  // Locked, so two changes to one target's value take turns and both see the rules.
  const [target] = await tx
    .select({ workspaceId: targets.workspaceId })
    .from(targets)
    .where(and(eq(targets.brandId, brandId), eq(targets.id, targetId)))
    .for("update");
  if (!target) throw new GoalNotFoundError("no such target");
  const later = await tx
    .select({ validFrom: targetVersions.validFrom })
    .from(targetVersions)
    .where(and(eq(targetVersions.targetId, targetId), gt(targetVersions.validFrom, from)))
    .orderBy(asc(targetVersions.validFrom))
    .limit(1);
  const [next] = later;
  const [anyBefore] = await tx
    .select({ validFrom: targetVersions.validFrom })
    .from(targetVersions)
    .where(and(eq(targetVersions.targetId, targetId), lte(targetVersions.validFrom, from)))
    .limit(1);
  if (next && !anyBefore) {
    // Before every value set so far: the target now starts earlier, with this value until the
    // first one already set. Nothing already in force changes.
    await tx.insert(targetVersions).values({
      workspaceId: target.workspaceId,
      targetId,
      validFrom: from,
      validTo: next.validFrom,
      value,
    });
    return;
  }
  if (next) {
    const [last] = await tx
      .select({ validFrom: targetVersions.validFrom })
      .from(targetVersions)
      .where(eq(targetVersions.targetId, targetId))
      .orderBy(desc(targetVersions.validFrom))
      .limit(1);
    throw new GoalRuleError(
      `the latest value is set from ${last?.validFrom ?? next.validFrom}: change from that day or later`,
    );
  }
  // Replacing the value from the same day: update it in place.
  const same = await tx
    .update(targetVersions)
    .set({ value })
    .where(and(eq(targetVersions.targetId, targetId), eq(targetVersions.validFrom, from)))
    .returning({ validFrom: targetVersions.validFrom });
  if (same.length > 0) return;
  await tx
    .update(targetVersions)
    .set({ validTo: from })
    .where(and(eq(targetVersions.targetId, targetId), isNull(targetVersions.validTo)));
  await tx.insert(targetVersions).values({
    workspaceId: target.workspaceId,
    targetId,
    validFrom: from,
    value,
  });
}

export interface TargetVersion {
  value: string;
  validFrom: string;
  /** The day the next value took over, or null for the value in force now. */
  validTo: string | null;
}

/**
 * A target's values over time, latest first: what it was, from when, until when. A `shared` reader
 * never receives an internal target's history: it gets GoalNotFoundError, as for no target at all.
 */
export async function listTargetVersions(
  tx: ScopedTx,
  brandId: string,
  targetId: string,
  opts: { reader: TargetReader },
): Promise<TargetVersion[]> {
  const [target] = await tx
    .select({ id: targets.id })
    .from(targets)
    .where(
      and(
        eq(targets.brandId, brandId),
        eq(targets.id, targetId),
        opts.reader === "shared" ? eq(targets.visibility, "shared") : undefined,
      ),
    );
  if (!target) throw new GoalNotFoundError("no such target");
  return tx
    .select({
      value: targetVersions.value,
      validFrom: targetVersions.validFrom,
      validTo: targetVersions.validTo,
    })
    .from(targetVersions)
    .where(eq(targetVersions.targetId, targetId))
    .orderBy(desc(targetVersions.validFrom));
}

/** Shares a target, or makes it internal again. An explicit change, never a side effect. */
export async function setTargetVisibility(
  tx: ScopedTx,
  brandId: string,
  targetId: string,
  visibility: TargetVisibility,
  /** The member making the change; recorded on the target. */
  userId: string,
): Promise<void> {
  const now = new Date();
  // Only a real change is recorded: setting what's already set keeps who did it first.
  const done = await tx
    .update(targets)
    .set({ visibility, visibilityChangedAt: now, visibilityChangedBy: userId, updatedAt: now })
    .where(
      and(
        eq(targets.brandId, brandId),
        eq(targets.id, targetId),
        ne(targets.visibility, visibility),
      ),
    )
    .returning({ id: targets.id });
  if (done.length > 0) return;
  const [exists] = await tx
    .select({ id: targets.id })
    .from(targets)
    .where(and(eq(targets.brandId, brandId), eq(targets.id, targetId)));
  if (!exists) throw new GoalNotFoundError("no such target");
}

/**
 * Points targets at another metric key (ADR 0042): a blend a person accepted in place of the total
 * of several sources the targets added, or the one source a target read, named by the move to
 * sources. Each keeps its rule, period, visibility, values and history; its revenue scope goes,
 * since the new key names its sources. One whose engagement or effort already has a target on that
 * key, period and basis stays as it was. Each move is kept in the target's change log, as the
 * member's (`by`, a user id) or Backcast's (`null`). Returns the ids it moved.
 */
export async function pointTargetsAt(
  tx: ScopedTx,
  brandId: string,
  targetIds: readonly string[],
  metricKey: string,
  by: ChangedBy,
): Promise<string[]> {
  const moved: string[] = [];
  for (const id of new Set(targetIds)) {
    const [t] = await tx
      .select({
        metricKey: targets.metricKey,
        engagementId: targets.engagementId,
        effortId: targets.effortId,
        period: targets.period,
        revenueBasis: targets.revenueBasis,
      })
      .from(targets)
      .where(and(eq(targets.brandId, brandId), eq(targets.id, id)))
      .for("update");
    if (!t) continue;
    const [taken] = await tx
      .select({ id: targets.id })
      .from(targets)
      .where(
        and(
          eq(targets.brandId, brandId),
          t.engagementId !== null
            ? eq(targets.engagementId, t.engagementId)
            : t.effortId !== null
              ? eq(targets.effortId, t.effortId)
              : undefined,
          eq(targets.metricKey, metricKey),
          eq(targets.period, t.period),
          isNull(targets.revenueScope),
          t.revenueBasis === null
            ? isNull(targets.revenueBasis)
            : eq(targets.revenueBasis, t.revenueBasis),
        ),
      );
    if (taken) continue;
    await tx
      .update(targets)
      .set({ metricKey, revenueScope: null, updatedAt: new Date() })
      .where(and(eq(targets.brandId, brandId), eq(targets.id, id)));
    const detail = metricKey.startsWith("blend.")
      ? { action: "blend" as const, from: t.metricKey, to: metricKey }
      : { action: "source" as const, from: t.metricKey, to: metricKey };
    await recordTargetChange(tx, { targetId: id, detail, by });
    moved.push(id);
  }
  return moved;
}

/**
 * The providers an effort's links read, or every effort's of an engagement: the sources its
 * targets add up (ADR 0042, settled answer 4: an effort across platforms is the team's own blend).
 * Sorted, each once.
 */
export async function linkProviders(
  tx: ScopedTx,
  brandId: string,
  of: { effortId: string } | { engagementId: string },
): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ provider: connections.provider })
    .from(effortLinks)
    .innerJoin(
      connections,
      and(
        eq(connections.workspaceId, effortLinks.workspaceId),
        eq(connections.id, effortLinks.connectionId),
      ),
    )
    .innerJoin(
      efforts,
      and(eq(efforts.workspaceId, effortLinks.workspaceId), eq(efforts.id, effortLinks.effortId)),
    )
    .where(
      and(
        eq(effortLinks.brandId, brandId),
        "effortId" in of
          ? eq(effortLinks.effortId, of.effortId)
          : eq(efforts.engagementId, of.engagementId),
      ),
    );
  return rows.map((r) => r.provider).sort();
}

export async function deleteTarget(tx: ScopedTx, brandId: string, targetId: string) {
  const done = await tx
    .delete(targets)
    .where(and(eq(targets.brandId, brandId), eq(targets.id, targetId)))
    .returning({ id: targets.id });
  if (done.length === 0) throw new GoalNotFoundError("no such target");
}
