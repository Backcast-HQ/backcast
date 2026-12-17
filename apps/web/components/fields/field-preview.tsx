"use client";

import { dimensionReads } from "@backcast/core/fields";
import { formatValue } from "@backcast/ui";
import { useEffect, useState } from "react";
import {
  dimensionRows,
  preview,
  type DimensionPreview,
  type PreviewCampaign,
} from "../../lib/fields.ts";
import type { FieldRules } from "@backcast/semantic/fields";

interface PreviewProps {
  fieldKey: string;
  draft: FieldRules;
  others: ReadonlyMap<string, FieldRules>;
  campaigns: readonly PreviewCampaign[];
  currency: string;
  locale: string | undefined;
  window: string;
}

/** What a field over a dimension previews from (ADR 0043): each source's values, ranked. */
export interface DimensionPreviews {
  /** The dimensions' names for people, by key. */
  labels: ReadonlyMap<string, string>;
  /** What a rule can read: every dimension the brand's sources carry, labeled by source. */
  offered: readonly { key: string; label: string }[];
  /** Loaded with the page, by dimension. */
  loaded: Readonly<Record<string, readonly DimensionPreview[]>>;
  /** Reads one more, for a dimension a rule has just picked. */
  load: (dimension: string) => Promise<DimensionPreview[]>;
}

/**
 * What a field resolves to over the last 30 days: over ad campaigns for a field reading them,
 * or over a dimension's values on each source that has it (ADR 0043), ranked by that source's
 * own input and never added across sources.
 */
export function FieldPreview(props: PreviewProps & { dimensions?: DimensionPreviews }) {
  const { fieldKey, draft, others, dimensions } = props;
  const fields = new Map(others);
  fields.set(fieldKey, draft);
  const reads = dimensions ? dimensionReads(fields, fieldKey) : [];
  const [fetched, setFetched] = useState<Record<string, readonly DimensionPreview[] | "failed">>(
    {},
  );
  const knownOf = (d: string) => dimensions?.loaded[d] ?? fetched[d];
  const missing = reads.filter((d) => knownOf(d) === undefined).join("\u0000");
  useEffect(() => {
    if (!missing || !dimensions) return;
    let live = true;
    for (const d of missing.split("\u0000")) {
      dimensions
        .load(d)
        .then((sets) => live && setFetched((f) => ({ ...f, [d]: sets })))
        .catch(() => live && setFetched((f) => ({ ...f, [d]: "failed" })));
    }
    return () => {
      live = false;
    };
  }, [missing, dimensions]);
  if (!dimensions || reads.length === 0) return <CampaignPreview {...props} />;
  const label = (d: string) => dimensions.labels.get(d) ?? d;
  return (
    <div className="flex flex-col gap-3">
      <div>
        <h3 className="text-sm font-semibold">Resolves to</h3>
        <p className="text-xs text-muted">
          {reads.map((d) => `${label(d)} values`).join(", ")}, {props.window}, on each source that
          has them. Each table reads one dimension on one source.
        </p>
      </div>
      {reads.map((d) => {
        const known = knownOf(d);
        return known === undefined ? (
          <p key={d} className="text-sm text-muted" role="status">
            Reading {label(d)} values…
          </p>
        ) : known === "failed" ? (
          <p key={d} className="text-sm text-danger">
            {label(d)} values couldn&apos;t be read. Try again later.
          </p>
        ) : known.length === 0 ? (
          <p key={d} className="text-sm text-muted">
            No source has {label(d)} values in these days.
          </p>
        ) : (
          known.map((set) => (
            <SourcePreview
              key={`${d}\u0000${set.platform}`}
              set={set}
              dimension={d}
              dimensionLabel={label(d)}
              {...props}
            />
          ))
        );
      })}
    </div>
  );
}

