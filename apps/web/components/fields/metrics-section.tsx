import { discardDraftAction } from "../../app/(app)/w/[slug]/b/[brandId]/fields/draft-actions.ts";
import {
  acceptMetricDraft,
  addMetric,
  addTemplateMetric,
  editMetric,
  previewMetric,
} from "../../app/(app)/w/[slug]/b/[brandId]/fields/metric-actions.ts";
import { MetricTemplates } from "./metric-templates.tsx";
import type { MetricsData, MetricView } from "../../lib/metric-builder-data.ts";
import type { ConditionField } from "../../lib/metric-builder.ts";
import { MetricBuilder, type BuilderChoices } from "./metric-builder.tsx";
import { MetricCard } from "./metric-card.tsx";
import { MetricDraftGone, MetricDraftPanel, type MetricDraftProps } from "./metric-draft.tsx";

/**
 * The Fields page's custom metrics (ADR 0044, Decision 9): a team's own metrics, built from any
 * metric by filtering or calculating, shown like a connector's. Metrics in use first, archived
 * ones under a disclosure. Owners and admins build one with **New metric**, from one source or
 * several (ADR 0045). An AI draft named in the address (ADR 0037) shows first, to review and accept.
 */
export function MetricsSection({
  data,
  fields,
  currency,
  locale,
  window,
  editable,
  target,
  draft,
}: {
  data: MetricsData;
  fields: readonly ConditionField[];
  currency: string;
  locale: string | undefined;
  window: string;
  editable: boolean;
  target: { slug: string; brandId: string };
  /** The person's open AI draft the address names, or `gone` when it can't be opened. */
  draft?: MetricDraftProps | "gone";
}) {
  const { metrics, options, sources } = data;
  const live = metrics.filter((m) => !m.archived);
  const archived = metrics.filter((m) => m.archived);
  const { slug, brandId } = target;
  const choices: BuilderChoices = { options, fields, sources };
  const preview = previewMetric.bind(null, slug, brandId);
  const card = (metric: MetricView) => (
    <MetricCard
      key={metric.id}
      metric={metric}
      currency={currency}
      locale={locale}
      window={window}
      editable={editable}
      target={target}
      actions={
        <MetricBuilder
          metric={{
            key: metric.key,
            label: metric.label,
            direction: metric.direction,
            unit: metric.unit,
            definition: metric.definition,
          }}
          choices={{ ...choices, options: options.filter((o) => o.key !== metric.queryKey) }}
          save={editMetric.bind(null, slug, brandId, metric.id)}
          preview={preview}
          trigger={{ label: "Edit", variant: "secondary" }}
        />
      }
    />
  );
  return (
    <section
      id="custom-metrics"
      aria-labelledby="custom-metrics-title"
      className="flex scroll-mt-4 flex-col gap-4"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex max-w-2xl flex-col gap-1">
          <h2 id="custom-metrics-title" className="font-display text-lg font-bold">
            Custom metrics
          </h2>
          <p className="text-sm text-text-2">
            Your own metrics, built from any metric: filter one, such as spend where the campaign
            name contains “brand”, or calculate one from others, such as purchases divided by
            sessions. Each side is added up over the period before it&apos;s calculated.
          </p>
        </div>
        {editable ? (
          <div className="flex flex-wrap gap-2">
            <MetricTemplates
              templates={data.templates}
              save={addTemplateMetric.bind(null, slug, brandId)}
            />
            <MetricBuilder
              metric={null}
              choices={choices}
              save={addMetric.bind(null, slug, brandId)}
              preview={preview}
              trigger={{ label: "New metric", variant: "primary" }}
            />
          </div>
        ) : null}
      </div>
      {draft === "gone" ? (
        <MetricDraftGone />
      ) : draft && editable ? (
        <MetricDraftPanel
          draft={draft}
          choices={choices}
          accept={acceptMetricDraft.bind(null, slug, brandId, draft.id)}
          preview={preview}
          discard={discardDraftAction.bind(null, slug, brandId, draft.id)}
        />
      ) : null}
      {live.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border-strong bg-surface px-5 py-6 text-center text-sm text-muted">
          {editable
            ? "No custom metrics yet. Build one from the metrics your sources already have."
            : "No custom metrics yet. Owners and admins can build them."}
        </p>
      ) : (
        <div className="flex flex-col gap-4">{live.map(card)}</div>
      )}
      {archived.length > 0 ? (
        <details>
          <summary className="flex min-h-10 cursor-pointer items-center text-sm font-medium text-action">
            Archived metrics ({archived.length})
          </summary>
          <div className="mt-2 flex flex-col gap-4">{archived.map(card)}</div>
        </details>
      ) : null}
    </section>
  );
}
