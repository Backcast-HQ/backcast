"use client";

import {
  RANGE_LABELS,
  RANGE_PRESETS,
  writeControlValues,
  type Compare,
  type Controls,
  type ControlValue,
  type ReportRange,
} from "@backcast/reporting";
import { Button, Icon, Select } from "@backcast/ui";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";

const SELECT =
  "h-10 w-full min-w-0 rounded-md border border-border-strong bg-surface px-3 text-sm text-text";
const INPUT = SELECT;

export const COMPARE_LABELS: Record<Compare, string> = {
  previous_period: "Previous period",
  previous_year: "Same days last year",
  none: "No comparison",
};

/** A filter control's choices: each value the brand's data has, as people read it. */
export interface FilterOption {
  value: string | null;
  label: string;
  /** A raw value a lookup has no name for yet (ADR 0043), listed after the names. */
  unnamed?: boolean;
}

export interface ControlsBarProps {
  controls: Controls;
  /** Each control's value in this view, by id. */
  current: Record<string, ControlValue>;
  /** For each interactive filter control, by id: the values it offers. */
  options: Record<string, FilterOption[]>;
  /** Each filter control's dimension, as people read it. */
  dimensionNames: Record<string, string>;
  /** How each locked control reads ("Last month", "Platform: Meta Ads"). */
  lockedText: Record<string, string>;
}

/**
 * The report's controls (ADR 0019): the interactive ones as one form, applied together; locked
 * ones as plain statements. Picks go in the URL's `c`, so a link carries the view. Only values in
 * each control's own shape are written, and the server keeps only those for interactive controls.
 */
export function ReportControlsBar(props: ControlsBarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const [values, setValues] = useState<Record<string, ControlValue>>(props.current);
  const interactive = props.controls.filter((c) => c.interactive);
  const locked = props.controls.filter((c) => !c.interactive);

  const set = (id: string, value: ControlValue) => setValues((v) => ({ ...v, [id]: value }));
  const apply = (event: FormEvent) => {
    event.preventDefault();
    const params = new URLSearchParams(search.toString());
    const c = writeControlValues(props.controls, values);
    if (c) params.set("c", c);
    else params.delete("c");
    const query = params.toString();
    router.push(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  return (
    <div className="flex flex-col gap-2 print:hidden">
      {interactive.length > 0 ? (
        <form onSubmit={apply} className="flex flex-wrap items-end gap-2.5" aria-label="Controls">
          {interactive.map((c) => {
            const label = c.label;
            if (c.type === "date_range") {
              return (
                <RangeControl
                  key={c.id}
                  id={c.id}
                  label={label ?? "Dates"}
                  value={(values[c.id] ?? c.default) as ReportRange}
                  onChange={(v) => set(c.id, v)}
                />
              );
            }
            if (c.type === "compare") {
              return (
                <label
                  key={c.id}
                  className="flex min-w-0 flex-col gap-1 text-xs text-text-2 sm:w-52"
                >
                  {label ?? "Compare with"}
                  <Select
                    value={(values[c.id] ?? c.default) as Compare}
                    onChange={(e) => set(c.id, e.target.value as Compare)}
                  >
                    {(Object.keys(COMPARE_LABELS) as Compare[]).map((k) => (
                      <option key={k} value={k}>
                        {COMPARE_LABELS[k]}
                      </option>
                    ))}
                  </Select>
                </label>
              );
            }
            return (
              <FilterControl
                key={c.id}
                label={label ?? props.dimensionNames[c.id] ?? c.dimension}
                options={props.options[c.id] ?? []}
                value={(values[c.id] ?? c.default) as readonly (string | null)[]}
                onChange={(v) => set(c.id, v)}
              />
            );
          })}
          <Button type="submit" variant="secondary" className="h-10">
            Apply
          </Button>
        </form>
      ) : null}
      {locked.length > 0 ? (
        <ul
          className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-2"
          aria-label="Fixed for this report"
        >
          {locked.map((c) => (
            <li key={c.id}>{props.lockedText[c.id]}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function RangeControl({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: ReportRange;
  onChange: (v: ReportRange) => void;
}) {
  const custom = typeof value !== "string";
  return (
    <div className="flex flex-wrap items-end gap-2.5">
      <label className="flex min-w-0 flex-col gap-1 text-xs text-text-2 sm:w-48">
        {label}
        <Select
          value={custom ? "custom" : value}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "custom") {
              onChange({ from: "", to: "" });
            } else {
              onChange(v as ReportRange);
            }
          }}
        >
          {RANGE_PRESETS.map((p) => (
            <option key={p} value={p}>
              {RANGE_LABELS[p]}
            </option>
          ))}
          <option value="custom">Custom days</option>
        </Select>
      </label>
      {custom ? (
        <>
          <label className="flex flex-col gap-1 text-xs text-text-2">
            From
            <input
              id={`${id}-from`}
              type="date"
              required
              className={INPUT}
              value={value.from}
              onChange={(e) => onChange({ ...value, from: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-text-2">
            To
            <input
              id={`${id}-to`}
              type="date"
              required
              min={value.from || undefined}
              className={INPUT}
              value={value.to}
              onChange={(e) => onChange({ ...value, to: e.target.value })}
            />
          </label>
        </>
      ) : null}
    </div>
  );
}

function FilterControl({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly FilterOption[];
  value: readonly (string | null)[];
  onChange: (v: (string | null)[]) => void;
}) {
  const picked = new Set(value);
  // A picked value the data no longer has stays offered, so it can be unpicked.
  const all = [
    ...options,
    ...value
      .filter((v) => !options.some((o) => o.value === v))
      .map((v) => ({ value: v, label: v ?? "(not set)" })),
  ];
  const summary =
    value.length === 0
      ? "All"
      : value.length === 1
        ? (all.find((o) => o.value === value[0])?.label ?? "1 picked")
        : `${value.length} picked`;
  return (
    <fieldset className="flex min-w-0 flex-col gap-1 text-xs text-text-2 sm:w-56">
      <legend className="mb-1">{label}</legend>
      <details className="group relative">
        <summary className={`${SELECT} flex cursor-pointer items-center justify-between`}>
          <span className="truncate">{summary}</span>
          <Icon name="chevronsUpDown" className="size-4 shrink-0 text-muted" />
        </summary>
        <div className="absolute z-10 mt-1 flex max-h-72 w-full min-w-56 flex-col gap-1 overflow-y-auto rounded-md border border-border bg-surface p-2 shadow-md">
          {all.length === 0 ? (
            <p className="p-1 text-sm text-text-2">No values in these days.</p>
          ) : (
            all.map((o, i) => (
              <label
                key={`${o.value ?? ""}-${i}`}
                className="flex min-h-10 items-center gap-2 px-1 text-sm text-text"
              >
                <input
                  type="checkbox"
                  className="size-5 accent-(--action)"
                  checked={picked.has(o.value)}
                  onChange={(e) =>
                    onChange(
                      e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value),
                    )
                  }
                />
                <span className="min-w-0 break-words">
                  {o.label}
                  {"unnamed" in o && o.unnamed ? (
                    <span className="text-xs text-muted"> no name yet</span>
                  ) : null}
                </span>
              </label>
            ))
          )}
          {value.length > 0 ? (
            <button
              type="button"
              className="min-h-10 px-1 text-left text-sm text-action underline"
              onClick={() => onChange([])}
            >
              Show all
            </button>
          ) : null}
        </div>
      </details>
    </fieldset>
  );
}
