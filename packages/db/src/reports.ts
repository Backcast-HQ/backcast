// Saved reports (ADR 0019, migrations 0035 and 0044), through the RLS-scoped transaction. Run each
// inside withMember. A report's name and definition are its draft; readers read only a published
// version, through getPublishedReport. Every save and publish is kept in report_versions. A definition is checked by @backcast/reporting before it's written and refused with
// its problems in words; one read back is the caller's to read with `readDefinition`, so a module a
// later release no longer understands shows its problem instead of failing the report.
import { checkDefinition, type ReportDefinition } from "@backcast/reporting";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { reports, reportVersions } from "./schema/reports.ts";
import { users } from "./schema/tenancy.ts";
import type { ScopedTx } from "./tenant.ts";

export const MAX_REPORT_NAME = 120;
const TEMPLATE_KEY = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** A save replaces its person's own draft save from less than this long ago, so autosave adds
 * about one history entry per stretch of editing. */
export const COALESCE_MINUTES = 5;
/** Unpublished history entries kept per report; older ones are pruned on save. */
export const KEEP_DRAFT_SAVES = 200;

/** A report that can't be saved as asked, with every reason in words. */
export class ReportInvalidError extends Error {
  override readonly name = "ReportInvalidError";
  constructor(readonly problems: string[]) {
    super(problems.join("; "));
  }
}

/** Someone saved the report after it was loaded: who, and when. */
export class ReportConflictError extends Error {
  override readonly name = "ReportConflictError";
  constructor(
    readonly updatedAt: Date,
    readonly updatedBy: string | null,
  ) {
    super("This report was changed since it was opened.");
  }
}

export interface ReportSummary {
  id: string;
  brandId: string;
  name: string;
  templateKey: string | null;
  /** The version readers see; null until the first publish. */
  publishedVersion: number | null;
  updatedAt: Date;
  /** The name or email of whoever saved it last, while they're still a member. */
  updatedBy: string | null;
}

export interface StoredReport extends ReportSummary {
  /** As stored: read it with `readDefinition` from @backcast/reporting. */
  definition: unknown;
  createdAt: Date;
}

const summary = {
  id: reports.id,
  brandId: reports.brandId,
  name: reports.name,
  templateKey: reports.templateKey,
  publishedVersion: reports.publishedVersion,
  updatedAt: reports.updatedAt,
  updatedBy: sql<string | null>`coalesce(${users.name}, ${users.email})`,
};

function checkName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, " ");
  if (trimmed.length === 0) throw new ReportInvalidError(["Name: can't be empty"]);
  if (trimmed.length > MAX_REPORT_NAME) {
    throw new ReportInvalidError([`Name: at most ${MAX_REPORT_NAME} characters`]);
  }
  return trimmed;
}

function check(definition: unknown): ReportDefinition {
  const result = checkDefinition(definition);
  if (!result.ok) throw new ReportInvalidError(result.problems);
  return result.definition;
}

/** A brand's reports, most recently saved first. */
export async function listReports(tx: ScopedTx, brandId: string): Promise<ReportSummary[]> {
  return tx
    .select(summary)
    .from(reports)
    .leftJoin(users, eq(users.id, reports.updatedBy))
    .where(eq(reports.brandId, brandId))
    .orderBy(desc(reports.updatedAt), reports.name);
}

/** One of the brand's reports, or null when the brand has no such report. */
export async function getReport(
  tx: ScopedTx,
  brandId: string,
  id: string,
): Promise<StoredReport | null> {
  const [row] = await tx
    .select({ ...summary, definition: reports.definition, createdAt: reports.createdAt })
    .from(reports)
    .leftJoin(users, eq(users.id, reports.updatedBy))
    .where(and(eq(reports.brandId, brandId), eq(reports.id, id)));
  return row ?? null;
}

export interface NewReport {
  brandId: string;
  name: string;
  definition: unknown;
  /** The starter it began from. */
  templateKey?: string | null;
  /** The member making it. */
  userId: string;
}

/** Makes a report. Throws ReportInvalidError when its name or definition can't be saved. */
export async function createReport(tx: ScopedTx, input: NewReport): Promise<StoredReport> {
  const name = checkName(input.name);
  const definition = check(input.definition);
  const templateKey = input.templateKey ?? null;
  if (templateKey !== null && !TEMPLATE_KEY.test(templateKey)) {
    throw new ReportInvalidError(["Template: not a starter's key"]);
  }
  const id = randomUUID();
  await tx.insert(reports).values({
    workspaceId: sql`app_workspace_id()`,
    id,
    brandId: input.brandId,
    name,
    definition,
    templateKey,
    createdBy: input.userId,
    updatedBy: input.userId,
  });
  await addEntry(tx, { reportId: id, name, definition, userId: input.userId });
  const made = await getReport(tx, input.brandId, id);
  if (!made) throw new Error("the report just made can't be read back");
  return made;
}

export interface ReportSave extends ReportChange {
  name: string;
  definition: unknown;
}

/** Which report a change is to, and the `updatedAt` the person last saw. */
export interface ReportChange {
  brandId: string;
  id: string;
  /** The change is refused if anyone changed the report since. */
  loadedAt: Date;
  userId: string;
}

