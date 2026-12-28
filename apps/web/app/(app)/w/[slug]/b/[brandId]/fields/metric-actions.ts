"use server";

// Changes to a brand's custom metrics (ADR 0044, Decision 9). Owners and admins only, as with
// fields, checked in the transaction that makes the change. The builder saves a custom metric
// whatever sources it reads (ADR 0045), checked by `checkCustomMetric`; the key it's asked for by
// is the semantic layer's answer (`builtMetricKey`), never the browser's. Archiving hides a metric
// from pickers and keeps whatever reads it working;
// deleting is only for one nothing reads. An AI draft of a metric (ADR 0037) is accepted through
// the same save, by the person it was drafted for, in the same transaction.
import {
  CustomMetricDefinition,
  CustomMetricEdit,
  CustomMetricKey,
  type CustomMetricUnit,
  type MetricNode,
} from "@backcast/core";
import {
  acceptAiDraft,
  asPerson,
  createCustomMetric,
  CustomMetricError,
  deleteCustomMetric,
  getBrand,
  getCustomMetric,
  openAiDraft,
  setCustomMetricArchived,
  updateCustomMetric,
  type ScopedTx,
} from "@backcast/db";
import {
  builtMetricKey,
  checkCustomMetric,
  metricTemplate,
  templateMetric,
} from "@backcast/semantic";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import { sameMetric } from "../../../../../../../lib/metric-drafts.ts";
import { canAddBrands } from "../../../../../../../lib/tenancy-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { quoted, type ActionResult } from "../../../../../../../lib/action-result.ts";

export type MetricActionResult = ActionResult;

/** Why a change can't be made, or what it did. */
type Outcome = string | { done: string };

/** What the builder previews as it's built: the key it would save as, or why it can't. */
export type MetricPreview =
  | {
      key: string;
      sources: string[];
      unit: CustomMetricUnit | null;
      /** The sources it counts the same orders' money twice from (ADR 0048), to warn of. */
      sameOrders?: string[];
    }
  | { problem: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GONE = "That metric is gone. Reload the page.";
const BAD_DRAFT = "That metric can't be saved as it is. Reload the page and try again.";

/** What the builder sends: a new metric's key, and what an edit sets. */
const Draft = CustomMetricEdit.extend({ key: CustomMetricKey }).strict();
type Draft = z.infer<typeof Draft>;

/**
 * Runs one change to a brand's custom metrics. A server action can be called directly, so the
 * role and the brand are checked here, in the same transaction as the change. A refusal
 * from the checks comes back as the form's error, after the transaction has rolled back.
 */
async function changeMetrics(
  slug: string,
  brandId: string,
  change: (tx: ScopedTx, who: { workspaceId: string; userId: string }) => Promise<Outcome>,
): Promise<MetricActionResult> {
  const ctx = await requireWorkspace(slug);
  if (typeof brandId !== "string" || !UUID.test(brandId)) {
    return { error: "This brand is gone or archived." };
  }
  let outcome: Outcome;
  try {
    outcome = await inWorkspace(ctx, async (tx, role) => {
      if (!canAddBrands(role)) return "Only the workspace's owners and admins can change metrics.";
      if (!(await getBrand(tx, brandId))) return "This brand is gone or archived.";
      return change(tx, { workspaceId: ctx.workspace.id, userId: ctx.user.id });
    });
  } catch (error) {
    if (error instanceof CustomMetricError) {
      return { error: error.message };
    }
    throw error;
  }
  if (typeof outcome === "string") return { error: outcome };
  revalidatePath(`/w/${ctx.workspace.slug}/b/${brandId}`, "layout");
  return outcome;
}

/**
 * The key a definition being built would save as (ADR 0044, 0045): `metric.<key>@<source>` while
 * it reads one source, `metric.<key>` once it reads several, with the sources it reads, or why it
 * can't be saved. It only reads, so an operate-as session may run it.
 */
export const previewMetric = workspaceAction(
  (message: string): MetricPreview => ({ problem: message }),
  async function previewMetric(
    slug: string,
    brandId: string,
    key: string,
    definition: MetricNode,
  ): Promise<MetricPreview> {
    const parsed = CustomMetricDefinition.safeParse(definition);
    if (!parsed.success) return { problem: parsed.error.issues[0]?.message ?? BAD_DRAFT };
    const own = CustomMetricKey.safeParse(key).success ? key : "draft";
    if (typeof brandId !== "string" || !UUID.test(brandId)) return { problem: BAD_DRAFT };
    const ctx = await requireWorkspace(slug);
    return inWorkspace(ctx, async (tx) => {
      if (!(await getBrand(tx, brandId))) return { problem: "This brand is gone or archived." };
      return builtMetricKey(tx, brandId, own, parsed.data);
    });
  },
  { operateAs: "read" },
);

/** Saves a new custom metric from the builder, whatever sources it reads (ADR 0045). */
export const addMetric = workspaceAction(
  asError,
  async function addMetric(
    slug: string,
    brandId: string,
    draft: Draft,
  ): Promise<MetricActionResult> {
    const parsed = Draft.safeParse(draft);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? BAD_DRAFT };
    const { key, label, direction, definition, unit } = parsed.data;
    return changeMetrics(slug, brandId, async (tx, who) => {
      await createCustomMetric(
        tx,
        { ...who, brandId, metric: { key, label, direction, unit, definition } },
        checkCustomMetric,
      );
      return { done: `Metric ${quoted(label)} added.` };
    });
  },
  { operateAs: "write" },
);

const DRAFT_GONE =
  "That draft is gone: it was accepted, discarded or expired. Reload the page, or build the metric with New metric.";

