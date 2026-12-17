// Draft tools (ADR 0037): the assistant and MCP propose; a person accepts in the app's own editor.
// `draftCustomMetric` is draft_custom_metric for both. It runs as the person the draft is for, with
// the checks the Fields page's builder runs on save: their role, the brand, and the metric itself,
// which is saved inside a savepoint and rolled back, so a draft can't hold what the builder would
// refuse. Nothing is stored but the draft. Accepting runs the builder's own save again.
//
// The numbers in a draft's text (its name and summary) are checked like an answer's (ADR 0024):
// against what the assistant's turn read so far, and for MCP, which has no turn, every one is
// flagged for the person to look at.
import "server-only";
import { checkNumbers, findNumbers, type TurnSoFar } from "@backcast/ai";
import type {
  AiDraftFlag,
  CustomMetricInput,
  DraftCustomMetricInput,
  DraftCustomMetricOutput,
} from "@backcast/core";
import {
  asPerson,
  createAiDraft,
  createCustomMetric,
  CustomMetricError,
  getBrand,
  listCustomMetrics,
  TooManyAiDraftsError,
  withMember,
  type AiDraftOrigin,
  type Connection,
} from "@backcast/db";
import {
  builtMetricKey,
  checkCustomMetric,
  metricTemplate,
  templateMetric,
} from "@backcast/semantic";
import { canAddBrands } from "./tenancy-forms.ts";
import type { ToolOutcome } from "./mcp/tools.ts";

/** Who a draft is for, and what made it. */
export interface DraftWriter {
  workspaceId: string;
  /** The person it's for: the one asking, or the member who made the MCP key. */
  userId: string;
  /** A reader scoped to one brand drafts only on it; null for any of the workspace's. */
  brandId: string | null;
  origin: AiDraftOrigin;
}

/** Where a person opens a custom metric draft: the Fields page, at the custom metrics. */
export const metricDraftPath = (slug: string, brandId: string, draftId: string): string =>
  `/w/${slug}/b/${brandId}/fields?draft=${draftId}#custom-metrics`;

/** What the result tells the model to say. */
export const DRAFT_NOTE =
  "Drafted, not saved. The person opens it on the Fields page, can change anything, and accepts or discards it. Say it's waiting for them; never say it was added.";

const refuse = <T>(
  code: "forbidden" | "not_found" | "invalid_request",
  message: string,
): ToolOutcome<T> => ({ ok: false, error: { error: { code, message } } });

/** Thrown inside the trial save to roll it back once it passed. */
class TrialPassed extends Error {}

