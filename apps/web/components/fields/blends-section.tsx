import {
  acceptOffer,
  addBlend,
  copyBlendTemplate,
  declineOffer,
  editBlend,
  shareBlend,
} from "../../app/(app)/w/[slug]/b/[brandId]/fields/blend-actions.ts";
import {
  editBlendSteps,
  previewMetric,
} from "../../app/(app)/w/[slug]/b/[brandId]/fields/metric-actions.ts";
import { MetricBuilder, type BuilderChoices } from "./metric-builder.tsx";
import { BlendOffers } from "./blend-offers.tsx";
import type { BlendsData } from "../../lib/blends-data.ts";
import type { BlendView } from "../../lib/blends.ts";
import { BlendCard } from "./blend-card.tsx";
import { BlendEditor } from "./blend-editor.tsx";
import { BlendShare } from "./blend-share.tsx";
import { BlendTemplates } from "./blend-templates.tsx";

/**
 * The Fields page's Blends (ADR 0042, Decision 4): the only way two sources' numbers become one,
 * and only as the team built it. Blends in use first, archived ones under a disclosure. Owners and
 * admins add one, from scratch or from a workspace template, and edit, archive or save one as a
 * template.
 */
export function BlendsSection({
  data,
  currency,
  locale,
  window,
  editable,
  target,
  builder,
}: {
  data: BlendsData;
  currency: string;
  locale: string | undefined;
  window: string;
  editable: boolean;
  target: { slug: string; brandId: string };
  /**
   * With custom metrics on (ADR 0044): what the metric builder offers, which edits a calculated
   * blend's steps. Without it, a calculated blend has no Edit.
   */
  builder?: BuilderChoices | undefined;
}) {
  const { blends, templates, options, offers } = data;
  const live = blends.filter((b) => !b.archived);
  const archived = blends.filter((b) => b.archived);
  const { slug, brandId } = target;
  const card = (blend: BlendView) => (
    <BlendCard
      key={blend.id}
      blend={blend}
      currency={currency}
      locale={locale}
      window={window}
      editable={editable}
      target={target}
      actions={
        blend.archived ? null : (
          <>
            {blend.definition.kind !== "calculated" ? (
              <BlendEditor
                blend={blend}
                options={options}
                save={editBlend.bind(null, slug, brandId, blend.id)}
                trigger={{ label: "Edit", variant: "secondary" }}
              />
            ) : builder ? (
              <MetricBuilder
                metric={{
                  kind: "blend",
                  key: blend.key,
                  label: blend.label,
                  direction: blend.direction,
                  unit: blend.unit,
                  definition: blend.definition.definition,
                }}
                choices={{
                  ...builder,
                  options: builder.options.filter((o) => o.key !== `blend.${blend.key}`),
                }}
                save={editBlendSteps.bind(null, slug, brandId, blend.id)}
                preview={previewMetric.bind(null, slug, brandId)}
                trigger={{ label: "Edit", variant: "secondary" }}
              />
            ) : null}
            <BlendShare
              label={blend.label}
              share={shareBlend.bind(null, slug, brandId, blend.id)}
            />
          </>
        )
      }
    />
  );
  return (
    <section id="blends" aria-labelledby="blends-title" className="flex scroll-mt-4 flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex max-w-2xl flex-col gap-1">
          <h2 id="blends-title" className="font-display text-lg font-bold">
            Blends
          </h2>
          <p className="text-sm text-text-2">
            Backcast never adds two sources together on its own. A blend is a total your team builds
            from parts, such as spend on Google Ads and Meta Ads, and it always shows each part
            beside the total.
          </p>
        </div>
        {editable ? (
          <div className="flex flex-wrap gap-2">
            {templates.length > 0 ? (
              <BlendTemplates
                templates={templates}
                taken={blends.map((b) => b.key)}
                copy={copyBlendTemplate.bind(null, slug, brandId)}
              />
            ) : null}
            <BlendEditor
              blend={null}
              options={options}
              save={addBlend.bind(null, slug, brandId)}
              trigger={{ label: "New blend", variant: "primary" }}
            />
          </div>
        ) : null}
      </div>
      <BlendOffers
        offers={offers}
        currency={currency}
        locale={locale}
        window={window}
        editable={editable}
        accept={acceptOffer.bind(null, slug, brandId)}
        decline={declineOffer.bind(null, slug, brandId)}
      />
      {live.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border-strong bg-surface px-5 py-6 text-center text-sm text-muted">
          {editable
            ? "No blends yet. Add one to total sources your way."
            : "No blends yet. Owners and admins can add them."}
        </p>
      ) : (
        <div className="flex flex-col gap-4">{live.map(card)}</div>
      )}
      {archived.length > 0 ? (
        <details>
          <summary className="flex min-h-10 cursor-pointer items-center text-sm font-medium text-action">
            Archived blends ({archived.length})
          </summary>
          <div className="mt-2 flex flex-col gap-4">{archived.map(card)}</div>
        </details>
      ) : null}
    </section>
  );
}
