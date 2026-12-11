"use client";

import { Field, Input, Select } from "@backcast/ui";
import { Check } from "./editor-controls.tsx";
import type { MetricOption } from "./module-editor.tsx";

type Draft = Record<string, unknown>;
type SetDraft = (patch: Record<string, unknown>) => void;

/** A record without the key, or undefined when that empties it, so a draft stays tidy. */
function without<T>(map: Record<string, T> | undefined, key: string, value: T | undefined) {
  const next = Object.fromEntries(Object.entries(map ?? {}).filter(([k]) => k !== key));
  if (value !== undefined) next[key] = value;
  return Object.keys(next).length > 0 ? next : undefined;
}

/**
 * A table's look, after its metrics: the sort, shading, the change in its own columns, and each
 * column's name and numbers.
 */
export function TableOptions({
  draft,
  set,
  id,
  metrics,
  firstLabel,
}: {
  draft: Draft;
  set: SetDraft;
  id: string;
  metrics: readonly MetricOption[];
  /** The first column's own name: the breakdown's, or "Period". */
  firstLabel: string;
}) {
  const picked = (draft.metrics as string[] | undefined) ?? [];
  const labelOf = (key: string) => metrics.find((m) => m.key === key)?.label ?? key;
  const sort = draft.sort as { by: string; direction: "asc" | "desc" } | undefined;
  const labels = draft.labels as Record<string, string> | undefined;
  const styles = draft.number_style as Record<string, "full" | "compact"> | undefined;
  const decimals = draft.decimals as Record<string, number> | undefined;
  const pivot = draft.columns !== undefined;
  const byPeriod = "period" in ((draft.rows as object | undefined) ?? {});
  // The order's words follow what's sorted: names, days or amounts.
  const [down, up] =
    sort?.by === "label"
      ? byPeriod
        ? ["Newest first", "Oldest first"]
        : ["Z to A", "A to Z"]
      : ["Largest first", "Smallest first"];
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={`${id}-sort`} label="Sort by">
          <Select
            id={`${id}-sort`}
            value={sort?.by ?? ""}
            onChange={(e) =>
              set({
                sort: e.target.value
                  ? {
                      by: e.target.value,
                      // Names read A to Z and days oldest first; amounts largest first.
                      direction: e.target.value === "label" ? "asc" : "desc",
                    }
                  : undefined,
              })
            }
          >
            <option value="">As it comes (period, or the first metric)</option>
            <option value="label">{labels?.label ?? firstLabel}</option>
            {picked.map((k) => (
              <option key={k} value={k}>
                {labels?.[k] ?? labelOf(k)}
              </option>
            ))}
          </Select>
        </Field>
        <Field id={`${id}-direction`} label="Order">
          <Select
            id={`${id}-direction`}
            value={sort?.direction ?? "desc"}
            disabled={!sort}
            onChange={(e) => sort && set({ sort: { ...sort, direction: e.target.value } })}
          >
            <option value="desc">{down}</option>
            <option value="asc">{up}</option>
          </Select>
        </Field>
      </div>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1.5 text-[13px] font-medium">Look</legend>
        <Check
          id={`${id}-shading`}
          label="Shade each metric's cells by value"
          checked={draft.shading === true}
          onChange={(v) => set({ shading: v || undefined })}
        />
        {pivot ? null : (
          <Check
            id={`${id}-change-columns`}
            label="The change in its own column, when compared"
            checked={draft.change_columns === true}
            onChange={(v) => set({ change_columns: v || undefined, change_as: undefined })}
          />
        )}
        {draft.change_columns === true && !pivot ? (
          <Field id={`${id}-change-as`} label="Change as">
            <Select
              id={`${id}-change-as`}
              value={(draft.change_as as string | undefined) ?? "percent"}
              onChange={(e) =>
                set({ change_as: e.target.value === "percent" ? undefined : e.target.value })
              }
            >
              <option value="percent">Percent (up 12%)</option>
              <option value="difference">Difference (up $1,200)</option>
            </Select>
          </Field>
        ) : null}
      </fieldset>
      <details className="rounded-md border border-border px-3 py-2">
        <summary className="min-h-8 cursor-pointer text-[13px] font-medium">
          Column names and numbers
        </summary>
        <div className="mt-3 flex flex-col gap-4">
          <Field id={`${id}-name-label`} label={`Name for ${firstLabel}`}>
            <Input
              id={`${id}-name-label`}
              value={labels?.label ?? ""}
              placeholder={firstLabel}
              maxLength={60}
              onChange={(e) =>
                set({
                  labels: without(
                    labels,
                    "label",
                    e.target.value.trim() ? e.target.value : undefined,
                  ),
                })
              }
            />
          </Field>
          {picked.map((k) => (
            <fieldset key={k} className="flex flex-col gap-2 border-t border-sunken pt-3">
              <legend className="text-[13px] font-medium">{labelOf(k)}</legend>
              <Field id={`${id}-name-${k}`} label="Name">
                <Input
                  id={`${id}-name-${k}`}
                  value={labels?.[k] ?? ""}
                  placeholder={labelOf(k)}
                  maxLength={60}
                  onChange={(e) =>
                    set({
                      labels: without(
                        labels,
                        k,
                        e.target.value.trim() ? e.target.value : undefined,
                      ),
                    })
                  }
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field id={`${id}-style-${k}`} label="Numbers">
                  <Select
                    id={`${id}-style-${k}`}
                    value={styles?.[k] ?? "full"}
                    onChange={(e) =>
                      set({
                        number_style: without(
                          styles,
                          k,
                          e.target.value === "compact" ? "compact" : undefined,
                        ),
                      })
                    }
                  >
                    <option value="full">Every digit</option>
                    <option value="compact">Short (1.5K)</option>
                  </Select>
                </Field>
                <Field id={`${id}-decimals-${k}`} label="Decimals">
                  <Select
                    id={`${id}-decimals-${k}`}
                    value={decimals?.[k] === undefined ? "" : String(decimals[k])}
                    onChange={(e) =>
                      set({
                        decimals: without(
                          decimals,
                          k,
                          e.target.value === "" ? undefined : Number(e.target.value),
                        ),
                      })
                    }
                  >
                    <option value="">The metric&apos;s own</option>
                    {[0, 1, 2, 3, 4].map((n) => (
                      <option key={n} value={String(n)}>
                        {n}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            </fieldset>
          ))}
        </div>
      </details>
    </>
  );
}
