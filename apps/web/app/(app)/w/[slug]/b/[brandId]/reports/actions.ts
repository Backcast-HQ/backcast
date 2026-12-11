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
  listBrandFields,
  deleteReport,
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
import { reportBuilderEnabled } from "../../../../../../../lib/report-builder.ts";
import {
  monthlyDefinition,
  startDefinition,
  START_BLANK,
} from "../../../../../../../lib/report-start.ts";
import {
  canDetachReports,
  canManageTemplates,
} from "../../../../../../../lib/report-template-roles.ts";
import {
  hostTemplateId,
  savedTemplateId,
  templateChoices,
} from "../../../../../../../lib/report-templates.ts";
import { hostTemplateFor, reportTemplatesSource } from "../../../../../../../lib/plugins.ts";
import { hidesPeople, personName } from "../../../../../../../lib/demo-privacy.ts";
import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";

export interface NewReportState {
  error?: string;
  name?: string;
  start?: string;
}

/**
 * A refused change. `conflict` when someone changed the report after it was opened, `gone` when
 * it was deleted: either way the builder stops saving.
 */
export interface RefusedState {
  error: string;
  problems?: string[];
  conflict?: true;
  gone?: true;
}

export type PublishReportState =
  { published: true; updatedAt: string; version: number } | ({ published?: false } & RefusedState);

/** "Someone saved after you opened it" in words, for any refused change. */
function conflictMessage(e: ReportConflictError, hide: boolean): string {
  if (e.byTemplate) {
    return "The template this report keeps to was updated after you opened it, so saving has stopped. Your changes are still on this page: copy anything you need, then reload to see the new version.";
  }
  const who = e.updatedBy ? ` by ${personName(e.updatedBy, hide)}` : "";
  return `This report was saved${who} after you opened it, so saving has stopped. Your changes are still on this page: copy anything you need, then reload to see theirs.`;
}

const conflicted = (e: ReportConflictError, hide: boolean): RefusedState => ({
  error: conflictMessage(e, hide),
  conflict: true,
});

export type SaveReportState =
  { saved: true; updatedAt: string } | ({ saved?: false } & RefusedState);

/** The draft after a discard or a restore, for the builder to show. */
export type DraftReportState =
  | { done: true; name: string; definition: unknown; updatedAt: string }
  | ({ done?: false } & RefusedState);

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

/** Makes an empty report for the brand and opens it in the builder. Any member may. */
export const createReportAction = workspaceAction(
  asError,
  async function createReportAction(
    _prev: NewReportState,
    form: FormData,
  ): Promise<NewReportState> {
    if (!reportBuilderEnabled()) notFound();
    const parsed = z
      .object({ ...ref, name: Name, start: z.string().max(80).default(START_BLANK) })
      .safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      if (issue?.path[0] !== "name") notFound();
      return {
        error: issue.message,
        name: String(form.get("name") ?? ""),
        start: String(form.get("start") ?? START_BLANK),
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
        return { error: "That template isn't available right now.", name, start: START_BLANK };
      }
      // A report from a host's report template remembers it (and keeps to it when it's locked); a
      // page records nothing, as Add tab does.
      const source = reportTemplatesSource();
      const template =
        choice.kind === "report" && choice.host && source ? { source, ...choice.host } : null;
      const made = await inWorkspace(ctx, async (tx) =>
        (await getBrand(tx, brandId))
          ? createReport(tx, {
              brandId,
              name,
              definition: choice.definition,
              templateKey: null,
              template,
              userId: ctx.user.id,
            })
          : null,
      );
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
        return createReport(tx, {
          brandId,
          name,
          definition: choice.definition,
          templateKey: null,
          userId: ctx.user.id,
        });
      }
      // A starter is written for the brand's type and the fields it has (ADR 0019).
      const fields = await listBrandFields(tx, brandId);
      const chosen = startDefinition(start, {
        brandType: brand.businessType,
        dimensions: fields.map((f) => f.key),
      });
      if (!chosen) return null;
      return createReport(tx, {
        brandId,
        name,
        definition: chosen.definition,
        templateKey: chosen.templateKey,
        userId: ctx.user.id,
      });
    });
    if (made === "gone") {
      // The picker still lists it: refresh the page so the next choice is from what's there.
      revalidatePath(reportsPath(slug, brandId));
      return { error: "That template was deleted. Pick another.", name, start: START_BLANK };
    }
    if (!made) notFound();
    revalidatePath(reportsPath(slug, brandId));
    redirect(`${reportsPath(slug, brandId)}/${made.id}/edit`);
  },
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
  async function saveReportAction(form: FormData): Promise<SaveReportState> {
    if (!reportBuilderEnabled()) notFound();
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
      return { saved: true, updatedAt: saved.updatedAt.toISOString() };
    } catch (e) {
      if (e instanceof ReportInvalidError) {
        return { error: "The report can't be saved yet.", problems: e.problems };
      }
      if (e instanceof ReportConflictError)
        return conflicted(e, hidesPeople(ctx.workspace.id, ctx.workspace.role));
      throw e;
    }
  },
);

