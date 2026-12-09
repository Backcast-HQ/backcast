import { getClient } from "@backcast/db";
import { listEngagements, type EngagementSummary } from "@backcast/goals";
import { Card, CardTitle } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { EmptyState } from "../../../../../../../components/empty-state.tsx";
import { EngagementForm } from "../../../../../../../components/engagement-form.tsx";
import { LinkList, LinkListItem } from "../../../../../../../components/list.tsx";
import { canManageGoals, effortCount, formatSpan } from "../../../../../../../lib/goals.ts";
import { pickLocale } from "../../../../../../../lib/locale.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";

export const metadata: Metadata = { title: "Engagements" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One client's engagements: each piece of work with its dates and how many active efforts are in
 * it. Owners and admins add new ones here; each opens to its own page.
 */
export default async function EngagementsPage({
  params,
}: PageProps<"/w/[slug]/c/[clientId]/engagements">) {
  const { slug, clientId } = await params;
  if (!UUID.test(clientId)) notFound();
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const data = await inWorkspace(ctx, async (tx, role) => {
    const client = await getClient(tx, clientId);
    if (!client) return null;
    return { client, role, engagements: await listEngagements(tx, clientId) };
  });
  if (!data) notFound();
  const { client, engagements } = data;
  const editable = canManageGoals(data.role);
  const base = `/w/${ctx.workspace.slug}/c/${client.id}`;
  const active = engagements.filter((e) => e.status === "active");
  const archived = engagements.filter((e) => e.status === "archived");
  const list = (label: string, items: EngagementSummary[]) => (
    <LinkList label={label}>
      {items.map((e) => (
        <LinkListItem
          key={e.id}
          href={`${base}/engagements/${e.id}`}
          name={e.name}
          detail={`${formatSpan(e.startsOn, e.endsOn, locale)} · ${effortCount(e.efforts)}`}
        />
      ))}
    </LinkList>
  );

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={base} className="underline-offset-2 hover:underline">
            {client.name}
          </Link>
        }
        title="Engagements"
      />
      <p className="max-w-prose text-sm text-text-2">
        An engagement is a piece of work for this client, such as a launch or a season. Group
        efforts into it, and set targets on it.
      </p>
      {editable ? (
        <Card className="flex flex-col gap-3">
          <CardTitle>New engagement</CardTitle>
          <EngagementForm slug={ctx.workspace.slug} clientId={client.id} />
        </Card>
      ) : null}
      {active.length > 0 ? (
        list("Engagements", active)
      ) : (
        <EmptyState title={archived.length > 0 ? "No active engagements" : "No engagements yet"}>
          Engagements you add show here, with their dates and how many efforts are in them.
        </EmptyState>
      )}
      {archived.length > 0 ? (
        <section className="flex flex-col gap-3" aria-labelledby="archived-heading">
          <h2 id="archived-heading" className="text-sm font-semibold text-text-2">
            Archived
          </h2>
          {list("Archived engagements", archived)}
        </section>
      ) : null}
    </>
  );
}
