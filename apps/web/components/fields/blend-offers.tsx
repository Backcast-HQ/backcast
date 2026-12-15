"use client";

import { Alert, Badge, Button, Card, cn, formatValue, useToast } from "@backcast/ui";
import { useState, useTransition } from "react";
import type { BlendActionResult } from "../../app/(app)/w/[slug]/b/[brandId]/fields/blend-actions.ts";
import { DIRECTION_LABELS, formulaText, type OfferView } from "../../lib/blends.ts";
import { inSentence } from "../../lib/labels.ts";

const SIDE_HEADINGS = { parts: null, numerator: "Numerator", denominator: "Denominator" } as const;

/**
 * Ready-made blends Backcast offers the brand (ADR 0042, Decision 5), at the top of the Blends
 * section. Each is only a suggestion: off until someone accepts it, and always shown with its parts
 * and each part's own value. Owners and admins accept it, which makes it the brand's own blend, or
 * decline it, which is recorded so it isn't offered again unless the brand gains a source.
 */
export function BlendOffers({
  offers,
  currency,
  locale,
  window,
  editable,
  accept,
  decline,
  headingLevel = 3,
  fieldsHref,
}: {
  offers: readonly OfferView[];
  currency: string;
  locale: string | undefined;
  window: string;
  editable: boolean;
  accept: (offerId: string) => Promise<BlendActionResult>;
  decline: (offerId: string) => Promise<BlendActionResult>;
  /** The card's heading level: 3 under the Fields page's Blends, 2 on the Overview. */
  headingLevel?: 2 | 3;
  /** Where the brand's blends are, when the card isn't already on that page. */
  fieldsHref?: string | undefined;
}) {
  if (offers.length === 0) return null;
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <Card
      role="region"
      aria-labelledby="blend-offers-title"
      className="flex flex-col gap-4 border-dashed p-4 sm:p-5"
    >
      <div className="flex flex-col gap-1">
        <Heading id="blend-offers-title" className="font-display text-base font-semibold">
          Ready-made blends
        </Heading>
        <p className="text-sm text-text-2">
          Backcast doesn&apos;t add sources together on its own. These are built from the sources
          this brand has, and none is used anywhere until{" "}
          {editable ? "you accept it" : "an owner or admin accepts it"}.
          {fieldsHref ? (
            <>
              {" "}
              An accepted blend is yours to change or archive in{" "}
              <a href={fieldsHref} className="text-action underline underline-offset-2">
                Fields
              </a>
              .
            </>
          ) : null}
        </p>
      </div>
      <ul className="flex flex-col gap-4">
        {offers.map((offer) => (
          <Offer
            key={offer.id}
            offer={offer}
            currency={currency}
            locale={locale}
            window={window}
            editable={editable}
            accept={accept}
            decline={decline}
            itemHeading={headingLevel === 2 ? "h3" : "h4"}
          />
        ))}
      </ul>
    </Card>
  );
}

function Offer({
  offer,
  currency,
  locale,
  window,
  editable,
  accept,
  decline,
  itemHeading: ItemHeading,
}: {
  offer: OfferView;
  currency: string;
  locale: string | undefined;
  window: string;
  editable: boolean;
  accept: (offerId: string) => Promise<BlendActionResult>;
  decline: (offerId: string) => Promise<BlendActionResult>;
  itemHeading: "h3" | "h4";
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const toast = useToast();
  const labels = new Map(offer.parts.map((p) => [p.key, p.label]));
  const headingId = `blend-offer-${offer.key}`;
  const sides = (["parts", "numerator", "denominator"] as const).filter((s) =>
    offer.parts.some((p) => p.side === s),
  );
  const decide = (accepted: boolean) => {
    setError(null);
    startTransition(async () => {
      let result: BlendActionResult;
      try {
        result = await (accepted ? accept : decline)(offer.id);
      } catch {
        result = { error: "That didn't go through. Try again." };
      }
      if (result.error) setError(result.error);
      else toast(accepted ? `${offer.label} is a blend now.` : `${offer.label} declined.`);
    });
  };
  return (
    <li
      aria-labelledby={headingId}
      className="flex flex-col gap-3 border-t border-border pt-4 first:border-t-0 first:pt-0"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <ItemHeading id={headingId} className="text-sm font-semibold">
              {offer.label}
            </ItemHeading>
            <Badge>Offered</Badge>
          </div>
          <p className="text-sm text-text-2">
            <span className="sr-only">Made of: </span>
            {formulaText(offer.definition, labels)}
          </p>
          <p className="text-xs text-muted">
            {offer.definition.kind === "sum" ? "A sum" : "A ratio"} ·{" "}
            {DIRECTION_LABELS[offer.direction]} · Offered{" "}
            <time dateTime={offer.offeredAt}>{offer.offeredAtText}</time>
          </p>
        </div>
        {editable ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={pending} onClick={() => decide(true)}>
              Accept<span className="sr-only"> {offer.label}</span>
            </Button>
            <Button variant="secondary" size="sm" disabled={pending} onClick={() => decide(false)}>
              Decline<span className="sr-only"> {offer.label}</span>
            </Button>
          </div>
        ) : null}
      </div>
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      <div
        className="overflow-x-auto"
        role="region"
        aria-label={`${offer.label} parts`}
        tabIndex={0}
      >
        <table className="w-full text-sm">
          <caption className="sr-only">
            Each part of {offer.label}, {window}
          </caption>
          <thead className="text-left text-xs text-muted">
            <tr>
              <th scope="col" className="py-1 pr-2 font-medium">
                Part
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                {window}
              </th>
            </tr>
          </thead>
          {sides.map((side) => (
            <tbody key={side}>
              {SIDE_HEADINGS[side] ? (
                <tr className="border-t border-border">
                  <th
                    scope="rowgroup"
                    colSpan={2}
                    className="pt-2 pb-1 text-left text-xs font-medium text-muted"
                  >
                    {SIDE_HEADINGS[side]}
                  </th>
                </tr>
              ) : null}
              {offer.parts
                .filter((p) => p.side === side)
                .map((p) => (
                  <tr key={`${side} ${p.key}`} className="border-t border-border">
                    <th scope="row" className="py-1.5 pr-2 text-left font-normal">
                      {p.label}
                    </th>
                    <td
                      className={cn(
                        "py-1.5 text-right tabular",
                        p.value === null && "text-muted italic",
                      )}
                    >
                      {formatValue(p.value, { unit: p.unit, currency, locale }) ?? "No data"}
                    </td>
                  </tr>
                ))}
            </tbody>
          ))}
        </table>
      </div>
      {offer.previous ? (
        // The old total beside the offer (ADR 0042, Migration), so the team sees the parts match.
        <p className="text-sm text-text-2">
          Before metrics by source, Backcast showed {inSentence(offer.previous.label)} as{" "}
          <span className="font-semibold text-text tabular">
            {formatValue(offer.previous.value, { unit: offer.previous.unit, currency, locale }) ??
              "no data"}
          </span>{" "}
          for {offer.previous.days}, made from these parts.
        </p>
      ) : null}
    </li>
  );
}
