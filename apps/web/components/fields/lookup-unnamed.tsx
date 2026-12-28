"use client";

import { Alert, Button, formatValue, Input } from "@backcast/ui";
import { matchKey } from "@backcast/core/lookups";
import { Fragment, useState, useTransition } from "react";
import { unnamedLookupValues } from "../../app/(app)/w/[slug]/b/[brandId]/fields/lookup-actions.ts";
import { UNNAMED_DAYS, unnamedCsv, unnamedShare, type UnnamedView } from "../../lib/lookups.ts";

/** The box this form is in goes once its value is named, so focus moves on to the next value's. */
function focusNextName(form: HTMLFormElement) {
  const boxes = [
    ...(form.closest("table")?.querySelectorAll<HTMLInputElement>("form input") ?? []),
  ].filter((box) => box.getClientRects().length > 0);
  const at = boxes.findIndex((box) => form.contains(box));
  (boxes[at + 1] ?? boxes[at - 1])?.focus();
}

/**
 * A lookup's values without a name (ADR 0043, Decision 7), read when opened: its source's values
 * over the last 90 complete days with no entry, biggest first by the dimension's own measure, with
 * the days each was seen and the share unnamed. An owner or admin names one in place, which adds
 * it to the draft, or downloads the list to fill in offline and import.
 */
export function LookupUnnamed({
  lookupId,
  lookupKey,
  dimensionLabel,
  editing,
  currency,
  locale,
  target,
  inDraft,
  onName,
}: {
  lookupId: string;
  lookupKey: string;
  dimensionLabel: string;
  editing: boolean;
  currency: string;
  locale: string | undefined;
  target: { slug: string; brandId: string };
  /** The draft's keys, as matching compares them: a value named there shows as added. */
  inDraft: ReadonlySet<string>;
  onName: (value: string, name: string) => void;
}) {
  const [view, setView] = useState<UnnamedView | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [names, setNames] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();
  const load = () => {
    if (view !== undefined || pending) return;
    setFailed(false);
    startTransition(async () => {
      try {
        setView(await unnamedLookupValues(target.slug, target.brandId, lookupId));
      } catch {
        setFailed(true);
      }
    });
  };
  const show = (value: string) =>
    formatValue(value, { unit: view?.unit ?? "count", currency, locale }) ?? value;
  const download = () => {
    if (!view) return;
    const blob = new Blob([unnamedCsv(view.values, dimensionLabel)], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${lookupKey}-unnamed.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const share = view ? unnamedShare(view) : null;
  return (
    <details
      className="rounded-lg border border-border"
      onToggle={(e) => {
        if (e.currentTarget.open) load();
      }}
    >
      <summary className="flex min-h-10 cursor-pointer items-center px-3 text-sm font-medium text-action">
        Values without a name
      </summary>
      <div className="flex flex-col gap-3 border-t border-border p-3" aria-busy={pending}>
        {pending ? (
          <p className="text-sm text-muted">Reading the last {UNNAMED_DAYS} days…</p>
        ) : null}
        {failed ? (
          <Alert tone="danger" role="alert">
            The values couldn&apos;t be read. Close this and open it again.
          </Alert>
        ) : null}
        {view === null ? (
          <p className="text-sm text-muted">
            There&apos;s nothing to rank this dimension&apos;s values by on its source yet.
          </p>
        ) : null}
        {view ? (
          <>
            <p className="text-sm text-text-2">
              {share === null
                ? `No ${view.metricLabel.toLowerCase()} in the last ${UNNAMED_DAYS} days.`
                : `${share} of ${view.metricLabel.toLowerCase()} in the last ${UNNAMED_DAYS} days is under a value with no name (${view.unnamedCount.toLocaleString("en-US")} ${view.unnamedCount === 1 ? "value" : "values"}).`}
            </p>
            {view.values.length === 0 ? (
              <p className="text-sm text-muted">Every value seen has a name.</p>
            ) : (
              <>
                <div
                  className="max-h-[24rem] overflow-auto rounded-md border border-border"
                  role="region"
                  aria-label="Values without a name"
                  tabIndex={0}
                >
                  <table className="w-full text-sm">
                    <caption className="sr-only">
                      Values with no name, biggest first, by {view.metricLabel.toLowerCase()} over
                      the last {UNNAMED_DAYS} days
                    </caption>
                    <thead className="sticky top-0 bg-surface text-left text-xs text-muted">
                      <tr>
                        <th scope="col" className="px-3 py-2 font-medium">
                          {dimensionLabel}
                        </th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">
                          {view.metricLabel}
                        </th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">
                          Days
                        </th>
                        {editing ? (
                          <th scope="col" className="hidden px-3 py-2 font-medium sm:table-cell">
                            Name
                          </th>
                        ) : null}
                      </tr>
                    </thead>
                    <tbody>
                      {view.values.map((v) => {
                        const added = inDraft.has(matchKey(v.value));
                        const name = names[v.value] ?? "";
                        // One name box: beside the value from `sm`, under it on a phone, the
                        // row's whole width. The other is display: none, so read by no one.
                        const nameBox = (phone: boolean) =>
                          added ? (
                            <span className="text-sm text-muted">In the list</span>
                          ) : (
                            <form
                              className="flex gap-2"
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (name.trim() === "") return;
                                focusNextName(e.currentTarget);
                                onName(v.value, name.trim());
                              }}
                            >
                              <Input
                                aria-label={`Name for ${v.value}`}
                                value={name}
                                maxLength={200}
                                className={phone ? "flex-1" : undefined}
                                onChange={(e) =>
                                  setNames((n) => ({ ...n, [v.value]: e.target.value }))
                                }
                              />
                              <Button
                                type="submit"
                                variant="secondary"
                                size="sm"
                                disabled={name.trim() === ""}
                              >
                                Add
                              </Button>
                            </form>
                          );
                        return (
                          <Fragment key={v.value}>
                            <tr className="border-t border-border align-top">
                              <th
                                scope="row"
                                className="px-3 py-2 text-left font-mono font-normal break-all"
                              >
                                {v.value}
                              </th>
                              <td className="px-3 py-2 text-right tabular">{show(v.total)}</td>
                              <td className="px-3 py-2 text-right tabular">{v.days}</td>
                              {editing ? (
                                <td className="hidden px-2 py-1.5 sm:table-cell">
                                  {nameBox(false)}
                                </td>
                              ) : null}
                            </tr>
                            {editing ? (
                              <tr className="sm:hidden">
                                <td colSpan={3} className="px-2 pb-2">
                                  {nameBox(true)}
                                </td>
                              </tr>
                            ) : null}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="secondary" size="sm" onClick={download}>
                    Download unnamed
                  </Button>
                  {view.unnamedCount > view.values.length ? (
                    <span className="text-xs text-muted">
                      The {view.values.length} biggest of{" "}
                      {view.unnamedCount.toLocaleString("en-US")}.
                    </span>
                  ) : null}
                </div>
              </>
            )}
          </>
        ) : null}
      </div>
    </details>
  );
}