/** A key none of the brand's custom metrics has: `base`, or numbered after it. */
function freeKey(base: string, taken: ReadonlySet<string>): string {
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}_${n}`;
  return key;
}

/**
 * Flags the numbers in a draft's text (ADR 0024): for the assistant, those that don't trace to
 * what its turn read; with no turn (MCP), all of them.
 */
export function draftFlags(
  texts: readonly { field: string; text: string }[],
  turn: TurnSoFar | undefined,
  metricWords?: ReadonlySet<string>,
): { checked: number; flagged: AiDraftFlag[] } {
  let checked = 0;
  const flagged: AiDraftFlag[] = [];
  for (const { field, text } of texts) {
    if (!turn) {
      const found = findNumbers(text, metricWords);
      checked += found.length;
      for (const n of found) flagged.push({ field, text: n.text, start: n.start, end: n.end });
      continue;
    }
    const result = checkNumbers({
      text,
      typed: turn.typed,
      results: turn.results,
      computes: turn.computes,
      ...(metricWords ? { metricWords } : {}),
    });
    checked += result.checked;
    for (const f of result.flagged) {
      flagged.push({
        field,
        text: f.text,
        start: f.start,
        end: f.end,
        ...(f.reason ? { reason: f.reason } : {}),
      });
    }
  }
  return { checked, flagged };
}

/** draft_custom_metric: checks the metric as the builder would, and stores it as a draft. */
export async function draftCustomMetric(
  deps: { db: Connection; now?: () => Date },
  writer: DraftWriter,
  input: DraftCustomMetricInput,
  turn?: TurnSoFar,
  metricWords?: ReadonlySet<string>,
): Promise<ToolOutcome<DraftCustomMetricOutput>> {
  const brandId = input.brand_id.toLowerCase();
  if (writer.brandId !== null && writer.brandId.toLowerCase() !== brandId) {
    return refuse("forbidden", "Drafts can only be made on this brand.");
  }
  return withMember(deps.db.tenant, writer.userId, writer.workspaceId, async (tx, role) => {
    if (!canAddBrands(role)) {
      return refuse<DraftCustomMetricOutput>(
        "forbidden",
        "Only the workspace's owners and admins can build custom metrics, so this person can't accept a draft of one.",
      );
    }
    if (!(await getBrand(tx, brandId))) {
      return refuse<DraftCustomMetricOutput>("not_found", "No such brand.");
    }
    const taken = new Set(
      (await listCustomMetrics(tx, brandId, { archived: true })).map((m) => m.key),
    );
    // The metric: from a template, built here from the template in code, or from its steps.
    let metric: CustomMetricInput;
    if (input.template) {
      const template = metricTemplate(input.template.id);
      if (!template) {
        return refuse<DraftCustomMetricOutput>(
          "invalid_request",
          `No template ${input.template.id}: pick one from list_metric_templates.`,
        );
      }
      const built = templateMetric(template, input.template.platforms, {
        label: input.label ?? template.label,
        key: input.key ?? freeKey(template.id, taken),
      });
      if ("problem" in built) {
        return refuse<DraftCustomMetricOutput>("invalid_request", built.problem);
      }
      metric = {
        ...built.metric,
        ...(input.unit ? { unit: input.unit } : {}),
        ...(input.direction ? { direction: input.direction } : {}),
      };
    } else {
      // The schema asks for every part without a template.
      const { key, label, unit, direction, definition } = input;
      if (!key || !label || !unit || !direction || !definition) {
        return refuse<DraftCustomMetricOutput>(
          "invalid_request",
          "Give a template, or the key, label, unit, direction and definition.",
        );
      }
      metric = { key, label, unit, direction, definition };
    }
    // The builder's own save, rolled back: every check it makes, the key's too.
    try {
      await tx.transaction(async (trial) => {
        await createCustomMetric(
          trial,
          { workspaceId: writer.workspaceId, userId: writer.userId, brandId, metric },
          checkCustomMetric,
        );
        throw new TrialPassed();
      });
    } catch (error) {
      if (error instanceof CustomMetricError) {
        return refuse<DraftCustomMetricOutput>("invalid_request", error.message);
      }
      if (!(error instanceof TrialPassed)) throw error;
    }
    const shaped = await builtMetricKey(tx, brandId, metric.key, metric.definition);
    const sources = "sources" in shaped ? shaped.sources : [];
    // A template's own name is Backcast's words, not the model's: only a name it chose is checked.
    const texts = [
      { field: "summary", text: input.summary },
      ...(input.label !== undefined ? [{ field: "label", text: metric.label }] : []),
    ];
    const checks = draftFlags(texts, turn, metricWords);
    let id: string;
    try {
      id = await asPerson(tx, writer.userId, (p) =>
        createAiDraft(p, {
          workspaceId: writer.workspaceId,
          brandId,
          userId: writer.userId,
          kind: "custom_metric",
          payload: metric,
          summary: input.summary,
          checks,
          origin: writer.origin,
          ...(deps.now ? { now: deps.now() } : {}),
        }),
      );
    } catch (error) {
      if (error instanceof TooManyAiDraftsError) {
        return refuse<DraftCustomMetricOutput>("invalid_request", error.message);
      }
      throw error;
    }
    return {
      ok: true,
      result: {
        draft_id: id,
        key: metric.key,
        label: metric.label,
        sources,
        flagged: checks.flagged.length,
        note: DRAFT_NOTE,
      },
    };
  });
}
