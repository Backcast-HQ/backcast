import type { BlendsData } from "../../lib/blends-data.ts";
import type { BlendView } from "../../lib/blends.ts";
import { BlendCard } from "./blend-card.tsx";

/**
 * The Fields page's Blends (ADR 0042, Decision 4): the only way two sources' numbers become one,
 * and only as the team built it. Blends in use first, archived ones under a disclosure. Owners and
 * admins archive and restore them.
 */
export function BlendsSection({
  data,
  currency,
  locale,
  window,
  editable,
  target,
}: {
  data: BlendsData;
  currency: string;
  locale: string | undefined;
  window: string;
  editable: boolean;
  target: { slug: string; brandId: string };
}) {
  const { blends } = data;
  const live = blends.filter((b) => !b.archived);
  const archived = blends.filter((b) => b.archived);
  const card = (blend: BlendView) => (
    <BlendCard
      key={blend.id}
      blend={blend}
      currency={currency}
      locale={locale}
      window={window}
      editable={editable}
      target={target}
    />
  );
  return (
    <section id="blends" aria-labelledby="blends-title" className="flex scroll-mt-4 flex-col gap-4">
      <div className="flex max-w-2xl flex-col gap-1">
        <h2 id="blends-title" className="font-display text-lg font-bold">
          Blends
        </h2>
        <p className="text-sm text-text-2">
          Backcast never adds two sources together on its own. A blend is a total your team builds
          from parts, such as spend on Google Ads and Meta Ads, and it always shows each part beside
          the total.
        </p>
      </div>
      {live.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border-strong bg-surface px-5 py-6 text-center text-sm text-muted">
          No blends yet.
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
