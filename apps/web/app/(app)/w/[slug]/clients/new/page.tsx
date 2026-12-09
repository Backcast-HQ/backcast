import { Alert, Card } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { PageHeader } from "../../../../../../components/app-shell.tsx";
import { ClientForm } from "../../../../../../components/create-forms.tsx";
import { pickLocale } from "../../../../../../lib/locale.ts";
import {
  canAddClients,
  CURRENCIES,
  currencyLabel,
  TIME_ZONES,
  timeZoneLabel,
} from "../../../../../../lib/tenancy-forms.ts";
import { requireWorkspace } from "../../../../../../lib/workspace.ts";
import { addClientAction } from "../../../../create-actions.ts";

export const metadata: Metadata = { title: "Add a client" };

/** "Add a client": its name, reporting time zone and reporting currency. Owners and admins. */
export default async function NewClientPage({ params }: PageProps<"/w/[slug]/clients/new">) {
  const { slug } = await params;
  const ctx = await requireWorkspace(slug);
  const header = <PageHeader eyebrow={ctx.workspace.name} title="Add a client" />;
  if (!canAddClients(ctx.workspace.role)) {
    return (
      <>
        {header}
        <Alert tone="info" className="max-w-xl">
          Only the workspace&apos;s owners and admins can add clients.{" "}
          <Link href={`/w/${ctx.workspace.slug}`} className="font-semibold underline">
            Back to clients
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
          A client is one brand you report on. Its time zone and currency are this workspace&apos;s
          choice: they don&apos;t come from any connected source.
        </p>
        <ClientForm
          action={addClientAction.bind(null, ctx.workspace.slug)}
          timeZones={TIME_ZONES.map((z) => ({ value: z, label: timeZoneLabel(z) }))}
          currencies={CURRENCIES.map((c) => ({ value: c, label: currencyLabel(c, locale) }))}
        />
      </Card>
    </>
  );
}
