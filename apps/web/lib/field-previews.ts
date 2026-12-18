// The Fields page's preview of a field over a dimension (ADR 0043): each source's values of it,
// ranked by that source's own input, read through the semantic layer. Server only.
import type { ScopedTx } from "@backcast/db";
import { getMetric, rankedValues } from "@backcast/semantic";
import { providerName } from "./connections.ts";
import type { DimensionPreview } from "./fields.ts";
import { addDays, todayIn } from "./overview.ts";

/** Days the Fields page's preview reads, ending yesterday in the brand's zone. */
export const PREVIEW_DAYS = 30;

/** The preview's complete days, in the brand's zone. */
export function previewDays(timeZone: string, now: Date): { from: string; to: string } {
  const to = addDays(todayIn(timeZone, now), -1);
  return { from: addDays(to, -(PREVIEW_DAYS - 1)), to };
}

/** Each source's values of a dimension over `from`..`to`, for the preview. */
export async function dimensionPreviews(
  tx: ScopedTx,
  brandId: string,
  dimension: string,
  from: string,
  to: string,
  now?: Date,
): Promise<DimensionPreview[]> {
  const sets = await rankedValues(tx, brandId, dimension, from, to, now);
  return sets.map((set) => {
    const metric = getMetric(set.metric);
    return {
      platform: set.platform,
      source: providerName(set.platform),
      measure: {
        label: metric?.label ?? set.metric,
        unit: metric?.unit === "currency" ? "currency" : "count",
      },
      rows: set.rows,
    };
  });
}
