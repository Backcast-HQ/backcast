import { getBrand, getLeadEvents, listReports, type BusinessType } from "@backcast/db";
import { Alert, Button, Card, CardTitle } from "@backcast/ui";
import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { BrandSettingsForm } from "../../../../../../../components/brand-settings-form.tsx";
import { BrandLogoImage } from "../../../../../../../components/brand-logo.tsx";
import { BrandLogoForm } from "../../../../../../../components/brand-logo-form.tsx";
import { BrandThemeForm } from "../../../../../../../components/brand-theme-form.tsx";
import { accentName, logoUrl } from "../../../../../../../lib/brand-theme.ts";
import { hasLeads, hasSales } from "../../../../../../../lib/business-types.ts";
import { canAddBrands, timeZoneLabel } from "../../../../../../../lib/tenancy-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { readOnly } from "../../../../../../../lib/workspace-access.ts";
import {
  changeBrandPart,
  removeLogo,
  resetDashboardToType,
  saveBrandLogo,
  saveBrandSettings,
  saveBrandTheme,
} from "./actions.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Brand settings" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A brand's settings: owners and admins change its name and theme, and add or remove its sales and leads;
 * members read. A brand isn't assumed to have both: the half it lacks is one button to add it.
 */
export default async function BrandSettingsPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/settings">) {
  const { slug, brandId } = await params;
  // After a change of type: "reset" when the Dashboard followed it, "ask" when it was edited, and
  // "changed" when a reset was refused because the Dashboard was saved after the choice was shown.
  const dashboard = (await searchParams).dashboard;
  if (!UUID.test(brandId)) notFound();
  const ctx = await requireWorkspace(slug);
  const found = await inWorkspace(ctx, async (tx) => {
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    const chosen = (await getLeadEvents(tx, brandId)) ?? [];
    const asking = dashboard === "ask" || dashboard === "changed";
    const shown = asking ? (await listReports(tx, brandId)).find((r) => r.dashboard) : undefined;
    return { brand, chosen, shown };
  });
  if (!found) notFound();
  const { brand, chosen, shown } = found;
  const editable = canAddBrands(ctx.workspace.role);
  // A read-only workspace can't save, so it isn't offered a reset.
  const canReset = editable && (await readOnly(ctx.workspace)) === null;
  const sales = hasSales(brand.businessType);
  const leads = hasLeads(brand.businessType);
  const part = (name: "sales" | "leads", on: boolean) =>
    changeBrandPart.bind(null, ctx.workspace.slug, brand.id, name, on);
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}`);
  const logo = logoUrl(base, brand.logo);
  return (
    <>
      <PageHeader eyebrow={brand.name} title="Settings" />
      {shown && canReset ? (
        <DashboardChoice
          kind={STARTER_FOR[brand.businessType]}
          changed={dashboard === "changed"}
          reset={resetDashboardToType.bind(
            null,
            ctx.workspace.slug,
            brand.id,
            shown.updatedAt.toISOString(),
          )}
          keepHref={`${base}/settings`}
        />
      ) : null}
      {dashboard === "reset" ? (
        <Alert tone="info" role="status" className="max-w-xl">
          The Dashboard is now the starter for {STARTER_FOR[brand.businessType]}, and the Overview
          shows it.
        </Alert>
      ) : null}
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
              {chosen.length > 0
                ? `Leads count ${chosen.length === 1 ? "1 Google Analytics key event" : `${chosen.length} Google Analytics key events`}.`
                : "No key events chosen yet, so leads has no source."}{" "}
              Choose them under Lead events on the{" "}
              <Link
                href={`${base}/fields#lead-events`}
                className="text-action underline underline-offset-2"
              >
                Fields
              </Link>{" "}
              tab.
            </p>
          </div>
        </Card>
      ) : (
        <AddPart
          editable={editable}
          action={part("leads", true)}
          label="Add leads"
          help="For a brand that also wins customers through form fills, calls or inquiries: leads and cost per lead join its Overview and reports."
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

/** What each type's Dashboard starter is for, in a sentence. */
const STARTER_FOR: Record<BusinessType, string> = {
  online_store: "an online store",
  lead_generation: "lead generation",
  both: "online sales and leads",
};

/**
 * After a change of type, for a Dashboard someone edited: keep it, or reset it to the new type's
 * starter. Resetting replaces what it shows and publishes at once; what it showed stays in History.
 */
function DashboardChoice({
  kind,
  changed,
  reset,
  keepHref,
}: {
  kind: string;
  changed: boolean;
  reset: () => Promise<void>;
  keepHref: string;
}) {
  return (
    <section
      aria-labelledby="dashboard-choice"
      className="flex max-w-xl flex-col gap-3 rounded-lg border border-border-strong bg-surface p-5 sm:p-6"
    >
      <h2 id="dashboard-choice" className="text-base font-semibold">
        Reset the Dashboard for {kind}?
      </h2>
      {changed ? (
        <Alert tone="warning" role="alert">
          Nothing was reset: the Dashboard was saved after this choice was shown. Choose again for
          the Dashboard as it is now.
        </Alert>
      ) : null}
      <p className="text-sm text-text-2">
        This brand&apos;s Dashboard was edited, so it still shows what it did before. Resetting it
        to the starter for {kind} replaces its modules, tabs and controls with the starter&apos;s
        and publishes it, so the Overview shows it at once. Your edits aren&apos;t deleted: the
        Dashboard you have now stays in its History, where you can restore it.
      </p>
      <div className="flex flex-wrap gap-2">
        <form action={reset}>
          <Button type="submit">Reset to the starter</Button>
        </form>
        <Button variant="secondary" asChild>
          <Link href={keepHref}>Keep my Dashboard</Link>
        </Button>
      </div>
    </section>
  );
}
