"use client";

import { Alert, Badge, Button, Card, cn, formatValue, useToast } from "@backcast/ui";
import { useState, useTransition, type ReactNode } from "react";
import {
  archiveBlend,
  removeBlend,
} from "../../app/(app)/w/[slug]/b/[brandId]/fields/blend-actions.ts";
import { DIRECTION_LABELS, formulaText, type BlendView, type PartView } from "../../lib/blends.ts";

const KIND_WORDS = { sum: "A sum", ratio: "A ratio", calculated: "Calculated" } as const;
const SIDE_HEADINGS = { parts: null, numerator: "Numerator", denominator: "Denominator" } as const;

/**
 * One blend (ADR 0042): its value over the last 30 days with every part beside it, since a blend
 * is never a black box, then what it's made of in words, who made and last changed it, and its
 * change log. Owners and admins archive it, which hides it from pickers and keeps whatever reads
 * it working, or bring it back, and delete it, confirmed inline, once no report or target reads it.
 */
export function BlendCard({
  blend,
  currency,
  locale,
  window,
  editable,
  target,
  actions,
}: {
  blend: BlendView;
  currency: string;
  locale: string | undefined;
  window: string;
  editable: boolean;
  target: { slug: string; brandId: string };
  /** More of an owner's or admin's buttons, such as Edit. */
  actions?: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const toast = useToast();
  const labels = new Map(blend.parts.map((p) => [p.key, p.label]));
  const show = (value: string | null, unit: PartView["unit"]) =>
    formatValue(value, { unit, currency, locale }) ?? "No data";
  const [confirming, setConfirming] = useState(false);
  const setArchived = (archived: boolean) => {
    setError(null);
    startTransition(async () => {
      const result = await archiveBlend(target.slug, target.brandId, blend.id, archived);
      if (result.error) setError(result.error);
      else toast(archived ? `${blend.label} is archived.` : `${blend.label} is back.`);
    });
  };
  const remove = () => {
    setError(null);
    startTransition(async () => {
      const result = await removeBlend(target.slug, target.brandId, blend.id);
      if (result.error) setError(result.error);
      else toast(`${blend.label} is deleted.`);
    });
  };
  const headingId = `blend-${blend.key}`;
  const sides = (["parts", "numerator", "denominator"] as const).filter((s) =>
    blend.parts.some((p) => p.side === s),
  );
  return (
    <Card
      aria-labelledby={headingId}
      className={cn("flex flex-col gap-4 p-4 sm:p-5", blend.archived && "bg-sunken")}
      role="region"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id={headingId} className="font-display text-base font-semibold">
              {blend.label}
            </h3>
            <Badge tone="info">Blend</Badge>
            {blend.archived ? <Badge>Archived</Badge> : null}
          </div>
          <code className="text-xs break-all text-muted">blend.{blend.key}</code>
          {blend.templateLabel ? (
            <p className="text-xs text-muted">From the {blend.templateLabel} template</p>
          ) : null}
        </div>
        {editable ? (
          <div className="flex flex-wrap items-center gap-2">
            {actions}
            <Button
              variant="secondary"
              size="sm"
              disabled={pending}
              onClick={() => setArchived(!blend.archived)}
            >
              {blend.archived ? "Restore" : "Archive"}
            </Button>
          </div>
        ) : null}
      </div>

      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}

      <div className="flex flex-col gap-1">
        <p className="font-display text-2xl font-semibold tabular">
          {show(blend.value, blend.unit)}
        </p>
        <p className="text-xs text-muted">
          {window} · {KIND_WORDS[blend.definition.kind]} · {DIRECTION_LABELS[blend.direction]}
        </p>
      </div>

      <div
        className="overflow-x-auto"
        role="region"
        aria-label={`${blend.label} parts`}
        tabIndex={0}
      >
        <table className="w-full text-sm">
          <caption className="sr-only">
            Each part of {blend.label}, {window}
          </caption>
          <thead className="text-left text-xs text-muted">
            <tr>
              <th scope="col" className="py-1 pr-2 font-medium">
                Part
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Value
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
              {blend.parts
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
                      {show(p.value, p.unit)}
                    </td>
                  </tr>
                ))}
            </tbody>
          ))}
        </table>
      </div>

      {blend.notes.map((note) => (
        <Alert key={note} tone="warning">
          {note}
        </Alert>
      ))}

      <p className="text-sm text-text-2">
        <span className="sr-only">Made of: </span>
        {formulaText(blend.definition, labels)}
      </p>

      <dl className="flex flex-col gap-1 text-xs text-muted sm:flex-row sm:flex-wrap sm:gap-x-6">
        <div className="flex gap-1">
          <dt>Made:</dt>
          <dd>
            <time dateTime={blend.madeAt}>{blend.madeAtText}</time>
            {blend.madeBy ? ` by ${blend.madeBy}` : ""}
          </dd>
        </div>
        <div className="flex gap-1">
          <dt>Last changed:</dt>
          <dd>
            <time dateTime={blend.changedAt}>{blend.changedAtText}</time>
            {blend.changedBy ? ` by ${blend.changedBy}` : ""}
          </dd>
        </div>
      </dl>

      <details className="text-sm">
        <summary className="flex min-h-10 cursor-pointer items-center font-medium text-action">
          Change log ({blend.changes.length})
        </summary>
        <p className="mt-1 text-xs text-muted">
          A blend applies what it&apos;s made of now to every date, earlier ones included.
        </p>
        <ol className="mt-2 flex flex-col gap-3">
          {blend.changes.map((c) => (
            <li key={c.id} className="flex flex-col gap-0.5 border-l-2 border-border pl-3">
              <span className="text-xs text-muted">
                <time dateTime={c.at}>{c.atText}</time>
                {c.by ? ` · ${c.by}` : ""}
              </span>
              {c.lines.map((line) => (
                <span key={line} className="text-text-2">
                  {line}
                </span>
              ))}
            </li>
          ))}
        </ol>
      </details>

      {editable ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {blend.readers.length > 0 ? (
            <p className="text-xs text-muted">
              It can&apos;t be deleted while {listText(blend.readers)}{" "}
              {blend.readers.length === 1 ? "reads" : "read"} it; archive it instead.
            </p>
          ) : confirming ? (
            <>
              <span className="text-sm">
                Delete {blend.label} and its change log? Nothing reads it.
              </span>
              <Button variant="danger" size="sm" disabled={pending} onClick={remove}>
                Delete
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setConfirming(false)}>
                Keep it
              </Button>
            </>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
              Delete blend
            </Button>
          )}
        </div>
      ) : null}
    </Card>
  );
}

/** "A", "A and B", "A, B and C". */
function listText(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}
