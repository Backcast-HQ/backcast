// The builder's live preview (ADR 0019): one page of a draft the browser holds, run on the brand's
// real data. The draft comes from the browser, so it is read like any stored definition, and every
// query it makes is compiled here for the brand in the URL and run through the semantic layer in
// the caller's transaction, under RLS: a draft can't name another brand, and a brand outside the
// workspace isn't found.
import { getBrand, listBrandFields, type BrandSummary, type ScopedTx } from "@backcast/db";
import { readControlValues, readDefinition } from "@backcast/reporting";
import { todayIn } from "./overview.ts";
import { runReportTab, type TabRun } from "./report-run.ts";

export type PreviewRun =
  | { ok: true; brand: BrandSummary; run: TabRun; dimensions: Map<string, string> }
  | { ok: false; problems: string[] };

/**
 * Runs the page `tabId` of `draft` (or its first) with each control at its default, as a reader
 * first sees the report. Readers see shared targets, so the preview does too. Null when the brand
 * isn't one this workspace can see.
 */
export async function previewTab(
  tx: ScopedTx,
  opts: { brandId: string; draft: unknown; tabId: string | undefined; now: Date },
): Promise<PreviewRun | null> {
  const brand = await getBrand(tx, opts.brandId);
  if (!brand) return null;
  const read = readDefinition(opts.draft);
  if (!read.ok) return { ok: false, problems: read.problems };
  const definition = read.definition;
  const run = await runReportTab(tx, {
    brandId: brand.id,
    definition,
    tabId: opts.tabId,
    values: readControlValues(definition.controls, undefined),
    today: todayIn(brand.reportingTimeZone, opts.now),
    now: opts.now,
    reader: "shared",
  });
  const fields = await listBrandFields(tx, brand.id);
  return { ok: true, brand, run, dimensions: new Map(fields.map((f) => [f.key, f.label])) };
}
