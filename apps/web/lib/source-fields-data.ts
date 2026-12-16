// What reads a brand's picked fields (ADR 0044, Decision 10), read inside the workspace: a pick
// something reads can only be paused, never removed, since removing it deletes its rows.
import { builtInReads } from "@backcast/core";
import {
  listBrandFields,
  listBrandLookups,
  readersOfMetric,
  readersText,
  type FieldPick,
  type ScopedTx,
} from "@backcast/db";

/**
 * What reads a pick's fields in the brand, in words ("the report “Leads” and the field “Form
 * kind”"), or null when nothing does: its reports (drafts and versions), targets, custom metrics
 * and blends by each field's key, and for a dimension the brand's fields and lookups that read
 * it. A field another pick on the same connection still lands (a combination holding the form,
 * the form's own pick) isn't the removed pick's to answer for.
 */
export async function pickReaders(
  tx: ScopedTx,
  brandId: string,
  pick: Pick<FieldPick, "connectionId" | "pickKey" | "fields">,
  picks: readonly Pick<FieldPick, "connectionId" | "pickKey" | "fields">[],
): Promise<string | null> {
  const kept = new Set(
    picks
      .filter((p) => p.connectionId === pick.connectionId && p.pickKey !== pick.pickKey)
      .flatMap((p) => p.fields.map((f) => f.key)),
  );
  const keys = pick.fields.map((f) => f.key).filter((k) => !kept.has(k));
  if (keys.length === 0) return null;
  const fields = await listBrandFields(tx, brandId);
  const byKey = new Map(fields.map((f) => [f.key, f] as const));
  const lookups = await listBrandLookups(tx, brandId);
  const said: string[] = [];
  for (const key of keys) {
    const metric = readersText(await readersOfMetric(tx, brandId, key));
    if (metric) said.push(metric);
    const reading = fields.filter((f) => builtInReads(byKey, f.key).includes(key));
    if (reading.length > 0) {
      said.push(
        `${reading.length === 1 ? "the field" : "the fields"} ${reading.map((f) => `“${f.label}”`).join(", ")}`,
      );
    }
    const named = lookups.filter((l) => l.dimension === key);
    if (named.length > 0) {
      said.push(
        `${named.length === 1 ? "the lookup" : "the lookups"} ${named.map((l) => `“${l.label}”`).join(", ")}`,
      );
    }
  }
  return said.length > 0 ? [...new Set(said)].join(" and ") : null;
}
