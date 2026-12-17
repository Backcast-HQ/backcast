import { addLookup } from "../../app/(app)/w/[slug]/b/[brandId]/fields/lookup-actions.ts";
import type { LookupsData } from "../../lib/lookups-data.ts";
import { LookupCard } from "./lookup-card.tsx";
import { LookupNew } from "./lookup-new.tsx";

/**
 * The Fields page's Lookups (ADR 0043, Decision 7): lists that name the raw values of one
 * source's dimension, such as campaign ids, so reports show names. Lookups in use first, archived
 * ones under a disclosure. Owners and admins make and edit them; members read and download.
 */
export function LookupsSection({
  data,
  taken,
  editable,
  target,
  currency,
  locale,
}: {
  data: LookupsData;
  currency: string;
  locale: string | undefined;
  /** Keys the brand's fields already have, which a lookup can't take. */
  taken: readonly string[];
  editable: boolean;
  target: { slug: string; brandId: string };
}) {
  const { lookups, sources } = data;
  const live = lookups.filter((l) => !l.archived);
  const archived = lookups.filter((l) => l.archived);
  const card = (lookup: (typeof lookups)[number]) => (
    <LookupCard
      key={`${lookup.id}:${lookup.changedAt}`}
      lookup={lookup}
      editable={editable}
      target={target}
      currency={currency}
      locale={locale}
      sources={sources}
      taken={[...taken, ...lookups.map((l) => l.key)]}
    />
  );
  return (
    <section
      id="lookups"
      aria-labelledby="lookups-title"
      className="flex scroll-mt-4 flex-col gap-4"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex max-w-2xl flex-col gap-1">
          <h2 id="lookups-title" className="font-display text-lg font-bold">
            Lookups
          </h2>
          <p className="text-sm text-text-2">
            Name the raw values of one source&apos;s dimension, such as campaign ids or event names,
            so reports show names instead. A lookup names its own source&apos;s values only, and a
            value with no name shows as it is until someone names it.
          </p>
        </div>
        {editable && sources.length > 0 ? (
          <LookupNew
            sources={sources}
            taken={[...taken, ...lookups.map((l) => l.key)]}
            add={addLookup.bind(null, target.slug, target.brandId)}
          />
        ) : null}
      </div>
      {live.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border-strong bg-surface px-5 py-6 text-center text-sm text-muted">
          {sources.length === 0
            ? "Connect a source to name its values."
            : editable
              ? "No lookups yet. Make one to name a dimension's values."
              : "No lookups yet. Owners and admins can make them."}
        </p>
      ) : (
        <div className="flex flex-col gap-4">{live.map(card)}</div>
      )}
      {archived.length > 0 ? (
        <details>
          <summary className="flex min-h-10 cursor-pointer items-center text-sm font-medium text-action">
            Archived lookups ({archived.length})
          </summary>
          <div className="mt-2 flex flex-col gap-4">{archived.map(card)}</div>
        </details>
      ) : null}
    </section>
  );
}
