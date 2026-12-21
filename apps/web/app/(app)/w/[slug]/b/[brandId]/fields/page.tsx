import {
  getBrand,
  listBrandFields,
  listBrands,
  type BrandField,
  type ScopedTx,
} from "@backcast/db";
import { brandDimensions, campaignTotals } from "@backcast/semantic";
import { providerName } from "../../../../../../../lib/connections.ts";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { EmptyState } from "../../../../../../../components/empty-state.tsx";
import { FieldCard } from "../../../../../../../components/fields/field-card.tsx";
import {
  FieldEditor,
  type EditorContext,
} from "../../../../../../../components/fields/field-editor.tsx";
import { appNow } from "../../../../../../../lib/clock.ts";
import type { DimensionPreview, FieldView } from "../../../../../../../lib/fields.ts";
import { pickLocale } from "../../../../../../../lib/locale.ts";
import { addDays, todayIn } from "../../../../../../../lib/overview.ts";
import { canAddBrands } from "../../../../../../../lib/tenancy-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { CopyFields } from "../../../../../../../components/fields/copy-fields.tsx";
import { FieldTemplates } from "../../../../../../../components/fields/field-templates.tsx";
import {
  acceptFieldChange,
  acceptFieldDraft,
  addField,
  copyFields,
  previewDimension,
} from "./actions.ts";
import { discardDraftAction } from "./draft-actions.ts";
import {
  flaggedTexts,
  loadFieldDraft,
  type FieldDraftView,
} from "../../../../../../../lib/field-drafts.ts";
import {
  FieldDraftPanel,
  type FieldDraftProps,
} from "../../../../../../../components/fields/field-draft.tsx";
import { dimensionPreviews } from "../../../../../../../lib/field-previews.ts";
import { dimensionLabel } from "../../../../../../../lib/report-view.ts";
import { CAMPAIGN_FIELDS, COLUMN_DIMENSION_KEYS, dimensionReads } from "@backcast/core";
import { SourceFieldsSection } from "../../../../../../../components/fields/source-fields-section.tsx";
import { currentOperateAs } from "../../../../../../../lib/operate-as.ts";
import { loadSourceFields } from "../../../../../../../lib/source-fields-data.ts";
import { MetricsSection } from "../../../../../../../components/fields/metrics-section.tsx";
import { loadCustomMetrics } from "../../../../../../../lib/metric-builder-data.ts";
import type { ConditionField } from "../../../../../../../lib/metric-builder.ts";
import { CAMPAIGN_FIELD_LABELS } from "../../../../../../../lib/fields.ts";
import { LookupsSection } from "../../../../../../../components/fields/lookups-section.tsx";
import { loadLookups, type LookupsData } from "../../../../../../../lib/lookups-data.ts";
import { compileLookup, type FieldRules } from "@backcast/semantic";
import { loadMetricDraft, type MetricDraftView } from "../../../../../../../lib/metric-drafts.ts";
import {
  MetricDraftGone,
  type MetricDraftProps,
} from "../../../../../../../components/fields/metric-draft.tsx";
import { loadLookupDraft, lookupDraftProps } from "../../../../../../../lib/lookup-drafts.ts";
import { LinkTabs } from "../../../../../../../components/link-tabs.tsx";
import {
  FIELDS_TAB_LABELS,
  FIELDS_TABS,
  fieldsTab,
  fieldsTabHref,
  type FieldsTab,
} from "../../../../../../../lib/fields-tabs.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";

/** A draft as the panel takes it. */
const draftProps = (d: MetricDraftView): MetricDraftProps => ({
  id: d.id,
  metric: d.metric,
  summary: d.summary,
  by: d.by,
  flags: d.flags,
});

/** A field as the page passes it to the browser. */
const fieldView = (f: BrandField): FieldView => ({
  id: f.id,
  key: f.key,
  label: f.label,
  rules: f.rules,
  fallback: f.fallback,
  enabled: f.enabled,
  source: f.source,
  overridesTemplate: f.overridesTemplate,
});

/** A field draft as the panel takes it. */
const fieldDraftProps = (d: FieldDraftView): FieldDraftProps => ({
  id: d.id,
  by: d.by,
  summary: d.summary,
  flags: d.flags,
  values: d.draft,
  flagged: flaggedTexts(d.draft, d.flags),
  ...(d.kind === "field_change" ? { change: { field: fieldView(d.current), stale: d.stale } } : {}),
});

