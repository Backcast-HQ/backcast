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
