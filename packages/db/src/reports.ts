// Saved reports (ADR 0019, migrations 0035 and 0044), through the RLS-scoped transaction. Run each
// inside withMember. A report's name and definition are its draft; readers read only a published
// version, through getPublishedReport. Every save and publish is kept in report_versions. A definition is checked by @backcast/reporting before it's written and refused with
// its problems in words; one read back is the caller's to read with `readDefinition`, so a module a
// later release no longer understands shows its problem instead of failing the report.
import {
  checkDefinition,
  keepDefaults,
  keepsToLock,
  LOCKED_MESSAGE,
  type ReportDefinition,
  DASHBOARD_KEY,
} from "@backcast/reporting";
import { and, desc, eq, gt, isNull, lt, max, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { reports, reportVersions } from "./schema/reports.ts";
import { users } from "./schema/tenancy.ts";
import type { ScopedTx, TenantDatabase } from "./tenant.ts";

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

/**
 * Someone saved the report after it was loaded: who, and when. `byTemplate` when it was its
 * template's new version, which no member saved.
 */
export class ReportConflictError extends Error {
  override readonly name = "ReportConflictError";
  constructor(
    readonly updatedAt: Date,
    readonly updatedBy: string | null,
    readonly byTemplate = false,
  ) {
    super("This report was changed since it was opened.");
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_INT = 2_147_483_647;
const validVersion = (v: number) => Number.isSafeInteger(v) && v >= 1 && v <= MAX_INT;

/** The host template a report was made from (ADR 0019, "Amendment: host templates"). */
export interface ReportTemplateLink {
  /** The name of the plugin that listed it. */
  source: string;
  /** The host's id for it. */
  id: string;
  /** The version the report follows. */
  version: number;
  /** Whether the report keeps to it: only its name and its controls' defaults can change. */
  locked: boolean;
}

export interface ReportSummary {
  id: string;
  brandId: string;
  name: string;
  templateKey: string | null;
  template: ReportTemplateLink | null;
  /** The version readers see; null until the first publish. */
  publishedVersion: number | null;
  /** Whether it's the brand's Dashboard, the report its Overview shows. */
  dashboard: boolean;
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
  templateSource: reports.templateSource,
  templateId: reports.templateId,
  templateVersion: reports.templateVersion,
  locked: sql<boolean>`${reports.lockedDefinition} is not null`,
  publishedVersion: reports.publishedVersion,
  dashboard: reports.dashboard,
  updatedAt: reports.updatedAt,
  updatedBy: sql<string | null>`coalesce(${users.name}, ${users.email})`,
};

type SummaryRow = {
  templateSource: string | null;
  templateId: string | null;
  templateVersion: number | null;
  locked: boolean;
};

/** A row as read, with its host template folded into one field. */
function linked<T extends SummaryRow>(
  row: T,
): Omit<T, keyof SummaryRow> & { template: ReportTemplateLink | null } {
  const { templateSource, templateId, templateVersion, locked, ...rest } = row;
  return {
    ...rest,
    template:
      templateSource !== null && templateId !== null && templateVersion !== null
        ? { source: templateSource, id: templateId, version: templateVersion, locked }
        : null,
  };
}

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

/** A brand's reports: its Dashboard first, then the rest most recently saved first. */
export async function listReports(tx: ScopedTx, brandId: string): Promise<ReportSummary[]> {
  const rows = await tx
    .select(summary)
    .from(reports)
    .leftJoin(users, eq(users.id, reports.updatedBy))
    .where(eq(reports.brandId, brandId))
    .orderBy(desc(reports.dashboard), desc(reports.updatedAt), reports.name);
  return rows.map(linked);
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
  return row ? linked(row) : null;
}

export interface NewReport {
  brandId: string;
  name: string;
  definition: unknown;
  /** The starter it began from. */
  templateKey?: string | null;
  /**
   * The host template it's made from: the plugin's name, the host's id and version, and whether
   * the report keeps to it. A locked report keeps to `definition` as given.
   */
  template?: { source: string; id: string; version: number; locked: boolean } | null;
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
  const template = input.template ?? null;
  if (
    template !== null &&
    (template.source.length < 1 ||
      template.source.length > 214 ||
      !/^[a-z0-9_-]{1,64}$/.test(template.id) ||
      !validVersion(template.version))
  ) {
    throw new ReportInvalidError(["Template: not a host template's source, id and version"]);
  }
  if (template !== null && templateKey !== null) {
    throw new ReportInvalidError([
      "Template: a report starts from a starter or a template, not both",
    ]);
  }
  const id = randomUUID();
  await tx.insert(reports).values({
    workspaceId: sql`app_workspace_id()`,
    id,
    brandId: input.brandId,
    name,
    definition,
    templateKey,
    ...(template
      ? {
          templateSource: template.source,
          templateId: template.id,
          templateVersion: template.version,
          lockedDefinition: template.locked ? definition : null,
        }
      : {}),
    createdBy: input.userId,
    updatedBy: input.userId,
  });
  await addEntry(tx, { reportId: id, name, definition, userId: input.userId });
  const made = await getReport(tx, input.brandId, id);
  if (!made) throw new Error("the report just made can't be read back");
  return made;
}

export interface ReportCopy {
  brandId: string;
  /** The report to copy. */
  id: string;
  name: string;
  /** The member making the copy. */
  userId: string;
}

/**
 * Makes a new report from one of the brand's reports as it is in the builder: its draft, the
 * starter it began from, and its host template with the lock exactly as it is, so a copy of a
 * locked report keeps to the same template (only Detach lets go of it). A template version waiting
 * for review on the report waits on the copy too, so the copy doesn't miss it. The copy isn't
 * published and its history starts with this save. Null when the brand has no such report.
 */
export async function duplicateReport(
  tx: ScopedTx,
  input: ReportCopy,
): Promise<StoredReport | null> {
  const name = checkName(input.name);
  const [source] = await tx
    .select({
      definition: reports.definition,
      templateKey: reports.templateKey,
      templateSource: reports.templateSource,
      templateId: reports.templateId,
      templateVersion: reports.templateVersion,
      lockedDefinition: reports.lockedDefinition,
    })
    .from(reports)
    .where(and(eq(reports.brandId, input.brandId), eq(reports.id, input.id)));
  if (!source) return null;
  const id = randomUUID();
  await tx.insert(reports).values({
    workspaceId: sql`app_workspace_id()`,
    id,
    brandId: input.brandId,
    name,
    definition: source.definition,
    templateKey: source.templateKey,
    templateSource: source.templateSource,
    templateId: source.templateId,
    templateVersion: source.templateVersion,
    lockedDefinition: source.lockedDefinition,
    createdBy: input.userId,
    updatedBy: input.userId,
  });
  await addEntry(tx, { reportId: id, name, definition: source.definition, userId: input.userId });
  if (source.templateVersion !== null && source.lockedDefinition === null) {
    const [waiting] = await tx
      .select({ definition: reportVersions.definition, version: reportVersions.proposedVersion })
      .from(reportVersions)
      .where(
        and(
          eq(reportVersions.reportId, input.id),
          gt(reportVersions.proposedVersion, source.templateVersion),
        ),
      )
      .orderBy(desc(reportVersions.proposedVersion), desc(reportVersions.savedAt))
      .limit(1);
    if (waiting?.version != null) {
      await addEntry(tx, {
        reportId: id,
        // Under the copy's name, so its History reads as its own.
        name,
        definition: waiting.definition,
        userId: null,
        templateVersion: waiting.version,
        proposed: true,
      });
    }
  }
  return getReport(tx, input.brandId, id);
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
  set: {
    name?: string;
    definition?: ReportDefinition;
    publishedVersion?: ReturnType<typeof sql>;
    templateSource?: null;
    templateId?: null;
    templateVersion?: null;
    lockedDefinition?: null;
  },
): Promise<{
  name: string;
  definition: unknown;
  publishedVersion: number | null;
  lockedDefinition: unknown;
} | null> {
  // Timestamps are kept to the microsecond and a Date to the millisecond, so compare at that.
  const unchanged = and(
    eq(reports.brandId, change.brandId),
    eq(reports.id, change.id),
    sql`date_trunc('milliseconds', ${reports.updatedAt}) = ${change.loadedAt.toISOString()}::timestamptz`,
  );
  // The lock is checked before anything is written, on the row taken for this change, so no
  // caller can keep a refused change by catching the error inside its transaction.
  const [taken] = await tx
    .select({ definition: reports.definition, lockedDefinition: reports.lockedDefinition })
    .from(reports)
    .where(unchanged)
    .for("update");
  if (taken && set.lockedDefinition !== null) {
    keepLock(taken.lockedDefinition, set.definition ?? taken.definition);
  }
  const [row] = await tx
    .update(reports)
    .set({ ...set, updatedBy: change.userId, updatedAt: sql`now()` })
    .where(unchanged)
    .returning({
      name: reports.name,
      definition: reports.definition,
      publishedVersion: reports.publishedVersion,
      lockedDefinition: reports.lockedDefinition,
    });
  if (row) return row;
  const current = await getReport(tx, change.brandId, change.id);
  if (!current) return null;
  // No member named: a removed member's save, or the template's new version (its entry says so).
  let byTemplate = false;
  if (current.updatedBy === null) {
    const [last] = await tx
      .select({ savedBy: reportVersions.savedBy, templateVersion: reportVersions.templateVersion })
      .from(reportVersions)
      .where(and(eq(reportVersions.reportId, change.id), isNull(reportVersions.proposedVersion)))
      .orderBy(desc(reportVersions.savedAt), desc(reportVersions.id))
      .limit(1);
    byTemplate = last?.savedBy === null && last.templateVersion !== null;
  }
  throw new ReportConflictError(current.updatedAt, current.updatedBy, byTemplate);
}

/**
 * Refuses a definition a locked report can't take (ADR 0019, "Amendment: host templates"): the
 * lock is read from the report's own row, never from the host, so it holds through any outage.
 * Called after `claim`, inside the change's transaction, so a refusal changes nothing.
 */
function keepLock(lockedDefinition: unknown, definition: unknown): void {
  if (lockedDefinition === null) return;
  const lock = checkDefinition(lockedDefinition);
  const next = checkDefinition(definition);
  // A lock this release can't read refuses every change: failing closed.
  if (!lock.ok || !next.ok || !keepsToLock(lock.definition, next.definition)) {
    throw new ReportInvalidError([LOCKED_MESSAGE]);
  }
}

/** Adds a history entry: a publish when `version` is given, else a save of the draft. */
async function addEntry(
  tx: ScopedTx,
  entry: {
    reportId: string;
    name: string;
    definition: unknown;
    /** The member; null for a template's proposal, which no member made. */
    userId: string | null;
    version?: number;
    restoredFrom?: string;
    /** For a template's proposal: the template version it came from. */
    templateVersion?: number;
    /** For a proposal waiting beside an unlocked report's draft chain. */
    proposed?: boolean;
    /** Written by Backcast itself (ADR 0042, migration 0084); `userId` is then null. */
    byBackcast?: boolean;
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
    templateVersion: entry.templateVersion ?? null,
    proposedVersion: entry.proposed ? (entry.templateVersion ?? null) : null,
    byBackcast: entry.byBackcast ?? false,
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
    // The draft chain: a template's proposal waiting beside it (proposed_version) isn't part of it.
    .where(and(eq(reportVersions.reportId, reportId), isNull(reportVersions.proposedVersion)))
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
      and proposed_version is null
      and id not in (
        select id from report_versions
        where report_id = ${reportId} and version is null and proposed_version is null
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
 * first publish, as there's nothing to go back to. Null when there's no such report. On a locked
 * report the draft is the lock's definition with the published name and starting values, so a
 * discard still works after the template has moved on.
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
  const [row] = await tx
    .select({ lockedDefinition: reports.lockedDefinition })
    .from(reports)
    .where(and(eq(reports.brandId, change.brandId), eq(reports.id, change.id)));
  const lockRead = row?.lockedDefinition == null ? null : checkDefinition(row.lockedDefinition);
  if (lockRead && !lockRead.ok) throw new ReportInvalidError([LOCKED_MESSAGE]);
  const lock = lockRead?.ok ? lockRead.definition : null;
  const definition = lock
    ? keepDefaults(lock, check(published.definition))
    : check(published.definition);
  const claimed = await claim(tx, change, { name: published.name, definition });
  if (!claimed) return null;
  await addEntry(tx, {
    reportId: change.id,
    name: published.name,
    definition,
    userId: change.userId,
  });
  return getReport(tx, change.brandId, change.id);
}

/** JSON with every object's keys sorted: a stored definition comes back from jsonb reordered. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/** A change made to a report's draft, published version and lock at once, by one rule. */
export interface ReportRewrite {
  brandId: string;
  id: string;
  /** The member it's made for, or null when Backcast makes it on its own (ADR 0042). */
  by: string | null;
  /** The definition rewritten, or null when the rule changes nothing in it. */
  rewrite: (definition: unknown) => unknown;
  /**
   * Only the draft (and the lock): the published version readers see stays as it is, for a change
   * that touched only the draft, such as a restore (ADR 0042, Amended at build item 59).
   */
  draftOnly?: boolean;
}

/**
 * Rewrites a report by one rule wherever its definition is kept (ADR 0042, Migration): the
 * published version readers see becomes a new version at once, and the draft (with unpublished
 * work of its own, if any) is saved as it is, rewritten, so nobody's unpublished change is
 * published by it. A locked report's lock is rewritten too. Each entry is the member's, or
 * Backcast's. Returns what changed, or null when there's no such report. Anyone with the report
 * open then gets a conflict on their next save, and reloads the new one.
 */
export async function rewriteReport(
  tx: ScopedTx,
  change: ReportRewrite,
): Promise<{ draft: boolean; published: boolean } | null> {
  const [row] = await tx
    .select({
      name: reports.name,
      definition: reports.definition,
      lockedDefinition: reports.lockedDefinition,
    })
    .from(reports)
    .where(and(eq(reports.brandId, change.brandId), eq(reports.id, change.id)))
    .for("update");
  if (!row) return null;
  const published = await getPublishedReport(tx, change.brandId, change.id);
  const redo = (definition: unknown): ReportDefinition | null => {
    const next = change.rewrite(definition);
    return next === null || canonical(next) === canonical(definition) ? null : check(next);
  };
  const draft = redo(row.definition);
  const publishedNext = published && !change.draftOnly ? redo(published.definition) : null;
  const locked = row.lockedDefinition === null ? null : redo(row.lockedDefinition);
  if (!draft && !publishedNext && !locked) return { draft: false, published: false };
  const who = { userId: change.by, byBackcast: change.by === null };
  if (publishedNext && published) {
    const [bumped] = await tx
      .update(reports)
      .set({ publishedVersion: sql`${reports.publishedVersion} + 1` })
      .where(and(eq(reports.brandId, change.brandId), eq(reports.id, change.id)))
      .returning({ version: reports.publishedVersion });
    await addEntry(tx, {
      reportId: change.id,
      name: published.name,
      definition: publishedNext,
      version: bumped?.version ?? published.version + 1,
      ...who,
    });
  }
  // The draft gets its own entry unless it's what was just published.
  const sameAsPublished =
    draft !== null && publishedNext !== null && canonical(draft) === canonical(publishedNext);
  if (draft && !sameAsPublished) {
    await addEntry(tx, { reportId: change.id, name: row.name, definition: draft, ...who });
  }
  await tx
    .update(reports)
    .set({
      ...(draft ? { definition: draft } : {}),
      ...(locked ? { lockedDefinition: locked } : {}),
      updatedBy: change.by,
      updatedAt: sql`now()`,
    })
    .where(and(eq(reports.brandId, change.brandId), eq(reports.id, change.id)));
  return { draft: draft !== null, published: publishedNext !== null };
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
  /** Set when a template's new version wrote it: History calls it a template update. */
  templateVersion: number | null;
  /** Set on a template's proposal waiting for the report's people to review. */
  proposedVersion: number | null;
  /** Written by Backcast itself, not a member (ADR 0042). */
  byBackcast: boolean;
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
      templateVersion: reportVersions.templateVersion,
      proposedVersion: reportVersions.proposedVersion,
      byBackcast: reportVersions.byBackcast,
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
 * Copies a history entry into the draft, as a new entry naming the one it restored. The draft it
 * replaces stays in history, so restoring never loses work. Null when there's no such report or entry.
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
  // The draft being replaced is already the report's latest entry: every change that sets the
  // draft (make, save, publish, discard, restore, and the migration) records it as it goes.
  const claimed = await claim(tx, change, { name: entry.name, definition });
  if (!claimed) return null;
  await addEntry(tx, {
    reportId: change.id,
    name: entry.name,
    definition,
    userId: change.userId,
    restoredFrom: change.entryId,
  });
  return getReport(tx, change.brandId, change.id);
}

/**
 * Detaches a report from its host template: it keeps its definition and history and is an
 * ordinary report from then on, never locked and never offered the template's new versions. One
 * way. Callers check the person may (owners and admins). Null when there's no such report.
 */
export async function detachReport(
  tx: ScopedTx,
  change: ReportChange,
): Promise<StoredReport | null> {
  const report = await getReport(tx, change.brandId, change.id);
  if (!report) return null;
  // Nothing to detach: no change. Still a conflict if someone saved after the page loaded, so a
  // stale page never takes the newer `updated_at` and saves over their change.
  if (!report.template) {
    if (report.updatedAt.getTime() !== change.loadedAt.getTime()) {
      throw new ReportConflictError(report.updatedAt, report.updatedBy);
    }
    return report;
  }
  const claimed = await claim(tx, change, {
    templateSource: null,
    templateId: null,
    templateVersion: null,
    lockedDefinition: null,
  });
  if (!claimed) return null;
  return getReport(tx, change.brandId, change.id);
}

/**
 * Deletes one of the brand's reports. False when there was no such report, or it's the brand's
 * Dashboard, which goes only with its brand.
 */
export async function deleteReport(tx: ScopedTx, brandId: string, id: string): Promise<boolean> {
  const gone = await tx
    .delete(reports)
    .where(and(eq(reports.brandId, brandId), eq(reports.id, id), eq(reports.dashboard, false)))
    .returning({ id: reports.id });
  return gone.length > 0;
}

export interface NewDashboard {
  brandId: string;
  name: string;
  /** The core's `dashboard` starter, for the brand. */
  definition: unknown;
  /** The member opening the brand. */
  userId: string;
}

/**
 * The brand's Dashboard. The first time, it's made from `definition` and published as version 1,
 * so the Overview shows it at once. Two requests at once make one: the unique index keeps the
 * first, and the other reads it back. Its template key is the core starter's, so host templates
 * never list, lock or propose to it.
 */
export async function ensureDashboard(tx: ScopedTx, input: NewDashboard): Promise<StoredReport> {
  const find = async () => {
    const [row] = await tx
      .select({ id: reports.id })
      .from(reports)
      .where(and(eq(reports.brandId, input.brandId), eq(reports.dashboard, true)));
    return row ? getReport(tx, input.brandId, row.id) : null;
  };
  const found = await find();
  if (found) return found;
  const name = checkName(input.name);
  const definition = check(input.definition);
  const id = randomUUID();
  const made = await tx
    .insert(reports)
    .values({
      workspaceId: sql`app_workspace_id()`,
      id,
      brandId: input.brandId,
      name,
      definition,
      templateKey: DASHBOARD_KEY,
      dashboard: true,
      publishedVersion: 1,
      createdBy: input.userId,
      updatedBy: input.userId,
    })
    .onConflictDoNothing({
      target: [reports.workspaceId, reports.brandId],
      where: sql`dashboard`,
    })
    .returning({ id: reports.id });
  if (made.length > 0) {
    await addEntry(tx, { reportId: id, name, definition, userId: input.userId, version: 1 });
  }
  const dashboard = await find();
  if (!dashboard) throw new Error("the brand's Dashboard can't be read back");
  return dashboard;
}

/** A report made from a host template, as the host sees it. */
export interface TemplateReport {
  id: string;
  brandId: string;
  /** The template version the report follows. */
  templateVersion: number;
  locked: boolean;
  publishedVersion: number | null;
}

/**
 * The workspace's reports made from one of a plugin's templates (ADR 0019, "Amendment: host
 * templates", seam 3). `source` is the plugin's name, which the core binds in: a plugin only ever
 * reaches its own reports.
 */
export async function listReportsFromTemplate(
  tx: ScopedTx,
  input: { source: string; templateId: string },
): Promise<TemplateReport[]> {
  const rows = await tx
    .select({
      id: reports.id,
      brandId: reports.brandId,
      templateVersion: reports.templateVersion,
      locked: sql<boolean>`${reports.lockedDefinition} is not null`,
      publishedVersion: reports.publishedVersion,
    })
    .from(reports)
    .where(and(eq(reports.templateSource, input.source), eq(reports.templateId, input.templateId)))
    .orderBy(reports.id);
  return rows.flatMap((r) =>
    r.templateVersion === null ? [] : [{ ...r, templateVersion: r.templateVersion }],
  );
}

export interface ReportProposal {
  /** The plugin's name, bound in by the core. */
  source: string;
  reportId: string;
  templateId: string;
  /** The template's new version. */
  version: number;
  /** Its definition, checked like any other. */
  definition: unknown;
  /** Publish it too: only for a locked report. */
  publish?: boolean;
}

export type ProposalOutcome = "proposed" | "published" | "skipped" | "detached";

/**
 * Offers a template's new version to a report made from it (seam 3). The report's row is taken
 * first (FOR UPDATE), so proposals wait for each other and for a member's save.
 *
 * - A report that isn't from that template, was detached, or isn't there: "detached".
 * - A version no newer than the report's and its latest proposal's: "skipped", so a host can retry.
 * - An unlocked report keeps its draft: the proposal waits beside the draft chain for its people
 *   to review, and nobody's open builder conflicts. `publish` is refused.
 * - A locked report takes it as its draft (keeping the draft's name and the starting values of
 *   controls that stayed the same) and as its lock, and is published too with `publish`.
 *
 * Throws ReportInvalidError for a definition that fails the checks.
 */
export async function proposeReportDraft(
  tx: ScopedTx,
  input: ReportProposal,
): Promise<ProposalOutcome> {
  if (!validVersion(input.version)) {
    throw new ReportInvalidError(["Version: a positive integer, at most 2147483647"]);
  }
  // Not a report id at all: there's no report from the template to propose to.
  if (!UUID.test(input.reportId)) return "detached";
  const [row] = await tx
    .select({
      name: reports.name,
      definition: reports.definition,
      templateSource: reports.templateSource,
      templateId: reports.templateId,
      templateVersion: reports.templateVersion,
      lockedDefinition: reports.lockedDefinition,
      publishedVersion: reports.publishedVersion,
    })
    .from(reports)
    .where(eq(reports.id, input.reportId))
    .for("update");
  if (
    !row ||
    row.templateSource !== input.source ||
    row.templateId !== input.templateId ||
    row.templateVersion === null
  ) {
    return "detached";
  }
  const locked = row.lockedDefinition !== null;
  if (input.publish && !locked) {
    throw new ReportInvalidError([
      "Only a locked report can be published by its template: this report's people decide.",
    ]);
  }
  const [latest] = await tx
    .select({ version: max(reportVersions.proposedVersion) })
    .from(reportVersions)
    .where(eq(reportVersions.reportId, input.reportId));
  if (input.version <= Math.max(row.templateVersion, latest?.version ?? 0)) return "skipped";
  const definition = check(input.definition);
  if (!locked) {
    // Kept as the template gave it, so Review shows every change, starting values too. Use it
    // keeps the report's own starting values unless the member picks the template's.
    await addEntry(tx, {
      reportId: input.reportId,
      name: row.name,
      definition,
      userId: null,
      templateVersion: input.version,
      proposed: true,
    });
    return "proposed";
  }

  // The draft it replaces is already the draft chain's latest entry, so nothing is lost. It keeps
  // the report's own starting values for controls that stayed the same. A report never published
  // stays unpublished: its people make the first publish.
  const current = checkDefinition(row.definition);
  const draft = current.ok ? keepDefaults(definition, current.definition) : definition;
  const publish = input.publish === true && row.publishedVersion !== null;
  const [updated] = await tx
    .update(reports)
    .set({
      definition: draft,
      lockedDefinition: definition,
      templateVersion: input.version,
      updatedBy: null,
      updatedAt: sql`now()`,
      ...(publish ? { publishedVersion: sql`${reports.publishedVersion} + 1` } : {}),
    })
    .where(eq(reports.id, input.reportId))
    .returning({ publishedVersion: reports.publishedVersion });
  await addEntry(tx, {
    reportId: input.reportId,
    name: row.name,
    definition: draft,
    userId: null,
    templateVersion: input.version,
  });
  if (!publish || updated?.publishedVersion == null) return "proposed";
  await addEntry(tx, {
    reportId: input.reportId,
    name: row.name,
    definition: draft,
    userId: null,
    templateVersion: input.version,
    version: updated.publishedVersion,
  });
  return "published";
}

/**
 * Use it: takes a template's waiting proposal into an unlocked report's draft, as a restore by the
 * member who chose it, and settles it (settleTemplateProposal). The draft keeps the report's own
 * starting values for controls that stayed the same, unless `startingValues` is "template". Null
 * when there's no such report or waiting proposal; ReportConflictError and ReportInvalidError as
 * for any restore.
 */
export async function useTemplateProposal(
  tx: ScopedTx,
  change: ReportChange & { entryId: string; startingValues: "mine" | "template" },
): Promise<StoredReport | null> {
  if (!UUID.test(change.entryId)) return null;
  const [entry] = await tx
    .select({
      name: reportVersions.name,
      definition: reportVersions.definition,
      proposed: reportVersions.proposedVersion,
    })
    .from(reportVersions)
    .where(and(eq(reportVersions.reportId, change.id), eq(reportVersions.id, change.entryId)));
  if (!entry || entry.proposed === null) return null;
  const report = await getReport(tx, change.brandId, change.id);
  if (!report?.template || report.template.locked) return null;
  // Already used or passed over: a newer one may be waiting, and that's the one to review.
  if (entry.proposed <= report.template.version) return null;
  const proposal = check(entry.definition);
  const own = checkDefinition(report.definition);
  const definition =
    change.startingValues === "mine" && own.ok ? keepDefaults(proposal, own.definition) : proposal;
  const claimed = await claim(tx, change, { name: report.name, definition });
  if (!claimed) return null;
  await addEntry(tx, {
    reportId: change.id,
    name: report.name,
    definition,
    userId: change.userId,
    restoredFrom: change.entryId,
  });
  await settleTemplateProposal(tx, {
    brandId: change.brandId,
    id: change.id,
    version: entry.proposed,
  });
  return getReport(tx, change.brandId, change.id);
}

/** A template's new version waiting for an unlocked report's people to review. */
export interface WaitingProposal {
  /** The history entry that holds it: what Use it takes. */
  entryId: string;
  version: number;
  /** The template's version as it gave it, starting values too. */
  definition: unknown;
  savedAt: Date;
}

/**
 * The proposal an unlocked report's builder prompts with: the newest one newer than the version
 * the report follows. Null for a locked or ordinary report, or when none is waiting.
 */
export async function waitingTemplateProposal(
  tx: ScopedTx,
  brandId: string,
  id: string,
): Promise<WaitingProposal | null> {
  const report = await getReport(tx, brandId, id);
  if (!report?.template || report.template.locked) return null;
  const [entry] = await tx
    .select({
      entryId: reportVersions.id,
      version: reportVersions.proposedVersion,
      definition: reportVersions.definition,
      savedAt: reportVersions.savedAt,
    })
    .from(reportVersions)
    .where(
      and(
        eq(reportVersions.reportId, report.id),
        gt(reportVersions.proposedVersion, report.template.version),
      ),
    )
    .orderBy(desc(reportVersions.proposedVersion), desc(reportVersions.savedAt))
    .limit(1);
  if (!entry || entry.version === null) return null;
  return { ...entry, version: entry.version };
}

/**
 * Settles a template's proposal on an unlocked report, after Use it or Keep mine: the report
 * follows that version from now on, so only a newer one prompts again. False when there's no such
 * report, or no waiting proposal of that version newer than what it follows.
 */
export async function settleTemplateProposal(
  tx: ScopedTx,
  input: { brandId: string; id: string; version: number },
): Promise<boolean> {
  const done = await tx
    .update(reports)
    .set({ templateVersion: input.version })
    .where(
      and(
        eq(reports.brandId, input.brandId),
        eq(reports.id, input.id),
        lt(reports.templateVersion, input.version),
        sql`exists (
          select 1 from report_versions v
          where v.workspace_id = ${reports.workspaceId} and v.report_id = ${reports.id}
            and v.proposed_version = ${input.version}
        )`,
      ),
    )
    .returning({ id: reports.id });
  return done.length > 0;
}

/** A plugin's way to the reports made from its templates: the shape of plugin-api's CoreServices. */
export interface TemplateReportServices {
  listFromTemplate(workspaceId: string, templateId: string): Promise<readonly TemplateReport[]>;
  proposeDraft(
    workspaceId: string,
    proposal: Omit<ReportProposal, "source">,
  ): Promise<ProposalOutcome>;
}

/**
 * The reports service a plugin's `start` gets (ADR 0019, "Amendment: host templates", seam 3).
 * `source` is the plugin's name, bound in here, so a plugin only reaches the reports made from its
 * own templates. Each call is one transaction as the app role with the workspace set and no
 * member: RLS keeps it to that workspace, as it does every other read and write.
 */
export function templateReportServices(
  tenant: TenantDatabase,
  source: string,
): TemplateReportServices {
  return {
    listFromTemplate: (workspaceId, templateId) =>
      tenant.withWorkspace(workspaceId, (tx) =>
        listReportsFromTemplate(tx, { source, templateId: String(templateId) }),
      ),
    proposeDraft: (workspaceId, proposal) =>
      tenant.withWorkspace(workspaceId, (tx) =>
        proposeReportDraft(tx, {
          // Only the fields the core reads, and never a source the plugin passes.
          reportId: String(proposal.reportId),
          templateId: String(proposal.templateId),
          version: proposal.version,
          definition: proposal.definition,
          ...(proposal.publish === true ? { publish: true } : {}),
          source,
        }),
      ),
  };
}
