// The names reports show for a brand's own dimensions: its fields, the dimensions its connections
// picked and its lookups.
import { listBrandFields, listBrandLookups, type ScopedTx } from "@backcast/db";
import { brandDimensions } from "./ranking.ts";

/**
 * The labels of the dimensions the brand's connections in reports picked (ADR 0044), by key, as
 * their platforms last gave them.
 */
export async function pickedDimensionLabels(
  tx: ScopedTx,
  brandId: string,
): Promise<Map<string, string>> {
  return new Map(
    (await brandDimensions(tx, brandId)).flatMap((d) =>
      d.label === undefined ? [] : [[d.dimension, d.label] as const],
    ),
  );
}

/**
 * The names a report shows for the brand's own dimensions: its fields, the dimensions its
 * connections picked (ADR 0044), and its lookups (archived ones too, since they still answer), by
 * key.
 */
export async function brandDimensionNames(
  tx: ScopedTx,
  brandId: string,
): Promise<Map<string, string>> {
  const names = new Map((await listBrandFields(tx, brandId)).map((f) => [f.key, f.label] as const));
  for (const [key, label] of await pickedDimensionLabels(tx, brandId)) {
    if (!names.has(key)) names.set(key, label);
  }
  for (const l of await listBrandLookups(tx, brandId))
    if (!names.has(l.key)) names.set(l.key, l.label);
  return names;
}
