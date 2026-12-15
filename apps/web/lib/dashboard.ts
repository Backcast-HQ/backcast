// A brand's Dashboard: the saved report its Overview shows (gap file, "Dashboard report"). It's
// made from the core's `dashboard` starter the first time anyone opens the brand, and is an
// ordinary report from then on: drafts, versions, history and share links.
import {
  ensureDashboard,
  getBrand,
  getPublishedReport,
  getReport,
  listBrandFields,
  listReports,
  publishReport,
  ReportConflictError,
  saveReport,
  type BusinessType,
  type ScopedTx,
} from "@backcast/db";
import {
  checkDefinition,
  dashboardDefinition,
  readControlValues,
  readDefinition,
  resolveControls,
  type BrandType,
  type ReadDefinition,
  type StarterSources,
} from "@backcast/reporting";
import { todayIn } from "./overview.ts";
import { sourcedMetricsEnabled } from "@backcast/core";
import { brandStarterSources, sourcesNamed } from "./starter-sources.ts";
import { shownReport, type ShownReport } from "./report-shown.ts";
import { filterChoices, runReportTab, type TabRun } from "./report-run.ts";

export const DASHBOARD_NAME = "Dashboard";

/**
 * The Dashboard's starter for a brand: its type, the fields it has, and with sourced metrics on,
 * its sources and blends (ADR 0042).
 */
