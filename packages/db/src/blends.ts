// Blends (ADR 0042, migration 0079), through the RLS-scoped transaction. Run each inside
// withMember; the caller decides who may change them (owners and admins, as with fields). Every
// helper that stores a definition takes the semantic layer's check of its parts against the
// catalog (`checkBlend`), so an invalid blend can't be stored. Nothing here adds sources: a blend
// is only ever one a person built or accepted.
import {
  BlendChangeDetail,
  BlendDefinition,
  BlendEdit,
  BlendInput,
  blendSources,
  diffBlend,
  OfferPrevious,
  OfferReplaces,
  type BlendOfferOrigin,
  type BlendOfferStatus,
  type CustomMetricUnit,
} from "@backcast/core";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { readersOfMetric, readersText as metricReadersText } from "./custom-metrics.ts";
import { blendChanges, blendOffers, blends } from "./schema/blends.ts";
import { customMetrics } from "./schema/custom-metrics.ts";
import { efforts, engagements, targets } from "./schema/goals.ts";
import { reports, reportVersions } from "./schema/reports.ts";
import type { ScopedTx } from "./tenant.ts";

/** A change the rules don't allow, in words a person can act on. */
export class BlendError extends Error {
  override readonly name = "BlendError";
}

export interface BlendRecord extends BlendEdit {
  id: string;
  /** Null for a workspace template. */
  brandId: string | null;
  key: string;
  templateKey: string | null;
  archivedAt: Date | null;
  createdBy: string | null;
  createdAt: Date;
  updatedBy: string | null;
  updatedAt: Date;
}

export interface BlendChangeRecord {
  id: string;
  detail: BlendChangeDetail;
  changedBy: string | null;
  changedAt: Date;
}

export interface BlendOfferRecord {
  id: string;
  brandId: string;
  templateKey: string | null;
  origin: BlendOfferOrigin;
  blend: BlendInput;
  status: BlendOfferStatus;
  offeredAt: Date;
  decidedBy: string | null;
  decidedAt: Date | null;
  blendId: string | null;
  /** For an offer the migration built from an old metric: which, and its value then. */
  replaces: OfferReplaces | null;
  previous: OfferPrevious | null;
}

function problem(error: { issues: readonly { path: PropertyKey[]; message: string }[] }): string {
  const issue = error.issues[0];
  return `${issue?.path.map(String).join(".") || "Blend"}: ${issue?.message ?? "invalid"}`;
}

/** What a blend's check is told besides its definition. */
export interface BlendCheckContext {
  /** For a workspace template, which no brand's connection can be part of. */
  template: boolean;
  /** The transaction the blend is stored in, for a check that reads the brand's other metrics. */
  tx: ScopedTx;
  /** Null for a workspace template. */
  brandId: string | null;
  key: string;
  /** The unit the team chose, if any (ADR 0044). */
  unit?: CustomMetricUnit | undefined;
}

/**
 * Checks a definition against the metric catalog: the semantic layer's `checkBlend` for sums and
 * ratios, or `checkBlendDefinition`, which also checks a calculated blend (ADR 0044) against the
 * brand's other metrics and says its unit. Returns why it can't be stored, or null or its unit
 * when it can.
 */
export type BlendCheck = (
  definition: BlendDefinition,
  opts: BlendCheckContext,
) => BlendCheckAnswer | Promise<BlendCheckAnswer>;

/** A refusal in words, or null or the blend's unit when it can be stored. */
export type BlendCheckAnswer = string | null | { unit: CustomMetricUnit | null };

async function validInput(
  input: BlendInput,
  check: BlendCheck,
  context: Omit<BlendCheckContext, "key" | "unit">,
): Promise<BlendInput> {
  const parsed = BlendInput.safeParse(input);
  if (!parsed.success) throw new BlendError(problem(parsed.error));
  const unit = await checked(parsed.data.definition, check, {
    ...context,
    key: parsed.data.key,
    unit: parsed.data.unit,
  });
  return withUnit(parsed.data, unit);
}

/** The blend with the unit its check gave, else its own. */
function withUnit<T extends BlendEdit>(blend: T, unit: CustomMetricUnit | null | undefined): T {
  const { unit: own, ...rest } = blend;
  const chosen = unit ?? own;
  return (chosen ? { ...rest, unit: chosen } : rest) as T;
}

