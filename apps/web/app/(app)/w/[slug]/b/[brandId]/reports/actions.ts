"use server";

import {
  createReport,
  duplicateReport,
  createReportTemplate,
  deleteReportTemplate,
  getReport,
  getReportTemplate,
  MAX_TEMPLATE_PURPOSE,
  updateReportTemplate,
  deleteReport,
  revokeReportLinks,
  detachReport,
  discardDraft,
  getBrand,
  listReportHistory,
  MAX_REPORT_NAME,
  publishReport,
  ReportConflictError,
  ReportInvalidError,
  restoreReportVersion,
  settleTemplateProposal,
  useTemplateProposal,
  saveReport,
  type StoredReport,
} from "@backcast/db";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { dashboardStarter } from "../../../../../../../lib/dashboard.ts";
import { starterContext } from "../../../../../../../lib/starter-sources.ts";
import { startDefinition, START_BLANK } from "../../../../../../../lib/report-start.ts";
import {
  canDeleteAnyReport,
  canDetachReports,
  canManageTemplates,
  canPublishReports,
} from "../../../../../../../lib/report-template-roles.ts";
import {
  hostTemplateId,
  savedTemplateId,
  templateChoices,
} from "../../../../../../../lib/report-templates.ts";
import { hostTemplateFor, reportTemplatesSource } from "../../../../../../../lib/plugins.ts";
import { hidesPeople, personName } from "../../../../../../../lib/demo-privacy.ts";
import { appNow } from "../../../../../../../lib/clock.ts";
import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { quoted, type ActionResult } from "../../../../../../../lib/action-result.ts";

export interface NewReportState extends ActionResult {
  name?: string;
}

/**
 * A change to the report the builder has open. With an error, `problems` lists what's wrong with it;
 * `conflict` when someone changed the report after it was opened and `gone` when it was deleted:
 * either way the builder stops saving.
 */
export interface ReportChange extends ActionResult {
  problems?: string[];
  conflict?: true;
  gone?: true;
  /** Once it's done: the report's own `updated_at`, which the next change sends back. */
  updatedAt?: string;
}

export interface PublishReportState extends ReportChange {
  version?: number;
}

/** "Someone saved after you opened it" in words, for any refused change. */
function conflictMessage(e: ReportConflictError, hide: boolean): string {
  if (e.byTemplate) {
    return "The template this report keeps to was updated after you opened it, so saving has stopped. Your changes are still on this page: copy anything you need, then reload to see the new version.";
  }
  const who = e.updatedBy ? ` by ${personName(e.updatedBy, hide)}` : "";
  return `This report was saved${who} after you opened it, so saving has stopped. Your changes are still on this page: copy anything you need, then reload to see theirs.`;
}

const conflicted = (e: ReportConflictError, hide: boolean): ReportChange => ({
  error: conflictMessage(e, hide),
  conflict: true,
});

/** The draft after a discard or a restore, for the builder to show. */
export interface DraftReportState extends ReportChange {
  name?: string;
  definition?: unknown;
}

/** One entry of a report's history, for the History dialog. */
export interface HistoryEntryView {
  id: string;
  version: number | null;
  name: string;
  savedAt: string;
  savedBy: string | null;
  restoredFrom: string | null;
  /** Set when a template's new version wrote it. */
  templateVersion: number | null;
  /** Set on a template's proposal waiting for review. */
  proposedVersion: number | null;
  /** Written by Backcast itself: the move to sources (ADR 0042). */
  byBackcast: boolean;
}

export type ReportHistoryState =
  /** `follows`: the template version the report follows, if it's from a template. */
  { entries: HistoryEntryView[]; follows: number | null } | { error: string };

const ref = { slug: z.string().min(1).max(200), brandId: z.uuid() };
const Name = z
  .string()
  .trim()
  .min(1, "Give the report a name.")
  .max(MAX_REPORT_NAME, `Keep the name to ${MAX_REPORT_NAME} characters.`);

const reportsPath = (slug: string, brandId: string) => workspacePath(slug, `/b/${brandId}/reports`);

