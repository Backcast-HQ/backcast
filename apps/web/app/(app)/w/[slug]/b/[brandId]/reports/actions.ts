"use server";

import {
  createReport,
  deleteReport,
  getBrand,
  MAX_REPORT_NAME,
  ReportConflictError,
  ReportInvalidError,
  saveReport,
} from "@backcast/db";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { reportBuilderEnabled } from "../../../../../../../lib/report-builder.ts";
import { newDefinition } from "../../../../../../../lib/report-edit.ts";
import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";

export interface NewReportState {
  error?: string;
  name?: string;
}

export type SaveReportState =
  { saved: true; updatedAt: string } | { saved?: false; error: string; problems?: string[] };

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
    const parsed = z.object({ ...ref, name: Name }).safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      if (issue?.path[0] !== "name") notFound();
      return { error: issue.message, name: String(form.get("name") ?? "") };
    }
    const { slug, brandId, name } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const made = await inWorkspace(ctx, async (tx) => {
      if (!(await getBrand(tx, brandId))) return null;
      return createReport(tx, { brandId, name, definition: newDefinition(), userId: ctx.user.id });
    });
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
      if (!saved) return { error: "This report was deleted. Its changes can't be saved." };
      revalidatePath(reportsPath(slug, brandId));
      revalidatePath(`${reportsPath(slug, brandId)}/${reportId}`);
      return { saved: true, updatedAt: saved.updatedAt.toISOString() };
    } catch (e) {
      if (e instanceof ReportInvalidError) {
        return { error: "The report can't be saved yet.", problems: e.problems };
      }
      if (e instanceof ReportConflictError) {
        const who = e.updatedBy ? ` by ${e.updatedBy}` : "";
        return {
          error: `This report was saved${who} after you opened it. Reload it to see their changes; yours aren't saved.`,
        };
      }
      throw e;
    }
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
