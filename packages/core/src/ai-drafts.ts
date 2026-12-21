// What the assistant's drafts hold (ADR 0037): each kind's payload is the shape its editor saves,
// so a draft can't hold what the editor would refuse. Accepting runs the editor's own save on what
// the person accepts, with every check again; nothing trusts a stored payload.
import { z } from "zod";
import { CustomMetricInput } from "./custom-metrics.ts";
import { FieldDefinition, FieldKey } from "./fields.ts";
import { LookupEntries, LookupInput } from "./lookups.ts";
import { NoteInput } from "./notes.ts";

/** The most entries one lookup draft may hold: names a person reads through before accepting. */
export const MAX_DRAFT_LOOKUP_ENTRIES = 500;

const DraftEntries = LookupEntries.check(
  z.maxLength(MAX_DRAFT_LOOKUP_ENTRIES, `A draft names at most ${MAX_DRAFT_LOOKUP_ENTRIES} values`),
);

/**
 * A lookup draft (ADR 0043): a new lookup with its entries, as New lookup and the card's save make
 * it, or names for an existing lookup's values with no name yet, which only adds entries.
 */
export const LookupDraft = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("new"), lookup: LookupInput, entries: DraftEntries }).strict(),
  z
    .object({
      mode: z.literal("names"),
      lookup_id: z.guid(),
      entries: DraftEntries.check(z.minLength(1, "Name at least one value")),
    })
    .strict(),
]);
export type LookupDraft = z.infer<typeof LookupDraft>;

/**
 * A target draft (ADR 0011, 0037): a new target on one of the brand's engagements, as the target
 * form saves it. It says whether it's internal or shared, and is internal unless it says otherwise;
 * a shared one still needs the person to tick the form's confirmation before it's saved.
 */
export const TargetDraft = z
  .object({
    engagement_id: z.guid(),
    /** What it counts: the whole brand, or only the engagement's efforts. */
    reads: z.enum(["brand", "efforts"]),
    /** A sourced key (`spend@meta-ads`), a custom metric's, or on efforts the efforts' own. */
    metric_key: z.string().min(1).max(200),
    rule: z.enum(["reach", "stay_above", "stay_below"]),
    period: z.enum(["month", "quarter", "whole"]),
    /** A plain decimal, as the form takes it. */
    value: z
      .string()
      .regex(/^-?\d{1,18}(\.\d{1,6})?$/, "Give the value as a number, such as 25000"),
    valid_from: z.iso.date(),
    visibility: z.enum(["internal", "shared"]).default("internal"),
    primary: z.boolean().default(false),
  })
  .strict();
export type TargetDraft = z.infer<typeof TargetDraft>;

/**
 * A new field of the brand (ADR 0014, 0037), as the field editor saves one: its key, label, rules
 * and fallback.
 */
export const NewFieldDraft = z.object({ key: FieldKey, ...FieldDefinition.shape }).strict();
export type NewFieldDraft = z.infer<typeof NewFieldDraft>;

/**
 * A change to one of the brand's fields (ADR 0037): the field's key and its label, rules and
 * fallback whole, as the field editor saves them. The draft's row names the field it was drafted
 * against (`subject_id`, `subject_seen`), so a field changed or removed since says so on accept.
 */
export const FieldChangeDraft = NewFieldDraft;
export type FieldChangeDraft = z.infer<typeof FieldChangeDraft>;

/** The kinds of draft, each opened in its own editor. */
export const AI_DRAFT_KINDS = [
  "custom_metric",
  "lookup",
  "target",
  "note",
  "field",
  "field_change",
] as const;
export const AiDraftKind = z.enum(AI_DRAFT_KINDS);
export type AiDraftKind = z.infer<typeof AiDraftKind>;

/** Each kind's payload: what its editor saves. */
export const AI_DRAFT_PAYLOADS = {
  /** A new custom metric of the brand (ADR 0044, 0045), opened in the Fields page's builder. */
  custom_metric: CustomMetricInput,
  /** A new lookup, or names for a lookup's unnamed values, opened in the Fields page's card. */
  lookup: LookupDraft,
  /** A new target on an engagement, opened in the engagement's target form. */
  target: TargetDraft,
  /** A new note on the brand (ADR 0053), opened in the Notes list's form. Internal unless shared. */
  note: NoteInput,
  /** A new field of the brand, opened in the Fields page's field editor. */
  field: NewFieldDraft,
  /** New rules, fallback or label for one of the brand's fields, opened in its field editor. */
  field_change: FieldChangeDraft,
} as const satisfies Record<AiDraftKind, z.ZodType>;

export type AiDraftPayload<K extends AiDraftKind = AiDraftKind> = z.infer<
  (typeof AI_DRAFT_PAYLOADS)[K]
>;

/** Where a draft came from: the in-app assistant, or an MCP client on a key that may draft. */
export const AI_DRAFT_SOURCES = ["assistant", "mcp"] as const;
export type AiDraftSource = (typeof AI_DRAFT_SOURCES)[number];

export const AI_DRAFT_STATUSES = ["open", "accepted", "discarded", "expired"] as const;
export type AiDraftStatus = (typeof AI_DRAFT_STATUSES)[number];

/** An open draft expires this many days after it's made. */
export const AI_DRAFT_OPEN_DAYS = 14;
/** An expired or discarded draft is deleted this many days after it was resolved. */
export const AI_DRAFT_KEEP_DAYS = 30;

/** The model's one line on what a draft does and why, shown as plain text. */
export const AiDraftSummary = z.string().trim().min(1).max(1000);

/** A number in a draft's text that the number check flagged (ADR 0024). */
export const AiDraftFlag = z
  .object({
    /** Which text it's in: the summary, or a field of the payload by name. */
    field: z.string().min(1).max(100),
    text: z.string().max(100),
    start: z.number().int().min(0),
    end: z.number().int().min(0),
    /** Absent for a number that doesn't trace; `adds_sources` for one made by adding sources. */
    reason: z.literal("adds_sources").optional(),
  })
  .strict();
export type AiDraftFlag = z.infer<typeof AiDraftFlag>;

/** The most flags one draft keeps: a lookup draft's 500 names can hold several numbers each. */
export const MAX_AI_DRAFT_FLAGS = 2000;

/** The number check's outcome on a draft's text. */
export const AiDraftChecks = z
  .object({
    checked: z.number().int().min(0),
    flagged: z.array(AiDraftFlag).max(MAX_AI_DRAFT_FLAGS),
  })
  .strict();
export type AiDraftChecks = z.infer<typeof AiDraftChecks>;

/** Parses a payload with its kind's schema; throws a ZodError when it doesn't fit. */
export function parseAiDraftPayload<K extends AiDraftKind>(
  kind: K,
  payload: unknown,
): AiDraftPayload<K> {
  return AI_DRAFT_PAYLOADS[kind].parse(payload) as AiDraftPayload<K>;
}