const PUBLISH_REFUSED =
  "Only owners and admins can publish a report. Your changes are saved in the draft.";
const DELETE_REFUSED =
  "Only owners and admins can delete a report someone else made, or one that's been published.";

/**
 * A new report's name: what was typed, or with nothing typed, the name of what it starts with.
 */
const OptionalName = z
  .string()
  .trim()
  .max(MAX_REPORT_NAME, `Keep the name to ${MAX_REPORT_NAME} characters.`)
  .default("");
const named = (typed: string, fallback: string) => typed || fallback.slice(0, MAX_REPORT_NAME);

/**
 * Makes a report for the brand from what was picked (blank, starters or a template) and opens it
 * in the builder. Any member may: it starts as a draft nobody outside the team sees.
 */
export const createReportAction = workspaceAction(
  asError,
  async function createReportAction(
    _prev: NewReportState,
    form: FormData,
  ): Promise<NewReportState> {
    const parsed = z
      .object({ ...ref, name: OptionalName, start: z.string().max(80).default(START_BLANK) })
      .safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      if (issue?.path[0] !== "name") notFound();
      return {
        error: issue.message,
        name: String(form.get("name") ?? ""),
      };
    }
    const { slug, brandId, name, start } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const hostId = hostTemplateId(start);
    if (hostId !== null) {
      // A host's template is asked for again, so the definition copied is the host's current one.
      const brand = await inWorkspace(ctx, (tx) => getBrand(tx, brandId));
      if (!brand) notFound();
      const choice = await hostTemplateFor(ctx.workspace, brand, start);
      if (!choice) {
        revalidatePath(reportsPath(slug, brandId));
        return { error: "That template isn't available right now.", name };
      }
      // A report from a host's report template remembers it (and keeps to it when it's locked); a
      // page records nothing, as Add tab does.
      const source = reportTemplatesSource();
      const template =
        choice.kind === "report" && choice.host && source ? { source, ...choice.host } : null;
      const made = await inWorkspace(ctx, async (tx) => {
        const here = await getBrand(tx, brandId);
        if (!here) return null;
        const report = await createReport(tx, {
          brandId,
          name: named(name, choice.name),
          definition: choice.definition,
          templateKey: null,
          template,
          userId: ctx.user.id,
        });
        return report;
      });
      if (!made) notFound();
      revalidatePath(reportsPath(slug, brandId));
      redirect(`${reportsPath(slug, brandId)}/${made.id}/edit`);
    }
    const made = await inWorkspace(ctx, async (tx) => {
      const brand = await getBrand(tx, brandId);
      if (!brand) return null;
      const templateId = savedTemplateId(start);
      if (templateId !== null) {
        // A saved template's definition is copied; template_key names only built-in starters.
        const template = z.uuid().safeParse(templateId).success
          ? await getReportTemplate(tx, templateId)
          : null;
        const choice = template ? templateChoices([template])[0] : undefined;
        if (!choice) return "gone" as const;
        const report = await createReport(tx, {
          brandId,
          name: named(name, choice.name),
          definition: choice.definition,
          templateKey: null,
          userId: ctx.user.id,
        });
        return report;
      }
      // A starter is written for the brand's type and the fields it has (ADR 0019), and for its
      // sources (ADR 0042).
      const chosen = startDefinition(start, await starterContext(tx, brand));
      if (!chosen) return null;
      return createReport(tx, {
        brandId,
        name: named(name, chosen.name),
        definition: chosen.definition,
        templateKey: chosen.templateKey,
        userId: ctx.user.id,
      });
    });
    if (made === "gone") {
      // The picker still lists it: refresh the page so the next choice is from what's there.
      revalidatePath(reportsPath(slug, brandId));
      return { error: "That template was deleted. Pick another.", name };
    }
    if (!made) notFound();
    revalidatePath(reportsPath(slug, brandId));
    redirect(`${reportsPath(slug, brandId)}/${made.id}/edit`);
  },
  { operateAs: "write" },
);

