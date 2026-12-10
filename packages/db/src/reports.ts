// Saved reports (ADR 0019, migration 0035), through the RLS-scoped transaction. Run each inside
// withMember. A definition is checked by @backcast/reporting before it's written and refused with
// its problems in words; one read back is the caller's to read with `readDefinition`, so a module a
// later release no longer understands shows its problem instead of failing the report.
import { checkDefinition, type ReportDefinition } from "@backcast/reporting";
import { and, desc, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { reports } from "./schema/reports.ts";
import { users } from "./schema/tenancy.ts";
import type { ScopedTx } from "./tenant.ts";

export const MAX_REPORT_NAME = 120;
const TEMPLATE_KEY = /^[a-z0-9][a-z0-9-]{0,62}$/;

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
  const made = await getReport(tx, input.brandId, id);
  if (!made) throw new Error("the report just made can't be read back");
  return made;
}

export interface ReportSave {
  brandId: string;
  id: string;
  name: string;
  definition: unknown;
  /** The `updatedAt` the editor loaded. The save is refused if someone saved since. */
  loadedAt: Date;
  userId: string;
}

/**
 * Saves a whole report over what's stored, if nobody saved it since it was loaded. Returns the
 * saved report, or null when the brand has no such report. Throws ReportConflictError when someone
 * saved first, and ReportInvalidError when it can't be saved.
 */
export async function saveReport(tx: ScopedTx, input: ReportSave): Promise<StoredReport | null> {
  const name = checkName(input.name);
  const definition = check(input.definition);
  // Timestamps are kept to the microsecond and a Date to the millisecond, so compare at that.
  const updated = await tx
    .update(reports)
    .set({ name, definition, updatedBy: input.userId, updatedAt: sql`now()` })
    .where(
      and(
        eq(reports.brandId, input.brandId),
        eq(reports.id, input.id),
        sql`date_trunc('milliseconds', ${reports.updatedAt}) = ${input.loadedAt.toISOString()}::timestamptz`,
      ),
    )
    .returning({ id: reports.id });
  if (updated.length === 0) {
    const current = await getReport(tx, input.brandId, input.id);
    if (!current) return null;
    throw new ReportConflictError(current.updatedAt, current.updatedBy);
  }
  return getReport(tx, input.brandId, input.id);
}

/** Deletes one of the brand's reports. False when there was no such report. */
export async function deleteReport(tx: ScopedTx, brandId: string, id: string): Promise<boolean> {
  const gone = await tx
    .delete(reports)
    .where(and(eq(reports.brandId, brandId), eq(reports.id, id)))
    .returning({ id: reports.id });
  return gone.length > 0;
}