export function dashboardStarter(
  brandType: BrandType,
  dimensions: readonly string[],
  sources?: StarterSources,
) {
  return dashboardDefinition({ brandType, dimensions, sources });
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

/** The version of the brand's Dashboard its team's pages show; null until it has one. */
export async function findDashboard(tx: ScopedTx, brandId: string): Promise<ShownReport | null> {
  const found = (await listReports(tx, brandId)).find((r) => r.dashboard);
  return found ? shownReport(tx, brandId, found.id) : null;
}

/**
 * The days the Overview shows for `picks` (its `c` query), on `today` in the brand's zone: the
 * Dashboard's date range control, the reader's pick or its default. Null before it has one.
 */
export async function dashboardDays(
  tx: ScopedTx,
  brandId: string,
  picks: string | undefined,
  today: string,
): Promise<{ from: string; to: string } | null> {
  const shown = await findDashboard(tx, brandId);
  if (!shown) return null;
  const read = readDefinition(shown.definition);
  if (!read.ok) return null;
  const { controls } = read.definition;
  return resolveControls(controls, readControlValues(controls, picks), today).range.days;
}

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
  const sources = sourcedMetricsEnabled() ? await brandStarterSources(tx, brand.id) : undefined;
  const starter = () =>
    dashboardStarter(
      brand.businessType,
      fields.map((f) => f.key),
      sources,
    );
  let shown = await findDashboard(tx, brand.id);
  if (shown && sources && opts.make) {
    // A Dashboard nobody edited follows the brand's sources and blends (ADR 0042): a source added,
    // or a ready-made blend accepted, since it was made shows here as the starter would have it.
    const refreshed = await refreshDashboard(tx, {
      brandId: brand.id,
      brandType: brand.businessType,
      dimensions: fields.map((f) => f.key),
      starter: starter(),
      userId: opts.userId,
    });
    if (refreshed) shown = await shownReport(tx, brand.id, shown.id);
  }
  if (!shown && opts.make) {
    const made = await ensureDashboard(tx, {
      brandId: brand.id,
      name: DASHBOARD_NAME,
      definition: starter(),
      userId: opts.userId,
    });
    shown = await shownReport(tx, brand.id, made.id);
  }
  const report: Shown | null = shown
    ? { id: shown.id, name: shown.name, version: shown.version }
    : null;
  const stored: unknown = shown ? shown.definition : starter();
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

/** JSON with every object's keys sorted: a stored definition comes back from jsonb reordered. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/**
 * Whether `stored` is the Dashboard starter for `brandType` exactly, as this build would save it:
 * as written, or for the sources and blends it reads (ADR 0042), read back from it. A Dashboard
 * made from an older starter compares as edited, so a change of type asks about it: the safe side,
 * as nothing is reset without the person's say.
 */
function isStarter(stored: unknown, brandType: BrandType, dimensions: readonly string[]): boolean {
  const same = (sources: StarterSources | undefined) => {
    const starter = checkDefinition(dashboardStarter(brandType, dimensions, sources));
    return starter.ok && canonical(stored) === canonical(starter.definition);
  };
  return same(undefined) || (sourcedMetricsEnabled() && same(sourcesNamed(stored)));
}

/**
 * Puts `starter` (the Dashboard starter for the brand's sources and blends now) into a Dashboard
 * nobody edited, and publishes it, when it differs: its draft and its published version are the
 * starter for the sources they read. True when it changed. An edited Dashboard is the team's, and
 * stays as it is.
 */
async function refreshDashboard(
  tx: ScopedTx,
  opts: {
    brandId: string;
    brandType: BrandType;
    dimensions: readonly string[];
    starter: unknown;
    userId: string;
  },
): Promise<boolean> {
  const found = (await listReports(tx, opts.brandId)).find((r) => r.dashboard);
  if (!found) return false;
  const [draft, published] = await Promise.all([
    getReport(tx, opts.brandId, found.id),
    getPublishedReport(tx, opts.brandId, found.id),
  ]);
  if (!draft || canonical(draft.definition) === canonical(opts.starter)) return false;
  const untouched =
    isStarter(draft.definition, opts.brandType, opts.dimensions) &&
    (published === null || isStarter(published.definition, opts.brandType, opts.dimensions));
  if (!untouched) return false;
  return resetDashboard(tx, {
    brandId: opts.brandId,
    userId: opts.userId,
    loadedAt: draft.updatedAt,
  });
}

/**
 * The brand's Dashboard and the starter for its sources and blends now, when nobody edited it
 * (its draft and published version are each a starter): what the move to sources (ADR 0042)
 * resets it to, as the Overview would on its next visit. Null when it has none or it was edited,
 * so it's migrated like any report.
 */
export async function untouchedDashboard(
  tx: ScopedTx,
  brandId: string,
): Promise<{ id: string; starter: unknown } | null> {
  const [brand, found, fields] = await Promise.all([
    getBrand(tx, brandId),
    listReports(tx, brandId).then((all) => all.find((r) => r.dashboard)),
    listBrandFields(tx, brandId),
  ]);
  if (!brand || !found) return null;
  const [draft, published] = await Promise.all([
    getReport(tx, brandId, found.id),
    getPublishedReport(tx, brandId, found.id),
  ]);
  const dimensions = fields.map((f) => f.key);
  const untouched =
    draft !== null &&
    isStarter(draft.definition, brand.businessType, dimensions) &&
    (published === null || isStarter(published.definition, brand.businessType, dimensions));
  if (!untouched) return null;
  const sources = await brandStarterSources(tx, brandId);
  return { id: found.id, starter: dashboardStarter(brand.businessType, dimensions, sources) };
}

/**
 * After a brand's type changed from `from`: a Dashboard nobody edited (its draft and its published
 * version are still the old type's starter) is reset to the new type's starter and published, and
 * "reset"; an edited one is left alone, and "ask": the person chooses. "none" when the brand has no
 * Dashboard yet, which is made from the new type's starter when it's first opened.
 */
export async function dashboardAfterTypeChange(
  tx: ScopedTx,
  opts: { brandId: string; from: BusinessType; userId: string },
): Promise<"none" | "reset" | "ask"> {
  const found = (await listReports(tx, opts.brandId)).find((r) => r.dashboard);
  if (!found) return "none";
  const [draft, published, fields] = await Promise.all([
    getReport(tx, opts.brandId, found.id),
    getPublishedReport(tx, opts.brandId, found.id),
    listBrandFields(tx, opts.brandId),
  ]);
  const dimensions = fields.map((f) => f.key);
  const untouched =
    draft !== null &&
    isStarter(draft.definition, opts.from, dimensions) &&
    (published === null || isStarter(published.definition, opts.from, dimensions));
  if (!untouched) return "ask";
  // Saved only if the draft is still the one just compared: an edit landing in between is asked about.
  const reset = await resetDashboard(tx, {
    brandId: opts.brandId,
    userId: opts.userId,
    loadedAt: draft.updatedAt,
  });
  return reset ? "reset" : "ask";
}

/**
 * Puts the Dashboard starter for the brand's type as it is now into its Dashboard and publishes it,
 * so the Overview shows it at once. What it replaces stays in History. False, and nothing changed,
 * when the brand has no Dashboard or it was saved since `loadedAt` (when given): the person saw an
 * older one.
 */
export async function resetDashboard(
  tx: ScopedTx,
  opts: { brandId: string; userId: string; loadedAt?: Date | undefined },
): Promise<boolean> {
  const [brand, found, fields] = await Promise.all([
    getBrand(tx, opts.brandId),
    listReports(tx, opts.brandId).then((all) => all.find((r) => r.dashboard)),
    listBrandFields(tx, opts.brandId),
  ]);
  if (!brand || !found) return false;
  const sources = sourcedMetricsEnabled() ? await brandStarterSources(tx, brand.id) : undefined;
  // The save changes nothing when it conflicts (a conditional update), so the transaction goes on.
  const saved = await saveReport(tx, {
    brandId: brand.id,
    id: found.id,
    name: found.name,
    definition: dashboardStarter(
      brand.businessType,
      fields.map((f) => f.key),
      sources,
    ),
    loadedAt: opts.loadedAt ?? found.updatedAt,
    userId: opts.userId,
  }).catch((error: unknown) => {
    if (error instanceof ReportConflictError) return null;
    throw error;
  });
  if (!saved) return false;
  await publishReport(tx, {
    brandId: brand.id,
    id: found.id,
    loadedAt: saved.updatedAt,
    userId: opts.userId,
  });
  return true;
}
