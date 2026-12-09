"use client";

import { formatValue } from "@backcast/ui";
import { preview, type PreviewCampaign } from "../../lib/fields.ts";
import type { FieldRules } from "@backcast/semantic/fields";

/**
 * What a field resolves to over the last 30 days: spend, its share and clicks per value, and the
 * spend no rule caught, with a few of those campaigns' names so the next rule is easy to write.
 */
export function FieldPreview({
  fieldKey,
  draft,
  others,
  campaigns,
  currency,
  locale,
  window,
}: {
  fieldKey: string;
  draft: FieldRules;
  others: ReadonlyMap<string, FieldRules>;
  campaigns: readonly PreviewCampaign[];
  currency: string;
  locale: string | undefined;
  window: string;
}) {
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