/** One source's values: its own input per value the field gives, and the share of it. */
function SourcePreview({
  set,
  dimension,
  dimensionLabel,
  fieldKey,
  draft,
  others,
  currency,
  locale,
}: PreviewProps & { set: DimensionPreview; dimension: string; dimensionLabel: string }) {
  const result = preview(fieldKey, draft, others, dimensionRows(dimension, set));
  const amount = (n: number) => formatValue(n, { unit: set.measure.unit, currency, locale }) ?? "";
  const share = (n: number) =>
    result.totalSpend > 0
      ? new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(
          n / result.totalSpend,
        )
      : "–";
  const unmatched = result.buckets.find((b) => b.value === null);
  const title = `${set.source}: ${set.measure.label} by ${dimensionLabel}`;
  if (result.error) {
    return <p className="text-sm text-danger">These rules can&apos;t run: {result.error}.</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto" role="region" aria-label={title} tabIndex={0}>
        <table className="w-full text-sm">
          <caption className="pb-1 text-left text-xs font-medium text-text-2">{title}</caption>
          <thead className="text-left text-xs text-muted">
            <tr>
              <th scope="col" className="py-1 pr-2 font-medium">
                Value
              </th>
              <th scope="col" className="py-1 pr-2 text-right font-medium">
                {set.measure.label}
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Share
              </th>
            </tr>
          </thead>
          <tbody aria-live="polite">
            {result.buckets.slice(0, 50).map((b) => (
              <tr key={b.value ?? "\u0000"} className="border-t border-border">
                <th scope="row" className="max-w-48 truncate py-1.5 pr-2 text-left font-normal">
                  {b.value === null ? (
                    <span className="text-muted italic">(not set)</span>
                  ) : (
                    b.value
                  )}
                </th>
                <td className="py-1.5 pr-2 text-right tabular">{amount(b.spend)}</td>
                <td className="py-1.5 text-right tabular">{share(b.spend)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.buckets.length > 50 ? (
        <p className="text-xs text-muted">The 50 biggest of {result.buckets.length} values.</p>
      ) : null}
      {unmatched ? (
        <div className="rounded-md border border-warning-border bg-warning-bg p-3 text-sm text-warning-text">
          <p>
            <strong>{share(unmatched.spend)}</strong> of {set.measure.label.toLowerCase()} has no
            value{unmatched.examples.length > 0 ? ", such as:" : "."}
          </p>
          {unmatched.examples.length > 0 ? (
            <ul className="mt-1 list-disc pl-5 font-mono text-xs break-all">
              {unmatched.examples.map((v, i) => (
                <li key={`${i}-${v}`}>{v}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * What a field resolves to over the last 30 days: spend, its share and clicks per value, and the
 * spend no rule caught, with a few of those campaigns' names so the next rule is easy to write.
 */
function CampaignPreview({
  fieldKey,
  draft,
  others,
  campaigns,
  currency,
  locale,
  window,
}: PreviewProps) {
  const result = preview(fieldKey, draft, others, campaigns);
  const money = (n: number) => formatValue(n, { unit: "currency", currency, locale }) ?? "";
  const count = (n: number) => formatValue(n, { unit: "count", currency, locale }) ?? "";
  const share = (n: number) =>
    result.totalSpend > 0
      ? new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(
          n / result.totalSpend,
        )
      : "–";
  const unmatched = result.buckets.find((b) => b.value === null);
  return (
    <div className="flex flex-col gap-3">
      <div>
        <h3 className="text-sm font-semibold">Resolves to</h3>
        <p className="text-xs text-muted">Ad campaigns with spend or clicks, {window}.</p>
      </div>
      {result.error ? (
        <p className="text-sm text-danger">These rules can&apos;t run: {result.error}.</p>
      ) : campaigns.length === 0 ? (
        <p className="text-sm text-muted">
          No ad campaigns with spend in these days, so there&apos;s nothing to preview yet.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto" role="region" aria-label="Values" tabIndex={0}>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th scope="col" className="py-1 pr-2 font-medium">
                    Value
                  </th>
                  <th scope="col" className="py-1 pr-2 text-right font-medium">
                    Spend
                  </th>
                  <th scope="col" className="py-1 pr-2 text-right font-medium">
                    Share
                  </th>
                  <th scope="col" className="py-1 text-right font-medium">
                    Clicks
                  </th>
                </tr>
              </thead>
              <tbody aria-live="polite">
                {result.buckets.map((b) => (
                  <tr key={b.value ?? "\u0000"} className="border-t border-border">
                    <th scope="row" className="max-w-48 truncate py-1.5 pr-2 text-left font-normal">
                      {b.value === null ? (
                        <span className="text-muted italic">(not set)</span>
                      ) : (
                        b.value
                      )}
                      <span className="block text-xs text-muted">
                        {b.campaigns === 1 ? "1 campaign" : `${count(b.campaigns)} campaigns`}
                      </span>
                    </th>
                    <td className="py-1.5 pr-2 text-right tabular">{money(b.spend)}</td>
                    <td className="py-1.5 pr-2 text-right tabular">{share(b.spend)}</td>
                    <td className="py-1.5 text-right tabular">{count(b.clicks)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {unmatched ? (
            <div className="rounded-md border border-warning-border bg-warning-bg p-3 text-sm text-warning-text">
              <p>
                <strong>{money(unmatched.spend)}</strong> of spend has no value
                {unmatched.examples.length > 0 ? ", such as:" : "."}
              </p>
              {unmatched.examples.length > 0 ? (
                <ul className="mt-1 list-disc pl-5 font-mono text-xs break-all">
                  {unmatched.examples.map((name, i) => (
                    <li key={`${i}-${name}`}>{name}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-text-2">Every campaign gets a value.</p>
          )}
          {result.unconverted > 0 ? (
            <p className="text-xs text-muted">
              {result.unconverted === 1 ? "1 campaign's" : `${result.unconverted} campaigns'`} spend
              had no exchange rate and isn&apos;t counted.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
