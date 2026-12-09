import { getClient } from "@backcast/db";
import {
  listEfforts,
  listEngagements,
  listTargets,
  listTargetVersions,
  type TargetVersion,
} from "@backcast/goals";
import { Badge, Card, CardTitle } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../../components/app-shell.tsx";
import { EmptyState } from "../../../../../../../../components/empty-state.tsx";
import { EngagementForm } from "../../../../../../../../components/engagement-form.tsx";
import { EngagementStatusButton } from "../../../../../../../../components/engagement-status-button.tsx";
import { TargetsCard } from "../../../../../../../../components/targets-card.tsx";
import { appNow } from "../../../../../../../../lib/clock.ts";
import {
  campaignCount,
  canManageGoals,
  CHANNEL_LABELS,
  effortCount,
  formatSpan,
} from "../../../../../../../../lib/goals.ts";
import { pickLocale } from "../../../../../../../../lib/locale.ts";
import { todayIn } from "../../../../../../../../lib/overview.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../lib/workspace.ts";

export const metadata: Metadata = { title: "Engagement" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMIT = 500;

/**
 * One engagement: its dates and its active efforts. Owners and admins rename it, set its dates and
 * archive it here. Efforts are assigned on the Efforts page; names are platform data, text only.
 */
export default async function EngagementPage({
  params,
}: PageProps<"/w/[slug]/c/[clientId]/engagements/[engagementId]">) {
  const { slug, clientId, engagementId } = await params;
  if (!UUID.test(clientId) || !UUID.test(engagementId)) notFound();
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const data = await inWorkspace(ctx, async (tx, role) => {
    const client = await getClient(tx, clientId);
    if (!client) return null;
    const engagement = (await listEngagements(tx, clientId)).find((e) => e.id === engagementId);
    if (!engagement) return null;
    const efforts = await listEfforts(tx, clientId, {
      engagementId,
      status: "active",
      limit: LIMIT + 1,
    });
    const today = todayIn(client.reportingTimeZone, appNow());
    const targets = await listTargets(tx, clientId, {
      reader: "internal",
      day: today,
      engagementId,
    });
    const history = new Map<string, TargetVersion[]>();
    for (const t of targets)
      history.set(t.id, await listTargetVersions(tx, clientId, t.id, { reader: "internal" }));
    return { client, role, engagement, efforts, today, targets, history };
  });
  if (!data) notFound();
  const { client, engagement } = data;
  const editable = canManageGoals(data.role);
  const efforts = data.efforts.slice(0, LIMIT);
  const base = `/w/${ctx.workspace.slug}/c/${client.id}`;
  const archived = engagement.status === "archived";

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={`${base}/engagements`} className="underline-offset-2 hover:underline">
            Engagements
          </Link>
        }
        title={<span className="break-words">{engagement.name}</span>}
      />
      <p className="flex flex-wrap items-center gap-2 text-sm text-text-2">
        {archived ? <Badge>Archived</Badge> : null}
        <span>{formatSpan(engagement.startsOn, engagement.endsOn, locale)}</span>
        <span aria-hidden="true">·</span>
        <span>{effortCount(engagement.efforts)}</span>
      </p>
      {editable ? (
        <details className="rounded-lg border border-border bg-surface p-4 sm:p-5">
          <summary className="cursor-pointer text-sm font-semibold">Edit engagement</summary>
          <div className="flex flex-col gap-4 pt-4">
            <EngagementForm
              slug={ctx.workspace.slug}
              clientId={client.id}
              engagement={engagement}
            />
            <div className="flex flex-col gap-2 border-t border-sunken pt-4">
              <p className="text-xs text-muted">
                {archived
                  ? "Restoring it lists it with the client's engagements again."
                  : "Archiving it keeps its efforts and targets, and moves it under Archived."}
              </p>
              <EngagementStatusButton
                slug={ctx.workspace.slug}
                clientId={client.id}
                engagementId={engagement.id}
                archived={archived}
              />
            </div>
          </div>
        </details>
      ) : null}
      <TargetsCard
        slug={ctx.workspace.slug}
        clientId={client.id}
        owner={{ engagementId: engagement.id }}
        targets={data.targets}
        history={data.history}
        editable={editable && !archived}
        today={data.today}
        currency={client.reportingCurrency}
        locale={locale}
      />
      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <CardTitle>Efforts</CardTitle>
          {editable && !archived ? (
            <span className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <Link
                href={`${base}/efforts?engagement=unassigned&assign=${engagement.id}`}
                className="text-action underline-offset-2 hover:underline"
              >
                Add efforts
              </Link>
              <Link
                href={`${base}/efforts?engagement=${engagement.id}`}
                className="text-action underline-offset-2 hover:underline"
              >
                Remove efforts
              </Link>
            </span>
          ) : (
            <Link
              href={`${base}/efforts?engagement=${engagement.id}`}
              className="text-sm text-action underline-offset-2 hover:underline"
            >
              See them on the Efforts page
            </Link>
          )}
        </div>
        {efforts.length === 0 ? (
          <EmptyState title="No efforts in it yet">
            {editable && !archived
              ? "Select Add efforts to pick some from the ones not in an engagement."
              : "No efforts have been assigned to this engagement."}
          </EmptyState>
        ) : (
          <ul aria-label="Efforts in this engagement" className="divide-y divide-sunken">
            {efforts.map((e) => (
              <li key={e.id} className="flex flex-col gap-0.5 py-2.5">
                <span className="text-sm font-medium break-words">{e.name}</span>
                <span className="text-xs text-muted">
                  {CHANNEL_LABELS[e.channel]} · {formatSpan(e.startsOn, e.endsOn, locale)} ·{" "}
                  {campaignCount(e.links)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {data.efforts.length > LIMIT ? (
          <p className="text-xs text-muted">The first {LIMIT} are shown.</p>
        ) : null}
      </Card>
    </>
  );
}
