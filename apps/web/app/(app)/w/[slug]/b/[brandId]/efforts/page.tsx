import { getBrand } from "@backcast/db";
import { listEfforts, listEngagements, type EffortFilter } from "@backcast/goals";
import { Badge } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { BULK_FORM, EffortBulkBar } from "../../../../../../../components/effort-bulk-bar.tsx";
import { EffortEditForm } from "../../../../../../../components/effort-edit-form.tsx";
import { EffortFilters } from "../../../../../../../components/effort-filters.tsx";
import { EmptyState } from "../../../../../../../components/empty-state.tsx";
import {
  campaignCount,
  canManageGoals,
  CHANNEL_LABELS,
  formatSpan,
  parseEffortView,
  scopeValue,
  type EffortScope,
} from "../../../../../../../lib/goals.ts";
import { pickLocale } from "../../../../../../../lib/locale.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";

export const metadata: Metadata = { title: "Efforts" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMIT = 500;

/**
 * One brand's efforts: every campaign and flow Backcast found, and any made by hand. It opens on the
 * ones not in an engagement yet, when there are any. Owners and admins tick efforts to
 * assign or archive them, and rename them or set their dates. Names come from the platforms: text
 * only.
 */
export default async function EffortsPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/efforts">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const ctx = await requireWorkspace(slug);
  const query = await searchParams;
  const view = parseEffortView(query);
  const locale = pickLocale((await headers()).get("accept-language"));

  const data = await inWorkspace(ctx, async (tx, role) => {
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    const engagements = await listEngagements(tx, brandId);
    const filter: EffortFilter = { status: view.status, limit: LIMIT + 1 };
    if (view.channel) filter.channel = view.channel;
    if (view.from) filter.activeFrom = view.from;
    if (view.to) filter.activeTo = view.to;
    const asked = view.scope;
    let scope: EffortScope;
    if (asked === null) {
      // Unassigned efforts first, when the other filters leave any.
      const waiting = await listEfforts(tx, brandId, { ...filter, engagementId: null, limit: 1 });
      scope = waiting.length > 0 ? "unassigned" : "all";
    } else if (typeof asked === "object") {
      // Another brand's engagement, or one since deleted: show everything instead.
      scope = engagements.some((e) => e.id === asked.engagementId) ? asked : "all";
    } else {
      scope = asked;
    }
    if (scope === "unassigned") filter.engagementId = null;
    else if (typeof scope === "object") filter.engagementId = scope.engagementId;
    const efforts = await listEfforts(tx, brandId, filter);
    return { brand, role, engagements, scope, efforts };
  });
  if (!data) notFound();
  const { brand, engagements, scope } = data;
  const editable = canManageGoals(data.role);
  const efforts = data.efforts.slice(0, LIMIT);
  const active = engagements.filter((e) => e.status === "active");
  const engagementName = new Map(engagements.map((e) => [e.id, e.name]));
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}`);
  const filtered =
    view.channel !== null || view.from !== null || view.to !== null || view.status !== "active";
  const scopeWords =
    scope === "unassigned"
      ? "not in an engagement"
      : scope === "all"
        ? "in any engagement or none"
        : `in ${engagementName.get(scope.engagementId) ?? "this engagement"}`;

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={base} className="underline-offset-2 hover:underline">
            {brand.name}
          </Link>
        }
        title="Efforts"
      />
      <p className="max-w-prose text-sm text-text-2">
        Each campaign, email and flow with data becomes an effort after a sync. Group them into
        engagements, and set targets on them.
      </p>
      {/* Keyed on the scope: when a change flips the default view, the uncontrolled select follows. */}
      <EffortFilters
        key={scopeValue(scope)}
        view={view}
        scope={scope}
        engagements={engagements}
        assignTo={active.find((e) => e.id === query.assign)?.id}
      />
      <p className="text-sm text-text-2" role="status">
        {data.efforts.length > LIMIT ? `The first ${LIMIT} ` : `${efforts.length} `}
        {view.status === "archived" ? "archived " : ""}
        {efforts.length === 1 ? "effort" : "efforts"} {scopeWords}.
        {view.channel ? ` Channel: ${CHANNEL_LABELS[view.channel]}.` : ""}
        {view.from || view.to ? ` Running: ${formatSpan(view.from, view.to, locale)}.` : ""}
      </p>
      {editable ? (
        // Kept when the list empties, so the line saying what just changed stays.
        <EffortBulkBar
          slug={ctx.workspace.slug}
          brandId={brand.id}
          archived={view.status === "archived"}
          engagements={active}
          // From an engagement's "Add efforts": that engagement is picked to assign to.
          assignTo={active.find((e) => e.id === query.assign)?.id ?? ""}
        />
      ) : null}
      {efforts.length === 0 ? (
        <EmptyState title="No efforts here">
          {filtered
            ? "No effort matches these filters. Change them to see more."
            : scope === "unassigned"
              ? "Every effort is in an engagement. Pick another filter to see them."
              : typeof scope === "object"
                ? 'No efforts in this engagement yet. Set Engagement to "Not in an engagement" to find some to assign.'
                : "Campaigns and flows become efforts after their first sync with data."}
        </EmptyState>
      ) : (
        <ul
          aria-label="Efforts"
          className="divide-y divide-sunken overflow-hidden rounded-lg border border-border bg-surface"
        >
          {efforts.map((e) => {
            const nameId = `effort-${e.id}-label`;
            return (
              <li key={e.id} className="flex items-start gap-3 px-3 py-2.5 sm:px-4">
                {editable ? (
                  <input
                    type="checkbox"
                    name="effortId"
                    value={e.id}
                    form={BULK_FORM}
                    aria-labelledby={nameId}
                    className="mt-0.5 size-5 shrink-0 accent-(--action)"
                  />
                ) : null}
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex items-start justify-between gap-2">
                    <span id={nameId} className="text-sm font-medium break-words">
                      {e.name}
                    </span>
                    <span className="flex shrink-0 gap-1.5">
                      {e.engagementId ? null : <Badge>Unassigned</Badge>}
                      {e.status === "archived" ? <Badge>Archived</Badge> : null}
                    </span>
                  </div>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                    <span>{CHANNEL_LABELS[e.channel]}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatSpan(e.startsOn, e.endsOn, locale)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{campaignCount(e.links)}</span>
                    {e.engagementId ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-text-2">
                          {engagementName.get(e.engagementId) ?? "An engagement"}
                        </span>
                      </>
                    ) : null}
                  </span>
                  {editable ? (
                    <details className="text-[13px]">
                      <summary className="w-fit cursor-pointer py-0.5 text-action">
                        Edit name and dates
                        <span className="sr-only">: {e.name}</span>
                      </summary>
                      <EffortEditForm slug={ctx.workspace.slug} brandId={brand.id} effort={e} />
                    </details>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
