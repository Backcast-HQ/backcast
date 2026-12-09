import { listClients } from "@backcast/db";
import { Button } from "@backcast/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "../../../../components/app-shell.tsx";
import { EmptyState } from "../../../../components/empty-state.tsx";
import { LinkList, LinkListItem } from "../../../../components/list.tsx";
import { canAddClients } from "../../../../lib/tenancy-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../lib/workspace.ts";

export const metadata: Metadata = { title: "Clients" };

/** The workspace's clients: name, reporting currency and time zone. */
export default async function ClientsPage({ params }: PageProps<"/w/[slug]">) {
  const { slug } = await params;
  const ctx = await requireWorkspace(slug);
  const clients = await inWorkspace(ctx, (tx) => listClients(tx));
  const addClient = canAddClients(ctx.workspace.role) ? (
    <Button asChild size="sm" variant={clients.length > 0 ? "secondary" : "primary"}>
      <Link href={`/w/${ctx.workspace.slug}/clients/new`}>Add a client</Link>
    </Button>
  ) : null;
  return (
    <>
      <PageHeader
        eyebrow={ctx.workspace.name}
        title="Clients"
        actions={clients.length > 0 ? addClient : null}
      />
      {clients.length > 0 ? (
        <LinkList label="Clients">
          {clients.map((c) => (
            <LinkListItem
              key={c.id}
              href={`/w/${ctx.workspace.slug}/c/${c.id}`}
              name={c.name}
              detail={`${c.reportingCurrency} · ${c.reportingTimeZone.replaceAll("_", " ")}`}
            />
          ))}
        </LinkList>
      ) : (
        <EmptyState title="No clients yet" action={addClient}>
          Clients in this workspace will show here, with their reporting currency and time zone.
        </EmptyState>
      )}
    </>
  );
}