/**
 * Takes the report for a change, if nobody changed it since `loadedAt`: sets what's given, a new
 * `updatedAt` and who changed it, and returns the row as it now is. Null when the brand has no such
 * report; ReportConflictError when someone changed it first.
 */
async function claim(
  tx: ScopedTx,
  change: ReportChange,
  set: { name?: string; definition?: ReportDefinition; publishedVersion?: ReturnType<typeof sql> },
): Promise<{ name: string; definition: unknown; publishedVersion: number | null } | null> {
  // Timestamps are kept to the microsecond and a Date to the millisecond, so compare at that.
  const [row] = await tx
    .update(reports)
    .set({ ...set, updatedBy: change.userId, updatedAt: sql`now()` })
    .where(
      and(
        eq(reports.brandId, change.brandId),
        eq(reports.id, change.id),
        sql`date_trunc('milliseconds', ${reports.updatedAt}) = ${change.loadedAt.toISOString()}::timestamptz`,
      ),
    )
    .returning({
      name: reports.name,
      definition: reports.definition,
      publishedVersion: reports.publishedVersion,
    });
  if (row) return row;
  const current = await getReport(tx, change.brandId, change.id);
  if (!current) return null;
  throw new ReportConflictError(current.updatedAt, current.updatedBy);
}

/** Adds a history entry: a publish when `version` is given, else a save of the draft. */
async function addEntry(
  tx: ScopedTx,
  entry: {
    reportId: string;
    name: string;
    definition: unknown;
    userId: string;
    version?: number;
    restoredFrom?: string;
  },
): Promise<void> {
  await tx.insert(reportVersions).values({
    workspaceId: sql`app_workspace_id()`,
    id: randomUUID(),
    reportId: entry.reportId,
    version: entry.version ?? null,
    name: entry.name,
    definition: entry.definition,
    savedBy: entry.userId,
    restoredFrom: entry.restoredFrom ?? null,
    // The clock, not the transaction's start, so two entries one change writes keep their order.
    savedAt: sql`clock_timestamp()`,
  });
}

/**
 * Records a save of the draft: it replaces the report's latest entry when that's the same
 * person's draft save from the last few minutes (not a publish, not a restore), else it's a new
 * entry. Then prunes draft saves beyond the newest KEEP_DRAFT_SAVES; published entries stay.
 */
async function recordSave(
  tx: ScopedTx,
  reportId: string,
  name: string,
  definition: unknown,
  userId: string,
): Promise<void> {
  const [latest] = await tx
    .select({
      id: reportVersions.id,
      version: reportVersions.version,
      savedBy: reportVersions.savedBy,
      restoredFrom: reportVersions.restoredFrom,
      recent: sql<boolean>`${reportVersions.savedAt} > now() - make_interval(mins => ${COALESCE_MINUTES})`,
    })
    .from(reportVersions)
    .where(eq(reportVersions.reportId, reportId))
    .orderBy(desc(reportVersions.savedAt), desc(reportVersions.id))
    .limit(1);
  if (
    latest &&
    latest.version === null &&
    latest.savedBy === userId &&
    latest.restoredFrom === null &&
    latest.recent
  ) {
    await tx
      .update(reportVersions)
      .set({ name, definition, savedAt: sql`clock_timestamp()` })
      .where(eq(reportVersions.id, latest.id));
  } else {
    await addEntry(tx, { reportId, name, definition, userId });
  }
  await tx.execute(sql`
    delete from report_versions
    where report_id = ${reportId}
      and version is null
      and id not in (
        select id from report_versions
        where report_id = ${reportId} and version is null
        order by saved_at desc, id desc
        limit ${KEEP_DRAFT_SAVES}
      )`);
}

/**
 * Saves the draft over what's stored, if nobody changed the report since it was loaded, and keeps
 * the save in history. Readers see none of it until it's published. Returns the saved report, or
 * null when the brand has no such report. Throws ReportConflictError when someone changed it
 * first, and ReportInvalidError when it can't be saved.
 */
export async function saveReport(tx: ScopedTx, input: ReportSave): Promise<StoredReport | null> {
  const name = checkName(input.name);
  const definition = check(input.definition);
  const claimed = await claim(tx, input, { name, definition });
  if (!claimed) return null;
  await recordSave(tx, input.id, name, definition, input.userId);
  return getReport(tx, input.brandId, input.id);
}

/**
 * Publishes the draft as the next version, exactly as the person saw it (the change is refused if
 * the report changed since). Readers see it from now on. Null when there's no such report.
 */
export async function publishReport(
  tx: ScopedTx,
  change: ReportChange,
): Promise<StoredReport | null> {
  const claimed = await claim(tx, change, {
    publishedVersion: sql`coalesce(${reports.publishedVersion}, 0) + 1`,
  });
  if (!claimed) return null;
  // The draft was checked when it was saved; check again, as a format change may have come since.
  check(claimed.definition);
  await addEntry(tx, {
    reportId: change.id,
    name: claimed.name,
    definition: claimed.definition,
    userId: change.userId,
    version: claimed.publishedVersion ?? 1,
  });
  return getReport(tx, change.brandId, change.id);
}