/**
 * Accepts the person's AI draft of a custom metric (ADR 0037): the builder's own save, on what they
 * accept after any changes, with every check again, and the draft marked accepted with what it made,
 * all in one transaction. Only the person it was drafted for may accept it, while it's open.
 */
export const acceptMetricDraft = workspaceAction(
  asError,
  async function acceptMetricDraft(
    slug: string,
    brandId: string,
    draftId: string,
    draft: Draft,
  ): Promise<MetricActionResult> {
    const parsed = Draft.safeParse(draft);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? BAD_DRAFT };
    if (typeof draftId !== "string" || !UUID.test(draftId)) return { error: DRAFT_GONE };
    const { key, label, direction, definition, unit } = parsed.data;
    const metric = { key, label, direction, unit, definition };
    return changeMetrics(slug, brandId, async (tx, who) => {
      const open = await asPerson(tx, who.userId, (p) =>
        openAiDraft(p, draftId, { userId: who.userId, brandId, kind: "custom_metric" }),
      );
      if (!open) return DRAFT_GONE;
      const id = await createCustomMetric(tx, { ...who, brandId, metric }, checkCustomMetric);
      const edited = !sameMetric(open.payload, metric);
      const accepted = await asPerson(tx, who.userId, (p) =>
        acceptAiDraft(p, draftId, { userId: who.userId, resultId: id, edited }),
      );
      // Thrown, not returned: the metric just made rolls back with it.
      if (!accepted) throw new CustomMetricError(DRAFT_GONE);
      return { done: `Metric ${quoted(label)} accepted and added.` };
    });
  },
  { operateAs: "write" },
);

/** What a person sets on a template before saving it: its name, key and the ad platforms ticked. */
const TemplatePick = z
  .object({
    label: z.string().trim().min(1, "can't be empty").max(100),
    key: CustomMetricKey,
    platforms: z.array(z.string().max(64)).max(50),
  })
  .strict();

/**
 * Saves a metric template (ADR 0045, amended at build) as the brand's own custom metric, once the
 * person has named it and ticked its ad platforms. Its formula is built here, from the template in
 * code, never from the browser, and checked as the builder's are. Nothing links it back to the
 * template afterwards.
 */
export const addTemplateMetric = workspaceAction(
  asError,
  async function addTemplateMetric(
    slug: string,
    brandId: string,
    templateId: string,
    pick: z.infer<typeof TemplatePick>,
  ): Promise<MetricActionResult> {
    const template = typeof templateId === "string" ? metricTemplate(templateId) : undefined;
    if (!template) return { error: "That template is gone. Reload the page." };
    const parsed = TemplatePick.safeParse(pick);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? BAD_DRAFT };
    const { label, key, platforms } = parsed.data;
    const built = templateMetric(template, platforms, { label, key });
    if ("problem" in built) return { error: built.problem };
    return changeMetrics(slug, brandId, async (tx, who) => {
      await createCustomMetric(tx, { ...who, brandId, metric: built.metric }, checkCustomMetric);
      return { done: `Metric ${quoted(label)} added.` };
    });
  },
  { operateAs: "write" },
);

/**
 * Changes the brand's custom metric: its label, unit, direction and steps. Its key and source stay;
 * an edit of a one-source metric that would read another source is refused, since what reads it
 * names it by its source. One made across sources may read any.
 */
export const editMetric = workspaceAction(
  asError,
  async function editMetric(
    slug: string,
    brandId: string,
    metricId: string,
    draft: Draft,
  ): Promise<MetricActionResult> {
    const parsed = Draft.safeParse(draft);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? BAD_DRAFT };
    const { label, direction, definition, unit } = parsed.data;
    return changeMetrics(slug, brandId, async (tx, who) => {
      const metric = await ownMetric(tx, brandId, metricId);
      if (!metric) return GONE;
      const edit = { label, direction, definition, unit };
      return (await updateCustomMetric(tx, metricId, who.userId, edit, checkCustomMetric))
        ? { done: `Metric ${quoted(label)} saved.` }
        : GONE;
    });
  },
  { operateAs: "write" },
);

/** The brand's own custom metric of that id, or null: never another brand's, nor a template. */
async function ownMetric(tx: ScopedTx, brandId: string, id: unknown) {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const metric = await getCustomMetric(tx, id);
  return metric?.brandId === brandId ? metric : null;
}

/** Archives the brand's custom metric, or brings it back. Whatever reads it keeps working. */
export const archiveMetric = workspaceAction(
  asError,
  async function archiveMetric(
    slug: string,
    brandId: string,
    metricId: string,
    archived: boolean,
  ): Promise<MetricActionResult> {
    if (typeof archived !== "boolean") return { error: BAD_DRAFT };
    return changeMetrics(slug, brandId, async (tx, who) => {
      const metric = await ownMetric(tx, brandId, metricId);
      if (!metric || !(await setCustomMetricArchived(tx, metricId, who.userId, archived))) {
        return GONE;
      }
      return { done: `Metric ${quoted(metric.label)} ${archived ? "archived" : "restored"}.` };
    });
  },
  { operateAs: "write" },
);

/**
 * Deletes the brand's custom metric and its change log, only while nothing reads it:
 * `deleteCustomMetric` refuses otherwise, naming what does. An operate-as session never deletes
 * (ADR 0030), so it can't run this.
 */
export const removeMetric = workspaceAction(
  asError,
  async function removeMetric(
    slug: string,
    brandId: string,
    metricId: string,
  ): Promise<MetricActionResult> {
    return changeMetrics(slug, brandId, async (tx) => {
      const metric = await ownMetric(tx, brandId, metricId);
      if (!metric || !(await deleteCustomMetric(tx, metricId))) return GONE;
      return { done: `Metric ${quoted(metric.label)} deleted.` };
    });
  },
);