export const metadata: Metadata = { title: "Fields" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Days the preview reads, ending yesterday in the brand's zone. */
const PREVIEW_DAYS = 30;

/**
 * A brand's custom fields (ADR 0014) and what they build on, one tab each: its own buckets for
 * campaigns, such as channel or funnel stage, made of rules over campaign names and accounts
 * (each shows what it resolves to over the last 30 days); lookups (ADR 0043); custom metrics; and
 * the fields picked from its sources (ADR 0044). `?tab=` picks the tab, and the page loads only
 * what that one shows. Owners and admins add and edit them; members read.
 */
export default async function FieldsPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/fields">) {
  const { slug, brandId } = await params;
  const query = await searchParams;
  // An AI draft of a field, a custom metric or a lookup to review (ADR 0037), from the assistant's
  // card.
  // It opens on its own kind's tab, whatever `tab` says.
  const asked = query.draft;
  const draftId = typeof asked === "string" && UUID.test(asked) ? asked.toLowerCase() : null;
  if (!UUID.test(brandId)) notFound();
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const found = await inWorkspace(ctx, async (tx, role) => {
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    // Only someone who could accept it opens a draft: an owner or admin, as the editors' saves ask.
    const opening = draftId && canAddBrands(role) ? draftId : null;
    const lookupDraft = opening
      ? await loadLookupDraft(tx, ctx.user.id, brandId, opening)
      : undefined;
    const metricDraft =
      opening && lookupDraft === "gone"
        ? await loadMetricDraft(tx, ctx.user.id, brandId, opening)
        : undefined;
    const fields = await listBrandFields(tx, brandId);
    const fieldDraft =
      opening && metricDraft === "gone"
        ? await loadFieldDraft(tx, ctx.user.id, brandId, opening, fields)
        : undefined;
    const liveFieldDraft = fieldDraft !== undefined && fieldDraft !== "gone" ? fieldDraft : null;
    const tab: FieldsTab =
      lookupDraft !== undefined && lookupDraft !== "gone"
        ? "lookups"
        : metricDraft !== undefined && metricDraft !== "gone"
          ? "metrics"
          : liveFieldDraft
            ? "fields"
            : fieldsTab(query.tab);
    // A live draft's address names its tab, so it stays there once the draft is accepted or
    // discarded and the page shows the lookup or metric it made.
    if (opening !== null && tab !== fieldsTab(query.tab)) return { redirectTo: tab };
    const to = addDays(todayIn(brand.reportingTimeZone, appNow()), -1);
    const from = addDays(to, -(PREVIEW_DAYS - 1));
    const time = new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: brand.reportingTimeZone,
    });
    const common = { brand, fields, from, to };
    // A live draft decides the tab above, so on any other tab a draft asked for is gone; it
    // says so, once, at the top.
    switch (tab) {
      case "fields":
        return {
          ...common,
          draftGone: opening !== null && liveFieldDraft === null,
          view: {
            ...(await loadFieldsTab(tx, brandId, fields, from, to, time.format)),
            ...(liveFieldDraft ? { draft: fieldDraftProps(liveFieldDraft) } : {}),
          },
        };
      case "lookups": {
        const lookups = await loadLookups(tx, brandId, { formatTime: time.format });
        const opened =
          lookupDraft !== undefined && lookupDraft !== "gone"
            ? lookupDraftProps(lookupDraft, lookups, {
                at: appNow().toISOString(),
                text: time.format(appNow()),
              })
            : "gone";
        return {
          ...common,
          draftGone: opening !== null && opened === "gone",
          view: {
            tab,
            lookups,
            ...(opened === "gone" ? {} : { draft: opened }),
          },
        };
      }
      case "metrics": {
        const lookups = await loadLookups(tx, brandId, { formatTime: time.format });
        const conditionFields = conditionFieldsOf(
          fields,
          lookups,
          await brandDimensions(tx, brandId),
        );
        const metrics = await loadCustomMetrics(
          tx,
          brandId,
          { from, to },
          {
            now: appNow(),
            formatTime: time.format,
            fields: new Map(conditionFields.map((f) => [f.key, f.label])),
          },
        );
        const draft = metricDraft !== undefined && metricDraft !== "gone" ? metricDraft : null;
        return {
          ...common,
          draftGone: opening !== null && draft === null,
          view: { tab, metrics, conditionFields, ...(draft ? { draft: draftProps(draft) } : {}) },
        };
      }
      case "sources": {
        const day = new Intl.DateTimeFormat(locale, {
          dateStyle: "medium",
          timeZone: brand.reportingTimeZone,
        });
        return {
          ...common,
          draftGone: opening !== null,
          view: { tab, cards: await loadSourceFields(tx, brandId, { formatDay: day.format }) },
        };
      }
    }
  });
  if (!found) notFound();
  if ("redirectTo" in found) {
    const to = workspacePath(ctx.workspace.slug, `/b/${brandId}/fields`);
    const href = fieldsTabHref(to, found.redirectTo);
    redirect(`${href}${href.includes("?") ? "&" : "?"}draft=${draftId ?? ""}`);
  }
  const { brand, fields, from, to, draftGone, view } = found;
  const editable = canAddBrands(ctx.workspace.role);
  const views: FieldView[] = fields.map(fieldView);
  const day = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" });
  const dayOf = (d: string) => day.format(new Date(`${d}T00:00:00Z`));
  const window = `${dayOf(from)} to ${dayOf(to)}`;
  const target = { slug: ctx.workspace.slug, brandId: brand.id };
  const page = workspacePath(ctx.workspace.slug, `/b/${brand.id}/fields`);
  const tabs = FIELDS_TABS.map((t) => ({
    href: fieldsTabHref(page, t),
    label: FIELDS_TAB_LABELS[t],
  }));
  const context: EditorContext | null =
    view.tab === "fields"
      ? {
          // A rule can read a lookup like a field (ADR 0043), compiled as queries compile it.
          fields: [...views, ...lookupFields(view.lookups)],
          campaigns: view.totals.campaigns,
          currency: view.totals.currency,
          locale,
          window,
          suggestions: suggestionsFrom(view.totals.campaigns.map((c) => c.campaign)),
          dimensions: {
            // Picked dimensions (ADR 0044) by the label their platform gave, after the built-in ones.
            labels: new Map([
              ...COLUMN_DIMENSION_KEYS.map((d) => [d, dimensionLabel(d)] as const),
              ...view.carried.flatMap((d) => (d.label ? [[d.dimension, d.label] as const] : [])),
            ]),
            offered: [...view.carried]
              .sort((a, b) => dimensionRank(a.dimension) - dimensionRank(b.dimension))
              .map(({ dimension, sources, label }) => ({
                key: dimension,
                label: `${label ?? dimensionLabel(dimension)} · ${sources.map(providerName).join(", ")}`,
              })),
            loaded: view.previews,
            load: previewDimension.bind(null, ctx.workspace.slug, brandId),
          },
        }
      : null;
  // The page's own actions are the Fields tab's; each other tab's section has its own.
  const add =
    editable && context && view.tab === "fields" ? (
      <div className="flex flex-wrap gap-2">
        {view.otherBrands.length > 0 ? (
          <CopyFields
            brands={view.otherBrands}
            copy={copyFields.bind(null, ctx.workspace.slug, brand.id)}
          />
        ) : null}
        <FieldTemplates
          context={context}
          save={addField.bind(null, ctx.workspace.slug, brand.id)}
        />
        <FieldEditor
          field={null}
          context={context}
          save={addField.bind(null, ctx.workspace.slug, brand.id)}
          trigger={{ label: "New field", variant: "primary" }}
        />
      </div>
    ) : null;
  return (
    <>
      <PageHeader eyebrow={brand.name} title="Fields" actions={add} />
      <LinkTabs label="Fields sections" items={tabs} current={fieldsTabHref(page, view.tab)} />
      {draftGone ? <MetricDraftGone /> : null}
      {view.tab === "fields" && context ? (
        <>
          <p className="max-w-2xl text-sm text-text-2">
            Your own ways to group campaigns, such as channel, funnel stage or product line, worked
            out from campaign names, types and accounts by rules you set. Reports and the API can
            split spend, clicks and click-through rate by any field that&apos;s on.
          </p>
          {editable && view.draft ? (
            <FieldDraftPanel
              draft={view.draft}
              context={context}
              accept={(view.draft.change ? acceptFieldChange : acceptFieldDraft).bind(
                null,
                ctx.workspace.slug,
                brand.id,
                view.draft.id,
              )}
              discard={discardDraftAction.bind(null, ctx.workspace.slug, brand.id, view.draft.id)}
            />
          ) : null}
          {views.length === 0 ? (
            <EmptyState title="No fields yet">
              {editable
                ? "Add one to group this brand's campaigns your way. You'll see what it resolves to as you write the rules."
                : "Owners and admins can add fields to group this brand's campaigns."}
            </EmptyState>
          ) : (
            <div className="flex flex-col gap-4">
              {views.map((field) => (
                <FieldCard
                  key={field.key}
                  field={field}
                  context={context}
                  editable={editable}
                  target={target}
                />
              ))}
            </div>
          )}
        </>
      ) : null}
      {view.tab === "lookups" ? (
        <LookupsSection
          data={view.lookups}
          taken={views.map((f) => f.key)}
          editable={editable}
          target={target}
          currency={brand.reportingCurrency}
          locale={locale}
          {...(view.draft ? { draft: view.draft } : {})}
        />
      ) : null}
      {view.tab === "metrics" ? (
        <MetricsSection
          data={view.metrics}
          fields={view.conditionFields}
          currency={brand.reportingCurrency}
          locale={locale}
          window={window}
          editable={editable}
          target={target}
          {...(view.draft ? { draft: view.draft } : {})}
        />
      ) : null}
      {view.tab === "sources" ? (
        <SourceFieldsSection
          cards={view.cards}
          editable={editable}
          // An operate-as session may pick and pause, never remove (ADR 0030).
          removable={(await currentOperateAs()) === null}
          target={target}
        />
      ) : null}
      {editable ? null : (
        <p className="text-xs text-muted">Only owners and admins can change fields.</p>
      )}
    </>
  );
}

