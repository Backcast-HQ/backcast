// Opening a share link (ADR 0020): the token is checked as backcast_system, then the view is read
// inside the link's workspace, as the app role under RLS, through the semantic layer. The scope is
// the link's row and nothing else: its workspace, its brand and its view's saved controls. The
// reader is always `shared` (ADR 0011), so an internal target never comes back through a link.
import {
  getBrand,
  recordShareView,
  type BrandSummary,
  type Connection,
  type SystemDatabase,
} from "@backcast/db";
import { loadOverview, type OverviewData } from "./overview-data.ts";
import { todayIn, type CompareKey, type OverviewView, type RangeKey } from "./overview.ts";
import { loadReport, type ReportData } from "./report-data.ts";
import { lastCompleteMonth, recentMonths, type ReportView } from "./report.ts";
import { readerControls, readShareView, type SharedView } from "./share-views.ts";

/** What a link may read. Built only from the link's own row. */
export interface SharedScope {
  readonly workspaceId: string;
  readonly linkId: string;
  readonly brandId: string;
  readonly view: SharedView;
}

export type SharedData =
  | { kind: "brand_report"; brand: BrandSummary; view: ReportView; report: ReportData }
  | { kind: "brand_overview"; brand: BrandSummary; view: OverviewView; overview: OverviewData };

/** The shared page's URL parameters, as Next gives them. Only interactive controls are read. */
export type ReaderParams = Readonly<Record<string, string | string[] | undefined>>;

export interface SharedDeps {
  db: Pick<Connection, "tenant">;
  system: Pick<SystemDatabase, "shareLinkByToken">;
}

/**
 * The scope a token opens, or null for every link that doesn't: unknown, wrong, revoked, expired,
 * for an archived brand, or with controls that no longer parse. Never says which.
 */
export async function resolveShareLink(
  deps: Pick<SharedDeps, "system">,
  token: string,
  now: Date,
): Promise<SharedScope | null> {
  const found = await deps.system.shareLinkByToken(token, now);
  if (!found) return null;
  const view = readShareView(found.view);
  if (!view || view.brandId !== found.brandId) return null;
  return { workspaceId: found.workspaceId, linkId: found.linkId, brandId: found.brandId, view };
}

/**
 * Reads a link's view, with the reader's changes to its interactive controls (checked against the
 * view's control definitions, and a month only if it's one the team's page offers), and counts the
 * view, in one transaction in the link's workspace. Null when the brand has gone, or
 * the link's month hasn't finished yet.
 */
export async function loadSharedView(
  deps: Pick<SharedDeps, "db">,
  scope: SharedScope,
  now: Date,
  params: ReaderParams = {},
): Promise<SharedData | null> {
  return deps.db.tenant.withWorkspace(scope.workspaceId, async (tx) => {
    const brand = await getBrand(tx, scope.brandId);
    if (!brand) return null;
    let data: SharedData | null;
    const { view } = scope;
    const chosen = readerControls(view, params);
    if (view.kind === "brand_report") {
      const today = todayIn(brand.reportingTimeZone, now);
      const latest = lastCompleteMonth(today);
      const saved = view.controls.month === "latest" ? latest : view.controls.month;
      if (saved > latest) return null;
      const month =
        chosen.month && recentMonths(today).includes(chosen.month) ? chosen.month : saved;
      // Never internal: a link is a reader outside the team, whatever the team sees.
      const reportView: ReportView = { month, internal: false };
      const report = await loadReport(tx, scope.brandId, reportView, now);
      data = report && { kind: view.kind, brand, view: reportView, report };
    } else {
      const controls = {
        ...view.controls,
        ...(chosen.range ? { range: chosen.range as RangeKey } : {}),
        ...(chosen.compare ? { compare: chosen.compare as CompareKey } : {}),
      };
      const overview = await loadOverview(tx, scope.brandId, controls, now);
      data = overview && { kind: view.kind, brand, view: controls, overview };
    }
    if (data) await recordShareView(tx, scope.workspaceId, scope.linkId, now);
    return data;
  });
}

/** A token's view, read and counted, or null for every link that doesn't open. */
export async function openShareLink(
  deps: SharedDeps,
  token: string,
  now: Date,
  params: ReaderParams = {},
): Promise<{ scope: SharedScope; data: SharedData } | null> {
  const scope = await resolveShareLink(deps, token, now);
  if (!scope) return null;
  const data = await loadSharedView(deps, scope, now, params);
  return data && { scope, data };
}
