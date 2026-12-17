"use client";

import { Icon, Input } from "@backcast/ui";
import type { LookupFallback } from "@backcast/core/lookups";
import { FALLBACK_LABELS } from "../../lib/lookups.ts";

const HELP: Record<LookupFallback["kind"], string> = {
  raw: "A new value shows as it is, so someone notices and names it.",
  fixed: "Every value with no entry shows as one name.",
  none: "Values with no entry show as (not set).",
};

/** What a value with no entry shows as: itself (the default), a fixed name, or (not set). */
export function FallbackPicker({
  id,
  value,
  onChange,
  error,
  disabled = false,
}: {
  id: string;
  value: LookupFallback;
  onChange: (next: LookupFallback) => void;
  error?: string | undefined;
  disabled?: boolean;
}) {
  return (
    <fieldset className="flex flex-col gap-1.5" disabled={disabled}>
      <legend className="mb-1.5 text-[13px] font-medium">Values with no name</legend>
      <div className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:gap-x-4">
        {(["raw", "fixed", "none"] as const).map((kind) => (
          <label key={kind} className="flex min-h-10 items-center gap-2 text-sm">
            <input
              type="radio"
              name={id}
              value={kind}
              checked={value.kind === kind}
              onChange={() =>
                onChange(kind === "fixed" ? { kind, value: "" } : ({ kind } as LookupFallback))
              }
              className="size-5 accent-(--action)"
            />
            {FALLBACK_LABELS[kind]}
          </label>
        ))}
      </div>
      {value.kind === "fixed" ? (
        <Input
          id={`${id}-value`}
          aria-label="The name values with no entry get"
          value={value.value}
          placeholder="Other forms"
          maxLength={200}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : `${id}-help`}
          onChange={(e) => onChange({ kind: "fixed", value: e.target.value })}
        />
      ) : null}
      {error ? (
        <span id={`${id}-error`} className="flex items-center gap-1 text-xs text-danger">
          <Icon name="alert" size={14} strokeWidth={2} />
          {error}
        </span>
      ) : (
        <span id={`${id}-help`} className="text-xs text-muted">
          {HELP[value.kind]}
        </span>
      )}
    </fieldset>
  );
}
