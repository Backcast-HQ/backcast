// A brand's Dashboard: the saved report its Overview shows (gap file, "Dashboard report"). It's
// made from the core's `dashboard` starter the first time anyone opens the brand, and is an
// ordinary report from then on: drafts, versions, history and share links.
import { ensureDashboard, getBrand, listBrandFields, type ScopedTx } from "@backcast/db";
import {
  dashboardDefinition,
  readControlValues,
  readDefinition,
  type BrandType,
  type ReadDefinition,
} from "@backcast/reporting";
import { todayIn } from "./overview.ts";
import { shownReport } from "./report-shown.ts";
import { filterChoices, runReportTab, type TabRun } from "./report-run.ts";

export const DASHBOARD_NAME = "Dashboard";

/** The Dashboard's starter for a brand: its type, and the fields it has. */
export function dashboardStarter(brandType: BrandType, dimensions: readonly string[]) {
  return dashboardDefinition({ brandType, dimensions });
}

export type LoadedDashboard =
  | { ok: false; brand: Brand; report: Shown | null; problems: string[] }
  | {
      ok: true;
      brand: Brand;
      /** Null while the workspace is read-only and the brand has none yet: the starter, unsaved. */
      report: Shown | null;
      definition: ReadDefinition;
      run: TabRun;
      choices: Record<string, (string | null)[]>;
      dimensions: ReadonlyMap<string, string>;
    };
type Brand = NonNullable<Awaited<ReturnType<typeof getBrand>>>;
type Shown = { id: string; name: string; version: number | null };

/**
 * The brand's Dashboard as its Overview shows it, run for this reader: null when the brand isn't
 * in the workspace. `make` is false while the workspace is read-only: a brand with no Dashboard yet
 * shows the starter without saving it.
 */
export async function loadDashboard(
  tx: ScopedTx,
  opts: {
    brandId: string;
    userId: string;
    make: boolean;
    now: Date;
    tabId: string | undefined;
    picks: string | undefined;
    reader: "internal" | "shared";
  },
): Promise<LoadedDashboard | null> {
  const brand = await getBrand(tx, opts.brandId);
  if (!brand) return null;
  const fields = await listBrandFields(tx, brand.id);
  const starter = () =>
    dashboardStarter(
      brand.businessType,
      fields.map((f) => f.key),
    );
  let report: Shown | null = null;
  let stored: unknown = starter();
  if (opts.make) {
    const made = await ensureDashboard(tx, {
      brandId: brand.id,
      name: DASHBOARD_NAME,
      definition: stored,
      userId: opts.userId,
    });
    const shown = await shownReport(tx, brand.id, made.id);
    if (shown) {
      report = { id: shown.id, name: shown.name, version: shown.version };
      stored = shown.definition;
    }
  }
  const read = readDefinition(stored);
  if (!read.ok) return { ok: false, brand, report, problems: read.problems };
  const definition = read.definition;
  const today = todayIn(brand.reportingTimeZone, opts.now);
  const run = await runReportTab(tx, {
    brandId: brand.id,
    definition,
    tabId: opts.tabId,
    values: readControlValues(definition.controls, opts.picks),
    today,
    now: opts.now,
    reader: opts.reader,
  });
  const choices = await filterChoices(tx, {
    brandId: brand.id,
    definition,
    resolved: run.resolved,
    now: opts.now,
  });
  return {
    ok: true,
    brand,
    report,
    definition,
    run,
    choices,
    dimensions: new Map(fields.map((f) => [f.key, f.label] as const)),
  };
}
