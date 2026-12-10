// A workspace's saved report templates (ADR 0019, "Saved templates", migration 0046), through the
// RLS-scoped transaction. Run each inside withMember. Any member saves one; the app lets only
// owners and admins rename or delete them. A template's definition is checked by @backcast/reporting
// before it's written, as a report's is; making a report or a tab from one copies it.
import { checkDefinition, type ReportDefinition } from "@backcast/reporting";
import { asc, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { ReportInvalidError, MAX_REPORT_NAME } from "./reports.ts";
import { reportTemplates } from "./schema/reports.ts";
import { users } from "./schema/tenancy.ts";
import type { ScopedTx } from "./tenant.ts";

export const TEMPLATE_KINDS = ["report", "tab"] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];
export const MAX_TEMPLATE_PURPOSE = 500;

export interface ReportTemplate {
  id: string;
  /** `tab`: a page, one tab with the controls it uses; `report`: a whole report. */
  kind: TemplateKind;
  name: string;
  /** What it's for; empty when not given. */
  purpose: string;
  /** As stored: read it with `readDefinition` from @backcast/reporting. */
  definition: unknown;
  updatedAt: Date;
  /** The name or email of whoever saved it last, while they're still a member. */
  updatedBy: string | null;
}

const columns = {
  id: reportTemplates.id,
  kind: reportTemplates.kind,
  name: reportTemplates.name,
  purpose: reportTemplates.purpose,
  definition: reportTemplates.definition,
  updatedAt: reportTemplates.updatedAt,
  updatedBy: sql<string | null>`coalesce(${users.name}, ${users.email})`,
};

function checkText(name: string, purpose: string): { name: string; purpose: string } {
  const problems: string[] = [];
  const n = name.trim().replace(/\s+/g, " ");
  const p = purpose.trim();
  if (n.length === 0) problems.push("Name: can't be empty");
  if (n.length > MAX_REPORT_NAME) problems.push(`Name: at most ${MAX_REPORT_NAME} characters`);
  if (p.length > MAX_TEMPLATE_PURPOSE) {
    problems.push(`What it's for: at most ${MAX_TEMPLATE_PURPOSE} characters`);
  }
  if (problems.length > 0) throw new ReportInvalidError(problems);
  return { name: n, purpose: p };
}

function checkTemplate(kind: TemplateKind, definition: unknown): ReportDefinition {
  if (!TEMPLATE_KINDS.includes(kind)) throw new ReportInvalidError(["Kind: a page or a report"]);
  const result = checkDefinition(definition);
  if (!result.ok) throw new ReportInvalidError(result.problems);
  if (kind === "tab" && result.definition.tabs.length !== 1) {
    throw new ReportInvalidError(["A page template has exactly one tab"]);
  }
  return result.definition;
}

/** The workspace's saved templates: whole reports first, then pages, each by name. */
export async function listReportTemplates(tx: ScopedTx): Promise<ReportTemplate[]> {
  return tx
    .select(columns)
    .from(reportTemplates)
    .leftJoin(users, eq(users.id, reportTemplates.updatedBy))
    .orderBy(asc(reportTemplates.kind), asc(reportTemplates.name), asc(reportTemplates.id));
}

/** One of the workspace's saved templates, or null when there's no such template. */
export async function getReportTemplate(tx: ScopedTx, id: string): Promise<ReportTemplate | null> {
  const [row] = await tx
    .select(columns)
    .from(reportTemplates)
    .leftJoin(users, eq(users.id, reportTemplates.updatedBy))
    .where(eq(reportTemplates.id, id));
  return row ?? null;
}

export interface NewReportTemplate {
  kind: TemplateKind;
  name: string;
  purpose?: string;
  /** A whole ReportDefinition; a page's has exactly one tab. */
  definition: unknown;
  /** The member saving it. */
  userId: string;
}

/** Saves a template. Throws ReportInvalidError when its name, purpose or definition can't be saved. */
export async function createReportTemplate(
  tx: ScopedTx,
  input: NewReportTemplate,
): Promise<ReportTemplate> {
  const text = checkText(input.name, input.purpose ?? "");
  const definition = checkTemplate(input.kind, input.definition);
  const id = randomUUID();
  await tx.insert(reportTemplates).values({
    workspaceId: sql`app_workspace_id()`,
    id,
    kind: input.kind,
    ...text,
    definition,
    createdBy: input.userId,
    updatedBy: input.userId,
  });
  const made = await getReportTemplate(tx, id);
  if (!made) throw new Error("the template just saved can't be read back");
  return made;
}

/**
 * Renames a template and changes what it's for. Null when there's no such template. The caller
 * checks the person may (owners and admins).
 */
export async function updateReportTemplate(
  tx: ScopedTx,
  input: { id: string; name: string; purpose: string; userId: string },
): Promise<ReportTemplate | null> {
  const text = checkText(input.name, input.purpose);
  const done = await tx
    .update(reportTemplates)
    .set({ ...text, updatedBy: input.userId, updatedAt: sql`clock_timestamp()` })
    .where(eq(reportTemplates.id, input.id))
    .returning({ id: reportTemplates.id });
  if (done.length === 0) return null;
  return getReportTemplate(tx, input.id);
}

/** Deletes a template. False when there was none. Reports made from it keep their copies. */
export async function deleteReportTemplate(tx: ScopedTx, id: string): Promise<boolean> {
  const gone = await tx
    .delete(reportTemplates)
    .where(eq(reportTemplates.id, id))
    .returning({ id: reportTemplates.id });
  return gone.length > 0;
}