/**
 * What the Fields tab reads: each field's preview over the window, through the lookups it reads
 * (ADR 0043), and what the field editor offers: the window's campaigns, the dimensions the brand's
 * sources carry, and the other brands to copy from.
 */
async function loadFieldsTab(
  tx: ScopedTx,
  brandId: string,
  fields: readonly (FieldRules & { key: string })[],
  from: string,
  to: string,
  formatTime: (at: Date) => string,
) {
  const lookups = await loadLookups(tx, brandId, { formatTime });
  const totals = await campaignTotals(tx, brandId, from, to);
  const otherBrands = (await listBrands(tx))
    .filter((b) => b.id !== brandId)
    .map((b) => ({ id: b.id, name: b.name }));
  // Each dimension a field reads on its own (ADR 0043), for the fields' previews, through the
  // lookups it reads too.
  const byKey = new Map<string, FieldRules>([
    ...fields.map((f) => [f.key, f] as const),
    ...lookupFields(lookups).map((f) => [f.key, f] as const),
  ]);
  const read = new Set(
    fields.flatMap((f) => {
      const dims = dimensionReads(byKey, f.key);
      return dims.length === 1 ? dims : [];
    }),
  );
  const previews: Record<string, DimensionPreview[]> = {};
  for (const d of read) previews[d] = await dimensionPreviews(tx, brandId, d, from, to, appNow());
  const carried = await brandDimensions(tx, brandId);
  return { tab: "fields" as const, lookups, totals, otherBrands, previews, carried };
}