/** Throws the check's refusal; otherwise the unit it gave, if any. */
async function checked(
  definition: BlendDefinition,
  check: BlendCheck,
  context: BlendCheckContext,
): Promise<CustomMetricUnit | null> {
  const answer = await check(definition, context);
  if (typeof answer === "string") throw new BlendError(answer);
  return answer?.unit ?? null;
}

function toRecord(row: typeof blends.$inferSelect): BlendRecord {
  return {
    id: row.id,
    brandId: row.brandId,
    key: row.key,
    label: row.label,
    direction: row.direction,
    ...(row.unit ? { unit: row.unit } : {}),
    definition: BlendDefinition.parse(row.definition),
    templateKey: row.templateKey,
    archivedAt: row.archivedAt,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt,
  };
}

function toOffer(row: typeof blendOffers.$inferSelect): BlendOfferRecord {
  return {
    id: row.id,
    brandId: row.brandId,
    templateKey: row.templateKey,
    origin: row.origin,
    blend: BlendInput.parse(row.blend),
    status: row.status,
    offeredAt: row.offeredAt,
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt,
    blendId: row.blendId,
    replaces: row.replaces === null ? null : OfferReplaces.parse(row.replaces),
    previous: row.previous === null ? null : OfferPrevious.parse(row.previous),
  };
}

async function log(
  tx: ScopedTx,
  workspaceId: string,
  blendId: string,
  userId: string | null,
  detail: BlendChangeDetail,
): Promise<void> {
  await tx.insert(blendChanges).values({
    workspaceId,
    id: randomUUID(),
    blendId,
    action: detail.action,
    detail,
    changedBy: userId,
    // Each entry its own time, so a change log keeps its order inside one transaction too.
    changedAt: sql`clock_timestamp()`,
  });
}

/**
 * A brand's blends by key, or the workspace's templates (`brandId` null). Archived ones only with
 * `archived`.
 */
export async function listBlends(
  tx: ScopedTx,
  brandId: string | null,
  opts: { archived?: boolean } = {},
): Promise<BlendRecord[]> {
  const rows = await tx
    .select()
    .from(blends)
    .where(
      and(
        brandId === null ? isNull(blends.brandId) : eq(blends.brandId, brandId),
        opts.archived ? undefined : isNull(blends.archivedAt),
      ),
    )
    .orderBy(asc(blends.key));
  return rows.map(toRecord);
}

/** One blend, archived or not. Null when there's no such blend in this workspace. */
export async function getBlend(tx: ScopedTx, id: string): Promise<BlendRecord | null> {
  const [row] = await tx.select().from(blends).where(eq(blends.id, id));
  return row ? toRecord(row) : null;
}

/** A blend's change log, newest first. */
export async function listBlendChanges(
  tx: ScopedTx,
  blendId: string,
): Promise<BlendChangeRecord[]> {
  const rows = await tx
    .select()
    .from(blendChanges)
    .where(eq(blendChanges.blendId, blendId))
    .orderBy(desc(blendChanges.changedAt));
  return rows.map((r) => ({
    id: r.id,
    detail: BlendChangeDetail.parse(r.detail),
    changedBy: r.changedBy,
    changedAt: r.changedAt,
  }));
}

export interface NewBlend {
  workspaceId: string;
  /** Null for a workspace template. */
  brandId: string | null;
  /** The member making it, or null for one Backcast made (the demo). */
  userId: string | null;
  blend: BlendInput;
  /** The ready-made blend it comes from, if any. */
  templateKey?: string | null;
}