const SaveForm = z.object({
  ...ref,
  reportId: z.uuid(),
  name: Name,
  definition: z.string().max(1_000_000),
  loadedAt: z.iso.datetime(),
});

/**
 * Saves the builder's whole report over the stored one, unless someone saved it after it was
 * opened. The definition is checked again here: the browser's check is only a convenience.
 */
export const saveReportAction = workspaceAction(
  asError,
  async function saveReportAction(form: FormData): Promise<ReportChange> {
    const parsed = SaveForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      if (issue?.path[0] === "name") return { error: issue.message };
      return { error: "That save wasn't understood. Reload the page and try again." };
    }
    const { slug, brandId, reportId, name, loadedAt } = parsed.data;
    let definition: unknown;
    try {
      definition = JSON.parse(parsed.data.definition);
    } catch {
      return { error: "That save wasn't understood. Reload the page and try again." };
    }
    const ctx = await requireWorkspace(slug);
    try {
      const saved = await inWorkspace(ctx, (tx) =>
        saveReport(tx, {
          brandId,
          id: reportId,
          name,
          definition,
          loadedAt: new Date(loadedAt),
          userId: ctx.user.id,
        }),
      );
      if (!saved)
        return { error: "This report was deleted. Its changes can't be saved.", gone: true };
      revalidatePath(reportsPath(slug, brandId));
      revalidatePath(`${reportsPath(slug, brandId)}/${reportId}`);
      return { done: "Saved.", updatedAt: saved.updatedAt.toISOString() };
    } catch (e) {
      if (e instanceof ReportInvalidError) {
        return { error: "The report can't be saved yet.", problems: e.problems };
      }
      if (e instanceof ReportConflictError)
        return conflicted(e, hidesPeople(ctx.workspace.id, ctx.workspace.role));
      throw e;
    }
  },
  { operateAs: "write" },
);

/**
 * Publishes the saved draft as the report's next version, exactly as the person saw it: refused
 * if anyone changed the report since. Readers see it from now on (ADR 0019, draft and publish).
 * Owners and admins only, the role read in the same transaction as the publish.
 */
export const publishReportAction = workspaceAction(
  asError,
  async function publishReportAction(form: FormData): Promise<PublishReportState> {
    const parsed = z
      .object({ ...ref, reportId: z.uuid(), loadedAt: z.iso.datetime() })
      .safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      return { error: "That publish wasn't understood. Reload the page and try again." };
    }
    const { slug, brandId, reportId, loadedAt } = parsed.data;
    const ctx = await requireWorkspace(slug);
    try {
      const done = await inWorkspace(ctx, async (tx, role) => {
        if (!canPublishReports(role)) return "forbidden" as const;
        return publishReport(tx, {
          brandId,
          id: reportId,
          loadedAt: new Date(loadedAt),
          userId: ctx.user.id,
        });
      });
      if (done === "forbidden") return { error: PUBLISH_REFUSED };
      if (!done) return { error: "This report was deleted, so it can't be published.", gone: true };
      revalidatePath(reportsPath(slug, brandId));
      revalidatePath(`${reportsPath(slug, brandId)}/${reportId}`);
      const version = done.publishedVersion ?? 1;
      return {
        done: `Published as version ${version}. Readers see it now.`,
        updatedAt: done.updatedAt.toISOString(),
        version,
      };
    } catch (e) {
      if (e instanceof ReportInvalidError) {
        return { error: "The report can't be published yet.", problems: e.problems };
      }
      if (e instanceof ReportConflictError)
        return conflicted(e, hidesPeople(ctx.workspace.id, ctx.workspace.role));
      throw e;
    }
  },
  { operateAs: "write" },
);

/**
 * Makes a copy of one of the brand's reports, as it is in the builder (its template and lock come
 * with it), and opens the copy in the builder. Any member may, as with a new report: the copy is
 * theirs, and unpublished.
 */
