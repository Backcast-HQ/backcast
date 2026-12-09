import { getBrand, getLeadEvents } from "@backcast/db";
import { listKeyEvents } from "@backcast/semantic";
import { Button, Card, CardTitle } from "@backcast/ui";
import Link from "next/link";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { BrandSettingsForm } from "../../../../../../../components/brand-settings-form.tsx";
import { LeadEventsForm } from "../../../../../../../components/lead-events-form.tsx";
import { hasLeads, hasSales } from "../../../../../../../lib/business-types.ts";
import { appNow } from "../../../../../../../lib/clock.ts";
import { pickLocale } from "../../../../../../../lib/locale.ts";
import { canAddBrands, timeZoneLabel } from "../../../../../../../lib/tenancy-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { changeBrandPart, saveBrandSettings, saveLeadEvents } from "./actions.ts";

export const metadata: Metadata = { title: "Brand settings" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A brand's settings: owners and admins change its name, and add or remove its sales and its leads;
 * members read. A brand isn't assumed to have both: the half it lacks is one button to add it.
 */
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
  const sales = hasSales(brand.businessType);
  const leads = hasLeads(brand.businessType);
  const part = (name: "sales" | "leads", on: boolean) =>
    changeBrandPart.bind(null, ctx.workspace.slug, brand.id, name, on);
  const base = `/w/${ctx.workspace.slug}/b/${brand.id}`;
  return (
    <>
      <PageHeader eyebrow={brand.name} title="Settings" />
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
      {sales ? (
        <Card className="flex max-w-xl flex-col gap-3 p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <CardTitle>Online sales</CardTitle>
            {editable && leads ? (
              <form action={part("sales", false)}>
                <Button type="submit" variant="ghost" className="h-10">
                  Remove online sales
                </Button>
              </form>
            ) : null}
          </div>
          <p className="text-sm text-text-2">
            Revenue, orders and average order value come from the brand&apos;s Shopify store.
            Connect it on the{" "}
            <Link href={`${base}/connections`} className="text-action underline underline-offset-2">
              Connections
            </Link>{" "}
            tab.
          </p>
        </Card>
      ) : (
        <AddPart
          editable={editable}
          action={part("sales", true)}
          label="Add online sales"
          help="For a brand that also sells online: revenue and orders join its Overview and reports."
        />
      )}
      {leads ? (
        <Card className="flex max-w-xl flex-col gap-4 p-5 sm:p-6">
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-3">
              <CardTitle>Leads</CardTitle>
              {editable && sales ? (
                <form action={part("leads", false)}>
                  <Button type="submit" variant="ghost" className="h-10">
                    Remove leads
                  </Button>
                </form>
              ) : null}
            </div>
            <p className="text-sm text-text-2">
              Which Google Analytics key events count as a lead, such as a quote form or a call.
              Only these count toward leads and cost per lead.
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
      ) : (
        <AddPart
          editable={editable}
          action={part("leads", true)}
          label="Add leads"
          help="For a brand that also wins customers through form fills, calls or enquiries: leads and cost per lead join its Overview and reports."
        />
      )}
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

/** The half of a brand it doesn't have yet: one button to add it, for owners and admins. */
function AddPart({
  editable,
  action,
  label,
  help,
}: {
  editable: boolean;
  action: () => Promise<void>;
  label: string;
  help: string;
}) {
  if (!editable) return null;
  return (
    <form
      action={action}
      className="flex max-w-xl flex-col gap-2 rounded-lg border border-dashed border-border-strong p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
    >
      <p className="text-sm text-text-2">{help}</p>
      <Button type="submit" variant="secondary" className="h-10 shrink-0">
        {label}
      </Button>
    </form>
  );
}
