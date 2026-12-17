import { getBrand, listTargetChanges } from "@backcast/db";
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
import {
  effortMetricChoices,
  loadTargetNames,
  loadTargetProgress,
  targetMetricChoices,
} from "../../../../../../../../lib/target-progress.ts";
import { appNow } from "../../../../../../../../lib/clock.ts";
import {
  campaignCount,
  canManageGoals,
  CHANNEL_LABELS,
  effortCount,
  formatSpan,
} from "../../../../../../../../lib/goals.ts";
import { pickLocale } from "../../../../../../../../lib/locale.ts";
import { dayText } from "../../../../../../../../lib/retention.ts";
import { describeTarget, targetChangeText } from "../../../../../../../../lib/targets.ts";
import {
  lastPeriodText,
  loadTargetDraft,
  targetDraftValues,
} from "../../../../../../../../lib/target-drafts.ts";
import { todayIn } from "../../../../../../../../lib/overview.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Engagement" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMIT = 500;

/**
 * One engagement: its dates and its active efforts. Owners and admins rename it, set its dates and
 * archive it here. Efforts are assigned on the Efforts page; names are platform data, text only.
 */
export default async function EngagementPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/engagements/[engagementId]">) {
  const { slug, brandId, engagementId } = await params;
  // An AI draft of a target to review (ADR 0037), from the assistant's card.
  const asked = (await searchParams).draft;
  const draftId = typeof asked === "string" && UUID.test(asked) ? asked.toLowerCase() : null;
  if (!UUID.test(brandId) || !UUID.test(engagementId)) notFound();
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const data = await inWorkspace(ctx, async (tx, role) => {
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    const engagement = (await listEngagements(tx, brandId)).find((e) => e.id === engagementId);
    if (!engagement) return null;
    const efforts = await listEfforts(tx, brandId, {
      engagementId,
      status: "active",
      limit: LIMIT + 1,
    });
    const today = todayIn(brand.reportingTimeZone, appNow());
    const targets = await listTargets(tx, brandId, {
      reader: "internal",
      day: today,
      engagementId,
    });
    const history = new Map<string, TargetVersion[]>();
    for (const t of targets)
      history.set(t.id, await listTargetVersions(tx, brandId, t.id, { reader: "internal" }));
    const progress = await loadTargetProgress(tx, brandId, targets, () => engagement, history, {
      today,
      now: appNow(),
    });
    // Only someone who could accept it opens a draft: an owner or admin, as Add target asks.
    const opened =
      draftId && canManageGoals(role)
        ? await loadTargetDraft(tx, ctx.user.id, brandId, draftId)
        : undefined;
    const draft =
      opened && opened !== "gone" && opened.draft.engagement_id === engagementId
        ? opened
        : undefined;
    const draftGone = opened !== undefined && draft === undefined;
    const names = await loadTargetNames(tx, brandId, [
      ...targets.map((t) => t.metricKey),
      ...(draft ? [draft.draft.metric_key] : []),
    ]);
    // What the drafted metric did over its last complete period, measured as a target would be.
    const lastPeriod = draft
      ? await lastPeriodText(
          draft.draft,
          today,
          async (t, versions, asOf) =>
            (
              await loadTargetProgress(
                tx,
                brandId,
                [t],
                () => ({ startsOn: null, endsOn: null }),
                new Map([[t.id, versions]]),
                { today, now: appNow(), asOf },
              )
            ).get(t.id),
          brand.reportingCurrency,
          locale,
          names,
        )
      : null;
    const metrics = await targetMetricChoices(tx, brandId);
    const effortMetrics = await effortMetricChoices(tx, brandId);
    // Who changed what each target reads (ADR 0042): Backcast's move to sources, or a member.
    const logs = await listTargetChanges(
      tx,
      brandId,
      targets.map((t) => t.id),
    );
    const changes = new Map(
      [...logs].map(([id, entries]) => [
        id,
        entries.map((e) => ({
          text: targetChangeText(e, locale, names),
          at: e.changedAt.toISOString(),
          when: dayText(e.changedAt.toISOString().slice(0, 10), locale),
        })),
      ]),
    );
    return {
      brand,
      role,
      engagement,
      efforts,
      today,
      targets,
      history,
      progress,
      names,
      metrics,
      effortMetrics,
      changes,
      draft,
      draftGone,
      lastPeriod,
    };
  });
  if (!data) notFound();
  const { brand, engagement } = data;
  const editable = canManageGoals(data.role);
  const efforts = data.efforts.slice(0, LIMIT);
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}`);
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
            <EngagementForm slug={ctx.workspace.slug} brandId={brand.id} engagement={engagement} />
            <div className="flex flex-col gap-2 border-t border-sunken pt-4">
              <p className="text-xs text-muted">
                {archived
                  ? "Restoring it lists it with the brand's engagements again."
                  : "Archiving it keeps its efforts and targets, and moves it under Archived."}
              </p>
              <EngagementStatusButton
                slug={ctx.workspace.slug}
                brandId={brand.id}
                engagementId={engagement.id}
                archived={archived}
              />
            </div>
          </div>
        </details>
      ) : null}
      <TargetsCard
        slug={ctx.workspace.slug}
        brandId={brand.id}
        owner={{ engagementId: engagement.id }}
        targets={data.targets}
        history={data.history}
        progress={data.progress}
        editable={editable && !archived}
        today={data.today}
        currency={brand.reportingCurrency}
        names={data.names}
        metrics={data.metrics}
        effortMetrics={data.effortMetrics}
        changes={data.changes}
        locale={locale}
        {...(data.draft && editable && !archived
          ? {
              draft: {
                id: data.draft.id,
                by: data.draft.by,
                title: describeTarget(
                  {
                    metricKey: data.draft.draft.metric_key,
                    rule: data.draft.draft.rule,
                    period: data.draft.draft.period,
                    value: data.draft.draft.value,
                  },
                  brand.reportingCurrency,
                  locale,
                  data.names,
                ),
                summary: data.draft.summary,
                flags: data.draft.flags,
                values: targetDraftValues(data.draft.draft),
                lastPeriod: data.lastPeriod ?? "",
              },
            }
          : {})}
        draftGone={data.draftGone}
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
