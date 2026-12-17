// What the assistant's drafts hold (ADR 0037): each kind's payload is the shape its editor saves,
// so a draft can't hold what the editor would refuse. Accepting runs the editor's own save on what
// the person accepts, with every check again; nothing trusts a stored payload.
import { z } from "zod";
import { CustomMetricInput } from "./custom-metrics.ts";

/** The kinds of draft, each opened in its own editor. */
export const AI_DRAFT_KINDS = ["custom_metric"] as const;
export const AiDraftKind = z.enum(AI_DRAFT_KINDS);
export type AiDraftKind = z.infer<typeof AiDraftKind>;

/** Each kind's payload: what its editor saves. */
export const AI_DRAFT_PAYLOADS = {
  /** A new custom metric of the brand (ADR 0044, 0045), opened in the Fields page's builder. */
  custom_metric: CustomMetricInput,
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

/** The number check's outcome on a draft's text. */
export const AiDraftChecks = z
  .object({ checked: z.number().int().min(0), flagged: z.array(AiDraftFlag).max(200) })
  .strict();
export type AiDraftChecks = z.infer<typeof AiDraftChecks>;

/** Parses a payload with its kind's schema; throws a ZodError when it doesn't fit. */
export function parseAiDraftPayload<K extends AiDraftKind>(
  kind: K,
  payload: unknown,
): AiDraftPayload<K> {
  return AI_DRAFT_PAYLOADS[kind].parse(payload) as AiDraftPayload<K>;
}