/** Makes a blend and logs it. A key the brand (or the workspace's templates) already has is refused. */
export async function createBlend(
  tx: ScopedTx,
  input: NewBlend,
  check: BlendCheck,
): Promise<string> {
  const blend = await validInput(input.blend, check, {
    template: input.brandId === null,
    tx,
    brandId: input.brandId,
  });
  // A custom metric's key and a blend's are one namespace (ADR 0044): the builder turns one into
  // the other when a second source joins.
  const [metric] = await tx
    .select({ id: customMetrics.id })
    .from(customMetrics)
    .where(
      and(
        input.brandId === null
          ? isNull(customMetrics.brandId)
          : eq(customMetrics.brandId, input.brandId),
        eq(customMetrics.key, blend.key),
      ),
    );
  if (metric) throw new BlendError(`There's already a custom metric called ${blend.key}`);
  const id = randomUUID();
  const rows = await tx
    .insert(blends)
    .values({
      workspaceId: input.workspaceId,
      id,
      brandId: input.brandId,
      key: blend.key,
      label: blend.label,
      direction: blend.direction,
      unit: blend.unit ?? null,
      definition: blend.definition,
      templateKey: input.templateKey ?? null,
      createdBy: input.userId,
      updatedBy: input.userId,
    })
    .onConflictDoNothing({ target: [blends.workspaceId, blends.brandId, blends.key] })
    .returning({ id: blends.id });
  if (rows.length === 0) throw new BlendError(`There's already a blend called ${blend.key}`);
  const made = {
    label: blend.label,
    direction: blend.direction,
    ...(blend.unit ? { unit: blend.unit } : {}),
    definition: blend.definition,
  };
  await log(tx, input.workspaceId, id, input.userId, { action: "created", blend: made });
  return id;
}

/**
 * Changes a blend's label, direction and definition, and logs what changed. Its key stays. The
 * new definition applies to every date. False when there's no such blend; an edit that changes
 * nothing is not logged.
 */
export async function updateBlend(
  tx: ScopedTx,
  id: string,
  userId: string,
  edit: BlendEdit,
  check: BlendCheck,
): Promise<boolean> {
  const [row] = await tx.select().from(blends).where(eq(blends.id, id)).for("update");
  if (!row) return false;
  const parsed = BlendEdit.safeParse(edit);
  if (!parsed.success) throw new BlendError(problem(parsed.error));
  const unit = await checked(parsed.data.definition, check, {
    template: row.brandId === null,
    tx,
    brandId: row.brandId,
    key: row.key,
    unit: parsed.data.unit,
  });
  const before = toRecord(row);
  // A check that gives no unit, and an edit that names none, keep the one it has.
  const after = withUnit(parsed.data, unit ?? before.unit);
  const changes = diffBlend(before, after);
  if (!changes) return true;
  await tx
    .update(blends)
    .set({ ...after, unit: after.unit ?? null, updatedBy: userId, updatedAt: sql`now()` })
    .where(eq(blends.id, id));
  await log(tx, row.workspaceId, id, userId, { action: "edited", changes });
  return true;
}

/**
 * Archives a blend, or brings it back. Archived blends leave the pickers, and whatever reads them
 * keeps working. False when there's no such blend; no change is not logged.
 */
export async function setBlendArchived(
  tx: ScopedTx,
  id: string,
  userId: string,
  archived: boolean,
): Promise<boolean> {
  const [row] = await tx.select().from(blends).where(eq(blends.id, id)).for("update");
  if (!row) return false;
  if ((row.archivedAt !== null) === archived) return true;
  await tx
    .update(blends)
    .set({
      archivedAt: archived ? sql`now()` : null,
      updatedBy: userId,
      updatedAt: sql`now()`,
    })
    .where(eq(blends.id, id));
  await log(tx, row.workspaceId, id, userId, { action: archived ? "archived" : "restored" });
  return true;
}

/**
 * The brand's reports that read a blend, by id and name: its draft, or any version saved or
 * published since, names `blend.<key>` (ADR 0042). A published version stays readable, so a blend
 * one of them reads is read even after the draft drops it.
 */
