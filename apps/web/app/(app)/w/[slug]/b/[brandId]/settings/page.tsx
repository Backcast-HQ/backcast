import { getBrand } from "@backcast/db";
import { Card, CardTitle } from "@backcast/ui";
import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { BrandSettingsForm } from "../../../../../../../components/brand-settings-form.tsx";
import { BrandLogoImage } from "../../../../../../../components/brand-logo.tsx";
import { BrandLogoForm } from "../../../../../../../components/brand-logo-form.tsx";
import { BrandThemeForm } from "../../../../../../../components/brand-theme-form.tsx";
import { accentName, logoUrl } from "../../../../../../../lib/brand-theme.ts";
import { canAddBrands } from "../../../../../../../lib/tenancy-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { removeLogo, saveBrandLogo, saveBrandSettings, saveBrandTheme } from "./actions.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Brand settings" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * How a brand looks: owners and admins change its name, theme and logo; members read. What it
 * counts (its online sales and leads, and where each comes from) is on its Conversions page.
 */
export default async function BrandSettingsPage({
  params,
}: PageProps<"/w/[slug]/b/[brandId]/settings">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const ctx = await requireWorkspace(slug);
  const brand = await inWorkspace(ctx, (tx) => getBrand(tx, brandId));
  if (!brand) notFound();
  const editable = canAddBrands(ctx.workspace.role);
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}`);
  const logo = logoUrl(base, brand.logo);
  return (
    <>
      <PageHeader eyebrow={brand.name} title="Settings" />
      <p className="max-w-xl text-sm text-text-2">
        How the brand looks across Backcast. What it counts, online sales and leads, is on the{" "}
        <Link href={`${base}/conversions`} className="text-action underline underline-offset-2">
          Conversions
        </Link>{" "}
        page.
      </p>
      <Card className="flex max-w-xl flex-col gap-5 p-5 sm:p-6">
        {editable ? (
          <BrandSettingsForm
            action={saveBrandSettings.bind(null, ctx.workspace.slug, brand.id)}
            name={brand.name}
          />
        ) : (
          <dl className="flex flex-col gap-3 text-sm">
            <div>
              <dt className="text-muted">Brand name</dt>
              <dd>{brand.name}</dd>
            </div>
          </dl>
        )}
      </Card>
      <Card className="flex max-w-xl flex-col gap-4 p-5 sm:p-6">
        <CardTitle>Theme</CardTitle>
        {editable ? (
          <BrandThemeForm
            action={saveBrandTheme.bind(null, ctx.workspace.slug, brand.id)}
            accent={brand.accentColor}
          />
        ) : (
          <dl className="flex flex-col gap-3 text-sm">
            <div>
              <dt className="text-muted">Accent color</dt>
              <dd className="flex items-center gap-2">
                <span
                  aria-hidden
                  className="size-4 rounded-full border border-border-strong bg-action"
                />
                {accentName(brand.accentColor)}
              </dd>
            </div>
          </dl>
        )}
      </Card>
      <Card className="flex max-w-xl flex-col gap-4 p-5 sm:p-6">
        <CardTitle>Logo</CardTitle>
        {editable ? (
          <BrandLogoForm
            save={saveBrandLogo.bind(null, ctx.workspace.slug, brand.id)}
            remove={removeLogo.bind(null, ctx.workspace.slug, brand.id)}
            logo={logo}
            background={brand.logoBackground}
          />
        ) : logo ? (
          <BrandLogoImage
            src={logo}
            background={brand.logoBackground}
            height={56}
            alt="The brand's logo"
          />
        ) : (
          <p className="text-sm text-muted">No logo yet: the brand shows its initials.</p>
        )}
      </Card>
      {editable ? null : (
        <p className="text-xs text-muted">Only owners and admins can change a brand.</p>
      )}
    </>
  );
}
