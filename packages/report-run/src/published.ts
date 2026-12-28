// `core.reports.run` (ADR 0059): a saved report's latest published version, run for a plugin as a
// share link's reader sees it. The app role, in the one workspace named, under RLS; shared targets
// only, whatever the caller asks. The web app and the worker both offer it.
import {
  getBrand,
  getPublishedReport,
  publishedReportBrand,
  type ScopedTx,
  type TenantDatabase,
} from "@backcast/db";
import type { PublishedReportRun, PublishedReportRunRequest } from "@backcast/plugin-api";
import {
  readControlValues,
  readDefinition,
  ReportRange,
  writeControlValues,
} from "@backcast/reporting";
import { brandDimensionNames } from "@backcast/semantic";
import { sql } from "drizzle-orm";
import { todayIn } from "./dates.ts";
import { runReportPages } from "./run.ts";
import { atMost } from "./turns.ts";
import { tabData } from "./values.ts";
import { comparedDays } from "./view.ts";

/** Reports this process runs for plugins at once: each holds a database connection while it runs. */
export const REPORTS_AT_ONCE = 2;
/** The longest one query of such a run may take. */
export const REPORT_STATEMENT_TIMEOUT_MS = 60_000;
const inTurn = atMost(REPORTS_AT_ONCE);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function runPublishedReport(
  tenant: Pick<TenantDatabase, "withWorkspace">,
  request: PublishedReportRunRequest,
  now: Date,
): Promise<PublishedReportRun> {
  const { workspaceId, reportId, tab } = request;
  if (typeof reportId !== "string" || !UUID.test(reportId)) {
    throw new RangeError("reportId must be a report's id");
  }
  const range = request.range === undefined ? undefined : ReportRange.safeParse(request.range);
  if (range && !range.success) {
    throw new RangeError(`range: ${range.error.issues[0]?.message ?? "not a range"}`);
  }
  const asked = { workspaceId, reportId, tab, range: range?.data };
  return inTurn(() =>
    tenant.withWorkspace(workspaceId, async (tx) => {
      await tx.execute(
        sql`select set_config('statement_timeout', ${String(REPORT_STATEMENT_TIMEOUT_MS)}, true)`,
      );
      return runIn(tx, asked, now);
    }),
  );
}

async function runIn(
  tx: ScopedTx,
  asked: {
    workspaceId: string;
    reportId: string;
    tab: string | undefined;
    range: ReportRange | undefined;
  },
  now: Date,
): Promise<PublishedReportRun> {
  const { reportId, tab, range } = asked;
  const brandId = await publishedReportBrand(tx, reportId);
  const brand = brandId ? await getBrand(tx, brandId) : null;
  const published = brand ? await getPublishedReport(tx, brand.id, reportId) : null;
  if (!brand || !published) {
    throw new RangeError("no published report in this workspace has that id");
  }
  const read = readDefinition(published.definition);
  if (!read.ok) throw new Error("this release can't read that report");
  const { definition } = read;
  if (tab !== undefined && !definition.tabs.some((t) => t.id === tab)) {
    throw new RangeError("the published report has no such tab");
  }
  // The range is a reader's pick for the report's own date control, read as a share page reads it.
  const dates = definition.controls.find((c) => c.type === "date_range");
  if (range !== undefined && !dates?.interactive) {
    throw new RangeError("this report's dates are locked");
  }
  const values = readControlValues(
    definition.controls,
    range !== undefined && dates ? JSON.stringify({ [dates.id]: range }) : undefined,
  );
  const { pages } = await runReportPages(tx, {
    brandId: brand.id,
    definition,
    tabId: tab,
    all: tab === undefined,
    values,
    today: todayIn(brand.reportingTimeZone, now),
    now,
    // As a link's reader: never internal, and not the caller's to choose (ADR 0011).
    reader: "shared",
  });
  const dimensions = await brandDimensionNames(tx, brand.id);
  const picks = writeControlValues(definition.controls, values);
  const [first] = pages;
  const compare = comparedDays(first);
  return {
    workspaceId: asked.workspaceId,
    reportId,
    name: published.name,
    version: published.version,
    brand: {
      id: brand.id,
      name: brand.name,
      currency: brand.reportingCurrency,
      timeZone: brand.reportingTimeZone,
    },
    asked: { ...(tab === undefined ? {} : { tab }), ...(range === undefined ? {} : { range }) },
    range: { ...first.resolved.range.days },
    ...(compare ? { compare } : {}),
    query: picks ? new URLSearchParams({ c: picks }).toString() : "",
    tabs: pages.map((p) => tabData(p, { currency: brand.reportingCurrency, dimensions })),
  };
}
