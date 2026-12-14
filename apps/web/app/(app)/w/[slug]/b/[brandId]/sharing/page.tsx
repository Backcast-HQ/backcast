import { notFound, permanentRedirect } from "next/navigation";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The brand's old Sharing tab. Links are made and listed on each saved report's page now, and the
 * brand links made before are under Older brand links on the Reports page (ADR 0020), so an old
 * bookmark goes there.
 */
export default async function OldSharingPage({
  params,
}: PageProps<"/w/[slug]/b/[brandId]/sharing">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  permanentRedirect(workspacePath(slug, `/b/${brandId}/reports`));
}