export const duplicateReportAction = workspaceAction(
  asError,
  async function duplicateReportAction(form: FormData): Promise<ActionResult> {
    const parsed = z
      .object({ ...ref, reportId: z.uuid(), name: Name })
      .safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      if (issue?.path[0] !== "name") notFound();
      return { error: issue.message, field: "name" };
    }
    const { slug, brandId, reportId, name } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const made = await inWorkspace(ctx, async (tx) => {
      try {
        return await duplicateReport(tx, { brandId, id: reportId, name, userId: ctx.user.id });
      } catch (e) {
        if (e instanceof ReportInvalidError) return { problems: e.problems };
        throw e;
      }
    });
    if (!made) notFound();
    if ("problems" in made) return { error: made.problems.join("; ") };
    revalidatePath(reportsPath(slug, brandId));
    redirect(`${reportsPath(slug, brandId)}/${made.id}/edit`);
  },
  { operateAs: "write" },
);

/**
 * Deletes one of the brand's reports and goes back to the list. Owners and admins delete any; a
 * member only one they made that was never published (the role read, and the report checked, in
 * the same transaction as the delete), since deleting takes it from readers and stops its links.
 */
export const deleteReportAction = workspaceAction(
  asError,
  async function deleteReportAction(form: FormData): Promise<ActionResult> {
    const parsed = z.object({ ...ref, reportId: z.uuid() }).safeParse(Object.fromEntries(form));
    if (!parsed.success) notFound();
    const { slug, brandId, reportId } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const refused = await inWorkspace(ctx, async (tx, role) => {
      // A member's delete names them, so the statement itself keeps to their unpublished drafts.
      const only = canDeleteAnyReport(role) ? {} : { unpublishedBy: ctx.user.id };
      // Its links stop the moment it goes, rather than opening on nothing.
      if (await deleteReport(tx, brandId, reportId, only)) {
        await revokeReportLinks(tx, ctx.workspace.id, reportId, appNow());
        return null;
      }
      const report = await getReport(tx, brandId, reportId);
      if (!report) return null;
      if (report.dashboard) return "The Dashboard can't be deleted: it goes only with its brand.";
      return DELETE_REFUSED;
    });
    if (refused) return { error: refused };
    revalidatePath(reportsPath(slug, brandId));
    redirect(reportsPath(slug, brandId));
  },
);

const ChangeForm = z.object({ ...ref, reportId: z.uuid(), loadedAt: z.iso.datetime() });

const draftOf = (report: StoredReport, done: string): DraftReportState => ({
  done,
  name: report.name,
  definition: report.definition,
  updatedAt: report.updatedAt.toISOString(),
});

/**
 * Puts the draft back to the published version, unless someone changed the report since it was
 * opened. The draft it replaces stays in history (ADR 0019, draft and publish).
 */
export const discardDraftAction = workspaceAction(
  asError,
  async function discardDraftAction(form: FormData): Promise<DraftReportState> {
    const parsed = ChangeForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      return { error: "That discard wasn't understood. Reload the page and try again." };
    }
    const { slug, brandId, reportId, loadedAt } = parsed.data;
    const ctx = await requireWorkspace(slug);
    try {
      const done = await inWorkspace(ctx, (tx) =>
        discardDraft(tx, {
          brandId,
          id: reportId,
          loadedAt: new Date(loadedAt),
          userId: ctx.user.id,
        }),
      );
      if (!done) return { error: "This report was deleted.", gone: true };
      revalidatePath(reportsPath(slug, brandId));
      revalidatePath(`${reportsPath(slug, brandId)}/${reportId}`);
      return draftOf(done, `Draft discarded: back to version ${done.publishedVersion ?? 1}.`);
    } catch (e) {
      if (e instanceof ReportInvalidError) return { error: e.problems.join(" ") };
      if (e instanceof ReportConflictError)
        return conflicted(e, hidesPeople(ctx.workspace.id, ctx.workspace.role));
      throw e;
    }
  },
);

/**
 * Puts the core's `dashboard` starter, as made for the brand now, into the Dashboard's draft,
 * unless someone changed the report since it was opened. The draft it replaces stays in history;
 * readers see the starter only once it's published.
 */
