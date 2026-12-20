// Field drafts (ADR 0037) as the Fields page opens and accepts them: the person's own open draft of
// a new field, or of a change to one of the brand's fields, who made it, its summary, and the
// numbers the check flagged. Accepting runs the field editor's own save, with every check again,
// and marks the draft accepted in the same transaction. A change is checked against the field as
// it stands: one changed or removed since the draft was made says so instead of overwriting.
// Labels and values are data, shown as text.
import type {
  AiDraftFlag,
  DraftFieldChangeInput,
  FieldChangeDraft,
  FieldDefinition,
  FieldOutput,
  FieldRule,
  NewFieldDraft,
} from "@backcast/core";
import {
  acceptAiDraft,
  asPerson,
  createField,
  FieldRuleError,
  listBrandFields,
  openAiDraft,
  updateField,
  type BrandField,
  type ScopedTx,
} from "@backcast/db";
import { outputValues } from "./fields.ts";
import { draftBy } from "./metric-drafts.ts";

/** The person's open field draft, as the page opens it. */
export type FieldDraftView = {
  id: string;
  /** The model's words: data, shown as plain text. */
  summary: string;
  by: string;
  flags: AiDraftFlag[];
} & (
  | { kind: "field"; draft: NewFieldDraft }
  | {
      kind: "field_change";
      draft: FieldChangeDraft;
      /** The field as it stands now, which the draft changes. */
      current: BrandField;
      /** Whether the field changed since the draft was made, so accepting would overwrite that. */
      stale: boolean;
    }
);

/**
 * The person's open field draft on the brand, of either kind, or `gone` when the id names none
 * they can open: accepted, discarded, expired, someone else's, another brand's, or a change to a
 * field the brand no longer has.
 */
export async function loadFieldDraft(
  tx: ScopedTx,
  userId: string,
  brandId: string,
  draftId: string,
  fields: readonly BrandField[],
): Promise<FieldDraftView | "gone"> {
  const made = await asPerson(tx, userId, (p) =>
    openAiDraft(p, draftId, { userId, brandId, kind: "field" }),
  );
  if (made) {
    const common = { id: made.id, summary: made.summary, by: draftBy(made) };
    return { ...common, flags: made.checks.flagged, kind: "field", draft: made.payload };
  }
  const change = await asPerson(tx, userId, (p) =>
    openAiDraft(p, draftId, { userId, brandId, kind: "field_change" }),
  );
  if (!change) return "gone";
  const current = fields.find((f) => f.key === change.payload.key);
  if (!current) return "gone";
  return {
    id: change.id,
    summary: change.summary,
    by: draftBy(change),
    flags: change.checks.flagged,
    kind: "field_change",
    draft: change.payload,
    current,
    stale: !sameSubject(current, change),
  };
}

/** Whether the field is the one the draft was made against, unchanged since. */
function sameSubject(
  field: Pick<BrandField, "id" | "updatedAt">,
  draft: { subjectId: string | null; subjectSeen: Date | null },
): boolean {
  return (
    draft.subjectId === field.id &&
    draft.subjectSeen !== null &&
    draft.subjectSeen.getTime() === field.updatedAt.getTime()
  );
}

/**
 * The drafted text the check flagged numbers in, as drafted: the label (`label`), a rule's value
 * (`rules.<i>`) and the fallback's (`fallback`). Each keeps Accept off while it's left as drafted.
 */
export function flaggedTexts(
  draft: NewFieldDraft,
  flags: readonly Pick<AiDraftFlag, "field">[],
): string[] {
  const out = new Set<string>();
  for (const { field } of flags) {
    if (field === "label") out.add(draft.label);
    const at = /^rules\.(\d+)$/.exec(field);
    const then = at
      ? draft.rules[Number(at[1])]?.then
      : field === "fallback"
        ? draft.fallback
        : null;
    if (then && "value" in then) out.add(then.value);
  }
  return [...out];
}

/**
 * A field's definition with a drafted change applied: a new label or fallback, rules replaced by
 * their place (counted from 1), and rules added before a place in the list as it is, or after the
 * last. Nothing is removed. A problem, in words for the model, when a place isn't in the list.
 */
export function applyFieldChange(
  current: FieldDefinition,
  change: Pick<DraftFieldChangeInput, "label" | "fallback" | "replace_rules" | "add_rules">,
): FieldDefinition | { problem: string } {
  const count = current.rules.length;
  const outside = [
    ...(change.replace_rules ?? []).map((r) => r.rule),
    ...(change.add_rules ?? []).flatMap((a) => (a.before === undefined ? [] : [a.before])),
  ].find((at) => at > count);
  if (outside !== undefined) {
    return {
      problem: `The field has ${count === 1 ? "1 rule" : `${count} rules`}, so there's no rule ${outside}.`,
    };
  }
  const replaced = new Map((change.replace_rules ?? []).map((r) => [r.rule, r.with]));
  const before = (at: number | undefined) =>
    (change.add_rules ?? []).filter((a) => a.before === at).map((a) => a.rule);
  const rules: FieldRule[] = [];
  current.rules.forEach((rule, i) => {
    rules.push(...before(i + 1), replaced.get(i + 1) ?? rule);
  });
  rules.push(...before(undefined));
  return {
    label: change.label ?? current.label,
    rules,
    fallback: change.fallback !== undefined ? change.fallback : current.fallback,
  };
}