/** A report's version that readers see. */
export interface PublishedReport {
  id: string;
  brandId: string;
  name: string;
  /** As published: read it with `readDefinition` from @backcast/reporting. */
  definition: unknown;
  version: number;
  publishedAt: Date;
  publishedBy: string | null;
}

/**
 * The latest published version of one of the brand's reports, or null when there's no such report
 * or it has never been published. Everything outside the builder reads a report through this.
 */
export async function getPublishedReport(
  tx: ScopedTx,
  brandId: string,
  id: string,
): Promise<PublishedReport | null> {
  const [row] = await tx
    .select({
      id: reports.id,
      brandId: reports.brandId,
      name: reportVersions.name,
      definition: reportVersions.definition,
      version: reportVersions.version,
      publishedAt: reportVersions.savedAt,
      publishedBy: sql<string | null>`coalesce(${users.name}, ${users.email})`,
    })
    .from(reports)
    .innerJoin(
      reportVersions,
      and(
        eq(reportVersions.workspaceId, reports.workspaceId),
        eq(reportVersions.reportId, reports.id),
        eq(reportVersions.version, reports.publishedVersion),
      ),
    )
    .leftJoin(users, eq(users.id, reportVersions.savedBy))
    .where(and(eq(reports.brandId, brandId), eq(reports.id, id)));
  if (!row || row.version === null) return null;
  return { ...row, version: row.version };
}

/**
 * Puts the draft back to the latest published version. Refused (ReportInvalidError) before the
 * first publish, as there's nothing to go back to. Null when there's no such report.
 */
export async function discardDraft(
  tx: ScopedTx,
  change: ReportChange,
): Promise<StoredReport | null> {
  const published = await getPublishedReport(tx, change.brandId, change.id);
  if (!published) {
    if (!(await getReport(tx, change.brandId, change.id))) return null;
    throw new ReportInvalidError([
      "This report hasn't been published, so there's no draft to discard.",
    ]);
  }
  const claimed = await claim(tx, change, {
    name: published.name,
    definition: check(published.definition),
  });
  if (!claimed) return null;
  await addEntry(tx, {
    reportId: change.id,
    name: published.name,
    definition: published.definition,
    userId: change.userId,
  });
  return getReport(tx, change.brandId, change.id);
}

/** One entry of a report's history. */
export interface ReportHistoryEntry {
  id: string;
  /** The version a publish made; null for a save of the draft. */
  version: number | null;
  name: string;
  savedAt: Date;
  savedBy: string | null;
  /** The entry this one restored, while it's still kept. */
  restoredFrom: string | null;
}

/** A report's history, newest first: every kept save and every publish. Empty for no such report. */
export async function listReportHistory(
  tx: ScopedTx,
  brandId: string,
  id: string,
): Promise<ReportHistoryEntry[]> {
  return tx
    .select({
      id: reportVersions.id,
      version: reportVersions.version,
      name: reportVersions.name,
      savedAt: reportVersions.savedAt,
      savedBy: sql<string | null>`coalesce(${users.name}, ${users.email})`,
      restoredFrom: reportVersions.restoredFrom,
    })
    .from(reportVersions)
    .innerJoin(
      reports,
      and(
        eq(reports.workspaceId, reportVersions.workspaceId),
        eq(reports.id, reportVersions.reportId),
      ),
    )
    .leftJoin(users, eq(users.id, reportVersions.savedBy))
    .where(and(eq(reports.brandId, brandId), eq(reports.id, id)))
    .orderBy(desc(reportVersions.savedAt), desc(reportVersions.id));
}

/**
 * Copies a history entry into the draft. The draft it replaces is kept in history first, so
 * restoring never loses work. Null when there's no such report or entry.
 */
export async function restoreReportVersion(
  tx: ScopedTx,
  change: ReportChange & { entryId: string },
): Promise<StoredReport | null> {
  const [entry] = await tx
    .select({ name: reportVersions.name, definition: reportVersions.definition })
    .from(reportVersions)
    .where(and(eq(reportVersions.reportId, change.id), eq(reportVersions.id, change.entryId)));
  if (!entry) return null;
  const definition = check(entry.definition);
  const before = await getReport(tx, change.brandId, change.id);
  if (!before) return null;
  const claimed = await claim(tx, change, { name: entry.name, definition });
  if (!claimed) return null;
  await addEntry(tx, {
    reportId: change.id,
    name: before.name,
    definition: before.definition,
    userId: change.userId,
  });
  await addEntry(tx, {
    reportId: change.id,
    name: entry.name,
    definition,
    userId: change.userId,
    restoredFrom: change.entryId,
  });
  return getReport(tx, change.brandId, change.id);
}

/** Deletes one of the brand's reports. False when there was no such report. */
export async function deleteReport(tx: ScopedTx, brandId: string, id: string): Promise<boolean> {
  const gone = await tx
    .delete(reports)
    .where(and(eq(reports.brandId, brandId), eq(reports.id, id)))
    .returning({ id: reports.id });
  return gone.length > 0;
}