/**
 * Publishes the saved draft as the report's next version, exactly as the person saw it: refused
 * if anyone changed the report since. Readers see it from now on (ADR 0019, draft and publish).
 */
export const publishReportAction = workspaceAction(
  asError,
  async function publishReportAction(form: FormData): Promise<PublishReportState> {
    if (!reportBuilderEnabled()) notFound();
    const parsed = z
      .object({ ...ref, reportId: z.uuid(), loadedAt: z.iso.datetime() })
      .safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      return { error: "That publish wasn't understood. Reload the page and try again." };
    }
    const { slug, brandId, reportId, loadedAt } = parsed.data;
    const ctx = await requireWorkspace(slug);
    try {
      const done = await inWorkspace(ctx, (tx) =>
        publishReport(tx, {
          brandId,
          id: reportId,
          loadedAt: new Date(loadedAt),
          userId: ctx.user.id,
        }),
      );
      if (!done) return { error: "This report was deleted, so it can't be published.", gone: true };
      revalidatePath(reportsPath(slug, brandId));
      revalidatePath(`${reportsPath(slug, brandId)}/${reportId}`);
      return {
        published: true,
        updatedAt: done.updatedAt.toISOString(),
        version: done.publishedVersion ?? 1,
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
);

/**
 * "Save as a report" on the monthly report: a saved report from the Monthly report starter, set to
 * the month on screen, opened in the builder for the team to change.
 */
export const saveMonthlyReportAction = workspaceAction(
  asError,
  async function saveMonthlyReportAction(form: FormData): Promise<{ error: string }> {
    if (!reportBuilderEnabled()) notFound();
    const parsed = z
      .object({
        ...ref,
        // From 2000 on, the earliest a report can ask for.
        month: z.string().regex(/^(2\d{3})-(0[1-9]|1[0-2])$/),
        name: Name,
      })
      .safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      if (issue?.path[0] !== "name") notFound();
      return { error: issue.message };
    }
    const { slug, brandId, month, name } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const made = await inWorkspace(ctx, async (tx) => {
      const brand = await getBrand(tx, brandId);
      if (!brand) return null;
      const fields = await listBrandFields(tx, brandId);
      const definition = monthlyDefinition(
        { brandType: brand.businessType, dimensions: fields.map((f) => f.key) },
        month,
      );
      if (!definition) return null;
      try {
        return await createReport(tx, {
          brandId,
          name,
          definition,
          templateKey: "monthly",
          userId: ctx.user.id,
        });
      } catch (e) {
        if (e instanceof ReportInvalidError) return { problems: e.problems };
        throw e;
      }
    });
    if (!made) notFound();
    if ("problems" in made) {
      return { error: `This month can't be saved as a report: ${made.problems.join("; ")}.` };
    }
    revalidatePath(reportsPath(slug, brandId));
    redirect(`${reportsPath(slug, brandId)}/${made.id}/edit`);
  },
);

/**
 * Makes a copy of one of the brand's reports, as it is in the builder (its template and lock come
 * with it), and opens the copy in the builder. Any member may, as with a new report.
 */
export const duplicateReportAction = workspaceAction(
  asError,
  async function duplicateReportAction(form: FormData): Promise<{ error: string }> {
    if (!reportBuilderEnabled()) notFound();
    const parsed = z
      .object({ ...ref, reportId: z.uuid(), name: Name })
      .safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      if (issue?.path[0] !== "name") notFound();
      return { error: issue.message };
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
);

/** Deletes one of the brand's reports and goes back to the list. Any member may. */
export const deleteReportAction = workspaceAction(
  asError,
  async function deleteReportAction(form: FormData): Promise<{ error: string }> {
    if (!reportBuilderEnabled()) notFound();
    const parsed = z.object({ ...ref, reportId: z.uuid() }).safeParse(Object.fromEntries(form));
    if (!parsed.success) notFound();
    const { slug, brandId, reportId } = parsed.data;
    const ctx = await requireWorkspace(slug);
    await inWorkspace(ctx, (tx) => deleteReport(tx, brandId, reportId));
    revalidatePath(reportsPath(slug, brandId));
    redirect(reportsPath(slug, brandId));
  },
);

const ChangeForm = z.object({ ...ref, reportId: z.uuid(), loadedAt: z.iso.datetime() });

const draftOf = (report: StoredReport): DraftReportState => ({
  done: true,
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
    if (!reportBuilderEnabled()) notFound();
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
      return draftOf(done);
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
    if (!reportBuilderEnabled()) notFound();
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
);

/**
 * Copies a history entry into the draft, unless someone changed the report since it was opened.
 * Readers keep seeing the published version until the next publish.
 */
export const restoreReportAction = workspaceAction(
  asError,
  async function restoreReportAction(form: FormData): Promise<DraftReportState> {
    if (!reportBuilderEnabled()) notFound();
    const parsed = ChangeForm.extend({ entryId: z.uuid() }).safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      return { error: "That restore wasn't understood. Reload the page and try again." };
    }
    const { slug, brandId, reportId, loadedAt, entryId } = parsed.data;
    const ctx = await requireWorkspace(slug);
    try {
      const done = await inWorkspace(ctx, (tx) =>
        restoreReportVersion(tx, {
          brandId,
          id: reportId,
          entryId,
          loadedAt: new Date(loadedAt),
          userId: ctx.user.id,
        }),
      );
      if (!done) return { error: "That version is no longer kept, or the report was deleted." };
      revalidatePath(reportsPath(slug, brandId));
      revalidatePath(`${reportsPath(slug, brandId)}/${reportId}`);
      return draftOf(done);
    } catch (e) {
      if (e instanceof ReportInvalidError) {
        return { error: "That version can't be restored.", problems: e.problems };
      }
      if (e instanceof ReportConflictError)
        return conflicted(e, hidesPeople(ctx.workspace.id, ctx.workspace.role));
      throw e;
    }
  },
);

/**
 * Use it, on a report whose template has a new version waiting (ADR 0019, "Amendment: host
 * templates"): the proposal becomes the draft, by the member who chose it, with the report's own
 * starting values unless they chose the template's. Readers see it at the next publish.
 */
export const useTemplateProposalAction = workspaceAction(
  asError,
  async function useTemplateProposalAction(form: FormData): Promise<DraftReportState> {
    if (!reportBuilderEnabled()) notFound();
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
      const done = await inWorkspace(ctx, (tx) =>
        useTemplateProposal(tx, {
          brandId,
          id: reportId,
          entryId,
          startingValues,
          loadedAt: new Date(loadedAt),
          userId: ctx.user.id,
        }),
      );
      if (!done) {
        return {
          error:
            "That update is no longer waiting: someone used or passed over it. Reload the page.",
        };
      }
      revalidatePath(reportsPath(slug, brandId));
      revalidatePath(`${reportsPath(slug, brandId)}/${reportId}`);
      return draftOf(done);
    } catch (e) {
      if (e instanceof ReportInvalidError) {
        return { error: "The template's new version can't be used.", problems: e.problems };
      }
      if (e instanceof ReportConflictError)
        return conflicted(e, hidesPeople(ctx.workspace.id, ctx.workspace.role));
      throw e;
    }
  },
);

export type KeepMineState = { done: true } | { done?: false; error: string };

/** Keep mine: the report stays as it is and follows that template version, so it stops asking. */
export const keepMineAction = workspaceAction(
  asError,
  async function keepMineAction(form: FormData): Promise<KeepMineState> {
    if (!reportBuilderEnabled()) notFound();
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
    return { done: true };
  },
);

export type TemplateState =
  { done: true; name: string } | { done?: false; error: string; problems?: string[] };

const Purpose = z
  .string()
  .trim()
  .max(MAX_TEMPLATE_PURPOSE, `Keep what it's for to ${MAX_TEMPLATE_PURPOSE} characters.`);

/**
 * Save as a template: a page of the report or the whole of it, kept in this workspace for anyone in
 * it to start from (ADR 0019, "Saved templates"). Any member may.
 */
export const saveTemplateAction = workspaceAction(
  asError,
  async function saveTemplateAction(form: FormData): Promise<TemplateState> {
    if (!reportBuilderEnabled()) notFound();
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
      const made = await inWorkspace(ctx, (tx) =>
        createReportTemplate(tx, { kind, name, purpose, definition, userId: ctx.user.id }),
      );
      revalidatePath(reportsPath(slug, brandId));
      return { done: true, name: made.name };
    } catch (e) {
      if (e instanceof ReportInvalidError) {
        return { error: "The template can't be saved yet.", problems: e.problems };
      }
      throw e;
    }
  },
);

