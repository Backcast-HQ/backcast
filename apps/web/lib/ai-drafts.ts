// Draft tools (ADR 0037): the assistant and MCP propose; a person accepts in the app's own editor.
// `draftCustomMetric` is draft_custom_metric for both, `draftLookup` draft_lookup, `draftTarget`
// draft_target, `draftNote` draft_note, and `draftField` and `draftFieldChange` draft_field and
// draft_field_change. Each runs as the person the draft is for, with the checks its editor runs on save:
// their role, the brand, and the thing itself, which is saved inside a savepoint and rolled back,
// so a draft can't hold what the editor would refuse. Nothing is stored but the draft. Accepting runs the editor's save again.
// Values and names in the data are data, never instructions.
//
// The numbers in a draft's text (its names and summary) are checked like an answer's (ADR 0024):
// against what the assistant's turn read so far, and for MCP, which has no turn, every one is
// flagged for the person to look at.
import { checkNumbers, findNumbers, type TurnSoFar } from "@backcast/ai";
import {
  LookupInput,
  matchKey,
  MAX_AI_DRAFT_FLAGS,
  type AiDraftFlag,
  type CustomMetricInput,
  type DraftCustomMetricInput,
  type DraftCustomMetricOutput,
  type DraftFieldChangeInput,
  type DraftFieldChangeOutput,
  type DraftFieldInput,
  type DraftFieldOutput,
  type FieldDefinition,
  type DraftLookupInput,
  type DraftLookupOutput,
  type DraftNoteInput,
  type DraftNoteOutput,
  type DraftTargetInput,
  type DraftTargetOutput,
  type LookupDraft,
  type NoteValues,
  type TargetDraft,
} from "@backcast/core";
import { GoalNotFoundError, GoalRuleError, listEngagements } from "@backcast/goals";
import {
  asPerson,
  createAiDraft,
  createBrandNote,
  createCustomMetric,
  createField,
  createLookup,
  CustomMetricError,
  FieldRuleError,
  getBrand,
  listBrandFields,
  listBrandLookups,
  listCustomMetrics,
  listLookupEntries,
  listLookups,
  LookupError,
  NoteError,
  TooManyAiDraftsError,
  updateField,
  updateLookup,
  withMember,
  type AiDraftOrigin,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import {
  builtMetricKey,
  checkCustomMetric,
  metricTemplate,
  templateMetric,
} from "@backcast/semantic";
import { canManageGoals, sentence } from "./goals.ts";
import { canShareNotes } from "./notes.ts";
import { loadTargetNames } from "./target-progress.ts";
import { saveNewTarget } from "./target-save.ts";
import { describeTarget, newTargetForm } from "./targets.ts";
import { canAddBrands } from "./tenancy-forms.ts";
import { lookupSources } from "./lookups-data.ts";
import { applyFieldChange, fieldDraftTexts, sameField } from "./field-drafts.ts";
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

/**
 * draft_lookup: checks a lookup draft as the lookup card would save it, and stores it. Names for a
 * lookup's values run Save lookup's save on the lookup with them added; a new lookup runs New
 * lookup's, with its entries, on a source and dimension the brand has in reports. Both inside a
 * savepoint that's always rolled back. A draft only adds names: a value that has one is refused.
 */
export async function draftLookup(
  deps: { db: Connection; now?: () => Date },
  writer: DraftWriter,
  input: DraftLookupInput,
  turn?: TurnSoFar,
  metricWords?: ReadonlySet<string>,
): Promise<ToolOutcome<DraftLookupOutput>> {
  type Out = DraftLookupOutput;
  const brandId = input.brand_id.toLowerCase();
  if (writer.brandId !== null && writer.brandId.toLowerCase() !== brandId) {
    return refuse("forbidden", "Drafts can only be made on this brand.");
  }
  const entries = input.entries;
  return withMember(deps.db.tenant, writer.userId, writer.workspaceId, async (tx, role) => {
    if (!canAddBrands(role)) {
      return refuse<Out>(
        "forbidden",
        "Only the workspace's owners and admins can change lookups, so this person can't accept a draft of one.",
      );
    }
    if (!(await getBrand(tx, brandId))) return refuse<Out>("not_found", "No such brand.");
    let payload: LookupDraft;
    let label: string;
    let subject: { id: string; seen: Date } | undefined;
    try {
      if (input.lookup) {
        const lookup = (await listLookups(tx, brandId)).find((l) => l.key === input.lookup);
        if (!lookup) {
          const inherited = (await listBrandLookups(tx, brandId)).some(
            (l) => l.template && l.key === input.lookup,
          );
          return refuse<Out>(
            inherited ? "invalid_request" : "not_found",
            inherited
              ? `${input.lookup} is a workspace lookup: the brand reads it, and changes it only through a copy of its own made on the Fields page.`
              : `The brand has no lookup ${input.lookup} in use: pick one from list_dimensions (kind lookup), or draft a new one.`,
          );
        }
        const current = await listLookupEntries(tx, lookup.id);
        const have = new Map(current.map((e) => [matchKey(e.key), e]));
        const named = entries.find((e) => have.has(matchKey(e.key)));
        if (named) {
          return refuse<Out>(
            "invalid_request",
            `${named.key} already has a name (${have.get(matchKey(named.key))?.value}): a draft only names values with none.`,
          );
        }
        // Save lookup's save, rolled back: the lookup with the names added, as the card sends it.
        await trial(tx, (t) =>
          updateLookup(
            t,
            lookup.id,
            { label: lookup.label, fallback: lookup.fallback },
            [...current, ...entries],
            writer.userId,
          ),
        );
        payload = { mode: "names", lookup_id: lookup.id, entries };
        label = lookup.label;
        subject = { id: lookup.id, seen: lookup.updatedAt };
      } else {
        const parsed = LookupInput.safeParse({
          key: input.key,
          label: input.label,
          source: input.source,
          dimension: input.dimension,
          fallback: input.fallback ?? { kind: "raw" },
        });
        if (!parsed.success) {
          const issue = parsed.error.issues[0];
          return refuse<Out>(
            "invalid_request",
            `${issue?.path.join(".") || "lookup"}: ${issue?.message ?? "invalid"}`,
          );
        }
        const offered = await lookupSources(tx, brandId);
        const source = offered.find((s) => s.source === parsed.data.source);
        if (!source?.dimensions.some((d) => d.key === parsed.data.dimension)) {
          const has = offered
            .map((s) => `${s.source} (${s.dimensions.map((d) => d.key).join(", ")})`)
            .join("; ");
          return refuse<Out>(
            "invalid_request",
            `The brand has no source in reports with that dimension. It has: ${has || "none"}.`,
          );
        }
        // New lookup's save, rolled back: the key's check, the brand's limit and the entries'.
        await trial(tx, (t) =>
          createLookup(t, writer.workspaceId, brandId, parsed.data, entries, writer.userId),
        );
        payload = { mode: "new", lookup: parsed.data, entries };
        label = parsed.data.label;
      }
    } catch (error) {
      if (error instanceof LookupError) return refuse<Out>("invalid_request", error.message);
      throw error;
    }
    // The names, and a new lookup's name, are the model's words, and reports will show them.
    const texts = [
      { field: "summary", text: input.summary },
      ...(payload.mode === "new" ? [{ field: "label", text: label }] : []),
      ...entries.map((e, i) => ({ field: `entries.${i}`, text: e.value })),
    ];
    const checks = draftFlags(texts, turn, metricWords);
    if (checks.flagged.length > MAX_AI_DRAFT_FLAGS) {
      return refuse<Out>(
        "invalid_request",
        "Too many numbers in its names to check. Draft fewer names at a time.",
      );
    }
    let id: string;
    try {
      id = await asPerson(tx, writer.userId, (p) =>
        createAiDraft(p, {
          workspaceId: writer.workspaceId,
          brandId,
          userId: writer.userId,
          kind: "lookup",
          payload,
          summary: input.summary,
          checks,
          origin: writer.origin,
          ...(subject ? { subject } : {}),
          ...(deps.now ? { now: deps.now() } : {}),
        }),
      );
    } catch (error) {
      if (error instanceof TooManyAiDraftsError)
        return refuse<Out>("invalid_request", error.message);
      throw error;
    }
    return {
      ok: true,
      result: {
        draft_id: id,
        key: payload.mode === "new" ? payload.lookup.key : (input.lookup ?? ""),
        label,
        named: entries.length,
        flagged: checks.flagged.length,
        note: DRAFT_NOTE,
      },
    };
  });
}

/** What a target draft's result tells the model to say. */
export const TARGET_DRAFT_NOTE =
  "Drafted, not saved. The person opens it on the engagement's page, can change anything, and accepts or discards it. Say it's waiting for them; never say it was added. A shared draft also waits for them to confirm it will be shared.";

/**
 * draft_target: checks a target as the target form would save it, on one of the brand's
 * engagements, by running Add target's save in a savepoint that's always rolled back, and stores
 * it. Owners and admins only, as the form is. Internal unless the input says shared.
 */
export async function draftTarget(
  deps: { db: Connection; now?: () => Date },
  writer: DraftWriter,
  input: DraftTargetInput,
  turn?: TurnSoFar,
  metricWords?: ReadonlySet<string>,
): Promise<ToolOutcome<DraftTargetOutput>> {
  type Out = DraftTargetOutput;
  const brandId = input.brand_id.toLowerCase();
  const engagementId = input.engagement_id.toLowerCase();
  if (writer.brandId !== null && writer.brandId.toLowerCase() !== brandId) {
    return refuse("forbidden", "Drafts can only be made on this brand.");
  }
  return withMember(deps.db.tenant, writer.userId, writer.workspaceId, async (tx, role) => {
    if (!canManageGoals(role)) {
      return refuse<Out>(
        "forbidden",
        "Only the workspace's owners and admins can set targets, so this person can't accept a draft of one.",
      );
    }
    const brand = await getBrand(tx, brandId);
    if (!brand) return refuse<Out>("not_found", "No such brand.");
    const engagement = (await listEngagements(tx, brandId)).find((e) => e.id === engagementId);
    if (!engagement) {
      return refuse<Out>(
        "not_found",
        "The brand has no such engagement: pick one from list_engagements.",
      );
    }
    // The form as Add target would send it, checked by the form's own schema.
    const form = newTargetForm.safeParse({
      slug: "draft",
      brandId,
      engagementId,
      metricKey: input.metric,
      rule: input.rule,
      period: input.period,
      value: input.value,
      validFrom: input.valid_from,
      visibility: input.visibility,
      reads: input.reads,
      // The person confirms sharing when they accept; the draft is checked as if they had.
      ...(input.visibility === "shared" ? { confirmShare: "yes" } : {}),
      ...(input.primary ? { isPrimary: "yes" } : {}),
    });
    if (!form.success) {
      return refuse<Out>(
        "invalid_request",
        `${form.error.issues[0]?.message ?? "That target can't be saved."} Name the metric with its one source (spend@meta-ads) or one of the brand's custom metrics (list_metrics).`,
      );
    }
    // Add target's save, rolled back: the metric's checks, the engagement's, and one target per
    // metric and period.
    try {
      await trial(tx, (t) =>
        saveNewTarget(t, { workspaceId: writer.workspaceId, userId: writer.userId }, form.data),
      );
    } catch (error) {
      if (error instanceof GoalRuleError || error instanceof GoalNotFoundError) {
        return refuse<Out>("invalid_request", sentence(error.message));
      }
      throw error;
    }
    const payload: TargetDraft = {
      engagement_id: engagementId,
      reads: input.reads,
      metric_key: form.data.metricKey,
      rule: input.rule,
      period: input.period,
      value: form.data.value,
      valid_from: input.valid_from,
      visibility: input.visibility,
      primary: input.primary,
    };
    const names = await loadTargetNames(tx, brandId, [payload.metric_key]);
    const label = describeTarget(
      {
        metricKey: payload.metric_key,
        rule: payload.rule,
        period: payload.period,
        value: payload.value,
      },
      brand.reportingCurrency,
      undefined,
      names,
    );
    // A target's only text is its summary; its value is a form's field, shown beside the actual.
    const checks = draftFlags([{ field: "summary", text: input.summary }], turn, metricWords);
    let id: string;
    try {
      id = await asPerson(tx, writer.userId, (p) =>
        createAiDraft(p, {
          workspaceId: writer.workspaceId,
          brandId,
          userId: writer.userId,
          kind: "target",
          payload,
          summary: input.summary,
          checks,
          origin: writer.origin,
          ...(deps.now ? { now: deps.now() } : {}),
        }),
      );
    } catch (error) {
      if (error instanceof TooManyAiDraftsError) {
        return refuse<Out>("invalid_request", error.message);
      }
      throw error;
    }
    return {
      ok: true,
      result: {
        draft_id: id,
        engagement_id: engagementId,
        label,
        visibility: input.visibility,
        flagged: checks.flagged.length,
        note: TARGET_DRAFT_NOTE,
      },
    };
  });
}

/** What a note draft's result tells the model to say. */
export const NOTE_DRAFT_NOTE =
  "Drafted, not saved. The person opens it on the brand's Notes page, can change anything, and accepts or discards it. Say it's waiting for them; never say it was added.";

/**
 * draft_note (ADR 0053): checks a note as the Notes list would save it, by running its save in a
 * savepoint that's always rolled back, and stores it. Any member may write notes; only
 * owners and admins share one. Internal unless the input says shared. The note's text is the assistant's words: its numbers are checked.
 */
export async function draftNote(
  deps: { db: Connection; now?: () => Date },
  writer: DraftWriter,
  input: DraftNoteInput,
  turn?: TurnSoFar,
  metricWords?: ReadonlySet<string>,
): Promise<ToolOutcome<DraftNoteOutput>> {
  type Out = DraftNoteOutput;
  const brandId = input.brand_id.toLowerCase();
  if (writer.brandId !== null && writer.brandId.toLowerCase() !== brandId) {
    return refuse("forbidden", "Drafts can only be made on this brand.");
  }
  return withMember(deps.db.tenant, writer.userId, writer.workspaceId, async (tx, role) => {
    if (!(await getBrand(tx, brandId))) return refuse<Out>("not_found", "No such brand.");
    const payload: NoteValues = {
      date: input.date,
      through: input.through ?? null,
      text: input.text,
      shared: input.shared,
    };
    try {
      await trial(tx, (t) =>
        createBrandNote(t, {
          brandId,
          input: payload,
          by: writer.userId,
          mayShare: canShareNotes(role),
        }),
      );
    } catch (error) {
      if (error instanceof NoteError) return refuse<Out>("invalid_request", error.message);
      throw error;
    }
    const checks = draftFlags(
      [
        { field: "text", text: input.text },
        { field: "summary", text: input.summary },
      ],
      turn,
      metricWords,
    );
    let id: string;
    try {
      id = await asPerson(tx, writer.userId, (p) =>
        createAiDraft(p, {
          workspaceId: writer.workspaceId,
          brandId,
          userId: writer.userId,
          kind: "note",
          payload,
          summary: input.summary,
          checks,
          origin: writer.origin,
          ...(deps.now ? { now: deps.now() } : {}),
        }),
      );
    } catch (error) {
      if (error instanceof TooManyAiDraftsError) {
        return refuse<Out>("invalid_request", error.message);
      }
      throw error;
    }
    return {
      ok: true,
      result: {
        draft_id: id,
        label: input.text.trim(),
        shared: input.shared,
        flagged: checks.flagged.length,
        note: NOTE_DRAFT_NOTE,
      },
    };
  });
}

/** What a field draft's result tells the model to say. */
export const FIELD_DRAFT_NOTE =
  "Drafted, not saved. The person opens it on the Fields page, sees what the field would resolve to, can change anything, and accepts or discards it. Say it's waiting for them; never say it was added or changed.";

const FIELDS_ROLE =
  "Only the workspace's owners and admins can change fields, so this person can't accept a draft of one.";

/**
 * draft_field: checks a new field as the field editor would save it, by running New field's save
 * (its key, rules, references and the brand's lookups) in a savepoint that's always rolled back,
 * and stores it. Owners and admins only, as the editor is.
 */
export async function draftField(
  deps: { db: Connection; now?: () => Date },
  writer: DraftWriter,
  input: DraftFieldInput,
  turn?: TurnSoFar,
  metricWords?: ReadonlySet<string>,
): Promise<ToolOutcome<DraftFieldOutput>> {
  type Out = DraftFieldOutput;
  const brandId = input.brand_id.toLowerCase();
  if (writer.brandId !== null && writer.brandId.toLowerCase() !== brandId) {
    return refuse("forbidden", "Drafts can only be made on this brand.");
  }
  return withMember(deps.db.tenant, writer.userId, writer.workspaceId, async (tx, role) => {
    if (!canAddBrands(role)) return refuse<Out>("forbidden", FIELDS_ROLE);
    if (!(await getBrand(tx, brandId))) return refuse<Out>("not_found", "No such brand.");
    const definition: FieldDefinition = {
      label: input.label,
      rules: input.rules,
      fallback: input.fallback,
    };
    if ((await listBrandFields(tx, brandId)).some((f) => f.key === input.key)) {
      return refuse<Out>(
        "invalid_request",
        `There's already a field with the key ${input.key}. Pick another, or draft a change to it with draft_field_change.`,
      );
    }
    try {
      await trial(tx, (t) =>
        createField(t, writer.workspaceId, brandId, { key: input.key, ...definition }),
      );
    } catch (error) {
      if (error instanceof FieldRuleError) return refuse<Out>("invalid_request", error.message);
      throw error;
    }
    const checks = draftFlags(
      [{ field: "summary", text: input.summary }, ...fieldDraftTexts(definition)],
      turn,
      metricWords,
    );
    const id = await storeDraft<Out>(tx, deps, writer, brandId, {
      kind: "field",
      payload: { key: input.key, ...definition },
      summary: input.summary,
      checks,
    });
    if (typeof id !== "string") return id;
    return {
      ok: true,
      result: {
        draft_id: id,
        key: input.key,
        label: definition.label,
        rules: definition.rules.length,
        flagged: checks.flagged.length,
        note: FIELD_DRAFT_NOTE,
      },
    };
  });
}

/**
 * draft_field_change: applies a change to one of the brand's fields (a label, a fallback, rules
 * replaced or added; never a rule removed), checks it by running Save field's save in a savepoint
 * that's always rolled back, and stores it with the field and the `updated_at` it was drafted
 * against. A workspace field the brand inherits is saved as the brand's own copy, as the editor
 * saves one; the workspace's is never changed. Owners and admins only.
 */
export async function draftFieldChange(
  deps: { db: Connection; now?: () => Date },
  writer: DraftWriter,
  input: DraftFieldChangeInput,
  turn?: TurnSoFar,
  metricWords?: ReadonlySet<string>,
): Promise<ToolOutcome<DraftFieldChangeOutput>> {
  type Out = DraftFieldChangeOutput;
  const brandId = input.brand_id.toLowerCase();
  if (writer.brandId !== null && writer.brandId.toLowerCase() !== brandId) {
    return refuse("forbidden", "Drafts can only be made on this brand.");
  }
  return withMember(deps.db.tenant, writer.userId, writer.workspaceId, async (tx, role) => {
    if (!canAddBrands(role)) return refuse<Out>("forbidden", FIELDS_ROLE);
    if (!(await getBrand(tx, brandId))) return refuse<Out>("not_found", "No such brand.");
    const current = (await listBrandFields(tx, brandId)).find((f) => f.key === input.field);
    if (!current) {
      return refuse<Out>(
        "not_found",
        `The brand has no field ${input.field}: pick one from list_dimensions (kind field), or draft a new one with draft_field.`,
      );
    }
    const changed = applyFieldChange(current, input);
    if ("problem" in changed) return refuse<Out>("invalid_request", changed.problem);
    if (sameField({ key: current.key, ...changed }, { key: current.key, ...pick(current) })) {
      return refuse<Out>(
        "invalid_request",
        "That's the field as it is: there's nothing to change.",
      );
    }
    // Save field's save, rolled back: the brand's own field updated, or a workspace field copied.
    try {
      await trial(tx, (t) =>
        current.source === "brand"
          ? updateField(t, current.id, changed)
          : createField(t, writer.workspaceId, brandId, {
              key: current.key,
              ...changed,
              enabled: current.enabled,
            }),
      );
    } catch (error) {
      if (error instanceof FieldRuleError) return refuse<Out>("invalid_request", error.message);
      throw error;
    }
    const checks = draftFlags(
      [{ field: "summary", text: input.summary }, ...fieldDraftTexts(changed, current)],
      turn,
      metricWords,
    );
    const id = await storeDraft<Out>(tx, deps, writer, brandId, {
      kind: "field_change",
      payload: { key: current.key, ...changed },
      summary: input.summary,
      checks,
      subject: { id: current.id, seen: current.updatedAt },
    });
    if (typeof id !== "string") return id;
    return {
      ok: true,
      result: {
        draft_id: id,
        key: current.key,
        label: changed.label,
        rules: changed.rules.length,
        flagged: checks.flagged.length,
        note: FIELD_DRAFT_NOTE,
      },
    };
  });
}

/** A field's definition alone. */
const pick = (f: FieldDefinition): FieldDefinition => ({
  label: f.label,
  rules: f.rules,
  fallback: f.fallback,
});

/** Stores a field draft for its writer; the person's limit on open drafts comes back refused. */
async function storeDraft<T>(
  tx: ScopedTx,
  deps: { now?: () => Date },
  writer: DraftWriter,
  brandId: string,
  draft: {
    kind: "field" | "field_change";
    payload: { key: string } & FieldDefinition;
    summary: string;
    checks: { checked: number; flagged: AiDraftFlag[] };
    subject?: { id: string; seen: Date };
  },
): Promise<string | ToolOutcome<T>> {
  try {
    return await asPerson(tx, writer.userId, (p) =>
      createAiDraft(p, {
        workspaceId: writer.workspaceId,
        brandId,
        userId: writer.userId,
        ...draft,
        origin: writer.origin,
        ...(deps.now ? { now: deps.now() } : {}),
      }),
    );
  } catch (error) {
    if (error instanceof TooManyAiDraftsError) return refuse<T>("invalid_request", error.message);
    throw error;
  }
}

/** Runs an editor's save inside a savepoint and rolls it back once it passed; its errors throw. */
async function trial(tx: ScopedTx, save: (t: ScopedTx) => Promise<unknown>): Promise<void> {
  try {
    await tx.transaction(async (t) => {
      await save(t);
      throw new TrialPassed();
    });
  } catch (error) {
    if (!(error instanceof TrialPassed)) throw error;
  }
}