/**
 * The text of a field draft its numbers are checked in: the model's own words a report will show.
 * Its label and each value its rules and fallback answer, except what the field already had: a
 * change's unchanged label and values are the team's words, not the model's.
 */
export function fieldDraftTexts(
  drafted: FieldDefinition,
  current?: FieldDefinition,
): { field: string; text: string }[] {
  const had = new Set(current ? outputValues(current) : []);
  const fresh = (o: FieldOutput | null) =>
    o && "value" in o && !had.has(o.value) ? o.value : null;
  const texts: { field: string; text: string }[] = [];
  if (drafted.label !== current?.label) texts.push({ field: "label", text: drafted.label });
  drafted.rules.forEach((rule, i) => {
    const text = fresh(rule.then);
    if (text !== null) texts.push({ field: `rules.${i}`, text });
  });
  const fallback = fresh(drafted.fallback);
  if (fallback !== null) texts.push({ field: "fallback", text: fallback });
  return texts;
}

/** A value with its object keys in order, so two equal definitions stringify the same. */
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, ordered(v)]),
    );
  }
  return value;
}

/** Whether the person accepted the field as drafted, or changed it first. */
export function sameField(a: NewFieldDraft, b: NewFieldDraft): boolean {
  return JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));
}

export const FIELD_DRAFT_GONE =
  "That draft is gone: it was accepted, discarded or expired. Reload the page, or make the change by hand.";
export const FIELD_GONE =
  "That field is gone: it was removed since the draft was made. Discard the draft, or add the field by hand.";
export const FIELD_CHANGED =
  "This field changed since the draft was made, so accepting would overwrite that change. Discard the draft and ask for a new one, or make the change by hand.";

/** Who accepts: the person, in their workspace. */
export interface FieldDraftWho {
  workspaceId: string;
  userId: string;
}

/**
 * Accepts the person's draft of a new field, as the person sends it after any changes (its key
 * too): New field's save, refused when the brand already has that key, then the draft marked
 * accepted with the field's id. Returns the editor's error, or null; a draft no longer open throws
 * FieldRuleError, so the field just made rolls back with it.
 */
export async function acceptNewFieldDraft(
  tx: ScopedTx,
  who: FieldDraftWho,
  brandId: string,
  draftId: string,
  field: NewFieldDraft,
): Promise<string | null> {
  const open = await asPerson(tx, who.userId, (p) =>
    openAiDraft(p, draftId, { userId: who.userId, brandId, kind: "field" }),
  );
  if (!open) return FIELD_DRAFT_GONE;
  if ((await listBrandFields(tx, brandId)).some((f) => f.key === field.key)) {
    return `There's already a field with the key ${field.key}. Pick another.`;
  }
  const { key, ...definition } = field;
  const id = await createField(tx, who.workspaceId, brandId, { key, ...definition });
  await markAccepted(tx, who, draftId, id, !sameField(open.payload, field));
  return null;
}

/**
 * Accepts the person's draft of a change to a field, as the person sends it after any changes:
 * Save field's save on the field the draft names (its key is the stored draft's, never the
 * browser's), the brand's own field updated or an inherited workspace field copied for the brand,
 * then the draft marked accepted. Refused when that field is gone or changed since the draft.
 */
export async function acceptFieldChangeDraft(
  tx: ScopedTx,
  who: FieldDraftWho,
  brandId: string,
  draftId: string,
  definition: Omit<FieldChangeDraft, "key">,
): Promise<string | null> {
  const open = await asPerson(tx, who.userId, (p) =>
    openAiDraft(p, draftId, { userId: who.userId, brandId, kind: "field_change" }),
  );
  if (!open) return FIELD_DRAFT_GONE;
  const key = open.payload.key;
  const current = (await listBrandFields(tx, brandId)).find((f) => f.key === key);
  if (!current) return FIELD_GONE;
  if (!sameSubject(current, open)) return FIELD_CHANGED;
  let id: string;
  if (current.source === "brand") {
    if (!(await updateField(tx, current.id, definition))) return FIELD_GONE;
    id = current.id;
  } else {
    // A workspace field becomes the brand's own, as Save field makes it (ADR 0037: a draft never
    // changes a workspace field).
    id = await createField(tx, who.workspaceId, brandId, {
      key,
      ...definition,
      enabled: current.enabled,
    });
  }
  await markAccepted(tx, who, draftId, id, !sameField(open.payload, { key, ...definition }));
  return null;
}

async function markAccepted(
  tx: ScopedTx,
  who: FieldDraftWho,
  draftId: string,
  resultId: string,
  edited: boolean,
): Promise<void> {
  const accepted = await asPerson(tx, who.userId, (p) =>
    acceptAiDraft(p, draftId, { userId: who.userId, resultId, edited }),
  );
  // Thrown, not returned: the field just saved rolls back with it.
  if (!accepted) throw new FieldRuleError(FIELD_DRAFT_GONE);
}
