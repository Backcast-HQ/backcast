import { BrandTabs } from "../../../../../../components/brand-tabs.tsx";
import { reportBuilderEnabled } from "../../../../../../lib/report-builder.ts";
import { workspacePath } from "../../../../../../lib/workspace-hosts.ts";

/** Every page of one brand opens with its tabs. Each page checks the brand itself. */
export default async function BrandLayout({
  children,
  params,
}: LayoutProps<"/w/[slug]/b/[brandId]">) {
  const { slug, brandId } = await params;
  return (
    <>
      <BrandTabs
        base={workspacePath(encodeURIComponent(slug), `/b/${encodeURIComponent(brandId)}`)}
        reports={reportBuilderEnabled()}
      />
      {children}
    </>
  );
}
