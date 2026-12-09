"use client";

import { Alert, Button, Field, Input, useToast } from "@backcast/ui";
import { useActionState, useEffect } from "react";
import type { BrandSettingsState } from "../app/(app)/w/[slug]/b/[brandId]/settings/actions.ts";

type Action = (prev: BrandSettingsState, form: FormData) => Promise<BrandSettingsState>;

/**
 * Which GA4 key events count as the brand's leads: tick the ones its analytics reported, or type
 * names it hasn't reported yet.
 */
export function LeadEventsForm({
  action,
  seen,
  chosen,
  locale,
}: {
  action: Action;
  seen: readonly { name: string; count: number }[];
  chosen: readonly string[];
  locale: string | undefined;
}) {
  const [state, formAction, pending] = useActionState<BrandSettingsState, FormData>(action, {});
  const toast = useToast();
  useEffect(() => {
    if (state.saved && !state.error) toast("Leads saved. They now count these events.");
  }, [state]);
  // After a failed save, what was ticked then; otherwise what's saved.
  const ticked =
    state.values?.event !== undefined ? state.values.event.split(",").filter(Boolean) : chosen;
  const seenNames = new Set(seen.map((e) => e.name));
  const unseen = chosen.filter((n) => !seenNames.has(n));
  const count = new Intl.NumberFormat(locale);
  return (
    <form action={formAction} className="flex flex-col gap-4">
      {state.error ? (
        <Alert tone="danger" role="alert" id="lead-error">
          {state.error}
        </Alert>
      ) : null}
      {seen.length > 0 ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1.5 text-[13px] font-medium">
            Key events from Google Analytics, last 90 days
          </legend>
          {seen.map((e) => (
            <label key={e.name} className="flex min-h-10 items-center gap-2.5 py-1 text-sm">
              <input
                type="checkbox"
                name="event"
                value={e.name}
                defaultChecked={ticked.includes(e.name)}
                className="size-5 shrink-0 accent-(--action)"
              />
              <span className="font-mono">{e.name}</span>
              <span className="ml-auto text-xs text-muted tabular">{count.format(e.count)}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="text-sm text-muted">
          No key events from Google Analytics yet. Connect the brand&apos;s GA4 property, or type
          the event names below.
        </p>
      )}
      <Field
        id="otherEvents"
        label="Other event names"
        help="GA4 key event names, separated by commas, such as form_submit_quote."
      >
        <Input
          id="otherEvents"
          name="otherEvents"
          spellCheck={false}
          autoCapitalize="none"
          className="font-mono"
          defaultValue={state.values?.otherEvents ?? unseen.join(", ")}
          aria-invalid={state.field === "otherEvents" || undefined}
          aria-describedby={
            state.field === "otherEvents" ? "lead-error otherEvents-help" : "otherEvents-help"
          }
        />
      </Field>
      <Button type="submit" disabled={pending} className="w-full sm:w-auto sm:self-start">
        {pending ? "Saving…" : "Save leads"}
      </Button>
    </form>
  );
}
