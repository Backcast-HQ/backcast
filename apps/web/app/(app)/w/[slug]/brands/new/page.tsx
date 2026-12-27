import { Alert, Card } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../components/app-shell.tsx";
import { BrandForm } from "../../../../../../components/create-forms.tsx";
import { isClient } from "../../../../../../lib/clients.ts";
import { pickLocale } from "../../../../../../lib/locale.ts";
import {
  canAddBrands,
  CURRENCIES,
  currencyLabel,
  TIME_ZONES,
  timeZoneLabel,
} from "../../../../../../lib/tenancy-forms.ts";
import { requireWorkspace } from "../../../../../../lib/workspace.ts";
import { addBrandAction } from "../../../../create-actions.ts";
import { workspacePath } from "../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Add a brand" };

/** "Add a brand": its name, reporting time zone and reporting currency. Owners and admins. */
export default async function NewBrandPage({ params }: PageProps<"/w/[slug]/brands/new">) {
  const { slug } = await params;
  const ctx = await requireWorkspace(slug);
  // This page reads nothing, so it refuses a client itself (ADR 0060), as inWorkspace would.
  if (isClient(ctx.workspace.role)) notFound();
  const header = <PageHeader eyebrow={ctx.workspace.name} title="Add a brand" />;
  if (!canAddBrands(ctx.workspace.role)) {
    return (
      <>
        {header}
        <Alert tone="info" className="max-w-xl">
          Only the workspace&apos;s owners and admins can add brands.{" "}
          <Link href={workspacePath(ctx.workspace.slug)} className="font-semibold underline">
            Back to brands
          </Link>
        </Alert>
      </>
    );
  }
  const locale = pickLocale((await headers()).get("accept-language"));
  return (
    <>
      {header}
      <Card className="flex max-w-xl flex-col gap-5 p-5 sm:p-6">
        <p className="text-sm text-muted">
          A brand is a business you report on: your own company, one of its brands, or a client. Its
          time zone and currency are this workspace&apos;s choice: they don&apos;t come from any
          connected source.
        </p>
        <BrandForm
          action={addBrandAction.bind(null, ctx.workspace.slug)}
          timeZones={TIME_ZONES.map((z) => ({ value: z, label: timeZoneLabel(z) }))}
          currencies={CURRENCIES.map((c) => ({ value: c, label: currencyLabel(c, locale) }))}
        />
      </Card>
    </>
  );
}
