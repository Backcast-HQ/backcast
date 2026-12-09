import { getBrand, getLeadEvents } from "@backcast/db";
import { listKeyEvents } from "@backcast/semantic";
import { Card, CardTitle } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { BrandSettingsForm } from "../../../../../../../components/brand-settings-form.tsx";
import { LeadEventsForm } from "../../../../../../../components/lead-events-form.tsx";
import { BUSINESS_TYPE_COPY } from "../../../../../../../lib/business-types.ts";
import { appNow } from "../../../../../../../lib/clock.ts";
import { pickLocale } from "../../../../../../../lib/locale.ts";
import { canAddBrands, timeZoneLabel } from "../../../../../../../lib/tenancy-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { saveBrandSettings, saveLeadEvents } from "./actions.ts";

export const metadata: Metadata = { title: "Brand settings" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A brand's settings: owners and admins change its name and kind of business; members read. */
export default async function BrandSettingsPage({
  params,
}: PageProps<"/w/[slug]/b/[brandId]/settings">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const ctx = await requireWorkspace(slug);
  const found = await inWorkspace(ctx, async (tx) => {
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    const chosen = (await getLeadEvents(tx, brandId)) ?? [];
    const seen = await listKeyEvents(tx, brandId, { now: appNow() });
    return { brand, chosen, seen };
  });
  if (!found) notFound();
  const { brand, chosen, seen } = found;
  const locale = pickLocale((await headers()).get("accept-language"));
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
      <Card className="flex max-w-xl flex-col gap-4 p-5 sm:p-6">
        <div className="flex flex-col gap-1">
          <CardTitle>Leads</CardTitle>
          <p className="text-sm text-text-2">
            Which Google Analytics key events count as a lead, such as a quote form or a call. Only
            these count toward leads and cost per lead.
          </p>
        </div>
        {editable ? (
          <LeadEventsForm
            action={saveLeadEvents.bind(null, ctx.workspace.slug, brand.id)}
            seen={seen}
            chosen={chosen}
            locale={locale}
          />
        ) : chosen.length > 0 ? (
          <ul className="flex flex-col gap-1 font-mono text-sm">
            {chosen.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">None chosen yet, so leads has no source.</p>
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
