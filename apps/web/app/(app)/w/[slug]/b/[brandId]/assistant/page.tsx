import { notFound, redirect } from "next/navigation";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The assistant was a page; it's now a launcher on every brand page (ADR 0024, amended). An old
 * link lands on the brand's Overview with the launcher open: on the conversation it named
 * (`?c=`), or on a new one.
 */
export default async function AssistantPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/assistant">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const c = (await searchParams).c;
  const open = typeof c === "string" && UUID.test(c) ? c : "new";
  redirect(workspacePath(slug, `/b/${brandId}?assistant=${open}`));
}