export const resetDashboardAction = workspaceAction(
  asError,
  async function resetDashboardAction(form: FormData): Promise<DraftReportState> {
    const parsed = ChangeForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      return { error: "That reset wasn't understood. Reload the page and try again." };
    }
    const { slug, brandId, reportId, loadedAt } = parsed.data;
    const ctx = await requireWorkspace(slug);
    try {
      const done = await inWorkspace(ctx, async (tx) => {
        const brand = await getBrand(tx, brandId);
        const report = await getReport(tx, brandId, reportId);
        if (!brand || !report) return null;
        if (!report.dashboard) return "not";
        const starter = await starterContext(tx, brand);
        return saveReport(tx, {
          brandId,
          id: reportId,
          name: report.name,
          definition: dashboardStarter(starter.brandType, starter.dimensions, starter.sources),
          loadedAt: new Date(loadedAt),
          userId: ctx.user.id,
        });
      });
      if (done === "not") return { error: "Only the brand's Dashboard has a starter to reset to." };
      if (!done) return { error: "This report was deleted.", gone: true };
      revalidatePath(reportsPath(slug, brandId));
      return draftOf(done, "The starter is in the draft. Publish to show readers.");
    } catch (e) {
      if (e instanceof ReportInvalidError) return { error: e.problems.join(" ") };
      if (e instanceof ReportConflictError)
        return conflicted(e, hidesPeople(ctx.workspace.id, ctx.workspace.role));
      throw e;
    }
  },
);

/** The report's history, newest first: every kept save and every publish. */
export const reportHistoryAction = workspaceAction(
  asError,
  async function reportHistoryAction(form: FormData): Promise<ReportHistoryState> {
    const parsed = z.object({ ...ref, reportId: z.uuid() }).safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: "The history couldn't be loaded. Reload the page." };
    const { slug, brandId, reportId } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const { entries, follows, hide } = await inWorkspace(ctx, async (tx, role) => ({
      entries: await listReportHistory(tx, brandId, reportId),
      follows: (await getReport(tx, brandId, reportId))?.template?.version ?? null,
      hide: hidesPeople(ctx.workspace.id, role),
    }));
    return {
      entries: entries.map((e) => ({
        ...e,
        savedAt: e.savedAt.toISOString(),
        savedBy: personName(e.savedBy, hide),
      })),
      follows,
    };
  },
  { operateAs: "read" },
);

/**
 * Copies a history entry into the draft, unless someone changed the report since it was opened.
 * Readers keep seeing the published version until the next publish.
 */
export const restoreReportAction = workspaceAction(
  asError,
  async function restoreReportAction(form: FormData): Promise<DraftReportState> {
    const parsed = ChangeForm.extend({ entryId: z.uuid() }).safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      return { error: "That restore wasn't understood. Reload the page and try again." };
    }
    const { slug, brandId, reportId, loadedAt, entryId } = parsed.data;
    const ctx = await requireWorkspace(slug);
    try {
      const done = await inWorkspace(ctx, async (tx) => {
        const restored = await restoreReportVersion(tx, {
          brandId,
          id: reportId,
          entryId,
          loadedAt: new Date(loadedAt),
          userId: ctx.user.id,
        });
        return restored;
      });
      if (!done) return { error: "That version is no longer kept, or the report was deleted." };
      revalidatePath(reportsPath(slug, brandId));
      revalidatePath(`${reportsPath(slug, brandId)}/${reportId}`);
      return draftOf(done, "Restored to the draft. Publish to show readers.");
    } catch (e) {
      if (e instanceof ReportInvalidError) {
        return { error: "That version can't be restored.", problems: e.problems };
      }
      if (e instanceof ReportConflictError)
        return conflicted(e, hidesPeople(ctx.workspace.id, ctx.workspace.role));
      throw e;
    }
  },
  { operateAs: "write" },
);

/**
 * Use it, on a report whose template has a new version waiting (ADR 0019, "Amendment: host
 * templates"): the proposal becomes the draft, by the member who chose it, with the report's own
 * starting values unless they chose the template's. Readers see it at the next publish.
 */
