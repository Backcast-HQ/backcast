import { getBrand } from "@backcast/db";
import { Card, CardTitle } from "@backcast/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { BrandSettingsForm } from "../../../../../../../components/brand-settings-form.tsx";
import { BUSINESS_TYPE_COPY } from "../../../../../../../lib/business-types.ts";
import { canAddBrands, timeZoneLabel } from "../../../../../../../lib/tenancy-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { saveBrandSettings } from "./actions.ts";

export const metadata: Metadata = { title: "Brand settings" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A brand's settings: owners and admins change its name and kind of business; members read. */
export default async function BrandSettingsPage({
  params,
}: PageProps<"/w/[slug]/b/[brandId]/settings">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const ctx = await requireWorkspace(slug);
  const brand = await inWorkspace(ctx, (tx) => getBrand(tx, brandId));
  if (!brand) notFound();
  const editable = canAddBrands(ctx.workspace.role);
  return (
    <>
      <PageHeader eyebrow={brand.name} title="Settings" />
      <Card className="flex max-w-xl flex-col gap-5 p-5 sm:p-6">
        {editable ? (
          <BrandSettingsForm
            action={saveBrandSettings.bind(null, ctx.workspace.slug, brand.id)}
            name={brand.name}
            businessType={brand.businessType}
          />
        ) : (
          <dl className="flex flex-col gap-3 text-sm">
            <div>
              <dt className="text-muted">Brand name</dt>
              <dd>{brand.name}</dd>
            </div>
            <div>
              <dt className="text-muted">Kind of business</dt>
              <dd>{BUSINESS_TYPE_COPY[brand.businessType].label}</dd>
            </div>
          </dl>
        )}
      </Card>
      <Card className="flex max-w-xl flex-col gap-3 p-5 sm:p-6">
        <CardTitle>Reporting</CardTitle>
        <dl className="flex flex-col gap-3 text-sm">
          <div>
            <dt className="text-muted">Time zone</dt>
            <dd>{timeZoneLabel(brand.reportingTimeZone)}</dd>
          </div>
          <div>
            <dt className="text-muted">Currency</dt>
            <dd>{brand.reportingCurrency}</dd>
          </div>
        </dl>
        <p className="text-xs text-muted">
          Set when the brand was added. Changing them would recount every day already reported, so
          it isn&apos;t offered yet.
        </p>
        {editable ? null : (
          <p className="text-xs text-muted">Only owners and admins can change a brand.</p>
        )}
      </Card>
    </>
  );
}
