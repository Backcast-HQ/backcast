/**
 * Lookup tables (ADR 0043): a list of entries naming the raw values of one dimension of one
 * source, such as GA4's form ids. These are the shapes a lookup, its entries and its change log are
 * stored and returned in. A lookup is a field: its key shares the brand's custom dimension keys.
 * It never joins or adds across sources: it maps values within its own source's dimension.
 */
import { z } from "zod";
import { isColumnDimension } from "./dimensions.ts";
import { FieldKey } from "./fields.ts";
import { isPickedDimensionKey, providerKeyPart } from "./source-fields.ts";

/** The most lookups one brand may have, archived ones included (workspace ones apart). */
export const MAX_LOOKUPS_PER_BRAND = 50;
/** The most entries one lookup may hold. */
export const MAX_LOOKUP_ENTRIES = 10_000;
/** The longest key: a page path's own cap (ADR 0033). */
export const MAX_LOOKUP_KEY = 500;
/** The longest name: a rule output's cap (ADR 0014). */
export const MAX_LOOKUP_NAME = 200;
/** The most entries a change log row lists one by one; past it, counts only. */
export const MAX_LOGGED_ENTRIES = 1_000;

/** A lookup's key: what queries group and filter by, in the brand's field namespace. */
export const LookupKey = FieldKey;

/**
 * Its source: a provider, as ADR 0042 names one (`ga4`, `meta-ads`), or `connection:<id>` for a
 * generic connector, whose source is the connection.
 */
export const LookupSource = z
  .string()
  .regex(
    /^(?:[a-z][a-z0-9-]{0,39}|connection:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/,
    "a provider, or connection:<id>",
  );

/**
 * The dimension it names the values of: a built-in column dimension, `campaign_name`, or a
 * dimension a team picked from the source (ADR 0044). Never `platform` or `connection`, which
 * Backcast names itself.
 */
export const LookupDimension = z
  .string()
  .refine(
    (d) => d === "campaign_name" || isColumnDimension(d) || isPickedDimensionKey(d),
    "a source's own dimension",
  );

/** What a value with no entry answers: itself (the default), a fixed name, or "(not set)". */
export const LookupFallback = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("raw") }).strict(),
  z
    .object({ kind: z.literal("fixed"), value: z.string().trim().min(1).max(MAX_LOOKUP_NAME) })
    .strict(),
  z.object({ kind: z.literal("none") }).strict(),
]);
export type LookupFallback = z.infer<typeof LookupFallback>;

/** One entry: a raw value, trimmed, and the name a report shows for it. */
export const LookupEntry = z
  .object({
    key: z.string().trim().min(1, "can't be blank").max(MAX_LOOKUP_KEY),
    value: z.string().trim().min(1, "can't be blank").max(MAX_LOOKUP_NAME),
  })
  .strict();
export type LookupEntry = z.infer<typeof LookupEntry>;

/** What matching compares: the key trimmed and lowercased, as every rule comparison ignores case. */
export const matchKey = (key: string): string => key.trim().toLowerCase();

/** A lookup's entries: each key once, ignoring case and surrounding spaces. */
export const LookupEntries = z
  .array(LookupEntry)
  .max(MAX_LOOKUP_ENTRIES)
  .superRefine((entries, ctx) => {
    const seen = new Map<string, number>();
    entries.forEach((e, i) => {
      const first = seen.get(matchKey(e.key));
      if (first !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: [i, "key"],
          message: `${e.key} is listed twice: pick which name it gets`,
        });
      } else seen.set(matchKey(e.key), i);
    });
  });

/** What a team sets on a lookup besides its entries; the key, source and dimension stay once made. */
export const LookupEdit = z
  .object({
    label: z.string().trim().min(1, "can't be empty").max(100),
    fallback: LookupFallback,
  })
  .strict();
export type LookupEdit = z.infer<typeof LookupEdit>;

/** A new lookup. */
export const LookupInput = LookupEdit.extend({
  key: LookupKey,
  source: LookupSource,
  dimension: LookupDimension,
})
  .strict()
  // A picked dimension names its source (ADR 0044, Decision 8): a lookup on it is that source's.
  .refine(
    (l) =>
      !isPickedDimensionKey(l.dimension) || l.dimension.startsWith(`${providerKeyPart(l.source)}.`),
    { message: "that dimension is another source's", path: ["dimension"] },
  );
export type LookupInput = z.infer<typeof LookupInput>;

export const LOOKUP_CHANGE_ACTIONS = [
  "created",
  "edited",
  "imported",
  "archived",
  "restored",
] as const;
export type LookupChangeAction = (typeof LOOKUP_CHANGE_ACTIONS)[number];

/** A renamed entry: its key, and its name before and after. */
const Renamed = z.object({ key: z.string(), from: z.string(), to: z.string() }).strict();

/** What a save changed in a lookup's entries and settings. */
export const LookupDiff = z
  .object({
    label: z.object({ from: z.string(), to: z.string() }).strict().optional(),
    fallback: z.object({ from: LookupFallback, to: LookupFallback }).strict().optional(),
    /** Up to MAX_LOGGED_ENTRIES of each, then only the counts say how many. */
    added: z.array(LookupEntry).optional(),
    renamed: z.array(Renamed).optional(),
    removed: z.array(LookupEntry).optional(),
    counts: z
      .object({ added: z.number().int(), renamed: z.number().int(), removed: z.number().int() })
      .strict(),
  })
  .strict();
export type LookupDiff = z.infer<typeof LookupDiff>;

/** A change log row's detail, its action matching the row's. */
export const LookupChangeDetail = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("created"),
      lookup: LookupInput,
      counts: LookupDiff.shape.counts,
    })
    .strict(),
  LookupDiff.extend({ action: z.literal("edited") }).strict(),
  LookupDiff.extend({ action: z.literal("imported") }).strict(),
  z.object({ action: z.literal("archived") }).strict(),
  z.object({ action: z.literal("restored") }).strict(),
]);
export type LookupChangeDetail = z.infer<typeof LookupChangeDetail>;

/**
 * What changed between two lists of entries, by match key: added, renamed (same key, another
 * name) and removed, each listed up to MAX_LOGGED_ENTRIES, with every count. Null when nothing did.
 */
export function diffEntries(
  before: readonly LookupEntry[],
  after: readonly LookupEntry[],
): Pick<LookupDiff, "added" | "renamed" | "removed" | "counts"> | null {
  const was = new Map(before.map((e) => [matchKey(e.key), e]));
  const is = new Map(after.map((e) => [matchKey(e.key), e]));
  const added = after.filter((e) => !was.has(matchKey(e.key)));
  const removed = before.filter((e) => !is.has(matchKey(e.key)));
  const renamed = after.flatMap((e) => {
    const old = was.get(matchKey(e.key));
    return old && old.value !== e.value ? [{ key: e.key, from: old.value, to: e.value }] : [];
  });
  const counts = { added: added.length, renamed: renamed.length, removed: removed.length };
  if (counts.added + counts.renamed + counts.removed === 0) return null;
  const cap = <T>(xs: T[]) => xs.slice(0, MAX_LOGGED_ENTRIES);
  return {
    ...(added.length > 0 ? { added: cap(added) } : {}),
    ...(renamed.length > 0 ? { renamed: cap(renamed) } : {}),
    ...(removed.length > 0 ? { removed: cap(removed) } : {}),
    counts,
  };
}

/** Whether two fallbacks are the same. */
export const sameFallback = (a: LookupFallback, b: LookupFallback): boolean =>
  a.kind === b.kind && (a.kind !== "fixed" || (b.kind === "fixed" && a.value === b.value));
