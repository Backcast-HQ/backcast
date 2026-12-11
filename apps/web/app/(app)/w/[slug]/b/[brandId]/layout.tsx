import { getBrand } from "@backcast/db";
import { BrandTheme } from "../../../../../../components/brand-theme.tsx";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Every page of a brand wears its theme (ADR 0029), the menu included, while it's open; the
 * workspace's own pages stay Contour. The style element leaves with the brand's pages.
 */
export default async function BrandLayout({
  children,
  params,
}: LayoutProps<"/w/[slug]/b/[brandId]">) {
  const { slug, brandId } = await params;
  const accent = UUID.test(brandId)
    ? await inWorkspace(await requireWorkspace(slug), async (tx) => {
        const brand = await getBrand(tx, brandId);
        return brand?.accentColor ?? null;
      })
    : null;
  return (
    <>
      <BrandTheme accent={accent} />
      {children}
    </>
  );
}
