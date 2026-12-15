/**
 * Where a field reading built-in dimensions applies (ADR 0043, Decision 5): to the bindings, or
 * re-cuts, that carry every dimension it reads. A field whose reads no binding carries together
 * (`web.page` and `order.utm_source`) could split nothing, so saving one is refused.
 */
import { builtInReads } from "@backcast/core/fields";
import { bindingFor, catalogInputs, resolveInput, type Binding } from "./bindings.ts";
import { fieldNeeds, type FieldSet } from "./fields.ts";

/** Brand choices that bind every input that waits on one, so every binding is seen. */
const ID = "00000000-0000-0000-0000-000000000000";
const CHOSEN = {
  leadEvents: ["lead"],
  leadActions: [{ connectionId: ID, actionId: "0" }],
  purchaseActions: [{ connectionId: ID, actionId: "0" }],
};

let every: readonly Binding[] | null = null;

/**
 * Every binding a field could split: each catalog input's, in either revenue scope. Distinct
 * counts and stored periods are left out, since a field can't regroup them (people counted under
 * two raw values would be added twice).
 */
function splittable(): readonly Binding[] {
  if (every) return every;
  const seen = new Set<Binding>();
  for (const input of catalogInputs()) {
    for (const scope of ["whole_store", "attributed"] as const) {
      const resolved = resolveInput(input, scope, "net", CHOSEN);
      if (!("bindings" in resolved)) continue;
      for (const b of resolved.bindings) if (!b.distinct && !b.period) seen.add(b);
    }
  }
  every = [...seen];
  return every;
}

/** Whether some binding, or one of its re-cuts, carries all of these dimensions together. */
export function carriedTogether(needs: readonly string[]): boolean {
  return splittable().some((b) => bindingFor(b, needs) !== null);
}

/** Why a field can split nothing, in words, or null when some source carries what it reads. */
export function fieldSplitProblem(fields: FieldSet, key: string): string | null {
  if (carriedTogether(fieldNeeds(fields, key))) return null;
  const reads = builtInReads(fields, key);
  return `${key} reads ${reads.join(", ")}, which no source has together, so nothing could be split by it`;
}
