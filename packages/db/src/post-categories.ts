// Categories set by hand on organic posts (ADR 0052, section 5). A category is a field over posts;
// a person's pick for one post is an entry in a lookup on `post.id` (ADR 0043), one lookup per
// field and source, which the field consults before its rules, so a hand-picked category always
// wins and every change is in the lookup's change log. The field reads a lookup for each post
// source the brand has, so it keeps applying to every one of them.
import { matchKey, type FieldRule } from "@backcast/core";
import { listBrandFields, updateField } from "./custom-dimensions.ts";
import { listBrandConnections } from "./brand-connections.ts";
import {
  createLookup,
  listBrandLookups,
  listLookupEntries,
  LookupError,
  updateLookup,
} from "./lookups.ts";
import type { ScopedTx } from "./tenant.ts";

/** The organic connectors whose posts a category can be set on (ADR 0052). */
export const POST_SOURCES = ["facebook-pages", "instagram", "linkedin-pages", "youtube"] as const;
export type PostSource = (typeof POST_SOURCES)[number];

/** A hand-set lookup's label: the field's, within a lookup label's 100 characters. */
const handSetLabel = (label: string) => `${label.slice(0, 86)}, set by hand`;

const isPostSource = (s: string): s is PostSource =>
  (POST_SOURCES as readonly string[]).includes(s);

/** The key of a field's hand-set lookup for one source: `pillar_facebook_pages`. */
export function handSetKey(fieldKey: string, source: PostSource): string {
  const suffix = `_${source.replace(/-/g, "_")}`;
  return `${fieldKey.slice(0, 63 - suffix.length)}${suffix}`;
}

/** The rule that consults a hand-set lookup: a post it names takes that name. */
const consults = (lookupKey: string): FieldRule => ({
  when: [{ field: lookupKey, op: "is_set" }],
  then: { field: lookupKey },
});
const isConsulting = (rule: FieldRule, lookupKey: string): boolean =>
  rule.when.length === 1 &&
  rule.when[0]?.op === "is_set" &&
  "field" in rule.when[0] &&
  rule.when[0].field === lookupKey &&
  "field" in rule.then &&
  rule.then.field === lookupKey &&
  !("part" in rule.then);

/**
 * Sets one post's category in a brand's field by hand, or clears it (`category` null), as a
 * person (`by`). Makes the field's hand-set lookups the first time (one for each post source the
 * brand has in reports, and the post's own), and puts the rules that consult them first. Only the
 * brand's own field: a workspace template is changed on the Fields page, through a copy.
 */
export async function setPostCategory(
  tx: ScopedTx,
  input: {
    workspaceId: string;
    brandId: string;
    fieldKey: string;
    source: string;
    postId: string;
    category: string | null;
    by: string | null;
  },
): Promise<void> {
  const own = input.source;
  if (!isPostSource(own)) throw new LookupError(`${own} has no posts to categorize`);
  const field = (await listBrandFields(tx, input.brandId)).find((f) => f.key === input.fieldKey);
  if (!field) throw new LookupError(`The brand has no field ${input.fieldKey}`);
  if (field.source !== "brand") {
    throw new LookupError(
      `${field.label} is a workspace field: copy it to the brand on the Fields page to set posts by hand`,
    );
  }
  const inReports = (await listBrandConnections(tx, input.brandId))
    .filter((c) => c.inReports)
    .map((c) => c.provider);
  const sources = POST_SOURCES.filter((s) => s === own || inReports.includes(s));
  const lookups = await listBrandLookups(tx, input.brandId);
  const ids = new Map<PostSource, string>();
  for (const source of sources) {
    const key = handSetKey(field.key, source);
    const found = lookups.find((l) => l.key === key && !l.template);
    if (found) {
      if (found.source !== source || found.dimension !== "post.id") {
        throw new LookupError(`${key} is already a lookup of something else`);
      }
      ids.set(source, found.id);
      continue;
    }
    ids.set(
      source,
      await createLookup(
        tx,
        input.workspaceId,
        input.brandId,
        {
          key,
          label: handSetLabel(field.label),
          source,
          dimension: "post.id",
          fallback: { kind: "none" },
        },
        [],
        input.by,
      ),
    );
  }
  // The rules consulting the lookups come first, in source order, then the field's own.
  const keys = sources.map((s) => handSetKey(field.key, s));
  const rest = field.rules.filter((r) => !keys.some((k) => isConsulting(r, k)));
  const rules = [...keys.map(consults), ...rest];
  if (JSON.stringify(rules) !== JSON.stringify(field.rules)) {
    await updateField(tx, field.id, { label: field.label, rules, fallback: field.fallback });
  }
  const lookup = lookups.find((l) => l.id === ids.get(own));
  const id = ids.get(own);
  if (!id) return;
  const current = await listLookupEntries(tx, id);
  const others = current.filter((e) => matchKey(e.key) !== matchKey(input.postId));
  const category = input.category?.trim() ?? "";
  const entries = category === "" ? others : [...others, { key: input.postId, value: category }];
  await updateLookup(
    tx,
    id,
    {
      label: lookup?.label ?? handSetLabel(field.label),
      fallback: lookup?.fallback ?? { kind: "none" },
    },
    entries,
    input.by,
  );
}
