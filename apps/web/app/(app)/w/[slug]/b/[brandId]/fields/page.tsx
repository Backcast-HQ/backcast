import { getBrand, getLeadEvents, listBrandFields, listBrands } from "@backcast/db";
import { brandDimensions, campaignTotals, listKeyEvents } from "@backcast/semantic";
import { providerName } from "../../../../../../../lib/connections.ts";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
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
import { LeadEventsForm } from "../../../../../../../components/fields/lead-events-form.tsx";
import { hasLeads } from "../../../../../../../lib/business-types.ts";
import { CopyFields } from "../../../../../../../components/fields/copy-fields.tsx";
import { FieldTemplates } from "../../../../../../../components/fields/field-templates.tsx";
import { addField, copyFields, previewDimension, saveLeadEvents } from "./actions.ts";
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

/** A draft as the panel takes it. */
const draftProps = (d: MetricDraftView): MetricDraftProps => ({
  id: d.id,
  metric: d.metric,
  summary: d.summary,
  by: d.by,
  flags: d.flags,
});

export const metadata: Metadata = { title: "Fields" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Days the preview reads, ending yesterday in the brand's zone. */
const PREVIEW_DAYS = 30;

/**
 * A brand's custom fields (ADR 0014): its own buckets for campaigns, such as channel or funnel
 * stage, made of rules over campaign names and accounts. Each shows what it resolves to over the
 * last 30 days. Owners and admins add and edit them; members read.
 */
export default async function FieldsPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/fields">) {
  const { slug, brandId } = await params;
  // An AI draft of a custom metric or a lookup to review (ADR 0037), from the assistant's card.
  const asked = (await searchParams).draft;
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
    const to = addDays(todayIn(brand.reportingTimeZone, appNow()), -1);
    const from = addDays(to, -(PREVIEW_DAYS - 1));
    const fields = await listBrandFields(tx, brandId);
    const totals = await campaignTotals(tx, brandId, from, to);
    const leads = hasLeads(brand.businessType)
      ? {
          chosen: (await getLeadEvents(tx, brandId)) ?? [],
          seen: await listKeyEvents(tx, brandId, { now: appNow() }),
        }
      : null;
    const otherBrands = (await listBrands(tx))
      .filter((b) => b.id !== brandId)
      .map((b) => ({ id: b.id, name: b.name }));
    const time = new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: brand.reportingTimeZone,
    });
    // Lookups (ADR 0043).
    const lookups = await loadLookups(tx, brandId, { formatTime: time.format });
    const opened =
      lookupDraft && lookupDraft !== "gone"
        ? lookupDraftProps(lookupDraft, lookups, {
            at: appNow().toISOString(),
            text: time.format(appNow()),
          })
        : undefined;
    // A draft that can't be opened as either kind says it's gone, once, at the top.
    const draftGone = opening !== null && (opened ?? metricDraft ?? "gone") === "gone";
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
    const carried = await brandDimensions(tx, brandId);
    // What a custom metric's filter can read: a campaign's fields, the dimensions the brand's
    // sources carry, and its own fields and lookups, as a field's rule can (ADR 0043).
    const conditionFields: ConditionField[] = [
      ...CAMPAIGN_FIELDS.map((f) => ({ key: f, label: CAMPAIGN_FIELD_LABELS[f] })),
      ...carried.map(({ dimension, sources, label }) => ({
        key: dimension,
        label: `${label ?? dimensionLabel(dimension)} · ${sources.map(providerName).join(", ")}`,
      })),
      ...fields.filter((f) => f.enabled).map((f) => ({ key: f.key, label: `${f.label} (field)` })),
      ...lookupFields(lookups).map((f) => ({ key: f.key, label: f.label })),
    ];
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
    for (const d of read) previews[d] = await dimensionPreviews(tx, brandId, d, from, to, appNow());
    const day = new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeZone: brand.reportingTimeZone,
    });
    const sourceFields = await loadSourceFields(tx, brandId, { formatDay: day.format });
    return {
      sourceFields,
      brand,
      fields,
      totals,
      from,
      to,
      leads,
      otherBrands,
      lookups,
      previews,
      carried,
      metrics,
      conditionFields,
      metricDraft: metricDraft === "gone" ? undefined : metricDraft,
      lookupDraft: opened === "gone" ? undefined : opened,
      draftGone,
    };
  });
  if (!found) notFound();
  const {
    brand,
    fields,
    totals,
    from,
    to,
    leads,
    otherBrands,
    lookups,
    previews,
    carried,
    metrics,
    conditionFields,
    sourceFields,
    metricDraft,
    lookupDraft,
    draftGone,
  } = found;
  // An operate-as session may pick and pause, never remove (ADR 0030).
  const removable = (await currentOperateAs()) === null;
  const editable = canAddBrands(ctx.workspace.role);
  const views: FieldView[] = fields.map((f) => ({
    id: f.id,
    key: f.key,
    label: f.label,
    rules: f.rules,
    fallback: f.fallback,
    enabled: f.enabled,
    source: f.source,
    overridesTemplate: f.overridesTemplate,
  }));
  const day = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" });
  const dayOf = (d: string) => day.format(new Date(`${d}T00:00:00Z`));
  const context: EditorContext = {
    // A rule can read a lookup like a field (ADR 0043), compiled as queries compile it.
    fields: [...views, ...lookupFields(lookups)],
    campaigns: totals.campaigns,
    currency: totals.currency,
    locale,
    window: `${dayOf(from)} to ${dayOf(to)}`,
    suggestions: suggestionsFrom(totals.campaigns.map((c) => c.campaign)),
    dimensions: {
      // Picked dimensions (ADR 0044) by the label their platform gave, after the built-in ones.
      labels: new Map([
        ...COLUMN_DIMENSION_KEYS.map((d) => [d, dimensionLabel(d)] as const),
        ...carried.flatMap((d) => (d.label ? [[d.dimension, d.label] as const] : [])),
      ]),
      offered: [...carried]
        .sort((a, b) => dimensionRank(a.dimension) - dimensionRank(b.dimension))
        .map(({ dimension, sources, label }) => ({
          key: dimension,
          label: `${label ?? dimensionLabel(dimension)} · ${sources.map(providerName).join(", ")}`,
        })),
      loaded: previews,
      load: previewDimension.bind(null, ctx.workspace.slug, brandId),
    },
  };
  const target = { slug: ctx.workspace.slug, brandId: brand.id };
  const add = editable ? (
    <div className="flex flex-wrap gap-2">
      {otherBrands.length > 0 ? (
        <CopyFields
          brands={otherBrands}
          copy={copyFields.bind(null, ctx.workspace.slug, brand.id)}
        />
      ) : null}
      <FieldTemplates context={context} save={addField.bind(null, ctx.workspace.slug, brand.id)} />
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
      <p className="max-w-2xl text-sm text-text-2">
        Your own ways to group campaigns, such as channel, funnel stage or product line, worked out
        from campaign names, types and accounts by rules you set. Reports and the API can split
        spend, clicks and click-through rate by any field that&apos;s on.
      </p>
      {draftGone ? <MetricDraftGone /> : null}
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
      <LookupsSection
        data={lookups}
        taken={views.map((f) => f.key)}
        editable={editable}
        target={target}
        currency={totals.currency}
        locale={locale}
        {...(lookupDraft ? { draft: lookupDraft } : {})}
      />
      <MetricsSection
        data={metrics}
        fields={conditionFields}
        currency={totals.currency}
        locale={locale}
        window={context.window}
        editable={editable}
        target={target}
        {...(metricDraft ? { draft: draftProps(metricDraft) } : {})}
      />
      <SourceFieldsSection
        cards={sourceFields}
        editable={editable}
        removable={removable}
        target={target}
      />
      {leads ? (
        <section
          id="lead-events"
          aria-labelledby="lead-events-title"
          className="flex max-w-xl scroll-mt-4 flex-col gap-4 rounded-lg border border-border bg-surface p-5 sm:p-6"
        >
          <div className="flex flex-col gap-1">
            <h2 id="lead-events-title" className="text-base font-semibold">
              Lead events
            </h2>
            <p className="text-sm text-text-2">
              Which Google Analytics key events count as a lead, such as a quote form or a call.
              Only these count toward leads and cost per lead.
            </p>
          </div>
          {editable ? (
            <LeadEventsForm
              action={saveLeadEvents.bind(null, ctx.workspace.slug, brand.id)}
              seen={leads.seen}
              chosen={leads.chosen}
              locale={locale}
            />
          ) : leads.chosen.length > 0 ? (
            <ul className="flex flex-col gap-1 font-mono text-sm">
              {leads.chosen.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">None chosen yet, so leads has no source.</p>
          )}
        </section>
      ) : null}
      {editable ? null : (
        <p className="text-xs text-muted">Only owners and admins can change fields.</p>
      )}
    </>
  );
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