export const useTemplateProposalAction = workspaceAction(
  asError,
  async function useTemplateProposalAction(form: FormData): Promise<DraftReportState> {
    const parsed = ChangeForm.extend({
      entryId: z.uuid(),
      startingValues: z.enum(["mine", "template"]),
    }).safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      return { error: "That wasn't understood. Reload the page and try again." };
    }
    const { slug, brandId, reportId, loadedAt, entryId, startingValues } = parsed.data;
    const ctx = await requireWorkspace(slug);
    try {
      const done = await inWorkspace(ctx, async (tx) => {
        const used = await useTemplateProposal(tx, {
          brandId,
          id: reportId,
          entryId,
          startingValues,
          loadedAt: new Date(loadedAt),
          userId: ctx.user.id,
        });
        return used;
      });
      if (!done) {
        return {
          error:
            "That update is no longer waiting: someone used or passed over it. Reload the page.",
        };
      }
      revalidatePath(reportsPath(slug, brandId));
      revalidatePath(`${reportsPath(slug, brandId)}/${reportId}`);
      const version = done.template?.version;
      return draftOf(
        done,
        `Template version ${version ?? ""} is in the draft. Publish to show readers.`,
      );
    } catch (e) {
      if (e instanceof ReportInvalidError) {
        return { error: "The template's new version can't be used.", problems: e.problems };
      }
      if (e instanceof ReportConflictError)
        return conflicted(e, hidesPeople(ctx.workspace.id, ctx.workspace.role));
      throw e;
    }
  },
  { operateAs: "write" },
);

/** Keep mine: the report stays as it is and follows that template version, so it stops asking. */
export const keepMineAction = workspaceAction(
  asError,
  async function keepMineAction(form: FormData): Promise<ActionResult> {
    const parsed = z
      .object({
        ...ref,
        reportId: z.uuid(),
        version: z.coerce.number().int().min(1).max(2_147_483_647),
      })
      .safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      return { error: "That wasn't understood. Reload the page and try again." };
    }
    const { slug, brandId, reportId, version } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const done = await inWorkspace(ctx, (tx) =>
      settleTemplateProposal(tx, { brandId, id: reportId, version }),
    );
    if (!done) {
      return { error: "That update is no longer waiting: someone used or passed over it." };
    }
    revalidatePath(`${reportsPath(slug, brandId)}/${reportId}/edit`);
    return { done: `Kept your version. Template version ${version} won't ask again.` };
  },
  { operateAs: "write" },
);

export interface TemplateState extends ActionResult {
  problems?: string[];
}

const Purpose = z
  .string()
  .trim()
  .max(MAX_TEMPLATE_PURPOSE, `Keep what it's for to ${MAX_TEMPLATE_PURPOSE} characters.`);

/**
 * Save as a template: a page of the report or the whole of it, kept in this workspace for anyone in
 * it to start from (ADR 0019, "Saved templates"). Owners and admins only, the role read in the same
 * transaction as the insert.
 */
export const saveTemplateAction = workspaceAction(
  asError,
  async function saveTemplateAction(form: FormData): Promise<TemplateState> {
    const parsed = z
      .object({
        ...ref,
        kind: z.enum(["report", "tab"]),
        name: Name,
        purpose: Purpose.default(""),
        definition: z.string().max(1_000_000),
      })
      .safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      if (issue?.path[0] === "name" || issue?.path[0] === "purpose")
        return { error: issue.message };
      return { error: "That save wasn't understood. Reload the page and try again." };
    }
    const { slug, brandId, kind, name, purpose } = parsed.data;
    let definition: unknown;
    try {
      definition = JSON.parse(parsed.data.definition);
    } catch {
      return { error: "That save wasn't understood. Reload the page and try again." };
    }
    const ctx = await requireWorkspace(slug);
    try {
      const made = await inWorkspace(ctx, async (tx, role) => {
        if (!canManageTemplates(role)) return "forbidden" as const;
        return createReportTemplate(tx, { kind, name, purpose, definition, userId: ctx.user.id });
      });
      if (made === "forbidden") return { error: "Only owners and admins can save templates." };
      revalidatePath(reportsPath(slug, brandId));
      const under = kind === "tab" ? "Add tab and New report" : "New report";
      return {
        done: `Template ${quoted(made.name)} saved. It's under ${under}, in Your templates.`,
      };
    } catch (e) {
      if (e instanceof ReportInvalidError) {
        return { error: "The template can't be saved yet.", problems: e.problems };
      }
      throw e;
    }
  },
  { operateAs: "write" },
);