export async function reportsReadingBlend(
  tx: ScopedTx,
  brandId: string,
  key: string,
): Promise<{ id: string; name: string }[]> {
  // Quoted, so `blend.mer` never matches `blend.mer_2`; a key is lowercase letters, digits and _.
  const needle = JSON.stringify(`blend.${key}`);
  const reads = (column: typeof reports.definition | typeof reportVersions.definition) =>
    sql`position(${needle} in ${column}::text) > 0`;
  const drafts = await tx
    .select({ id: reports.id, name: reports.name })
    .from(reports)
    .where(and(eq(reports.brandId, brandId), reads(reports.definition)));
  const versions = await tx
    .selectDistinct({ id: reports.id, name: reports.name })
    .from(reportVersions)
    .innerJoin(
      reports,
      and(
        eq(reports.workspaceId, reportVersions.workspaceId),
        eq(reports.id, reportVersions.reportId),
      ),
    )
    .where(and(eq(reports.brandId, brandId), reads(reportVersions.definition)));
  const byId = new Map([...drafts, ...versions].map((r) => [r.id, r]));
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The brand's targets that read a blend (ADR 0042, step 7): set on `blend.<key>`, on an engagement
 * or an effort, archived ones included, each by id and the name of what it's set on.
 */
export async function targetsReadingBlend(
  tx: ScopedTx,
  brandId: string,
  key: string,
): Promise<{ id: string; owner: string }[]> {
  const rows = await tx
    .select({ id: targets.id, engagement: engagements.name, effort: efforts.name })
    .from(targets)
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
    .where(and(eq(targets.brandId, brandId), eq(targets.metricKey, `blend.${key}`)));
  return rows
    .map((r) => ({ id: r.id, owner: r.engagement ?? r.effort ?? "" }))
    .sort((a, b) => a.owner.localeCompare(b.owner) || a.id.localeCompare(b.id));
}

/** "the report “A”", "the reports “A”, “B”": what reads a blend, for a refusal in words. */
function readersText(
  reports: readonly { name: string }[],
  owners: readonly { owner: string }[],
): string {
  const quoted = (names: readonly string[]) => [...new Set(names)].map((n) => `“${n}”`).join(", ");
  const parts: string[] = [];
  if (reports.length > 0) {
    parts.push(
      `${reports.length === 1 ? "the report" : "the reports"} ${quoted(reports.map((r) => r.name))}`,
    );
  }
  if (owners.length > 0) {
    parts.push(
      `${owners.length === 1 ? "a target on" : "targets on"} ${quoted(owners.map((o) => o.owner))}`,
    );
  }
  return parts.join(" and ");
}

/**
 * Deletes a blend and its change log. A blend a report reads, or a version of one, or a target
 * reads can't be deleted, only archived (ADR 0042): that's a `BlendError` naming what reads it,
 * and nothing changes. An accepted offer that made it stays accepted. False when there's no such
 * blend.
 */
export async function deleteBlend(tx: ScopedTx, id: string): Promise<boolean> {
  const blend = await getBlend(tx, id);
  if (!blend) return false;
  if (blend.brandId !== null) {
    const readers = await reportsReadingBlend(tx, blend.brandId, blend.key);
    const owners = await targetsReadingBlend(tx, blend.brandId, blend.key);
    if (readers.length > 0 || owners.length > 0) {
      const one = readers.length + owners.length === 1;
      throw new BlendError(
        `${blend.label} can't be deleted: ${readersText(readers, owners)} ${one ? "reads" : "read"} it. Archive it instead.`,
      );
    }
  }
  // A custom metric or a calculated blend that reads it (ADR 0044) keeps it too.
  const readers = await readersOfMetric(tx, blend.brandId, `blend.${blend.key}`, blend.id);
  const count = readers.customMetrics.length + readers.blends.length;
  if (count > 0) {
    const text = metricReadersText({ ...readers, reports: [], targets: [] });
    throw new BlendError(
      `${blend.label} can't be deleted: ${text} ${count === 1 ? "reads" : "read"} it. Archive it instead.`,
    );
  }
  const rows = await tx.delete(blends).where(eq(blends.id, id)).returning({ id: blends.id });
  return rows.length > 0;
}

export interface NewBlendOffer {
  workspaceId: string;
  brandId: string;
  /** The template in code it comes from; null for one built from an old metric's parts. */
  templateKey: string | null;
  origin: BlendOfferOrigin;
  /** The blend it would make, with the parts the brand has now. */
  blend: BlendInput;
  /**
   * From the migration (ADR 0042): the old metric it stands in for, and that metric's value as
   * Backcast added it up, shown beside the offer. Kept as they were when not given again.
   */
  replaces?: OfferReplaces;
  previous?: OfferPrevious;
}

/**
 * Offers a ready-made blend to a brand. A new offer is open. An open one takes the parts the brand
 * has now. A declined one stays declined unless the brand gained a source the offer reads, which
 * opens it again. An accepted one stays as it is. Returns the offer's status after.
 */
export async function offerBlend(
  tx: ScopedTx,
  offer: NewBlendOffer,
  check: BlendCheck,
): Promise<BlendOfferStatus> {
  const blend = await validInput(offer.blend, check, {
    template: false,
    tx,
    brandId: offer.brandId,
  });
  const inserted = await tx
    .insert(blendOffers)
    .values({
      workspaceId: offer.workspaceId,
      id: randomUUID(),
      brandId: offer.brandId,
      templateKey: offer.templateKey,
      origin: offer.origin,
      key: blend.key,
      blend,
      replaces: offer.replaces ? OfferReplaces.parse(offer.replaces) : null,
      previous: offer.previous ? OfferPrevious.parse(offer.previous) : null,
    })
    .onConflictDoNothing({
      target: [blendOffers.workspaceId, blendOffers.brandId, blendOffers.key],
    })
    .returning({ id: blendOffers.id });
  if (inserted.length > 0) return "open";

  const [row] = await tx
    .select()
    .from(blendOffers)
    .where(and(eq(blendOffers.brandId, offer.brandId), eq(blendOffers.key, blend.key)))
    .for("update");
  if (!row) throw new BlendError(`No offer of ${blend.key} for this brand`);
  const existing = toOffer(row);
  if (existing.status === "accepted") return "accepted";
  if (existing.status === "declined") {
    const declined = new Set(blendSources(existing.blend.definition));
    const gained = blendSources(blend.definition).some((s) => !declined.has(s));
    if (!gained) return "declined";
  }
  await tx
    .update(blendOffers)
    .set({
      templateKey: offer.templateKey,
      origin: offer.origin,
      blend,
      ...(offer.replaces ? { replaces: OfferReplaces.parse(offer.replaces) } : {}),
      ...(offer.previous ? { previous: OfferPrevious.parse(offer.previous) } : {}),
      status: "open",
      offeredAt: sql`now()`,
      decidedBy: null,
      decidedAt: null,
    })
    .where(eq(blendOffers.id, row.id));
  return "open";
}

/** A brand's offers by key, or only those of one status. */
export async function listBlendOffers(
  tx: ScopedTx,
  brandId: string,
  status?: BlendOfferStatus,
): Promise<BlendOfferRecord[]> {
  const rows = await tx
    .select()
    .from(blendOffers)
    .where(
      and(eq(blendOffers.brandId, brandId), status ? eq(blendOffers.status, status) : undefined),
    )
    .orderBy(asc(blendOffers.key));
  return rows.map(toOffer);
}

async function openOffer(tx: ScopedTx, id: string) {
  const [row] = await tx
    .select()
    .from(blendOffers)
    .where(and(eq(blendOffers.id, id), eq(blendOffers.status, "open")))
    .for("update");
  return row;
}

/**
 * Accepts an open offer: the brand gets an ordinary blend, made by the member who accepted and
 * marked as from its template. Returns the blend's id, or null when there's no open offer of
 * that id. Throws BlendError when the brand already has a blend of the offer's key.
 */
export async function acceptBlendOffer(
  tx: ScopedTx,
  id: string,
  userId: string,
  check: BlendCheck,
): Promise<string | null> {
  const row = await openOffer(tx, id);
  if (!row) return null;
  const offer = toOffer(row);
  const blendId = await createBlend(
    tx,
    {
      workspaceId: row.workspaceId,
      brandId: offer.brandId,
      userId,
      blend: offer.blend,
      templateKey: offer.templateKey,
    },
    check,
  );
  await tx
    .update(blendOffers)
    .set({ status: "accepted", decidedBy: userId, decidedAt: sql`now()`, blendId })
    .where(eq(blendOffers.id, id));
  return blendId;
}

/** Declines an open offer, and records who and when. False when there's no open offer of that id. */
export async function declineBlendOffer(
  tx: ScopedTx,
  id: string,
  userId: string,
): Promise<boolean> {
  const row = await openOffer(tx, id);
  if (!row) return false;
  await tx
    .update(blendOffers)
    .set({ status: "declined", decidedBy: userId, decidedAt: sql`now()` })
    .where(eq(blendOffers.id, id));
  return true;
}