/**
 * What a custom metric's filter can read: a campaign's fields, the dimensions the brand's sources
 * carry, and its own fields and lookups, as a field's rule can (ADR 0043).
 */
function conditionFieldsOf(
  fields: readonly { key: string; label: string; enabled: boolean }[],
  lookups: LookupsData,
  carried: Awaited<ReturnType<typeof brandDimensions>>,
): ConditionField[] {
  return [
    ...CAMPAIGN_FIELDS.map((f) => ({ key: f, label: CAMPAIGN_FIELD_LABELS[f] })),
    ...carried.map(({ dimension, sources, label }) => ({
      key: dimension,
      label: `${label ?? dimensionLabel(dimension)} · ${sources.map(providerName).join(", ")}`,
    })),
    ...fields.filter((f) => f.enabled).map((f) => ({ key: f.key, label: `${f.label} (field)` })),
    ...lookupFields(lookups).map((f) => ({ key: f.key, label: f.label })),
  ];
}

/** Built-in dimensions in their own order, then picked ones (already sorted by key). */
function dimensionRank(dimension: string): number {
  const at = COLUMN_DIMENSION_KEYS.indexOf(dimension as never);
  return at === -1 ? COLUMN_DIMENSION_KEYS.length : at;
}

/** Values seen in each campaign field but the name, offered while typing a condition. */
function suggestionsFrom(
  campaigns: readonly {
    campaign_type: string | null;
    platform: string | null;
    account_name: string | null;
  }[],
): Partial<Record<string, string[]>> {
  const out: Partial<Record<string, string[]>> = {};
  for (const key of ["campaign_type", "platform", "account_name"] as const) {
    const values = new Set<string>();
    for (const c of campaigns) {
      const v = c[key];
      if (v) values.add(v);
    }
    out[key] = [...values].sort().slice(0, 50);
  }
  return out;
}

/**
 * The brand's lookups as the field editor reads fields: each compiled into its rules, so a rule
 * can read it and the preview evaluates it as queries do. An archived one still answers.
 */
function lookupFields(data: LookupsData): FieldView[] {
  return data.lookups.map((l) => ({
    ...compileLookup({
      source: l.source,
      dimension: l.dimension,
      fallback: l.fallback,
      entries: l.entries,
    }),
    id: l.id,
    key: l.key,
    label: `${l.label} (lookup · ${l.sourceName})`,
    enabled: true,
    source: l.template ? "template" : "brand",
    overridesTemplate: l.overridesTemplate,
  }));
}
