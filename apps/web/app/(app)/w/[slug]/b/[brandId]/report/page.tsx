import { notFound, permanentRedirect } from "next/navigation";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Where the brand's monthly report page was. Saved reports are the reports now (ADR 0019: "The
 * monthly report becomes a starter"), so an old bookmark or link lands on the brand's list of them,
 * where Monthly report is a starter. The Reports page checks who may see it.
 */
export default async function OldReportPage({ params }: PageProps<"/w/[slug]/b/[brandId]/report">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  permanentRedirect(workspacePath(slug, `/b/${brandId}/reports`));
}
