"use client";

import { Alert, Button, Field, Select } from "@backcast/ui";
import { setConversionMetricAction } from "../app/(app)/w/[slug]/b/[brandId]/connections/[connectionId]/conversion-metric/actions.ts";
import type { ActionResult } from "../lib/action-result.ts";
import { useFormAction } from "../lib/use-action.ts";

export interface MetricOption {
  id: string;
  /** As Klaviyo names it: shown as text, never markup. */
  name: string;
  source: string | null;
}

/**
 * Picks the metric a Klaviyo connection's reports count as a conversion. The first choice is the
 * account's "Placed Order", named when the account has one. A select in a form, so it works
 * without JavaScript.
 */
export function ConversionMetricForm({
  slug,
  brandId,
  connectionId,
  metrics,
  fallback,
  chosen,
}: {
  slug: string;
  brandId: string;
  connectionId: string;
  metrics: readonly MetricOption[];
  /** The account's "Placed Order", when it has one. */
  fallback: string | null;
  /** The metric chosen now, if any. */
  chosen: string | null;
}) {
  const { state, pending, form } = useFormAction<ActionResult>(setConversionMetricAction, {
    moved: "Conversion metric saved.",
  });
  const id = `metric-${connectionId}`;
  // The metric chosen before, deleted in Klaviyo since: shown as gone rather than as another.
  const gone = chosen !== null && !metrics.some((m) => m.id === chosen);
  return (
    <form {...form} className="flex flex-col gap-4">
      {gone ? (
        <Alert tone="warning">
          The metric chosen before is no longer in this Klaviyo account. Choose another.
        </Alert>
      ) : null}
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="brandId" value={brandId} />
      <input type="hidden" name="connectionId" value={connectionId} />
      <Field
        id={id}
        label="Conversion metric"
        help="Conversions and conversion value in reports count this metric. Changing it reads the account's history again."
      >
        <Select id={id} name="metricId" defaultValue={chosen ?? ""} aria-describedby={`${id}-help`}>
          {gone ? (
            <option value={chosen} disabled>
              No longer in Klaviyo
            </option>
          ) : null}
          {fallback || !chosen ? (
            <option value="">{fallback ? "Placed Order (the default)" : "Choose a metric"}</option>
          ) : null}
          {metrics.map((m) => (
            <option key={m.id} value={m.id}>
              {m.source ? `${m.name} (${m.source})` : m.name}
            </option>
          ))}
        </Select>
      </Field>
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
      <div>
        <Button type="submit" pending={pending}>
          {pending ? "Saving…" : "Save conversion metric"}
        </Button>
      </div>
    </form>
  );
}
