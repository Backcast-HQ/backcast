import { BrandTabs } from "../../../../../../components/brand-tabs.tsx";

/** Every page of one brand opens with its tabs. Each page checks the brand itself. */
export default async function BrandLayout({
  children,
  params,
}: LayoutProps<"/w/[slug]/b/[brandId]">) {
  const { slug, brandId } = await params;
  return (
    <>
      <BrandTabs base={`/w/${encodeURIComponent(slug)}/b/${encodeURIComponent(brandId)}`} />
      {children}
    </>
  );
}
