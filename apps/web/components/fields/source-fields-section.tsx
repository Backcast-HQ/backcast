import { Badge, Card } from "@backcast/ui";
import {
  pausePick,
  removePick,
  savePick,
  sourceCatalog,
} from "../../app/(app)/w/[slug]/b/[brandId]/fields/source-field-actions.ts";
import type { SourceCardView, SourcePickView } from "../../lib/source-fields.ts";
import { AddFields, PickActions } from "./source-fields.tsx";

const KIND: Record<SourcePickView["kind"], string> = {
  dimension: "Dimension",
  combination: "Dimensions together",
  metric: "Metric",
};

const TONE = {
  live: "success",
  backfilling: "info",
  paused: "neutral",
  missing: "warning",
} as const;
const STATUS = { live: "Live", backfilling: "Backfilling", paused: "Paused", missing: "Missing" };

/**
 * The Fields page's "From your sources" (ADR 0044, Decision 11): one card per source in reports
 * whose connector offers more than its standard fields, listing each field picked on its accounts
 * with its status and refresh, and "Add fields", which opens the source's catalog. Owners and
 * admins pick, pause and remove; members read. A session (`removable` false) never removes.
 */
export function SourceFieldsSection({
  cards,
  editable,
  removable,
  target,
}: {
  cards: readonly SourceCardView[];
  editable: boolean;
  removable: boolean;
  target: { slug: string; brandId: string };
}) {
  const { slug, brandId } = target;
  return (
    <section
      id="source-fields"
      aria-labelledby="source-fields-title"
      className="flex scroll-mt-20 flex-col gap-4 lg:scroll-mt-4"
    >
      <div className="flex max-w-2xl flex-col gap-1">
        <h2 id="source-fields-title" className="font-display text-lg font-bold">
          From your sources
        </h2>
        <p className="text-sm text-text-2">
          Any dimension or metric a source offers beyond what Backcast lands for every brand, such
          as a form&apos;s id or a custom event&apos;s value. Each one reads from its own source
          only, everywhere: fields, lookups, custom metrics, reports and targets.
        </p>
      </div>
      {cards.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border-strong bg-surface px-5 py-6 text-center text-sm text-muted">
          Connect Google Analytics or Google Ads to pick their fields.
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          {cards.map((card) => (
            <Card key={card.provider} className="flex flex-col gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <h3 className="font-display text-base font-bold">{card.name}</h3>
                  <p className="text-xs text-muted">
                    {card.connections.map((c) => c.name).join(", ")}
                  </p>
                </div>
                {editable ? (
                  <AddFields
                    source={card}
                    load={sourceCatalog.bind(null, slug, brandId, card.provider)}
                    save={savePick.bind(null, slug, brandId)}
                  />
                ) : null}
              </div>
              {card.picks.length === 0 ? (
                <p className="text-sm text-muted">
                  {editable
                    ? "Nothing picked yet. Add fields to report on more than the standard ones."
                    : "Nothing picked yet. Owners and admins can add fields."}
                </p>
              ) : (
                <ul className="flex flex-col divide-y divide-border">
                  {card.picks.map((pick) => (
                    <li
                      key={`${pick.connectionId}:${pick.pickKey}`}
                      className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
                    >
                      <div className="flex min-w-0 flex-col gap-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-medium break-words">{pick.label}</span>
                          <Badge>{KIND[pick.kind]}</Badge>
                          <Badge tone={TONE[pick.status]}>{STATUS[pick.status]}</Badge>
                        </span>
                        <span className="text-xs text-text-2">
                          {card.connections.length > 1 ? `${pick.connectionName} · ` : ""}
                          {pick.statusText}
                        </span>
                        <code className="text-xs break-all text-muted">{pick.keys.join(", ")}</code>
                      </div>
                      {editable ? (
                        <PickActions
                          pick={pick}
                          pause={pausePick.bind(
                            null,
                            slug,
                            brandId,
                            pick.connectionId,
                            pick.pickKey,
                          )}
                          {...(removable
                            ? {
                                remove: removePick.bind(
                                  null,
                                  slug,
                                  brandId,
                                  pick.connectionId,
                                  pick.pickKey,
                                ),
                              }
                            : {})}
                        />
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          ))}
        </div>
      )}
    </section>
  );
}