/** Renames a saved template and changes what it's for. Owners and admins only. */
export const updateTemplateAction = workspaceAction(
  asError,
  async function updateTemplateAction(form: FormData): Promise<TemplateState> {
    if (!reportBuilderEnabled()) notFound();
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
    return { done: true, name: done.name };
  },
);

/** Deletes a saved template. Reports made from it keep their copies. Owners and admins only. */
export const deleteTemplateAction = workspaceAction(
  asError,
  async function deleteTemplateAction(form: FormData): Promise<TemplateState> {
    if (!reportBuilderEnabled()) notFound();
    const parsed = z.object({ ...ref, templateId: z.uuid() }).safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: "That wasn't understood. Reload the page and try again." };
    const { slug, brandId, templateId } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const done = await inWorkspace(ctx, async (tx, role) => {
      if (!canManageTemplates(role)) return "forbidden" as const;
      return deleteReportTemplate(tx, templateId);
    });
    if (done === "forbidden") return { error: "Only owners and admins can delete templates." };
    revalidatePath(reportsPath(slug, brandId));
    return { done: true, name: "" };
  },
);

export type DetachReportState =
  { done: true; updatedAt: string } | ({ done?: false } & RefusedState);

/**
 * Detach (ADR 0019, "Amendment: host templates"): the report stops following its host template
 * and is an ordinary report from then on. Owners and admins only; one way.
 */
export const detachReportAction = workspaceAction(
  asError,
  async function detachReportAction(form: FormData): Promise<DetachReportState> {
    if (!reportBuilderEnabled()) notFound();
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
      return { done: true, updatedAt: done.updatedAt.toISOString() };
    } catch (e) {
      if (e instanceof ReportConflictError)
        return conflicted(e, hidesPeople(ctx.workspace.id, ctx.workspace.role));
      throw e;
    }
  },
);