/** Renames a saved template and changes what it's for. Owners and admins only. */
export const updateTemplateAction = workspaceAction(
  asError,
  async function updateTemplateAction(form: FormData): Promise<TemplateState> {
    const parsed = z
      .object({ ...ref, templateId: z.uuid(), name: Name, purpose: Purpose.default("") })
      .safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      if (issue?.path[0] === "name" || issue?.path[0] === "purpose")
        return { error: issue.message };
      return { error: "That change wasn't understood. Reload the page and try again." };
    }
    const { slug, brandId, templateId, name, purpose } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const done = await inWorkspace(ctx, async (tx, role) => {
      if (!canManageTemplates(role)) return "forbidden" as const;
      return updateReportTemplate(tx, { id: templateId, name, purpose, userId: ctx.user.id });
    });
    if (done === "forbidden") return { error: "Only owners and admins can change templates." };
    if (!done) return { error: "That template was deleted." };
    revalidatePath(reportsPath(slug, brandId));
    return { done: `Template ${quoted(done.name)} saved.` };
  },
  { operateAs: "write" },
);

/** Deletes a saved template. Reports made from it keep their copies. Owners and admins only. */
export const deleteTemplateAction = workspaceAction(
  asError,
  async function deleteTemplateAction(form: FormData): Promise<TemplateState> {
    const parsed = z.object({ ...ref, templateId: z.uuid() }).safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: "That wasn't understood. Reload the page and try again." };
    const { slug, brandId, templateId } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const done = await inWorkspace(ctx, async (tx, role) => {
      if (!canManageTemplates(role)) {
        return { refused: "Only owners and admins can delete templates." };
      }
      const template = await getReportTemplate(tx, templateId);
      return (await deleteReportTemplate(tx, templateId)) && template ? template.name : null;
    });
    if (typeof done === "object" && done && "refused" in done) return { error: done.refused };
    revalidatePath(reportsPath(slug, brandId));
    return {
      done:
        done === null ? "That template was already deleted." : `Template ${quoted(done)} deleted.`,
    };
  },
);

/**
 * Detach (ADR 0019, "Amendment: host templates"): the report stops following its host template
 * and is an ordinary report from then on. Owners and admins only; one way.
 */
export const detachReportAction = workspaceAction(
  asError,
  async function detachReportAction(form: FormData): Promise<ReportChange> {
    const parsed = z
      .object({ ...ref, reportId: z.uuid(), loadedAt: z.iso.datetime() })
      .safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      return { error: "That wasn't understood. Reload the page and try again." };
    }
    const { slug, brandId, reportId, loadedAt } = parsed.data;
    const ctx = await requireWorkspace(slug);
    try {
      const done = await inWorkspace(ctx, async (tx, role) => {
        if (!canDetachReports(role)) return "denied" as const;
        return detachReport(tx, {
          brandId,
          id: reportId,
          loadedAt: new Date(loadedAt),
          userId: ctx.user.id,
        });
      });
      if (done === "denied") return { error: "Only owners and admins can detach a report." };
      if (!done) return { error: "This report was deleted.", gone: true };
      revalidatePath(`${reportsPath(slug, brandId)}/${reportId}/edit`);
      return {
        done: "Detached: this report no longer follows its template.",
        updatedAt: done.updatedAt.toISOString(),
      };
    } catch (e) {
      if (e instanceof ReportConflictError)
        return conflicted(e, hidesPeople(ctx.workspace.id, ctx.workspace.role));
      throw e;
    }
  },
);
