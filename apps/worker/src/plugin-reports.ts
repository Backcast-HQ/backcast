// What a plugin may do with reports in the worker (CoreServices.reports, ADR 0019 and 0059): the
// same as in the web app, since a schedule runs here.
import {
  publishedReports,
  templateReportServices,
  type AuditContext,
  type TenantDatabase,
} from "@backcast/db";
import type { CoreServices } from "@backcast/plugin-api";
import { runPublishedReport } from "@backcast/report-run";
import { summarizeReport, type SummaryDeps } from "@backcast/report-run/summary";

export function workerReports(
  tenant: TenantDatabase,
  pluginName: string,
  audit: (workspaceId: string) => Promise<AuditContext | null>,
): CoreServices["reports"] {
  return {
    ...templateReportServices(tenant, pluginName, audit),
    published: (workspaceId, brandId) => publishedReports(tenant, workspaceId, brandId),
    run: (request) => runPublishedReport(tenant, request, new Date()),
  };
}

/** A checked draft of a report's summary (CoreServices.ai), with the workspace's own model. */
export function workerAi(
  deps: Omit<SummaryDeps, "now" | "operating">,
  pluginName: string,
): NonNullable<CoreServices["ai"]> {
  // No session as a member ever runs here, so there's none to refuse.
  return {
    summarize: (request) =>
      summarizeReport({ ...deps, now: () => new Date() }, pluginName, request),
  };
}
