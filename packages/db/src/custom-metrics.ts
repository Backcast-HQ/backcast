// Custom metrics (ADR 0044, Decision 9, migration 0086), through the RLS-scoped transaction. Run
// each inside withMember; the caller decides who may change them (owners and admins, as with
// fields and blends). Every helper that stores a definition takes the semantic layer's check
// (`checkCustomMetric`): what it reads exists, its units agree, it never reads itself, and which
// sources it reads. So an invalid custom metric can't be stored. One that reads several sources is
// stored with no source and asked for as `metric.<key>` (ADR 0045).
import {
  CustomMetricChangeDetail,
  CustomMetricEdit,
  CustomMetricInput,
  customMetricQueryKey,
  diffCustomMetric,
  MetricNode,
  type CustomMetricUnit,
} from "@backcast/core";
import { and, asc, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { blends } from "./schema/blends.ts";
import { customMetricChanges, customMetrics } from "./schema/custom-metrics.ts";
import { efforts, engagements, targets } from "./schema/goals.ts";
import { reportsReadingKey } from "./lookups.ts";
import type { ScopedTx } from "./tenant.ts";

/** A change the rules don't allow, in words a person can act on. */
export class CustomMetricError extends Error {
  override readonly name = "CustomMetricError";
}

export interface CustomMetricRecord extends CustomMetricEdit {
  id: string;
  /** Null for a workspace template. */
  brandId: string | null;
  key: string;
  /** The one source it reads, or null when it reads several (ADR 0045). */
  source: string | null;
  /** What it's asked for by: `metric.<key>@<source>`, or `metric.<key>` across sources. */
  queryKey: string;
  archivedAt: Date | null;
  createdBy: string | null;
  createdAt: Date;
  updatedBy: string | null;
  updatedAt: Date;
}

export interface CustomMetricChangeRecord {
  id: string;
  detail: CustomMetricChangeDetail;
  changedBy: string | null;
  changedAt: Date;
}

/** What the semantic layer's check is given: the metric as it would be stored. */
export interface CustomMetricCandidate {
  /** Null for a workspace template, which no one brand's connection can be part of. */
  brandId: string | null;
  key: string;
  unit: CustomMetricUnit;
  definition: MetricNode;
  /** The metric being edited, or null for a new one. */
  id: string | null;
}

/**
 * The semantic layer's check of a definition (`checkCustomMetric`): the sources it reads, or why
 * it can't be stored.
 */
export type CustomMetricCheck = (
  tx: ScopedTx,
  metric: CustomMetricCandidate,
) => Promise<{ sources: string[] } | { problem: string }>;

function problem(error: { issues: readonly { path: PropertyKey[]; message: string }[] }): string {
  const issue = error.issues[0];
  return `${issue?.path.map(String).join(".") || "Metric"}: ${issue?.message ?? "invalid"}`;
}

async function checked(
  tx: ScopedTx,
  check: CustomMetricCheck,
  candidate: CustomMetricCandidate,
): Promise<string[]> {
  const answer = await check(tx, candidate);
  if ("problem" in answer) throw new CustomMetricError(answer.problem);
  return answer.sources;
}

function toRecord(row: typeof customMetrics.$inferSelect): CustomMetricRecord {
  return {
    id: row.id,
    brandId: row.brandId,
    key: row.key,
    source: row.source,
    queryKey: customMetricQueryKey(row.key, row.source),
    label: row.label,
    unit: row.unit,
    direction: row.direction,
    definition: MetricNode.parse(row.definition),
    archivedAt: row.archivedAt,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt,
  };
}

async function log(
  tx: ScopedTx,
  workspaceId: string,
  customMetricId: string,
  userId: string | null,
  detail: CustomMetricChangeDetail,
): Promise<void> {
  await tx.insert(customMetricChanges).values({
    workspaceId,
    id: randomUUID(),
    customMetricId,
    action: detail.action,
    detail,
    changedBy: userId,
    // Each entry its own time, so a change log keeps its order inside one transaction too.
    changedAt: sql`clock_timestamp()`,
  });
}

const ofBrand = (
  column: typeof customMetrics.brandId | typeof blends.brandId,
  id: string | null,
) => (id === null ? isNull(column) : eq(column, id));

/**
 * A brand's custom metrics by key, or the workspace's templates (`brandId` null). Archived ones
 * only with `archived`.
 */
export async function listCustomMetrics(
  tx: ScopedTx,
  brandId: string | null,
  opts: { archived?: boolean } = {},
): Promise<CustomMetricRecord[]> {
  const rows = await tx
    .select()
    .from(customMetrics)
    .where(
      and(
        ofBrand(customMetrics.brandId, brandId),
        opts.archived ? undefined : isNull(customMetrics.archivedAt),
      ),
    )
    .orderBy(asc(customMetrics.key));
  return rows.map(toRecord);
}

/** One custom metric, archived or not. Null when there's no such metric in this workspace. */
export async function getCustomMetric(
  tx: ScopedTx,
  id: string,
): Promise<CustomMetricRecord | null> {
  const [row] = await tx.select().from(customMetrics).where(eq(customMetrics.id, id));
  return row ? toRecord(row) : null;
}

/** A custom metric's change log, newest first. */
export async function listCustomMetricChanges(
  tx: ScopedTx,
  customMetricId: string,
): Promise<CustomMetricChangeRecord[]> {
  const rows = await tx
    .select()
    .from(customMetricChanges)
    .where(eq(customMetricChanges.customMetricId, customMetricId))
    .orderBy(desc(customMetricChanges.changedAt));
  return rows.map((r) => ({
    id: r.id,
    detail: CustomMetricChangeDetail.parse(r.detail),
    changedBy: r.changedBy,
    changedAt: r.changedAt,
  }));
}

export interface NewCustomMetric {
  workspaceId: string;
  /** Null for a workspace template. */
  brandId: string | null;
  /** The member making it, or null for one Backcast made (the demo). */
  userId: string | null;
  metric: CustomMetricInput;
}

/**
 * Makes a custom metric and logs it: on the one source its definition reads, or with no source
 * when it reads several (ADR 0045). A key the brand (or the workspace's templates) already has, as
 * a custom metric or a blend, is refused: a blend's key becomes `metric.<key>` when blends become
 * custom metrics, so the two share their keys.
 */
export async function createCustomMetric(
  tx: ScopedTx,
  input: NewCustomMetric,
  check: CustomMetricCheck,
): Promise<string> {
  const parsed = CustomMetricInput.safeParse(input.metric);
  if (!parsed.success) throw new CustomMetricError(problem(parsed.error));
  const metric = parsed.data;
  const [blend] = await tx
    .select({ id: blends.id })
    .from(blends)
    .where(and(ofBrand(blends.brandId, input.brandId), eq(blends.key, metric.key)));
  if (blend) throw new CustomMetricError(`There's already a blend called ${metric.key}`);
  const sources = await checked(tx, check, {
    brandId: input.brandId,
    key: metric.key,
    unit: metric.unit,
    definition: metric.definition,
    id: null,
  });
  const source = sources.length === 1 ? (sources[0] as string) : null;
  const id = randomUUID();
  const rows = await tx
    .insert(customMetrics)
    .values({
      workspaceId: input.workspaceId,
      id,
      brandId: input.brandId,
      key: metric.key,
      source,
      label: metric.label,
      unit: metric.unit,
      direction: metric.direction,
      definition: metric.definition,
      createdBy: input.userId,
      updatedBy: input.userId,
    })
    .onConflictDoNothing({
      target: [customMetrics.workspaceId, customMetrics.brandId, customMetrics.key],
    })
    .returning({ id: customMetrics.id });
  if (rows.length === 0) {
    throw new CustomMetricError(`There's already a custom metric called ${metric.key}`);
  }
  const { key: _key, ...made } = metric;
  await log(tx, input.workspaceId, id, input.userId, { action: "created", metric: made });
  return id;
}

/**
 * Changes a custom metric's label, unit, direction and definition, and logs what changed. Its key
 * and source stay: an edit of a one-source metric that would read another source is refused, since
 * what reads the metric names it by its source. One with no source (it read several when made) may
 * read any sources (ADR 0045). The new definition applies to every date. False when there's no such
 * metric; an edit that changes nothing is not logged.
 */
export async function updateCustomMetric(
  tx: ScopedTx,
  id: string,
  userId: string,
  edit: CustomMetricEdit,
  check: CustomMetricCheck,
): Promise<boolean> {
  const [row] = await tx.select().from(customMetrics).where(eq(customMetrics.id, id)).for("update");
  if (!row) return false;
  const parsed = CustomMetricEdit.safeParse(edit);
  if (!parsed.success) throw new CustomMetricError(problem(parsed.error));
  const sources = await checked(tx, check, {
    brandId: row.brandId,
    key: row.key,
    unit: parsed.data.unit,
    definition: parsed.data.definition,
    id,
  });
  if (row.source !== null && (sources.length !== 1 || sources[0] !== row.source)) {
    throw new CustomMetricError(
      `${row.label} reads ${row.source}, and this would read ${sources.join(" and ")}: make a new metric for it`,
    );
  }
  const changes = diffCustomMetric(toRecord(row), parsed.data);
  if (!changes) return true;
  await tx
    .update(customMetrics)
    .set({ ...parsed.data, updatedBy: userId, updatedAt: sql`now()` })
    .where(eq(customMetrics.id, id));
  await log(tx, row.workspaceId, id, userId, { action: "edited", changes });
  return true;
}

/**
 * Archives a custom metric, or brings it back. Archived metrics leave the pickers, and whatever
 * reads them keeps working. False when there's no such metric; no change is not logged.
 */
export async function setCustomMetricArchived(
  tx: ScopedTx,
  id: string,
  userId: string,
  archived: boolean,
): Promise<boolean> {
  const [row] = await tx.select().from(customMetrics).where(eq(customMetrics.id, id)).for("update");
  if (!row) return false;
  if ((row.archivedAt !== null) === archived) return true;
  await tx
    .update(customMetrics)
    .set({
      archivedAt: archived ? sql`now()` : null,
      updatedBy: userId,
      updatedAt: sql`now()`,
    })
    .where(eq(customMetrics.id, id));
  await log(tx, row.workspaceId, id, userId, { action: archived ? "archived" : "restored" });
  return true;
}

/** What reads a metric key: the brand's reports, targets, custom metrics and blends. */
export interface MetricReaders {
  reports: { id: string; name: string }[];
  /** Each by id and the name of the engagement or effort it's set on. */
  targets: { id: string; owner: string }[];
  customMetrics: { id: string; key: string; label: string }[];
  blends: { id: string; key: string; label: string }[];
}

/**
 * What reads a metric key (`metric.purchases@ga4`, `blend.mer`, `sessions@ga4`) in one brand, or in
 * the workspace's templates (`brandId` null), archived readers included, as they still answer:
 * a report's draft or any saved or published version of it, a target set on it, and a custom
 * metric or blend whose definition names it. `except`: a custom metric or blend not to count, by
 * id (the one being deleted, which may name itself in no way, but is never its own reader).
 */
export async function readersOfMetric(
  tx: ScopedTx,
  brandId: string | null,
  key: string,
  except?: string,
): Promise<MetricReaders> {
  // Quoted, so `metric.a@ga4` never matches `metric.a_b@ga4`.
  const needle = JSON.stringify(key);
  const names = (column: typeof customMetrics.definition | typeof blends.definition) =>
    sql`position(${needle} in ${column}::text) > 0`;
  const metrics = await tx
    .select({ id: customMetrics.id, key: customMetrics.key, label: customMetrics.label })
    .from(customMetrics)
    .where(
      and(
        ofBrand(customMetrics.brandId, brandId),
        names(customMetrics.definition),
        except ? ne(customMetrics.id, except) : undefined,
      ),
    )
    .orderBy(asc(customMetrics.key));
  const blended = await tx
    .select({ id: blends.id, key: blends.key, label: blends.label })
    .from(blends)
    .where(
      and(
        ofBrand(blends.brandId, brandId),
        names(blends.definition),
        except ? ne(blends.id, except) : undefined,
      ),
    )
    .orderBy(asc(blends.key));
  if (brandId === null)
    return { reports: [], targets: [], customMetrics: metrics, blends: blended };
  const owners = await tx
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
    .where(and(eq(targets.brandId, brandId), eq(targets.metricKey, key)));
  return {
    reports: await reportsReadingKey(tx, brandId, key),
    targets: owners
      .map((r) => ({ id: r.id, owner: r.engagement ?? r.effort ?? "" }))
      .sort((a, b) => a.owner.localeCompare(b.owner) || a.id.localeCompare(b.id)),
    customMetrics: metrics,
    blends: blended,
  };
}

/** Whether anything reads the key. */
export const isRead = (r: MetricReaders): boolean =>
  r.reports.length + r.targets.length + r.customMetrics.length + r.blends.length > 0;

/** "the report “A” and the custom metric “B”": what reads a metric, for a refusal in words. */
export function readersText(r: MetricReaders): string {
  const quoted = (names: readonly string[]) => [...new Set(names)].map((n) => `“${n}”`).join(", ");
  const list = (one: string, many: string, names: readonly string[]) =>
    names.length === 0 ? [] : [`${names.length === 1 ? one : many} ${quoted(names)}`];
  return [
    ...list(
      "the report",
      "the reports",
      r.reports.map((x) => x.name),
    ),
    ...list(
      "a target on",
      "targets on",
      r.targets.map((x) => x.owner),
    ),
    ...list(
      "the custom metric",
      "the custom metrics",
      r.customMetrics.map((x) => x.label),
    ),
    ...list(
      "the blend",
      "the blends",
      r.blends.map((x) => x.label),
    ),
  ].join(" and ");
}

/**
 * Deletes a custom metric and its change log. One that a report (or a version of one), a target,
 * another custom metric or a blend reads can't be deleted, only archived (ADR 0044, Decision 9):
 * that's a `CustomMetricError` naming what reads it, and nothing changes. False when there's no
 * such metric.
 */
export async function deleteCustomMetric(tx: ScopedTx, id: string): Promise<boolean> {
  const metric = await getCustomMetric(tx, id);
  if (!metric) return false;
  const readers = await readersOfMetric(tx, metric.brandId, metric.queryKey, id);
  if (isRead(readers)) {
    const count =
      readers.reports.length +
      readers.targets.length +
      readers.customMetrics.length +
      readers.blends.length;
    throw new CustomMetricError(
      `${metric.label} can't be deleted: ${readersText(readers)} ${count === 1 ? "reads" : "read"} it. Archive it instead.`,
    );
  }
  const rows = await tx
    .delete(customMetrics)
    .where(eq(customMetrics.id, id))
    .returning({ id: customMetrics.id });
  return rows.length > 0;
}
